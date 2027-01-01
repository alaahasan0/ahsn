"""Device inventory: merges every discovery source into one record per device,
persists it, and records join/leave history."""

from __future__ import annotations

import json
import threading
import time

from .. import facts as F
from ..util import in_network, is_locally_administered, norm_mac
from . import classify, oui


def _new_record(mac: str | None, ip: str | None) -> dict:
    return {"mac": mac, "ip": ip, "ipv6": [], "names": {}, "services": [], "ports": [], "sources": [],
            "is_gateway": False, "is_self": False}


class Inventory:
    def __init__(self, db, bus=None):
        self.db = db
        self.bus = bus  # callable(type, data) for live events
        self._lock = threading.RLock()
        self.devices: dict[str, dict] = {}
        self._load()

    # --- persistence ------------------------------------------------------
    def _load(self) -> None:
        for row in self.db.all("SELECT * FROM devices"):
            try:
                rec = json.loads(row["data"])
            except ValueError:
                continue
            rec.update(id=row["id"], first_seen=row["first_seen"], last_seen=row["last_seen"],
                       online=bool(row["online"]), label=row["label"], known=bool(row["known"]),
                       category_override=row["category_override"])
            self.devices[row["id"]] = rec

    def _save(self, rec: dict) -> None:
        skip = {"id", "first_seen", "last_seen", "online", "label", "known", "category_override"}
        data = {k: v for k, v in rec.items() if k not in skip}
        self.db.execute(
            "INSERT INTO devices(id,mac,ip,data,first_seen,last_seen,online,label,known,category_override) "
            "VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET mac=excluded.mac, ip=excluded.ip, "
            "data=excluded.data, last_seen=excluded.last_seen, online=excluded.online, label=excluded.label, "
            "known=excluded.known, category_override=excluded.category_override",
            (rec["id"], rec.get("mac"), rec.get("ip"), json.dumps(data), rec["first_seen"], rec["last_seen"],
             int(rec.get("online", False)), rec.get("label"), int(rec.get("known", False)), rec.get("category_override")))

    def _event(self, dev_id: str, kind: str, detail: str | None = None) -> None:
        ts = time.time()
        self.db.execute("INSERT INTO device_events(ts,device_id,kind,detail) VALUES(?,?,?,?)", (ts, dev_id, kind, detail))
        if self.bus:
            self.bus("device_event", {"device_id": dev_id, "name": self.display_name(self.devices.get(dev_id, {})),
                                      "kind": kind, "ts": ts, "detail": detail})

    # --- lookups ----------------------------------------------------------
    def by_ip(self, ip: str | None) -> dict | None:
        if not ip:
            return None
        with self._lock:
            best = None
            for d in self.devices.values():
                if d.get("ip") == ip or ip in (d.get("ipv6") or []):
                    if best is None or d.get("last_seen", 0) > best.get("last_seen", 0):
                        best = d
            return best

    def get(self, dev_id: str) -> dict | None:
        return self.devices.get(dev_id)

    @staticmethod
    def display_name(d: dict) -> str:
        if d.get("label"):
            return d["label"]
        names = d.get("names") or {}
        for k in ("user", "dhcp", "mdns", "upnp", "netbios", "dns"):
            n = names.get(k)
            if n:
                return n.split(".")[0] if k in ("dns", "mdns") and not n.replace(".", "").isdigit() else n
        if d.get("is_gateway"):
            return "Router (gateway)"
        v = (d.get("vendor") or {}).get("value")
        if v:
            return f"{v.split(',')[0].split(' ')[0]} device"
        return d.get("ip") or d.get("id", "Unknown")

    # --- merging ----------------------------------------------------------
    def _find_or_create(self, mac: str | None, ip: str | None, now: float) -> tuple[dict, bool]:
        mac = norm_mac(mac)
        dev_id = mac or (f"ip:{ip}" if ip else None)
        if dev_id is None:
            raise ValueError("need mac or ip")
        rec = self.devices.get(dev_id)
        created = False
        if rec is None and mac and ip:
            # Upgrade an IP-only record once we learn the MAC.
            old = self.devices.pop(f"ip:{ip}", None)
            if old:
                self.db.execute("DELETE FROM devices WHERE id=?", (f"ip:{ip}",))
                self.db.execute("UPDATE device_events SET device_id=? WHERE device_id=?", (mac, f"ip:{ip}"))
                old.update(id=mac, mac=mac)
                rec = self.devices[mac] = old
        if rec is None and not mac and ip:
            existing = self.by_ip(ip)
            if existing:
                return existing, False
        if rec is None:
            rec = _new_record(mac, ip)
            rec.update(id=dev_id, first_seen=now, last_seen=now, online=False, label=None, known=False,
                       category_override=None)
            self.devices[dev_id] = rec
            created = True
        return rec, created

    def observe(self, observations: list[dict], ctx: dict) -> dict:
        """Merge one discovery cycle. Each observation: {mac?, ip?, ipv6?, source, names?, services?, ports?, ...}.

        ctx: {'cidr', 'own_ip', 'own_mac', 'gateway', 'iface_type', 'offline_after_s'}
        """
        now = time.time()
        seen: set[str] = set()
        new_ids: list[str] = []
        with self._lock:
            for ob in observations:
                ip, mac = ob.get("ip"), norm_mac(ob.get("mac"))
                if ip and ":" not in ip and ctx.get("cidr") and not in_network(ip, ctx["cidr"]):
                    continue
                if not mac and ip:
                    known = self.by_ip(ip)
                    mac = known.get("mac") if known else None
                if not mac and not ip:
                    continue
                rec, created = self._find_or_create(mac, ip, now)
                if created:
                    new_ids.append(rec["id"])
                if ip and ":" not in ip:
                    rec["ip"] = ip
                for v6 in ob.get("ipv6") or []:
                    if v6 not in rec["ipv6"]:
                        rec["ipv6"] = (rec["ipv6"] + [v6])[-6:]
                for k, v in (ob.get("names") or {}).items():
                    if v:
                        rec["names"][k] = v
                for s in ob.get("services") or []:
                    key = (s.get("type"), s.get("name"), s.get("source"))
                    rec["services"] = [x for x in rec["services"] if (x.get("type"), x.get("name"), x.get("source")) != key] + [s]
                if ob.get("ports") is not None and ob.get("ports_complete"):
                    rec["ports"] = ob["ports"]
                    rec["ports_checked"] = now
                elif ob.get("ports"):
                    have = {(p["port"], p["proto"]) for p in rec["ports"]}
                    rec["ports"] += [p for p in ob["ports"] if (p["port"], p["proto"]) not in have]
                for k in ("router_conn", "wifi_band", "access_point", "router_rx", "router_tx", "router_signal"):
                    if ob.get(k) is not None:
                        rec[k] = ob[k]
                if ob.get("source") and ob["source"] not in rec["sources"]:
                    rec["sources"].append(ob["source"])
                if not ob.get("historic"):
                    rec["last_seen"] = now
                    seen.add(rec["id"])

            for rec in self.devices.values():
                rec["is_self"] = bool(ctx.get("own_mac") and rec.get("mac") == ctx["own_mac"]) or \
                    (not rec.get("mac") and rec.get("ip") == ctx.get("own_ip"))
                rec["is_gateway"] = bool(ctx.get("gateway") and rec.get("ip") == ctx["gateway"])
                if rec["is_self"]:
                    rec["self_iface_type"] = ctx.get("iface_type")
                    seen.add(rec["id"])
                    rec["last_seen"] = now
                if rec.get("mac") and not rec.get("vendor_checked"):
                    v, note = oui.explain(rec["mac"])
                    rec["vendor"] = F.measured(v, "IEEE OUI registry") if v else F.unavailable(note)
                    rec["randomized_mac"] = is_locally_administered(rec["mac"])
                    rec["vendor_checked"] = True
                elif not rec.get("mac"):
                    rec["vendor"] = F.unavailable("MAC address unknown")
                    rec["randomized_mac"] = False
                self._refresh_hostname(rec)
                classify.classify(rec)

            offline_after = ctx.get("offline_after_s", 600)
            for rec in self.devices.values():
                was = rec.get("online", False)
                is_on = rec["id"] in seen or (now - rec.get("last_seen", 0) < offline_after and was)
                rec["online"] = is_on
                if rec["id"] in new_ids:
                    self._event(rec["id"], "new", self.display_name(rec))
                elif is_on and not was:
                    self._event(rec["id"], "joined")
                elif was and not is_on:
                    self._event(rec["id"], "left")
                self._save(rec)
        return {"seen": len(seen), "new": new_ids}

    def _refresh_hostname(self, rec: dict) -> None:
        names = rec.get("names") or {}
        rec["names"] = names
        order = [("dhcp", "router DHCP lease"), ("mdns", "mDNS"), ("upnp", "UPnP friendly name"),
                 ("netbios", "NetBIOS"), ("dns", "reverse DNS (PTR)")]
        for key, src in order:
            if names.get(key):
                rec["hostname"] = F.measured(names[key], src)
                break
        else:
            rec["hostname"] = F.unavailable("The device announced no name (no mDNS, UPnP or reverse-DNS entry). "
                                            "Router integration can supply DHCP hostnames.")

    # --- user edits -------------------------------------------------------
    def update(self, dev_id: str, patch: dict) -> dict | None:
        with self._lock:
            rec = self.devices.get(dev_id)
            if not rec:
                return None
            if "label" in patch:
                rec["label"] = (str(patch["label"]).strip()[:80] or None) if patch["label"] is not None else None
            if "known" in patch:
                rec["known"] = bool(patch["known"])
            if "category" in patch:
                c = patch["category"]
                if c and c not in classify.CATEGORIES:
                    raise ValueError("unknown category")
                rec["category_override"] = c or None
                classify.classify(rec)
            self._save(rec)
            return rec

    def forget(self, dev_id: str) -> bool:
        with self._lock:
            if self.devices.pop(dev_id, None) is None:
                return False
            self.db.execute("DELETE FROM devices WHERE id=?", (dev_id,))
            self.db.execute("DELETE FROM device_events WHERE device_id=?", (dev_id,))
            return True

    def needs_ptr(self, ips: list[str]) -> list[str]:
        """IPs whose reverse-DNS name we have not looked up in the last day."""
        out = []
        with self._lock:
            for ip in ips:
                d = self.by_ip(ip)
                if not d or (not (d.get("names") or {}).get("dns") and time.time() - d.get("ptr_checked", 0) > 86400):
                    out.append(ip)
                    if d:
                        d["ptr_checked"] = time.time()
        return out

    def reset_vendors(self) -> None:
        with self._lock:
            for d in self.devices.values():
                d.pop("vendor_checked", None)

    def snapshot(self) -> list[dict]:
        with self._lock:
            return [dict(d) for d in self.devices.values()]

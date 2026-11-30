"""mDNS / DNS-SD (Bonjour) discovery.

Sends the same standard multicast queries that phones and computers send all
the time; devices answer with their names and the services they offer.
Requires the optional 'zeroconf' package.
"""

from __future__ import annotations

import socket
import time

try:
    from zeroconf import IPVersion, ServiceBrowser, ServiceListener, Zeroconf, ZeroconfServiceTypes
    HAVE_ZEROCONF = True
except Exception:  # pragma: no cover - optional dependency
    HAVE_ZEROCONF = False

COMMON_TYPES = [
    "_airplay._tcp", "_raop._tcp", "_googlecast._tcp", "_spotify-connect._tcp", "_hap._tcp", "_homekit._tcp",
    "_ipp._tcp", "_ipps._tcp", "_printer._tcp", "_pdl-datastream._tcp", "_scanner._tcp", "_uscan._tcp",
    "_smb._tcp", "_afpovertcp._tcp", "_ssh._tcp", "_sftp-ssh._tcp", "_http._tcp", "_https._tcp",
    "_companion-link._tcp", "_device-info._tcp", "_sleep-proxy._udp", "_amzn-wplay._tcp", "_workstation._tcp",
    "_rfb._tcp", "_adisk._tcp", "_matter._tcp", "_matterc._udp", "_meshcop._udp", "_hue._tcp", "_sonos._tcp",
    "_airport._tcp", "_apple-mobdev2._tcp", "_touch-able._tcp", "_androidtvremote2._tcp", "_nvstream._tcp",
    "_daap._tcp", "_esphomelib._tcp", "_home-assistant._tcp", "_mqtt._tcp", "_elg._tcp", "_nanoleafapi._tcp",
    "_shelly._tcp", "_rdlink._tcp", "_remotepairing._tcp", "_apple-pairable._tcp", "_mediaremotetv._tcp",
    "_viziocast._tcp", "_roku._tcp", "_androidtvremote._tcp", "_axis-video._tcp", "_rtsp._tcp", "_nut._tcp",
]


def _decode_props(props: dict) -> dict:
    out = {}
    for k, v in (props or {}).items():
        try:
            key = k.decode("utf-8", "replace") if isinstance(k, bytes) else str(k)
            val = v.decode("utf-8", "replace") if isinstance(v, bytes) else (v if v is None else str(v))
        except Exception:
            continue
        # Never keep anything that looks like a secret/pairing value.
        if key.lower() in ("pk", "pi", "psi", "gid", "igl", "gcgl", "bs", "rsf", "sh", "ci", "c#", "s#", "ff", "sf",
                           "id", "deviceid", "rpba", "rpad", "rpfl", "rphn", "rpmrtid", "rpvr"):
            continue
        out[key] = val
    return out


def browse(seconds: float = 5.0) -> list[dict]:
    """Returns [{'ip', 'ipv6', 'hostname', 'name', 'type', 'port', 'props'}]."""
    if not HAVE_ZEROCONF:
        return []
    results: list[dict] = []
    try:
        zc = Zeroconf(ip_version=IPVersion.All)
    except OSError:
        try:
            zc = Zeroconf(ip_version=IPVersion.V4Only)
        except OSError:
            return []
    try:
        try:
            found = set(ZeroconfServiceTypes.find(zc=zc, timeout=min(2.0, seconds / 2)))
        except Exception:
            found = set()
        types = sorted(found | {t + ".local." for t in COMMON_TYPES})
        names: dict[str, str] = {}

        class L(ServiceListener):
            def add_service(self, zc, type_, name):
                names[name] = type_

            def update_service(self, zc, type_, name):
                names[name] = type_

            def remove_service(self, zc, type_, name):
                pass

        browsers = [ServiceBrowser(zc, t, L()) for t in types]
        time.sleep(seconds)
        for b in browsers:
            try:
                b.cancel()
            except Exception:
                pass
        for name, type_ in list(names.items()):
            try:
                info = zc.get_service_info(type_, name, timeout=1500)
            except Exception:
                info = None
            if not info:
                continue
            v4, v6 = [], []
            for raw in info.addresses_by_version(IPVersion.All):
                try:
                    (v4 if len(raw) == 4 else v6).append(
                        socket.inet_ntop(socket.AF_INET if len(raw) == 4 else socket.AF_INET6, raw))
                except (OSError, ValueError):
                    continue
            inst = name[: -len(type_) - 1] if name.endswith(type_) else name
            results.append({
                "ip": v4[0] if v4 else None, "ipv6": v6, "hostname": (info.server or "").rstrip(".") or None,
                "name": inst, "type": type_.replace(".local.", ""), "port": info.port,
                "props": _decode_props(info.properties),
            })
    finally:
        try:
            zc.close()
        except Exception:
            pass
    return results

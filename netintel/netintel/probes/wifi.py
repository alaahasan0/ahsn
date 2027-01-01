"""Wi-Fi link details and the nearby-network list. Read-only; uses OS tools.

Linux: iw / nmcli. macOS: system_profiler, ipconfig getsummary. Windows: netsh wlan.
Nearby networks come from the OS's cached scan results; we never trigger
deauthentication or anything else that could disturb the radio.
"""

from __future__ import annotations

import json
import re

from .. import facts as F
from ..util import IS_LINUX, IS_MAC, IS_WIN, norm_mac, run

FIELDS = ("ssid", "bssid", "band", "channel", "channel_width", "rssi_dbm", "noise_dbm", "snr_db",
          "signal_pct", "phy_mode", "generation", "tx_rate_mbps", "rx_rate_mbps", "security")


def band_for_freq(mhz: float | None) -> str | None:
    if not mhz:
        return None
    if 2400 <= mhz < 2500:
        return "2.4 GHz"
    if 5925 <= mhz <= 7125:
        return "6 GHz"
    if 4900 <= mhz < 5925:
        return "5 GHz"
    return None


def channel_for_freq(mhz: float | None) -> int | None:
    if not mhz:
        return None
    mhz = int(mhz)
    if mhz == 2484:
        return 14
    if 2412 <= mhz <= 2472:
        return (mhz - 2407) // 5
    if 5925 <= mhz <= 7125:
        return (mhz - 5950) // 5
    if 4900 <= mhz < 5925:
        return (mhz - 5000) // 5
    return None


def band_for_channel(ch: int | None, hint: str = "") -> str | None:
    if "6GHz" in hint.replace(" ", "") or "6 GHz" in hint:
        return "6 GHz"
    if ch is None:
        return None
    if 1 <= ch <= 14:
        return "2.4 GHz"
    if 32 <= ch <= 177:
        return "5 GHz"
    return None


def generation(phy: str | None, band: str | None) -> str | None:
    """Map 802.11 mode to the Wi-Fi Alliance generation name."""
    if not phy:
        return None
    p = phy.lower().replace("802.11", "").strip()
    if "be" in p or "eht" in p:
        return "Wi-Fi 7"
    if "ax" in p or "he" in p:
        return "Wi-Fi 6E" if band == "6 GHz" else "Wi-Fi 6"
    if "ac" in p or "vht" in p:
        return "Wi-Fi 5"
    if p in ("n", "ht") or p.endswith("/n") or "ht" in p:
        return "Wi-Fi 4"
    if p in ("g", "a", "b") or p.endswith(("g", "a", "b")):
        return "Legacy (802.11" + p[-1] + ")"
    return None


def signal_pct(rssi: float | None) -> int | None:
    """Rough mapping used by most OSes: -100 dBm → 0 %, -50 dBm → 100 %."""
    if rssi is None:
        return None
    return int(max(0, min(100, 2 * (rssi + 100))))


def _empty(note: str) -> dict:
    return {k: F.unavailable(note) for k in FIELDS}


# --- Linux ----------------------------------------------------------------

def _linux(iface: str) -> dict:
    d: dict = {}
    src = None
    link = run(["iw", "dev", iface, "link"])
    if link and "Not connected" not in link:
        src = "iw"
        m = re.search(r"Connected to ([0-9a-f:]{17})", link)
        d["bssid"] = norm_mac(m.group(1)) if m else None
        m = re.search(r"SSID:\s*(.+)", link)
        d["ssid"] = m.group(1).strip() if m else None
        m = re.search(r"freq:\s*([\d.]+)", link)
        freq = float(m.group(1)) if m else None
        d["freq"] = freq
        m = re.search(r"signal:\s*(-?\d+)", link)
        d["rssi_dbm"] = int(m.group(1)) if m else None
        m = re.search(r"tx bitrate:\s*([\d.]+) MBit/s(.*)", link)
        if m:
            d["tx_rate_mbps"] = float(m.group(1))
            mode = m.group(2)
            d["phy_mode"] = ("802.11be" if "EHT" in mode else "802.11ax" if "HE-" in mode else
                             "802.11ac" if "VHT" in mode else "802.11n" if "MCS" in mode else None)
            w = re.search(r"(\d+)MHz", mode)
            if w:
                d["channel_width"] = f"{w.group(1)} MHz"
        m = re.search(r"rx bitrate:\s*([\d.]+) MBit/s", link)
        if m:
            d["rx_rate_mbps"] = float(m.group(1))
        info = run(["iw", "dev", iface, "info"])
        if info:
            m = re.search(r"channel (\d+) \((\d+) MHz\), width: (\d+) MHz", info)
            if m:
                d["channel"] = int(m.group(1))
                d.setdefault("channel_width", f"{m.group(3)} MHz")
        survey = run(["iw", "dev", iface, "survey", "dump"])
        if survey and freq:
            for block in survey.split("Survey data from"):
                if f"frequency:\t\t\t{int(freq)} MHz [in use]" in block or (f"{int(freq)} MHz [in use]" in block):
                    m = re.search(r"noise:\s*(-?\d+)", block)
                    if m:
                        d["noise_dbm"] = int(m.group(1))
    nm = run(["nmcli", "-t", "-f", "ACTIVE,SSID,BSSID,FREQ,CHAN,RATE,SIGNAL,SECURITY", "dev", "wifi", "list",
              "ifname", iface, "--rescan", "no"])
    if nm:
        for line in nm.splitlines():
            parts = re.split(r"(?<!\\):", line)
            if len(parts) >= 8 and parts[0] == "yes":
                src = src or "nmcli"
                d.setdefault("ssid", parts[1].replace("\\:", ":"))
                d.setdefault("bssid", norm_mac(parts[2].replace("\\:", ":")))
                f = re.search(r"\d+", parts[3])
                if f and not d.get("freq"):
                    d["freq"] = float(f.group(0))
                if parts[4].isdigit():
                    d.setdefault("channel", int(parts[4]))
                if parts[6].isdigit():
                    d["signal_pct_nm"] = int(parts[6])
                d["security"] = parts[7] or "Open"
    if not src:
        return {}
    d["_source"] = src
    return d


def _linux_scan(iface: str | None) -> list[dict]:
    args = ["nmcli", "-t", "-f", "SSID,BSSID,FREQ,CHAN,SIGNAL,SECURITY", "dev", "wifi", "list", "--rescan", "no"]
    out = run(args + (["ifname", iface] if iface else []))
    nets = []
    if out:
        for line in out.splitlines():
            p = [x.replace("\\:", ":") for x in re.split(r"(?<!\\):", line)]
            if len(p) >= 6:
                f = re.search(r"\d+", p[2])
                freq = float(f.group(0)) if f else None
                nets.append({"ssid": p[0] or None, "bssid": norm_mac(p[1]), "channel": int(p[3]) if p[3].isdigit() else None,
                             "band": band_for_freq(freq), "signal_pct": int(p[4]) if p[4].isdigit() else None,
                             "security": p[5] or "Open", "source": "nmcli (cached scan)"})
    return nets


# --- macOS ----------------------------------------------------------------

def _mac_security(raw: str | None) -> str | None:
    if not raw:
        return None
    s = raw.replace("spairport_security_mode_", "").replace("pairport_security_mode_", "")
    return {"none": "Open", "wep": "WEP", "wpa_personal": "WPA Personal", "wpa2_personal": "WPA2 Personal",
            "wpa3_personal": "WPA3 Personal", "wpa2_wpa3_personal": "WPA2/WPA3 Personal",
            "wpa_personal_mixed": "WPA/WPA2 Personal", "wpa2_enterprise": "WPA2 Enterprise",
            "wpa3_enterprise": "WPA3 Enterprise", "owe": "Enhanced Open (OWE)"}.get(s, s.replace("_", " ").upper())


def _mac(iface: str) -> tuple[dict, list[dict]]:
    d: dict = {}
    nets: list[dict] = []
    out = run(["system_profiler", "SPAirPortDataType", "-json"], timeout=20)
    if out:
        try:
            data = json.loads(out)
            for top in data.get("SPAirPortDataType", []):
                for itf in top.get("spairport_airport_interfaces", []):
                    if itf.get("_name") != iface:
                        continue
                    cur = itf.get("spairport_current_network_information") or {}
                    if cur:
                        d["_source"] = "system_profiler"
                        name = cur.get("_name")
                        d["ssid"] = None if not name or "redacted" in name.lower() else name
                        if d["ssid"] is None and name:
                            d["_ssid_note"] = "macOS hides the SSID unless Location Services is allowed for the terminal app running NetIntel."
                        ch = str(cur.get("spairport_network_channel", ""))
                        m = re.match(r"(\d+)", ch)
                        d["channel"] = int(m.group(1)) if m else None
                        w = re.search(r"(\d+)\s*MHz", ch)
                        d["channel_width"] = f"{w.group(1)} MHz" if w else None
                        d["band"] = band_for_channel(d["channel"], ch)
                        if "2GHz" in ch.replace(" ", "") or "2.4" in ch:
                            d["band"] = "2.4 GHz"
                        elif "5GHz" in ch.replace(" ", ""):
                            d["band"] = "5 GHz"
                        d["phy_mode"] = cur.get("spairport_network_phymode")
                        d["tx_rate_mbps"] = cur.get("spairport_network_rate")
                        d["security"] = _mac_security(cur.get("spairport_security_mode"))
                        sn = cur.get("spairport_signal_noise", "")
                        nums = re.findall(r"-?\d+", sn)
                        if len(nums) >= 2:
                            d["rssi_dbm"], d["noise_dbm"] = int(nums[0]), int(nums[1])
                    for n in itf.get("spairport_airport_other_local_wireless_networks", []) or []:
                        ch = str(n.get("spairport_network_channel", ""))
                        m = re.match(r"(\d+)", ch)
                        chn = int(m.group(1)) if m else None
                        sn = re.findall(r"-?\d+", n.get("spairport_signal_noise", ""))
                        nm = n.get("_name")
                        nets.append({"ssid": None if not nm or "redacted" in nm.lower() else nm, "bssid": None,
                                     "channel": chn, "band": band_for_channel(chn, ch),
                                     "rssi_dbm": int(sn[0]) if sn else None,
                                     "security": _mac_security(n.get("spairport_security_mode")),
                                     "source": "system_profiler (cached scan)"})
        except (ValueError, TypeError):
            pass
    summ = run(["ipconfig", "getsummary", iface])
    if summ:
        m = re.search(r"^\s*SSID\s*:\s*(.+)$", summ, re.M)
        if m and "redacted" not in m.group(1).lower() and not d.get("ssid"):
            d["ssid"] = m.group(1).strip()
            d.pop("_ssid_note", None)
        m = re.search(r"^\s*BSSID\s*:\s*(\S+)", summ, re.M)
        if m and norm_mac(m.group(1)):
            d["bssid"] = norm_mac(m.group(1))
        d.setdefault("_source", "ipconfig getsummary")
    return d, nets


# --- Windows --------------------------------------------------------------

def _win_val(block: str, key: str) -> str | None:
    m = re.search(rf"^\s*{key}\s*:\s*(.+?)\s*$", block, re.M)
    return m.group(1) if m else None


def _win(iface: str | None) -> dict:
    out = run(["netsh", "wlan", "show", "interfaces"])
    if not out:
        return {}
    blocks = re.split(r"\n(?=\s*Name\s*:)", out)
    blk = next((b for b in blocks if iface and re.search(rf"Name\s*:\s*{re.escape(iface)}\s*$", b, re.M)), None)
    blk = blk or next((b for b in blocks if "connected" in (_win_val(b, "State") or "").lower()), None)
    if not blk or "disconnected" in (_win_val(blk, "State") or "").lower():
        return {}
    d: dict = {"_source": "netsh wlan"}
    d["ssid"] = _win_val(blk, "SSID")
    d["bssid"] = norm_mac(_win_val(blk, "(?:AP )?BSSID"))
    d["phy_mode"] = _win_val(blk, "Radio type")
    auth = _win_val(blk, "Authentication")
    cipher = _win_val(blk, "Cipher")
    d["security"] = f"{auth} ({cipher})" if auth and cipher else auth
    ch = _win_val(blk, "Channel")
    d["channel"] = int(ch) if ch and ch.isdigit() else None
    band = _win_val(blk, "Band")
    d["band"] = band.replace("GHz", " GHz").replace("  ", " ") if band else band_for_channel(d["channel"])
    for key, field in (("Receive rate \\(Mbps\\)", "rx_rate_mbps"), ("Transmit rate \\(Mbps\\)", "tx_rate_mbps")):
        v = _win_val(blk, key)
        try:
            d[field] = float(v) if v else None
        except ValueError:
            pass
    sig = _win_val(blk, "Signal")
    if sig and sig.rstrip("%").isdigit():
        d["signal_pct_nm"] = int(sig.rstrip("%"))
    rssi = _win_val(blk, "Rssi")
    if rssi and rssi.lstrip("-").isdigit():
        d["rssi_dbm"] = int(rssi)
    return d


def _win_scan() -> list[dict]:
    out = run(["netsh", "wlan", "show", "networks", "mode=bssid"])
    nets: list[dict] = []
    if not out:
        return nets
    for blk in re.split(r"\n(?=SSID \d+ :)", out):
        m = re.match(r"SSID \d+ :\s*(.*)", blk.strip())
        if not m:
            continue
        ssid = m.group(1).strip() or None
        auth = _win_val(blk, "Authentication")
        for b in re.split(r"\n(?=\s*BSSID \d+)", blk)[1:]:
            bm = re.search(r"BSSID \d+\s*:\s*(\S+)", b)
            sig = _win_val(b, "Signal")
            ch = _win_val(b, "Channel")
            nets.append({"ssid": ssid, "bssid": norm_mac(bm.group(1)) if bm else None,
                         "channel": int(ch) if ch and ch.isdigit() else None,
                         "band": (_win_val(b, "Band") or "").replace("GHz", " GHz").strip() or band_for_channel(int(ch) if ch and ch.isdigit() else None),
                         "signal_pct": int(sig.rstrip("%")) if sig and sig.rstrip("%").isdigit() else None,
                         "security": auth, "source": "netsh (cached scan)"})
    return nets


# --- public API -----------------------------------------------------------

def collect(iface: str | None, iface_type: str | None) -> tuple[dict, list[dict]]:
    """Returns (wifi facts, nearby networks)."""
    if iface_type and iface_type != "wifi":
        return _empty(f"The active interface is {iface_type}, not Wi-Fi."), []
    nets: list[dict] = []
    raw: dict = {}
    if IS_LINUX and iface:
        raw = _linux(iface)
        nets = _linux_scan(iface)
        if not raw:
            missing = "Install 'iw' or NetworkManager (nmcli) to read Wi-Fi details." if not (run(["iw", "--version"]) or run(["nmcli", "--version"])) else "Not connected to Wi-Fi."
            return _empty(missing), nets
    elif IS_MAC and iface:
        raw, nets = _mac(iface)
    elif IS_WIN:
        raw = _win(iface)
        nets = _win_scan()
    if not raw:
        return _empty("Wi-Fi details could not be read on this system."), nets

    src = raw.pop("_source", "os")
    freq = raw.pop("freq", None)
    if not raw.get("band"):
        raw["band"] = band_for_freq(freq) or band_for_channel(raw.get("channel"))
    if not raw.get("channel"):
        raw["channel"] = channel_for_freq(freq)
    rssi = raw.get("rssi_dbm")
    noise = raw.get("noise_dbm")
    pct_nm = raw.pop("signal_pct_nm", None)
    out: dict = {}
    for k in ("ssid", "bssid", "band", "channel", "channel_width", "rssi_dbm", "noise_dbm", "phy_mode",
              "tx_rate_mbps", "rx_rate_mbps", "security"):
        v = raw.get(k)
        if v is None or v == "":
            why = {"ssid": raw.get("_ssid_note") or "SSID not reported by the OS",
                   "bssid": "BSSID not reported (macOS requires Location Services permission)" if IS_MAC else "BSSID not reported",
                   "noise_dbm": "This driver does not report the noise floor",
                   "rx_rate_mbps": "Receive rate not reported by this OS/driver",
                   "channel_width": "Channel width not reported"}.get(k, f"{k} not reported by {src}")
            out[k] = F.unavailable(why, src)
        else:
            out[k] = F.measured(v, src)
    out["snr_db"] = (F.measured(rssi - noise, "computed: RSSI − noise") if rssi is not None and noise is not None
                     else F.unavailable("Needs both RSSI and noise floor"))
    if pct_nm is not None:
        out["signal_pct"] = F.measured(pct_nm, src)
    elif rssi is not None:
        out["signal_pct"] = F.inferred(signal_pct(rssi), "mapped from RSSI (-100 dBm = 0 %, -50 dBm = 100 %)")
    else:
        out["signal_pct"] = F.unavailable("Signal strength not reported")
    gen = generation(raw.get("phy_mode"), raw.get("band"))
    out["generation"] = (F.inferred(gen, f"from PHY mode {raw.get('phy_mode')} and band") if gen
                         else F.unavailable("PHY mode not reported"))
    return out, nets

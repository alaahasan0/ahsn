"""Unit tests for parsers, classification, security rules and diagnosis. Standard library only:

    python -m unittest discover -s tests -v
"""

import os
import struct
import sys
import tempfile
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ.setdefault("NETINTEL_HOME", tempfile.mkdtemp(prefix="netintel-test-"))

from netintel import diagnosis, dnsmini, security  # noqa: E402
from netintel import facts as F  # noqa: E402
from netintel.db import DB  # noqa: E402
from netintel.discovery import classify, inventory, neighbors, oui  # noqa: E402
from netintel.probes import wifi  # noqa: E402
from netintel.settings import Settings  # noqa: E402


class TestDNS(unittest.TestCase):
    def test_query_roundtrip(self):
        q = dnsmini.build_query("www.Example.com", "AAAA", txid=0x1234)
        txid, name, qtype = dnsmini.parse_question(q)
        self.assertEqual((txid, name, qtype), (0x1234, "www.example.com", "AAAA"))

    def test_parse_response_with_compression(self):
        q = dnsmini.build_query("o-o.myaddr.l.google.com", "TXT", txid=7)
        header = struct.pack("!HHHHHH", 7, 0x8180, 1, 2, 0, 0)
        txt = b"\x0b" + b"203.0.113.9"
        ans_txt = b"\xc0\x0c" + struct.pack("!HHIH", 16, 1, 60, len(txt)) + txt
        ans_a = b"\xc0\x0c" + struct.pack("!HHIH", 1, 1, 60, 4) + bytes([192, 0, 2, 7])
        resp = dnsmini.parse_response(header + q[12:] + ans_txt + ans_a)
        self.assertEqual(resp["rcode"], "NOERROR")
        self.assertEqual(resp["answers"][0]["value"], "203.0.113.9")
        self.assertEqual(resp["answers"][1]["value"], "192.0.2.7")
        self.assertEqual(resp["answers"][1]["name"], "o-o.myaddr.l.google.com")


class TestWifiHelpers(unittest.TestCase):
    def test_bands_and_channels(self):
        self.assertEqual(wifi.band_for_freq(2437), "2.4 GHz")
        self.assertEqual(wifi.band_for_freq(5180), "5 GHz")
        self.assertEqual(wifi.band_for_freq(6115), "6 GHz")
        self.assertEqual(wifi.channel_for_freq(2437), 6)
        self.assertEqual(wifi.channel_for_freq(5180), 36)
        self.assertEqual(wifi.channel_for_freq(6115), 33)

    def test_generation(self):
        self.assertEqual(wifi.generation("802.11ax", "5 GHz"), "Wi-Fi 6")
        self.assertEqual(wifi.generation("802.11ax", "6 GHz"), "Wi-Fi 6E")
        self.assertEqual(wifi.generation("802.11ac", "5 GHz"), "Wi-Fi 5")
        self.assertEqual(wifi.generation("802.11be", "6 GHz"), "Wi-Fi 7")
        self.assertEqual(wifi.generation("802.11n", "2.4 GHz"), "Wi-Fi 4")

    def test_linux_iw(self):
        link = """Connected to aa:bb:cc:11:22:33 (on wlan0)
\tSSID: HomeNet
\tfreq: 5180.0
\tsignal: -58 dBm
\ttx bitrate: 1200.9 MBit/s 80MHz HE-MCS 11 HE-NSS 2 HE-GI 0
\trx bitrate: 960.7 MBit/s 80MHz HE-MCS 9 HE-NSS 2
"""
        info = "Interface wlan0\n\tchannel 36 (5180 MHz), width: 80 MHz, center1: 5210 MHz\n"

        def fake_run(args, **kw):
            if args[:2] == ["iw", "dev"] and args[-1] == "link":
                return link
            if args[:2] == ["iw", "dev"] and args[-1] == "info":
                return info
            return None
        with mock.patch.object(wifi, "run", fake_run), mock.patch.object(wifi, "IS_LINUX", True), \
                mock.patch.object(wifi, "IS_MAC", False), mock.patch.object(wifi, "IS_WIN", False):
            facts, _ = wifi.collect("wlan0", "wifi")
        self.assertEqual(facts["ssid"]["value"], "HomeNet")
        self.assertEqual(facts["bssid"]["value"], "aa:bb:cc:11:22:33")
        self.assertEqual(facts["band"]["value"], "5 GHz")
        self.assertEqual(facts["channel"]["value"], 36)
        self.assertEqual(facts["rssi_dbm"]["value"], -58)
        self.assertEqual(facts["tx_rate_mbps"]["value"], 1200.9)
        self.assertEqual(facts["generation"]["value"], "Wi-Fi 6")
        self.assertEqual(facts["generation"]["status"], F.INFERRED)
        self.assertEqual(facts["noise_dbm"]["status"], F.UNAVAILABLE)

    def test_windows_netsh(self):
        out = """
There is 1 interface on the system:

    Name                   : Wi-Fi
    Description            : Intel(R) Wi-Fi 6 AX201 160MHz
    State                  : connected
    SSID                   : HomeNet
    AP BSSID               : aa:bb:cc:11:22:33
    Band                   : 5 GHz
    Radio type             : 802.11ax
    Authentication         : WPA2-Personal
    Cipher                 : CCMP
    Channel                : 44
    Receive rate (Mbps)    : 1201
    Transmit rate (Mbps)   : 1201
    Signal                 : 86%
    Rssi                   : -54
"""
        with mock.patch.object(wifi, "run", lambda args, **kw: out if "interfaces" in args else None), \
                mock.patch.object(wifi, "IS_LINUX", False), mock.patch.object(wifi, "IS_MAC", False), \
                mock.patch.object(wifi, "IS_WIN", True):
            facts, _ = wifi.collect("Wi-Fi", "wifi")
        self.assertEqual(facts["ssid"]["value"], "HomeNet")
        self.assertEqual(facts["security"]["value"], "WPA2-Personal (CCMP)")
        self.assertEqual(facts["signal_pct"]["value"], 86)
        self.assertEqual(facts["rssi_dbm"]["value"], -54)
        self.assertEqual(facts["band"]["value"], "5 GHz")

    def test_macos_system_profiler_redacted_ssid(self):
        import json
        data = {"SPAirPortDataType": [{"spairport_airport_interfaces": [{
            "_name": "en0",
            "spairport_current_network_information": {
                "_name": "<redacted>", "spairport_network_channel": "149 (5GHz, 80MHz)",
                "spairport_network_phymode": "802.11ax", "spairport_network_rate": 864,
                "spairport_security_mode": "spairport_security_mode_wpa3_personal",
                "spairport_signal_noise": "-61 dBm / -94 dBm"},
            "spairport_airport_other_local_wireless_networks": [
                {"_name": "Neighbour", "spairport_network_channel": "6 (2GHz, 20MHz)",
                 "spairport_security_mode": "spairport_security_mode_none", "spairport_signal_noise": "-80 dBm / -95 dBm"}]}]}]}

        def fake_run(args, **kw):
            return json.dumps(data) if args[0] == "system_profiler" else None
        with mock.patch.object(wifi, "run", fake_run), mock.patch.object(wifi, "IS_LINUX", False), \
                mock.patch.object(wifi, "IS_MAC", True), mock.patch.object(wifi, "IS_WIN", False):
            facts, nets = wifi.collect("en0", "wifi")
        self.assertEqual(facts["ssid"]["status"], F.UNAVAILABLE)
        self.assertIn("Location Services", facts["ssid"]["note"])
        self.assertEqual(facts["channel"]["value"], 149)
        self.assertEqual(facts["snr_db"]["value"], 33)
        self.assertEqual(facts["security"]["value"], "WPA3 Personal")
        self.assertEqual(nets[0]["security"], "Open")


class TestNeighbors(unittest.TestCase):
    def _arp(self, linux=False, mac=False, win=False, out=""):
        with mock.patch.object(neighbors, "IS_LINUX", linux), mock.patch.object(neighbors, "IS_MAC", mac), \
                mock.patch.object(neighbors, "IS_WIN", win), mock.patch.object(neighbors, "run", lambda a, **k: out if a[0] in ("ip", "arp") else ""):
            return neighbors.arp_table()[0]

    def test_linux(self):
        out = ("192.168.1.1 dev wlan0 lladdr 3c:84:6a:00:00:01 REACHABLE\n"
               "192.168.1.9 dev wlan0  FAILED\n"
               "192.168.1.255 dev wlan0 lladdr ff:ff:ff:ff:ff:ff PERMANENT\n"
               "fe80::1 dev wlan0 lladdr 3c:84:6a:00:00:01 router STALE\n")
        e = self._arp(linux=True, out=out)
        self.assertEqual([(x["ip"], x["v6"]) for x in e], [("192.168.1.1", False), ("fe80::1", True)])

    def test_macos(self):
        out = ("? (192.168.1.1) at 3c:84:6a:0:0:1 on en0 ifscope [ethernet]\n"
               "? (192.168.1.20) at (incomplete) on en0 ifscope [ethernet]\n"
               "? (224.0.0.251) at 1:0:5e:0:0:fb on en0 ifscope permanent [ethernet]\n")
        e = self._arp(mac=True, out=out)
        self.assertEqual([(x["ip"], x["mac"]) for x in e], [("192.168.1.1", "3c:84:6a:00:00:01")])

    def test_windows(self):
        out = ("Interface: 192.168.1.5 --- 0x7\n  Internet Address      Physical Address      Type\n"
               "  192.168.1.1           3c-84-6a-00-00-01     dynamic\n  192.168.1.255         ff-ff-ff-ff-ff-ff     static\n")
        e = self._arp(win=True, out=out)
        self.assertEqual([x["ip"] for x in e], ["192.168.1.1"])


class TestOUIAndClassify(unittest.TestCase):
    def test_lookup(self):
        self.assertIn("Apple", oui.lookup("00:03:93:12:34:56") or "")
        vendor, note = oui.explain("da:a1:19:00:00:01")
        self.assertIsNone(vendor)
        self.assertIn("Randomised", note)

    def _dev(self, **kw):
        d = {"id": "x", "names": {}, "services": [], "ports": [], "vendor": F.unavailable("n/a")}
        d.update(kw)
        return classify.classify(d)

    def test_iphone(self):
        d = self._dev(vendor=F.measured("Apple, Inc.", "oui"), names={"mdns": "Alaas-iPhone"},
                      ports=[{"port": 62078, "proto": "tcp"}])
        self.assertEqual(F.val(d["category"]), "phone")
        self.assertEqual(F.val(d["os"]), "iOS")
        self.assertEqual(d["os"]["status"], F.INFERRED)
        self.assertGreaterEqual(d["classification"]["confidence"], 0.6)
        self.assertEqual(F.val(d["connection_type"]), "Wi-Fi")

    def test_apple_model_identifier(self):
        d = self._dev(services=[{"type": "_device-info._tcp", "source": "mdns", "detail": {"model": "MacBookPro18,3"}}])
        self.assertEqual(F.val(d["category"]), "laptop")
        self.assertEqual(F.val(d["os"]), "macOS")
        self.assertEqual(F.val(d["model"]), "MacBookPro18,3")

    def test_printer(self):
        d = self._dev(services=[{"type": "_ipp._tcp", "source": "mdns", "detail": {"ty": "Brother HL-L2350DW"}}],
                      ports=[{"port": 9100, "proto": "tcp"}, {"port": 631, "proto": "tcp"}])
        self.assertEqual(F.val(d["category"]), "printer")

    def test_unknown_explains_why(self):
        d = self._dev(mac="da:a1:19:00:00:01", randomized_mac=True)
        self.assertEqual(F.val(d["category"]), "unknown")
        reason = d["classification"]["uncertain_reason"]
        self.assertIn("randomised", reason)
        self.assertIn("announce", reason)
        self.assertEqual(d["os"]["status"], F.UNAVAILABLE)
        self.assertEqual(d["connection_type"]["status"], F.UNAVAILABLE)

    def test_user_override(self):
        d = self._dev(category_override="tv")
        self.assertEqual(d["category"]["source"], "user")
        self.assertEqual(d["classification"]["confidence"], 1.0)


class TestInventory(unittest.TestCase):
    def test_merge_events_and_upgrade(self):
        db = DB(os.path.join(tempfile.mkdtemp(), "t.db"))
        inv = inventory.Inventory(db)
        ctx = {"cidr": "192.168.1.0/24", "own_ip": "192.168.1.5", "own_mac": "aa:aa:aa:aa:aa:05",
               "gateway": "192.168.1.1", "iface_type": "wifi", "offline_after_s": 0}
        inv.observe([{"ip": "192.168.1.40", "source": "mdns", "names": {"mdns": "Living-Room"},
                      "services": [{"type": "_googlecast._tcp", "name": "TV", "source": "mdns", "detail": {}}]},
                     {"ip": "10.9.9.9", "mac": "aa:aa:aa:aa:aa:99", "source": "arp"}], ctx)
        self.assertIn("ip:192.168.1.40", inv.devices)
        self.assertNotIn("aa:aa:aa:aa:aa:99", inv.devices, "addresses outside the subnet are ignored")
        inv.observe([{"ip": "192.168.1.40", "mac": "00:03:93:00:00:40", "source": "arp"}], ctx)
        self.assertNotIn("ip:192.168.1.40", inv.devices)
        d = inv.devices["00:03:93:00:00:40"]
        self.assertEqual(d["names"]["mdns"], "Living-Room")
        self.assertIn("Apple", F.val(d["vendor"]))
        inv.observe([], ctx)  # not seen, offline_after_s=0 → left
        kinds = [r["kind"] for r in db.all("SELECT kind FROM device_events WHERE device_id=? ORDER BY id", ("00:03:93:00:00:40",))]
        self.assertEqual(kinds, ["new", "left"])


def _net(**wifi_kw):
    w = {k: F.unavailable("n/a") for k in wifi.FIELDS}
    w.update({k: F.measured(v, "test") for k, v in wifi_kw.items()})
    return {"interface": {"type": F.measured("wifi", "t"), "link_speed_mbps": F.unavailable("x")}, "wifi": w,
            "dns_servers": F.measured(["192.168.1.1"], "t"), "gateway": F.measured("192.168.1.1", "t"), "nat": {}}


class TestSecurity(unittest.TestCase):
    def _devs(self):
        cam = {"id": "cam", "_name": "Camera", "ip": "192.168.1.30", "mac": "aa", "known": True, "first_seen": 0,
               "category": F.inferred("camera", "t"), "ports_checked": time.time(),
               "ports": [{"port": 23, "proto": "tcp", "banner": None}, {"port": 80, "proto": "tcp", "banner": "uc-httpd"}],
               "classification": {"confidence": 0.9}}
        stranger = {"id": "new", "_name": "Unknown", "ip": "192.168.1.66", "mac": "da:00:00:00:00:01", "known": False,
                    "first_seen": time.time() - 60, "online": True, "randomized_mac": True, "ports": [],
                    "classification": {"confidence": 0.1, "uncertain_reason": "Low confidence."}}
        return [cam, stranger]

    def test_findings(self):
        net = _net(ssid="HomeNet", security="WEP", bssid="aa:bb:cc:00:00:01")
        net["dns_servers"] = F.measured(["64.6.64.6"], "t")
        res = security.assess({
            "devices": self._devs(), "net": net,
            "wifi_scan": [{"ssid": "HomeNet", "bssid": "02:11:22:33:44:55", "security": "Open", "channel": 6}],
            "router": {"checked": time.time(), "upnp": {"available": True, "device": {"friendly_name": "Router"},
                                                        "port_mappings": [{"external_port": "3389", "protocol": "TCP", "internal_client": "192.168.1.30",
                                                                           "internal_port": "3389", "enabled": True}]},
                       "detected": {}},
            "router_data": None, "unusual": [], "resolver_egress": {}, "settings": {}})
        sev = {f["title"]: f["severity"] for f in res["findings"]}
        self.assertEqual(sev["Telnet is open on Camera"], "high")
        self.assertEqual(sev["Your Wi-Fi uses WEP"], "critical")
        self.assertEqual(sev["Open network using your name 'HomeNet' nearby"], "high")
        self.assertEqual(sev["Port 3389/TCP is open to the internet via UPnP"], "high")
        self.assertEqual(sev["New device joined: Unknown"], "medium")
        self.assertEqual(sev["Unrecognised DNS server configured"], "medium")
        self.assertIn("Camera offers only an unencrypted web interface", sev)
        cam = next(d for d in res["devices"] if d["id"] == "cam")
        self.assertLess(cam["score"], 60)
        self.assertLess(res["score"], 40)
        for f in res["findings"]:
            self.assertTrue(f["evidence"] and f["explanation"] and f["recommendation"])

    def test_nothing_to_report_marks_checks_unavailable(self):
        res = security.assess({"devices": [], "net": _net(), "wifi_scan": [], "router": {}, "router_data": None,
                               "unusual": [], "resolver_egress": {}, "settings": {}})
        self.assertEqual(res["score"], 100)
        status = {c["id"]: c["status"] for c in res["checks"]}
        self.assertEqual(status["ports"], "unavailable")
        self.assertEqual(status["firmware"], "unavailable")


class TestDiagnosis(unittest.TestCase):
    def test_weak_wifi(self):
        d = diagnosis.diagnose(_net(rssi_dbm=-80, tx_rate_mbps=58.0, band="2.4 GHz"),
                               {"latency_gateway_ms": 30, "latency_internet_ms": 45, "loss_pct": 0, "internet_up": True, "dns_ms": 20},
                               {"download_mbps": 45, "idle_latency_ms": 20, "loaded_latency_down_ms": 40}, {"plan_download_mbps": 500})
        self.assertEqual(d["likely_cause"], "wifi")
        self.assertTrue(any("weak" in r for r in d["reasons"]))

    def test_isp(self):
        d = diagnosis.diagnose(_net(rssi_dbm=-48, tx_rate_mbps=1200.0, band="5 GHz"),
                               {"latency_gateway_ms": 2, "latency_internet_ms": 18, "loss_pct": 0, "internet_up": True, "dns_ms": 15},
                               {"download_mbps": 120, "idle_latency_ms": 15, "loaded_latency_down_ms": 260}, {"plan_download_mbps": 500})
        self.assertEqual(d["likely_cause"], "isp")
        self.assertTrue(any("bufferbloat" in r for r in d["reasons"]))


class TestSettings(unittest.TestCase):
    def test_validation(self):
        s = Settings(DB(os.path.join(tempfile.mkdtemp(), "s.db")))
        self.assertFalse(s.get("consent_active_scan"))
        s.update({"plan_download_mbps": "300", "consent_active_scan": True})
        self.assertEqual(s.get("plan_download_mbps"), 300.0)
        self.assertTrue(s.all()["consent_active_scan"])
        for bad in ({"retention_days": 0}, {"consent_active_scan": "yes"}, {"nope": 1}):
            with self.assertRaises(ValueError):
                s.update(bad)
        s.update({"plan_download_mbps": None})
        self.assertIsNone(s.get("plan_download_mbps"))


if __name__ == "__main__":
    unittest.main()

"""Explain where a performance problem most likely is: Wi-Fi, router/LAN, ISP, DNS or this computer.

Every conclusion lists the measurements behind it. Where a layer cannot be
measured, it says so instead of guessing.
"""

from __future__ import annotations

import psutil

from .facts import val

ORDER = ["host", "wifi", "lan", "router", "isp", "dns"]


def diagnose(net: dict, live: dict, last_test: dict | None, settings: dict, lan_test: dict | None = None) -> dict:
    layers: list[dict] = []
    reasons: list[str] = []
    wifi = net.get("wifi") or {}
    itype = val((net.get("interface") or {}).get("type"))

    # --- this computer ----------------------------------------------------
    cpu = psutil.cpu_percent(interval=None)
    if cpu > 90:
        layers.append({"layer": "host", "status": "warn", "metric": f"CPU {cpu:.0f}%",
                       "detail": "This computer is very busy, which can lower measured speeds."})
    else:
        layers.append({"layer": "host", "status": "good", "metric": f"CPU {cpu:.0f}%", "detail": "Not a bottleneck."})

    # --- Wi-Fi link -------------------------------------------------------
    if itype == "wifi":
        rssi = val(wifi.get("rssi_dbm"))
        snr = val(wifi.get("snr_db"))
        rate = val(wifi.get("tx_rate_mbps"))
        band = val(wifi.get("band"))
        st, bits = "good", []
        if rssi is not None:
            bits.append(f"RSSI {rssi} dBm")
            if rssi < -75:
                st = "bad"
                reasons.append(f"Wi-Fi signal is weak ({rssi} dBm). Below about -70 dBm throughput and reliability drop sharply.")
            elif rssi < -67:
                st = "warn"
                reasons.append(f"Wi-Fi signal is fair ({rssi} dBm); moving closer to the router or adding a mesh node would help.")
        if snr is not None:
            bits.append(f"SNR {snr} dB")
            if snr < 15:
                st = "bad"
                reasons.append(f"Signal-to-noise ratio is low ({snr} dB): heavy interference or distance.")
            elif snr < 25 and st == "good":
                st = "warn"
        if rate is not None:
            bits.append(f"link {rate:.0f} Mbps")
            if last_test and last_test.get("download_mbps") and rate < last_test["download_mbps"] * 1.6:
                st = "bad" if rate < last_test["download_mbps"] * 1.15 else ("warn" if st == "good" else st)
                reasons.append(f"The negotiated Wi-Fi rate ({rate:.0f} Mbps) is close to the measured internet speed "
                               f"({last_test['download_mbps']:.0f} Mbps). Real Wi-Fi throughput is usually 50–70% of the "
                               "link rate, so Wi-Fi is probably the limit.")
        if band == "2.4 GHz":
            bits.append("2.4 GHz")
            if st == "good":
                st = "warn"
            reasons.append("Connected on 2.4 GHz, which is slower and more crowded than 5 or 6 GHz.")
        if not bits:
            layers.append({"layer": "wifi", "status": "unknown", "metric": "not reported",
                           "detail": "The OS did not report Wi-Fi signal details."})
        else:
            layers.append({"layer": "wifi", "status": st, "metric": ", ".join(bits),
                           "detail": "Measured from this computer's Wi-Fi adapter."})
    elif itype == "ethernet":
        speed = val((net.get("interface") or {}).get("link_speed_mbps"))
        st = "good"
        detail = "Wired connection."
        if speed and last_test and last_test.get("download_mbps") and speed <= last_test["download_mbps"] * 1.1:
            st = "warn"
            reasons.append(f"The Ethernet link is {speed} Mbps, which caps your internet speed.")
            detail = f"Link speed {speed} Mbps limits throughput."
        layers.append({"layer": "wifi", "status": st, "metric": f"Ethernet {speed} Mbps" if speed else "Ethernet", "detail": detail})
    else:
        layers.append({"layer": "wifi", "status": "unknown", "metric": itype or "unknown interface",
                       "detail": "Not connected over Wi-Fi."})

    # --- LAN throughput (from the LAN test, run on a phone/laptop) --------
    if lan_test and lan_test.get("download_mbps"):
        layers.append({"layer": "lan", "status": "good", "metric": f"{lan_test['download_mbps']:.0f}↓ / {lan_test.get('upload_mbps') or 0:.0f}↑ Mbps",
                       "detail": "Measured between another device's browser and this computer across your local network."})
        if last_test and last_test.get("download_mbps") and lan_test["download_mbps"] < last_test["download_mbps"]:
            layers[-1]["status"] = "warn"
            reasons.append("Local network throughput from the tested device is lower than your internet speed, so that device's Wi-Fi is its bottleneck.")
    else:
        layers.append({"layer": "lan", "status": "unknown", "metric": "not measured",
                       "detail": "Run the LAN test from a phone or laptop on your Wi-Fi to measure local throughput."})

    # --- router (gateway reachability) ------------------------------------
    gw = live.get("latency_gateway_ms")
    if gw is not None:
        limit_warn, limit_bad = (8, 25) if itype == "wifi" else (3, 10)
        st = "good" if gw < limit_warn else "warn" if gw < limit_bad else "bad"
        if st != "good":
            reasons.append(f"Latency to the router is {gw:.0f} ms; on a healthy home network it is usually under {limit_warn} ms. "
                           "Wi-Fi interference or a busy router is likely.")
        layers.append({"layer": "router", "status": st, "metric": f"{gw:.1f} ms to gateway", "detail": "Round trip to your router."})
    else:
        layers.append({"layer": "router", "status": "unknown", "metric": "no reply",
                       "detail": "The router did not answer probes (many routers ignore them); this is not necessarily a fault."})

    # --- ISP ---------------------------------------------------------------
    inet = live.get("latency_internet_ms")
    loss = live.get("loss_pct")
    st, bits = "good", []
    if live.get("internet_up") is False:
        st = "bad"
        reasons.append("The internet is unreachable while the router answers: the problem is upstream (modem or ISP)."
                       if gw is not None else "The internet is unreachable.")
    if inet is not None:
        bits.append(f"{inet:.0f} ms")
        extra = inet - (gw or 0)
        if extra > 80:
            st = "warn" if st == "good" else st
            reasons.append(f"Most of your latency ({extra:.0f} ms) is beyond your router, i.e. in the ISP network or the route to the test server.")
    if loss is not None:
        bits.append(f"{loss:.1f}% loss")
        if loss >= 2 and (gw is not None):
            st = "bad" if loss >= 5 else "warn"
            reasons.append(f"Packet loss of {loss:.1f}% to the internet while the router responds suggests a problem in the line or ISP.")
    if last_test:
        plan = settings.get("plan_download_mbps")
        d = last_test.get("download_mbps")
        if plan and d:
            ratio = d / plan
            bits.append(f"{d:.0f}/{plan:.0f} Mbps ({ratio * 100:.0f}% of plan)")
            if ratio < 0.4 and not any(l["status"] == "bad" for l in layers if l["layer"] in ("wifi", "router")):
                st = "bad"
                reasons.append(f"Download is only {ratio * 100:.0f}% of your plan and the local network looks healthy, so the ISP is the likely cause.")
            elif ratio < 0.7 and st == "good":
                st = "warn"
        bloat = None
        if last_test.get("loaded_latency_down_ms") and last_test.get("idle_latency_ms"):
            bloat = last_test["loaded_latency_down_ms"] - last_test["idle_latency_ms"]
        if bloat is not None and bloat > 100:
            reasons.append(f"Latency rises by {bloat:.0f} ms under load (bufferbloat). Enabling SQM / Smart Queue on the router usually fixes this.")
            layers.append({"layer": "router", "status": "warn", "metric": f"+{bloat:.0f} ms under load",
                           "detail": "Bufferbloat: queues in the router or modem fill up during heavy transfers."})
    layers.append({"layer": "isp", "status": st if bits or live.get("internet_up") is not None else "unknown",
                   "metric": ", ".join(bits) or "not measured", "detail": "Path from your router to the internet."})

    # --- DNS ---------------------------------------------------------------
    dns = live.get("dns_ms")
    if dns is not None:
        st = "good" if dns < 80 else "warn" if dns < 250 else "bad"
        if st != "good":
            reasons.append(f"DNS lookups take {dns:.0f} ms, which makes every new website feel slow. A faster resolver may help.")
        layers.append({"layer": "dns", "status": st, "metric": f"{dns:.0f} ms", "detail": "Lookup time of your configured DNS server."})
    else:
        layers.append({"layer": "dns", "status": "unknown", "metric": "not measured", "detail": "DNS timing not available yet."})

    rank = {"bad": 2, "warn": 1}
    worst = max(layers, key=lambda l: (rank.get(l["status"], 0), -ORDER.index(l["layer"])))
    if rank.get(worst["status"], 0) == 0:
        known = [l for l in layers if l["status"] != "unknown"]
        verdict = "good" if known else "unknown"
        cause = "none" if known else "unknown"
        summary = "No problem detected in the layers that could be measured." if known else "Not enough measurements yet."
    else:
        verdict = "poor" if worst["status"] == "bad" else "degraded"
        cause = worst["layer"] if worst["layer"] != "lan" else "wifi"
        summary = {"wifi": "Wi-Fi is the most likely limiting factor.", "router": "The router (or Wi-Fi to it) is the most likely limiting factor.",
                   "isp": "The ISP connection is the most likely limiting factor.", "dns": "Slow DNS is degrading the experience.",
                   "host": "This computer itself is busy."}.get(cause, "")
    return {"verdict": verdict, "likely_cause": cause, "summary": summary, "layers": layers,
            "reasons": list(dict.fromkeys(reasons))}

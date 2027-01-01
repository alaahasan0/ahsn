"""Rule-based device classification with explicit evidence and confidence.

Nothing here is presented as fact: category, OS and role are always 'inferred'
unless they come from the device itself (this computer, or an installed agent).
"""

from __future__ import annotations

import re

from .. import facts as F

CATEGORIES = ["phone", "tablet", "laptop", "desktop", "computer", "tv", "streamer", "speaker", "camera", "printer",
              "iot", "console", "nas", "router", "access_point", "wearable", "hub", "unknown"]

# (regex on vendor, category, weight, label)
VENDOR_RULES = [
    (r"hikvision|dahua|axis comm|reolink|amcrest|ring llc|arlo|wyze|eufy|foscam|ubiquiti.*protect|hanwha|uniview|ezviz|blink", "camera", 0.55, "camera maker"),
    (r"sonos|bose|harman|denon|bang & olufsen|yamaha|bluesound|marantz|sound united", "speaker", 0.55, "audio maker"),
    (r"roku|tivo", "streamer", 0.6, "streaming-device maker"),
    (r"vizio|tcl|hisense|lg electronics|funai|sharp|skyworth|panasonic|philips tv|tp vision|loewe", "tv", 0.4, "TV maker"),
    (r"nintendo|sony interactive|valve", "console", 0.6, "games-console maker"),
    (r"synology|qnap|western digital|seagate|buffalo|asustor|terramaster", "nas", 0.55, "storage maker"),
    (r"canon|epson|seiko epson|brother|lexmark|xerox|kyocera|ricoh|konica|zebra|hp inc|hewlett", "printer", 0.35, "printer maker"),
    (r"espressif|tuya|shenzhen.*(smart|iot)|silicon labs|nordic semi|texas instruments|microchip|realtek semi.*iot|"
     r"signify|philips lighting|lifx|nanoleaf|ecobee|nest labs|honeywell|resideo|irobot|belkin|lutron|shelly|"
     r"allterco|wiz|meross|govee|sengled|aqara|lumi united|xiaomi.*iot|chamberlain|myq|august|yale|wemo|"
     r"withings|netatmo|rachio|rainbird|tado|eve systems|leviton|kasa|ge lighting|wink|smartthings", "iot", 0.5, "smart-home/IoT chip or device maker"),
    (r"ubiquiti|eero|netgear|tp-link|tplink|asus|linksys|arris|technicolor|sagemcom|zyxel|avm|mikrotik|draytek|"
     r"huawei.*(term|device)?|zte|nokia|cisco|aruba|ruckus|tenda|d-link|actiontec|calix|plume|commscope|"
     r"compal broadband|hitron|askey|sercomm|gl technologies|openmesh|cambium", "router", 0.25, "networking-equipment maker"),
    (r"raspberry pi", "computer", 0.4, "single-board computer"),
    (r"intel corp|realtek|azurewave|liteon|lite-on|murata|foxconn|hon hai|quanta|compal|wistron|pegatron|"
     r"rivet networks|killer|qualcomm atheros|broadcom|mediatek|dell|lenovo|micro-star|msi|gigabyte|asrock|"
     r"framework|clevo|tongfang", "computer", 0.3, "PC network-adapter/laptop maker"),
    (r"garmin|fitbit|polar electro|suunto|amazfit|huami|zepp", "wearable", 0.5, "wearable maker"),
    (r"amazon technologies|amazon\.com", "iot", 0.25, "Amazon device (Echo, Fire TV, Kindle, Ring…)"),
    (r"google", "iot", 0.2, "Google device (Nest, Chromecast, Pixel…)"),
    (r"samsung", "phone", 0.15, "Samsung (phones, TVs and appliances)"),
    (r"apple", "phone", 0.15, "Apple (iPhone, iPad, Mac, Apple TV, HomePod)"),
    (r"oneplus|motorola|oppo|vivo|realme|nothing tech|fairphone|htc|xiaomi|huawei device|honor", "phone", 0.45, "phone maker"),
]

HOST_RULES = [
    (r"iphone", "phone", 0.8, "iOS", "Apple"), (r"ipad", "tablet", 0.8, "iPadOS", "Apple"),
    (r"macbook", "laptop", 0.8, "macOS", "Apple"), (r"imac|mac-?mini|mac-?pro|mac-?studio", "desktop", 0.75, "macOS", "Apple"),
    (r"apple-?tv", "streamer", 0.8, "tvOS", "Apple"), (r"homepod", "speaker", 0.8, None, "Apple"),
    (r"apple-?watch", "wearable", 0.8, "watchOS", "Apple"),
    (r"^desktop-[a-z0-9]{6,}", "desktop", 0.6, "Windows", None), (r"^laptop-[a-z0-9]{6,}", "laptop", 0.65, "Windows", None),
    (r"surface", "laptop", 0.6, "Windows", "Microsoft"),
    (r"galaxy-?tab|sm-t\d", "tablet", 0.7, "Android", "Samsung"), (r"galaxy|sm-[sgnaf]\d", "phone", 0.7, "Android", "Samsung"),
    (r"^android[-_]", "phone", 0.6, "Android", None), (r"pixel", "phone", 0.65, "Android", "Google"),
    (r"oneplus|redmi|xiaomi|moto[- ]?g|huawei|oppo", "phone", 0.6, "Android", None),
    (r"chromecast|google-?tv", "streamer", 0.8, None, "Google"), (r"nest-?(mini|audio|hub)|google-?home", "speaker", 0.75, None, "Google"),
    (r"roku", "streamer", 0.8, "Roku OS", "Roku"), (r"fire-?tv|aft[a-z]", "streamer", 0.65, "Fire OS", "Amazon"),
    (r"echo|amazon-[0-9a-f]{6,}", "speaker", 0.55, None, "Amazon"), (r"kindle", "tablet", 0.7, "Fire OS", "Amazon"),
    (r"lgwebostv|webos", "tv", 0.85, "webOS", "LG"), (r"samsung.*tv|\[tv\]|tizen", "tv", 0.8, "Tizen", "Samsung"),
    (r"bravia", "tv", 0.8, None, "Sony"), (r"vizio", "tv", 0.75, None, "Vizio"),
    (r"ps[345]|playstation", "console", 0.85, None, "Sony"), (r"xbox", "console", 0.85, None, "Microsoft"),
    (r"nintendo|switch", "console", 0.6, None, "Nintendo"), (r"steamdeck", "console", 0.8, "SteamOS", "Valve"),
    (r"^(brw|brn)[0-9a-f]{12}", "printer", 0.85, None, "Brother"), (r"epson", "printer", 0.75, None, "Epson"),
    (r"^hp[0-9a-f]{6}|officejet|laserjet|deskjet|envy", "printer", 0.7, None, "HP"), (r"canon", "printer", 0.6, None, "Canon"),
    (r"raspberrypi", "computer", 0.75, "Linux", "Raspberry Pi"), (r"^esp[_-]|esp32|esp8266|tasmota|shelly|wled", "iot", 0.8, None, None),
    (r"ring-|doorbell", "camera", 0.7, None, "Ring"), (r"cam|ipc|nvr|dvr", "camera", 0.45, None, None),
    (r"sonos", "speaker", 0.8, None, "Sonos"), (r"hue|philips-hue", "hub", 0.7, None, "Signify"),
    (r"synology|diskstation|ds\d{3}", "nas", 0.8, "DSM (Linux)", "Synology"), (r"qnap|nas", "nas", 0.6, None, None),
    (r"thermostat|ecobee|nest-", "iot", 0.6, None, None), (r"tv\b|-tv-|smarttv", "tv", 0.45, None, None),
    (r"printer", "printer", 0.6, None, None), (r"watch", "wearable", 0.4, None, None),
    (r"router|gateway|modem|eero|orbi|deco|velop", "router", 0.6, None, None), (r"\bap\b|access-?point|unifi", "access_point", 0.5, None, None),
]

MDNS_RULES = {
    "_googlecast._tcp": ("streamer", 0.7, "Google Cast receiver"),
    "_airplay._tcp": (None, 0.3, "AirPlay receiver"), "_raop._tcp": ("speaker", 0.3, "AirPlay audio receiver"),
    "_spotify-connect._tcp": ("speaker", 0.4, "Spotify Connect speaker"),
    "_hap._tcp": ("iot", 0.6, "HomeKit accessory"), "_homekit._tcp": ("iot", 0.6, "HomeKit accessory"),
    "_ipp._tcp": ("printer", 0.8, "IPP printing"), "_ipps._tcp": ("printer", 0.8, "IPP printing (TLS)"),
    "_printer._tcp": ("printer", 0.8, "LPD printing"), "_pdl-datastream._tcp": ("printer", 0.8, "raw printing"),
    "_scanner._tcp": ("printer", 0.5, "network scanner"), "_uscan._tcp": ("printer", 0.5, "eSCL scanner"),
    "_smb._tcp": ("computer", 0.35, "SMB file sharing"), "_afpovertcp._tcp": ("computer", 0.4, "AFP file sharing"),
    "_adisk._tcp": ("nas", 0.5, "Time Machine destination"), "_workstation._tcp": ("computer", 0.45, "Linux workstation (avahi)"),
    "_ssh._tcp": ("computer", 0.3, "SSH server"), "_sftp-ssh._tcp": ("computer", 0.3, "SFTP server"),
    "_rfb._tcp": ("computer", 0.5, "Screen Sharing / VNC"),
    "_companion-link._tcp": (None, 0.3, "Apple Continuity"), "_apple-mobdev2._tcp": ("phone", 0.45, "Apple mobile device sync"),
    "_sleep-proxy._udp": ("hub", 0.3, "Bonjour Sleep Proxy (Apple TV / HomePod / AirPort)"),
    "_amzn-wplay._tcp": ("streamer", 0.55, "Amazon Fire TV / Echo media"),
    "_androidtvremote2._tcp": ("tv", 0.7, "Android/Google TV"), "_androidtvremote._tcp": ("tv", 0.7, "Android TV"),
    "_matter._tcp": ("iot", 0.6, "Matter smart-home device"), "_matterc._udp": ("iot", 0.6, "Matter (commissionable)"),
    "_meshcop._udp": ("hub", 0.6, "Thread border router"), "_hue._tcp": ("hub", 0.8, "Philips Hue bridge"),
    "_sonos._tcp": ("speaker", 0.85, "Sonos speaker"), "_airport._tcp": ("access_point", 0.8, "Apple AirPort base station"),
    "_touch-able._tcp": ("streamer", 0.4, "Apple Remote target"), "_mediaremotetv._tcp": ("streamer", 0.7, "Apple TV remote"),
    "_nvstream._tcp": ("desktop", 0.6, "NVIDIA GameStream host"), "_esphomelib._tcp": ("iot", 0.85, "ESPHome device"),
    "_home-assistant._tcp": ("hub", 0.8, "Home Assistant"), "_mqtt._tcp": ("hub", 0.4, "MQTT broker"),
    "_elg._tcp": ("iot", 0.7, "Elgato light"), "_nanoleafapi._tcp": ("iot", 0.8, "Nanoleaf light"),
    "_shelly._tcp": ("iot", 0.85, "Shelly relay/plug"), "_roku._tcp": ("streamer", 0.8, "Roku"),
    "_viziocast._tcp": ("tv", 0.8, "Vizio SmartCast TV"), "_axis-video._tcp": ("camera", 0.85, "Axis camera"),
    "_rtsp._tcp": ("camera", 0.5, "RTSP video stream"), "_nut._tcp": ("iot", 0.4, "UPS monitoring"),
    "_daap._tcp": ("computer", 0.3, "iTunes/Music library sharing"),
}

PORT_RULES = {
    9100: ("printer", 0.6, "raw printing (JetDirect)"), 631: ("printer", 0.45, "IPP"), 515: ("printer", 0.5, "LPD"),
    554: ("camera", 0.5, "RTSP video"), 8554: ("camera", 0.4, "RTSP video"), 37777: ("camera", 0.7, "Dahua DVR protocol"),
    34567: ("camera", 0.7, "XMEye/Xiongmai DVR protocol"), 8000: (None, 0.0, "HTTP alt / Hikvision SDK"),
    8009: ("streamer", 0.55, "Google Cast control"), 8008: ("streamer", 0.3, "Google Cast HTTP"),
    62078: ("phone", 0.6, "Apple lockdownd (iPhone/iPad)"), 3389: ("computer", 0.5, "Remote Desktop"),
    5900: ("computer", 0.3, "VNC"), 548: ("computer", 0.35, "AFP"), 1400: ("speaker", 0.7, "Sonos control"),
    32400: ("computer", 0.4, "Plex Media Server"), 8123: ("hub", 0.7, "Home Assistant"), 1883: ("hub", 0.3, "MQTT"),
    5000: (None, 0.0, "UPnP / Synology DSM"), 5001: ("nas", 0.3, "Synology DSM (HTTPS)"),
    2049: ("nas", 0.4, "NFS"), 7000: (None, 0.0, "AirPlay"), 9295: ("console", 0.6, "PlayStation Remote Play"),
    1900: (None, 0.0, "UPnP"), 53: ("router", 0.3, "DNS server"),
}

ROLE = {
    "phone": "Personal mobile device", "tablet": "Personal mobile device", "laptop": "Personal computer",
    "desktop": "Personal computer", "computer": "Computer or server", "tv": "Media display",
    "streamer": "Media streaming", "speaker": "Audio / voice assistant", "camera": "Video surveillance",
    "printer": "Printing / scanning", "iot": "Smart-home device", "console": "Gaming",
    "nas": "File storage / backup", "router": "Network infrastructure", "access_point": "Network infrastructure (Wi-Fi)",
    "wearable": "Wearable", "hub": "Smart-home hub / controller",
}


def _model_from_props(services: list[dict]) -> tuple[str | None, str | None]:
    for s in services:
        p = s.get("detail") or {}
        for key in ("model", "md", "am", "ty", "product", "usb_MDL", "mdl"):
            if p.get(key):
                return str(p[key]).strip("()"), f"mDNS {s['type']} '{key}' property"
    return None, None


def _apple_model_category(model: str) -> tuple[str | None, str | None]:
    m = model.lower()
    table = [("iphone", "phone", "iOS"), ("ipad", "tablet", "iPadOS"), ("macbook", "laptop", "macOS"),
             ("mac", "desktop", "macOS"), ("imac", "desktop", "macOS"), ("appletv", "streamer", "tvOS"),
             ("audioaccessory", "speaker", "audioOS (HomePod)"), ("watch", "wearable", "watchOS"),
             ("airport", "access_point", None)]
    for key, cat, os_ in table:
        if m.startswith(key):
            if key == "mac" and "book" in m:
                continue
            return cat, os_
    return None, None


def classify(dev: dict) -> dict:
    """Mutates and returns dev with category/os/role/model/connection facts and classification."""
    scores: dict[str, float] = {}
    evidence: list[str] = []
    os_guess: tuple[str, str] | None = None
    vendor = (dev.get("vendor") or {}).get("value") or ""
    host_names = [n for n in (dev.get("names") or {}).values() if n]
    services = dev.get("services") or []
    ports = {p["port"] for p in dev.get("ports") or []}

    def add(cat, w, why):
        if cat and w > 0:
            scores[cat] = scores.get(cat, 0) + w
        evidence.append(why)

    if dev.get("is_gateway"):
        add("router", 2.0, "This is the default gateway")
    if dev.get("is_self"):
        try:
            import psutil
            has_batt = psutil.sensors_battery() is not None
        except Exception:
            has_batt = False
        add("laptop" if has_batt else "computer", 2.0, "This computer" + (" (has a battery)" if has_batt else ""))
    if vendor:
        for rx, cat, w, label in VENDOR_RULES:
            if re.search(rx, vendor, re.I):
                add(cat, w, f"Vendor {vendor} ({label})")
                break
        else:
            evidence.append(f"Vendor {vendor}")
    for name in host_names:
        low = name.lower()
        for rx, cat, w, os_, _v in HOST_RULES:
            if re.search(rx, low):
                add(cat, w, f"Name '{name}' matches {cat} pattern")
                if os_ and not os_guess:
                    os_guess = (os_, f"name '{name}'")
                break
    model, model_src = _model_from_props(services)
    if model:
        cat, os_ = _apple_model_category(model)
        if cat:
            add(cat, 1.2, f"Model identifier {model} ({model_src})")
            if os_:
                os_guess = (os_, f"Apple model identifier {model}")
        else:
            low = model.lower()
            for rx, cat2, w, os_, _v in HOST_RULES:
                if re.search(rx, low):
                    add(cat2, w, f"Model '{model}' ({model_src})")
                    break
            else:
                evidence.append(f"Model '{model}' ({model_src})")
    for s in services:
        t = s.get("type", "")
        rule = MDNS_RULES.get(t)
        if s.get("source") == "upnp":
            dt = (s.get("detail") or {}).get("device_type") or ""
            if "InternetGatewayDevice" in dt:
                add("router", 1.0, "UPnP Internet Gateway Device")
            elif "MediaRenderer" in dt:
                add("tv", 0.4, "UPnP media renderer")
            elif "MediaServer" in dt:
                add("nas", 0.3, "UPnP media server")
            elif "WLANAccessPoint" in dt or "WFADevice" in dt:
                add("access_point", 0.5, "UPnP Wi-Fi access point / WPS")
            elif "Printer" in dt:
                add("printer", 0.7, "UPnP printer")
            elif "Camera" in dt or "DigitalSecurityCamera" in dt:
                add("camera", 0.7, "UPnP camera")
            continue
        if rule:
            cat, w, label = rule
            add(cat, w, f"Advertises {label} ({t})")
    for p in ports:
        rule = PORT_RULES.get(p)
        if rule and rule[1] > 0:
            add(rule[0], rule[1], f"Open port {p} ({rule[2]})")
    if "apple" in vendor.lower() and 62078 in ports:
        os_guess = os_guess or ("iOS / iPadOS", "Apple vendor + port 62078")
    if {135, 445}.issubset(ports) or 3389 in ports:
        os_guess = os_guess or ("Windows", "ports 135/445/3389")
    for p in dev.get("ports") or []:
        b = (p.get("banner") or "").lower()
        if p["port"] == 22 and b:
            for key, name in (("ubuntu", "Linux (Ubuntu)"), ("debian", "Linux (Debian)"), ("raspbian", "Linux (Raspberry Pi OS)"),
                              ("freebsd", "FreeBSD"), ("dropbear", "Embedded Linux"), ("openwrt", "OpenWrt")):
                if key in b:
                    os_guess = os_guess or (name, f"SSH banner '{p['banner'][:60]}'")

    # This computer: the OS is measured, not guessed.
    if dev.get("is_self"):
        from ..util import os_name, os_version
        dev["os"] = F.measured(f"{os_name()} {os_version()}", "this computer")
        evidence.insert(0, "This is the computer running NetIntel")
    elif dev.get("agent_os"):
        dev["os"] = F.measured(dev["agent_os"], "device agent")
    elif os_guess:
        dev["os"] = F.inferred(os_guess[0], os_guess[1])
    else:
        dev["os"] = F.unavailable("No reliable OS signal. Passive discovery rarely reveals the OS; "
                                  "an agent, an SSH/HTTP banner from a port scan, or a model identifier is needed.")

    override = dev.get("category_override")
    if override:
        dev["category"] = F.measured(override, "user", "Set by you")
        conf = 1.0
        cat = override
    elif scores:
        cat, top = max(scores.items(), key=lambda kv: kv[1])
        total = sum(scores.values())
        conf = round(min(0.97, (top / (top + 0.6)) * (top / total) ** 0.5), 2)
        if dev.get("is_self"):
            conf = max(conf, 0.9)
        dev["category"] = F.inferred(cat, "classification rules", f"confidence {int(conf * 100)}%")
    else:
        cat, conf = "unknown", 0.0
        dev["category"] = F.inferred("unknown", "classification rules", "No identifying evidence")

    if model:
        dev["model"] = F.measured(model, model_src)
    else:
        upnp = next((s.get("detail") for s in services if s.get("source") == "upnp" and (s.get("detail") or {}).get("model_name")), None)
        dev["model"] = (F.measured(" ".join(x for x in (upnp.get("manufacturer"), upnp.get("model_name"), upnp.get("model_number")) if x),
                                   "UPnP device description") if upnp else F.unavailable("Model not advertised by the device"))
    dev["role"] = (F.inferred("This computer (NetIntel host)", "this computer") if dev.get("is_self")
                   else F.inferred(ROLE.get(cat), "from category") if cat in ROLE
                   else F.unavailable("Role unknown until the device is classified"))

    uncertain = None
    if conf < 0.5:
        reasons = []
        if dev.get("randomized_mac"):
            reasons.append("it uses a randomised (private) MAC address, so the manufacturer is hidden")
        elif not vendor:
            reasons.append("its MAC prefix is not in the vendor registry" if dev.get("mac") else "its MAC address is unknown")
        if not host_names:
            reasons.append("it does not announce a name (no mDNS, DHCP or reverse-DNS name)")
        if not services:
            reasons.append("it advertises no services over mDNS or UPnP")
        if not dev.get("ports"):
            reasons.append("no port information (run a port scan, with consent, to gather more evidence)")
        if scores and len(scores) > 1:
            reasons.append("the evidence points to several categories: " + ", ".join(sorted(scores, key=scores.get, reverse=True)[:3]))
        uncertain = ("Low confidence because " + "; ".join(reasons) + ".") if reasons else "Evidence is weak."
    dev["classification"] = {"confidence": conf, "evidence": evidence, "uncertain_reason": uncertain}

    # Connection type: only measured via router/agent; phones etc. have no Ethernet port.
    if dev.get("is_self") and dev.get("self_iface_type"):
        dev["connection_type"] = F.measured({"wifi": "Wi-Fi", "ethernet": "Ethernet"}.get(dev["self_iface_type"], dev["self_iface_type"]), "this computer")
    elif dev.get("router_conn"):
        dev["connection_type"] = F.measured(dev["router_conn"], "router")
    elif cat in ("phone", "tablet", "wearable") and conf >= 0.5:
        dev["connection_type"] = F.inferred("Wi-Fi", "category", "Phones, tablets and wearables have no Ethernet port")
    elif dev.get("is_gateway"):
        dev["connection_type"] = F.inferred("Router", "gateway")
    else:
        dev["connection_type"] = F.unavailable("Requires the router's Wi-Fi client list (router integration) or an agent on the device.")
    return dev

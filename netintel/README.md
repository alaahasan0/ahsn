# NetIntel: Home Network Intelligence Center

A local dashboard that shows what is actually observable about your home network:
the router, every device, live traffic and quality, real internet speed, device
activity and your security posture.

It runs entirely on your computer and keeps its data in a local SQLite file. Nothing
is uploaded. The only outbound requests are the optional lookups listed under
[What leaves your computer](#what-leaves-your-computer).

**Honesty is a feature.** Every value is labelled as *measured*, *inferred*
(derived by rules, so it can be wrong) or *unavailable* (with the reason and what
would unlock it). NetIntel never fills gaps with guesses dressed up as data.

## Screenshots

Captured from a cloud test machine on a wired connection (not a home network), which
is why Wi-Fi and router details show as *unavailable* and there are only two devices.

| | |
|---|---|
| ![Overview](docs/screenshots/1-overview.png) | ![Devices](docs/screenshots/2-devices.png) |
| ![Device profile](docs/screenshots/3-device-profile.png) | ![Internet performance](docs/screenshots/5-internet-performance.png) |
| ![Security](docs/screenshots/6-security.png) | ![Router](docs/screenshots/7-router.png) |

## Quick start

Python 3.10+ on macOS, Linux or Windows.

```bash
cd netintel
python3 -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt

# 1. Read-only assessment of *this* machine and network (prints and saves a Markdown report)
python -m netintel assess
python -m netintel assess --speedtest          # add an internet speed test (~25 s)
python -m netintel assess --active --speedtest # also sweep the subnet + check well-known ports

# 2. The dashboard
python -m netintel serve        # http://127.0.0.1:8640
python -m netintel serve --lan  # also reachable from your phone (prints a private link with an access key)
```

Run the assessment first. It inspects the OS, tools and permissions, the active
interface and Wi-Fi link, devices, latency, the router's UPnP interface and the
security checks. It then answers the seven questions from the brief: your
configuration, devices, real speed, per-device highlights, what router access would
add, what needs an agent, and the recommended setup for that machine. The report is
saved to `~/.netintel/assessment-*.md`.

## What it can see, and how

| Level | What you get | What it needs |
|---|---|---|
| **Passive** (default) | Interface, IPs, subnet, gateway, DNS, DHCP server, Wi-Fi SSID/BSSID/band/channel/RSSI/noise/PHY mode/rate/security; devices from the ARP/NDP table, mDNS/Bonjour and UPnP descriptions; vendor (IEEE OUI); category, OS and model where devices reveal them; this computer's traffic, connections and processes; latency, jitter, loss, DNS time, outages | Nothing |
| **Active** (opt-in) | Subnet sweep (complete device list), TCP check of 55 well-known ports with service banners, optional `nmap -sV`, router admin page detection | "Allow active scans" in Settings, or `--active` |
| **External** (on by default, can be switched off) | Public IP, ISP/ASN, NAT behaviour (STUN), DNS resolver path / leak check, speed test | "External lookups" in Settings |
| **Router** | UPnP IGD without login: WAN IP/status/uptime, household WAN throughput, UPnP port mappings. With login (OpenWrt ubus, TR-064/FRITZ!Box): DHCP leases, client list, Wi-Fi clients with signal and band, guest network, port forwards, firewall, firmware and update status | UPnP on, or credentials entered in the UI (held in memory only) |
| **DNS logger** (opt-in) | The domains each device looks up, mapped to services (Netflix, Zoom, Steam, iCloud…), giving streaming/gaming/call/sync indicators, a timeline and unusual-lookup detection | Enable in Settings, then point devices' DNS at this computer |
| **Agent** (opt-in) | Processes, connections per process, CPU/memory, system info, per-app bandwidth (macOS `nettop`; Linux `nethogs`) | Run `agent/netintel_agent.py` on devices you own |

### Things NetIntel will not pretend to know

- Which apps are open on another device, its screen, browser tabs or processes.
  Only an agent on that device can report its own processes.
- Other devices' traffic volumes. On Wi-Fi and switched Ethernet, other devices'
  unicast traffic never reaches this computer. Per-device bandwidth comes only from
  the router (where it exposes it), an agent, or this computer itself.
- The contents of encrypted traffic, passwords or messages. These are never collected.
- DNS lookups from devices that use encrypted DNS (DoH/DoT, iCloud Private Relay, VPNs).

## Wi-Fi link speed vs. real throughput

- **Wi-Fi link rate**: the negotiated PHY rate between this computer and the access
  point, as reported by the OS. Real Wi-Fi throughput is typically 50–70% of it.
- **LAN throughput**: measured by the *LAN test*. Open the dashboard on a phone or
  laptop (`serve --lan`), go to Internet Performance and run it. It measures that
  device's path across your local network to this computer.
- **Internet throughput**: the speed test, run against Cloudflare's speed endpoints
  with parallel streams, plus idle and loaded latency (bufferbloat), jitter and loss.

The diagnosis compares these layers (this computer, Wi-Fi, LAN, router, ISP, DNS) and
says which one is most likely limiting you, listing the measurements behind the
conclusion.

## Permissions by OS

- **macOS**: works as a normal user. The SSID/BSSID are hidden unless Location Services
  is allowed for the terminal app running NetIntel (System Settings → Privacy &
  Security → Location Services). Seeing every process's connections needs `sudo`.
- **Linux**: works as a normal user. `iw` or NetworkManager (`nmcli`) are needed for
  Wi-Fi details. Unprivileged ICMP needs `net.ipv4.ping_group_range` (the default on
  most distributions); otherwise system `ping`, then TCP, are used, and the probe
  method is always shown.
- **Windows**: works as a normal user. Wi-Fi details come from `netsh wlan`, whose
  parser expects English output.
- **DNS logger on port 53** needs administrator rights. Port 5353 works without them
  (but then only devices you configure by hand can use it).

## Router integration

Only documented, read-only interfaces are used. NetIntel never changes router
settings, never scrapes web pages and never guesses passwords.

- **UPnP IGD** (no login). Leaving UPnP off is the more secure setting, and NetIntel
  will tell you if it's on.
- **OpenWrt**: needs `rpcd` + `uhttpd-mod-ubus` (standard with LuCI). Add `nlbwmon`
  for per-device traffic accounting.
- **TR-064**: used by AVM FRITZ!Box and many ISP routers. Enable "Allow access for
  applications". Firmware update availability is reported.
- Most mesh systems (eero, Nest Wifi, Deco, Orbi) offer no local API. The Router page
  explains the limits and alternatives.

Credentials are typed into the dashboard, sent once to the local server, kept in
memory and never written to disk or logs. They're forgotten when NetIntel stops.
Wi-Fi passwords are never read (TR-064 `GetSecurityKeys` is never called; OpenWrt
`key` fields are skipped).

## The DNS logger

A minimal forwarding resolver, like Pi-hole without the blocking. It logs the
time, client IP, name, type and result of each query, then forwards it unchanged
to your normal resolver. To use it for every device: enable it on port 53 (run
NetIntel as administrator), then set this computer's IP as the DNS server in your
router's DHCP settings. Make sure this computer stays on, or devices lose DNS.

## Device agent

```bash
pip install psutil
python3 netintel_agent.py --server http://<netintel-ip>:8640 --token <token from Settings → Agents>
```

Install it only on devices you own or administer. It reports system info, top
processes, established connections and, where the OS allows, per-app bandwidth. It
never reads window titles, screen contents, browser tabs, files, keystrokes or
messages. Revoke a token in Settings.

## Security of NetIntel itself

- It listens on `127.0.0.1` only, unless you pass `--lan` or enable it in Settings.
- LAN clients need the access key, which is in the link printed at startup and is
  then stored as an HttpOnly cookie. Agents use their own revocable tokens, stored
  hashed.
- DNS-rebinding protection: only IP literals, `localhost` and `.local` host names are
  accepted. State-changing requests from other origins are rejected.
- Data lives in `~/.netintel/` (override with `NETINTEL_HOME`): the directory is
  0700 and the database 0600. Use Settings to purge DNS logs, history or everything.

## What leaves your computer

With external lookups enabled (Settings), the following are contacted:

- `speed.cloudflare.com`, `www.cloudflare.com`: public IP, ISP/ASN, nearest data
  centre, and the speed test when you run it.
- `stun.l.google.com`, `stun.cloudflare.com`: one STUN request each, to classify NAT
  behaviour.
- `o-o.myaddr.l.google.com`: a TXT query through your own DNS servers, to see which
  resolver actually serves you (DNS leak check).
- `1.1.1.1` / your ping target: latency probes.
- `standards-oui.ieee.org`: only if you click "Update vendor database" (separate consent).

No device lists, names, MAC addresses or results are ever sent anywhere.

## Design

The dashboard is plain HTML, CSS and ES modules, with no build step and no CDN. Charts
and the topology map are drawn locally. It is light and dark, responsive, and uses one
blue accent plus one alert colour. The font stack starts with Proxima Nova, used if
it's installed. It's a licensed typeface, so it isn't bundled; otherwise the system UI
font is used.

## Project layout

```
netintel/
  netintel/            Python package
    probes/            interface, Wi-Fi, internet (public IP, NAT, connectivity)
    discovery/         ARP/NDP, mDNS, SSDP/UPnP, active scan, OUI, classification, inventory
    monitor.py         throughput, latency/jitter/loss, DNS time, outages
    speedtest.py       Cloudflare speed test       diagnosis.py   bottleneck analysis
    activity.py        connections, DNS indicators, timeline        services.py  domain → service map
    dnslog.py          DNS logging forwarder       router.py      UPnP IGD, OpenWrt, TR-064
    security.py        findings and scores         history.py / exports.py  analytics, CSV/Excel/PDF
    core.py            engine, jobs, agents        server.py      FastAPI + WebSocket
    assess.py          the assessment report       data/oui.tsv.gz  bundled IEEE OUI snapshot (2022)
  web/                 dashboard (no build step)
  agent/               optional device agent
  docs/API.md          API contract
  tests/               python -m unittest discover -s tests
```

## Tests

```bash
python -m unittest discover -s tests -v
```

The tests cover the OS-output parsers (Linux `iw`/`ip`, macOS `system_profiler`/`arp`,
Windows `netsh`/`arp`), DNS wire format, OUI lookup, classification, inventory merging
and history, security rules, diagnosis and settings validation. They also exercise the
speed-test engine against a local fake server, the port checker against local
listeners, and the API's guards (DNS rebinding, cross-origin writes, consent gating,
agent tokens). Everything stays on 127.0.0.1.

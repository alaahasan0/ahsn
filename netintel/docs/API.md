# NetIntel local API

Served by `python -m netintel serve` on `http://127.0.0.1:8640` by default.
Everything is local; JSON over HTTP plus one WebSocket.

## Provenance: the `Fact` shape

Any value that could be measured, inferred or unavailable is wrapped:

```json
{ "value": "MyWiFi", "status": "measured", "source": "nmcli", "note": null }
```

- `status`: `measured` (read directly from the OS, router or a test),
  `inferred` (derived by rules, so it can be wrong), `unavailable` (could not be
  obtained; `value` is null and `note` says why and what would unlock it).
- The UI shows a small badge for `inferred` and a muted "Unavailable" with the
  note as a tooltip or inline text for `unavailable`.

A `Fact` is recognisable as an object with a `status` key.

## Endpoints

### `GET /api/capabilities`
```json
{
  "platform": {"os": "macOS", "os_version": "15.1", "hostname": "...", "python": "3.12.1", "privileged": false, "arch": "arm64"},
  "tools": [{"name": "nmap", "available": false, "path": null, "purpose": "Optional service detection"}],
  "methods": [{"id": "arp_table", "name": "ARP / neighbour table", "level": "passive", "available": true, "detail": "...", "requires": null}],
  "consent": {"active_scan": false, "external_lookups": true}
}
```
`level` is one of `passive`, `active`, `external`, `router`, `agent`.

### `GET /api/network`
```json
{
  "interface": {"name": Fact, "type": Fact, "mac": Fact, "ipv4": Fact, "netmask": Fact, "cidr": Fact, "ipv6": Fact /* list */, "mtu": Fact, "link_speed_mbps": Fact},
  "gateway": Fact, "dns_servers": Fact /* list */, "dhcp_server": Fact,
  "router": {"vendor": Fact, "model": Fact, "admin_url": Fact},
  "wifi": {"ssid": Fact, "bssid": Fact, "band": Fact, "channel": Fact, "channel_width": Fact, "rssi_dbm": Fact, "noise_dbm": Fact, "snr_db": Fact, "signal_pct": Fact, "phy_mode": Fact, "generation": Fact, "tx_rate_mbps": Fact, "security": Fact},
  "public": {"ip": Fact, "ipv6": Fact, "isp": Fact, "asn": Fact, "location": Fact},
  "connectivity": {"internet": Fact, "ipv6_internet": Fact, "dns_working": Fact},
  "nat": {"type": Fact, "cgnat": Fact, "double_nat": Fact},
  "updated": 1732950000.0
}
```

### `GET /api/overview`
```json
{
  "devices": {"total": 14, "online": 11, "unknown": 2, "new_24h": 1},
  "live": LiveSnapshot,
  "wifi_signal": Fact /* signal_pct */, "wifi_rssi": Fact,
  "security": {"score": 82, "grade": "B", "open_findings": 5, "highest": "medium"},
  "top_devices": {"available": false, "reason": "...", "items": [{"id": "...", "name": "...", "rx_bps": 0, "tx_bps": 0}]},
  "recent_joins": [{"device_id": "...", "name": "...", "ts": 0, "kind": "joined"}],
  "alerts": [{"id": "...", "severity": "high", "title": "...", "ts": 0, "device_id": null}],
  "topology": {"nodes": [{"id": "internet", "kind": "internet", "label": "Internet", "online": true}, {"id": "router", "kind": "router", "label": "Router"}, {"id": "aa:bb..", "kind": "device", "label": "...", "category": "phone", "online": true, "risk": "low", "is_self": false}], "links": [{"from": "internet", "to": "router"}, {"from": "router", "to": "aa:bb.."}]}
}
```

### Live
`LiveSnapshot`:
```json
{"ts": 0, "rx_bps": 0, "tx_bps": 0, "rx_total": 0, "tx_total": 0,
 "latency_gateway_ms": null, "latency_internet_ms": 12.3, "jitter_ms": 1.2, "loss_pct": 0.0,
 "dns_ms": 18.0, "internet_up": true, "stability": 97,
 "interface": "en0", "counters_since": 0}
```
Numbers may be `null` when not measured yet. `rx_bps`/`tx_bps` are **bits per second**; `rx_total`/`tx_total` are **bytes** since the app started.

- `GET /api/live` → `LiveSnapshot`
- `GET /api/live/history?range=1m|5m|1h|24h` → `{"range": "5m", "step": 1, "points": [{"ts":0, "rx_bps":0, "tx_bps":0, "latency_ms":null, "jitter_ms":null, "loss_pct":null, "dns_ms":null}]}`
- `GET /api/traffic/per-device` → `{"available": false, "source": null, "reason": "...", "how_to_enable": ["..."], "items": [{"id": "...", "name": "...", "rx_bytes": 0, "tx_bytes": 0, "rx_bps": 0, "tx_bps": 0, "source": "upnp|router|agent|host"}]}`

### WebSocket `/ws`
Server pushes JSON messages `{"type": "...", "data": ...}`:
- `live` every second, `data` = `LiveSnapshot`
- `device_event` `{"device_id", "name", "kind": "joined|left|new", "ts"}`
- `alert` (a security finding object)
- `job` `{"id", "kind", "status": "queued|running|done|error", "progress": 0..1, "message", "result"}`

### Devices
`Device`:
```json
{
  "id": "aa:bb:cc:dd:ee:ff",            // MAC, or "ip:192.168.1.7" when MAC unknown
  "mac": "aa:bb:cc:dd:ee:ff", "ip": "192.168.1.7", "ipv6": [],
  "name": "Living-Room-TV",            // best display name (user label wins)
  "label": null,                        // user-set
  "known": false,                       // user marked as known/trusted
  "hostname": Fact, "names": {"mdns": "...", "dns": "...", "netbios": null, "dhcp": null, "upnp": "..."},
  "vendor": Fact, "randomized_mac": false,
  "category": Fact,                     // phone|tablet|laptop|desktop|tv|streamer|speaker|camera|printer|iot|console|nas|router|access_point|wearable|unknown
  "os": Fact, "model": Fact,
  "connection_type": Fact, "wifi_band": Fact, "access_point": Fact,
  "role": Fact,
  "first_seen": 0, "last_seen": 0, "online": true,
  "is_gateway": false, "is_self": false,
  "ports": [{"port": 8009, "proto": "tcp", "service": "Google Cast", "banner": null, "source": "port_probe"}],
  "services": [{"type": "_googlecast._tcp", "name": "Living Room TV", "source": "mdns", "detail": {}}],
  "classification": {"confidence": 0.8, "evidence": ["mDNS _googlecast._tcp", "Vendor: Google"], "uncertain_reason": null},
  "risk": {"score": 20, "level": "low", "finding_ids": []},
  "sources": ["arp", "mdns"],
  "agent": {"connected": false, "last_report": null}
}
```
- `GET /api/devices` → `{"items": [Device], "updated": 0, "methods_used": ["arp", "mdns"]}`
- `GET /api/devices/{id}` → `{"device": Device, "events": [{"ts", "kind", "detail"}], "agent": AgentReport|null, "dns": {"available": bool, "reason", "top_domains": [{"domain", "count", "service", "category"}], "recent": [...]}, "findings": [Finding], "traffic": {"available": bool, "reason", "rx_bytes", "tx_bytes"}}`
- `PATCH /api/devices/{id}` body `{"label"?: str, "known"?: bool, "category"?: str}` → `Device`
- `DELETE /api/devices/{id}` → forget device

### Jobs (scans, tests)
- `POST /api/scan` body `{"kind": "discovery|ports|services", "confirm": true}` → `{"job_id"}`. 403 with `{"detail": "..."}` when active scanning has not been consented to in Settings.
- `GET /api/jobs/{id}` → job object as in the WS `job` message.
- `GET /api/jobs` → recent jobs

### Speed and performance
- `POST /api/speedtest` → `{"job_id"}` (Cloudflare speed endpoints; requires external lookups consent)
- `GET /api/speedtest/history?limit=50` → `{"items": [SpeedResult]}`
- `SpeedResult`: `{"id", "ts", "download_mbps", "upload_mbps", "idle_latency_ms", "idle_jitter_ms", "loaded_latency_down_ms", "loaded_latency_up_ms", "packet_loss_pct", "server": {"provider": "Cloudflare", "colo", "city", "country"}, "isp", "asn", "public_ip", "wifi_link_mbps", "interface", "diagnosis": Diagnosis}`
- `GET /api/diagnosis` → `Diagnosis` `{"verdict": "good|degraded|poor|unknown", "likely_cause": "wifi|router|isp|host|none|unknown", "summary": "...", "layers": [{"layer": "wifi|lan|router|isp|dns", "status": "good|warn|bad|unknown", "metric": "...", "detail": "..."}], "reasons": ["..."]}`
- LAN test (run from a browser on another device): `GET /api/lan-test/download?bytes=N` (random bytes), `POST /api/lan-test/upload` (body discarded, returns `{"bytes", "seconds"}`), `POST /api/lan-test/result` body `{"download_mbps", "upload_mbps", "latency_ms", "user_agent"}`; `GET /api/lan-test/history`.

### Activity
- `GET /api/activity` →
```json
{
  "levels": {
    "network": {"available": ["..."], "unavailable": ["..."]},
    "agent": {"connected_agents": 0, "provides": ["..."]}
  },
  "host": {"device_id": "...", "connections": [{"pid": 1, "process": "Safari", "proto": "tcp", "laddr": "...", "raddr": "1.2.3.4:443", "rhost": "example.com", "rport": 443, "status": "ESTABLISHED", "service": "Netflix", "category": "streaming"}], "note": "..."},
  "dns": {"enabled": false, "source": null, "reason": "...", "how_to_enable": ["..."], "recent": [{"ts", "client_ip", "device_id", "device_name", "qname", "qtype", "rcode", "service", "category"}], "top": [{"domain", "count"}]},
  "indicators": [{"device_id", "device_name", "kind": "streaming|gaming|conferencing|sync|cloud|social|ads", "service", "evidence", "first_ts", "last_ts", "source": "dns|host|agent"}],
  "timeline": [{"ts", "kind", "device_id", "text", "severity": null}],
  "unusual": [{"device_id", "text", "evidence", "severity"}]
}
```

### Agents
- `GET /api/agents` → `{"items": [{"id", "device_id", "hostname", "os", "last_report", "online"}], "pair": {"enabled": bool}}`
- `POST /api/agents/token` → `{"token": "...", "command": "python netintel_agent.py --server http://IP:8640 --token ..."}` (token shown once)
- `DELETE /api/agents/{id}`
- `GET /api/agents/{id}` → latest `AgentReport` `{"ts", "system": {...}, "cpu_pct", "mem": {...}, "processes": [{"pid","name","cpu_pct","mem_pct","connections"}], "connections": [...], "app_bandwidth": {"available", "source", "items": [{"name","rx_bytes","tx_bytes"}]}}`
- `POST /api/agent/report` (agent → server, header `Authorization: Bearer <token>`)

### Security
- `GET /api/security` → `{"score": 82, "grade": "B", "last_run": 0, "summary": "...", "findings": [Finding], "devices": [{"id", "name", "score", "level"}], "checks": [{"id", "name", "status": "pass|fail|warn|unavailable", "detail"}]}`
- `Finding`: `{"id", "severity": "critical|high|medium|low|info", "category", "title", "device_id", "device_name", "evidence": ["..."], "explanation", "recommendation", "first_seen", "last_seen", "status": "open|acknowledged"}`
- `POST /api/security/run` → `{"job_id"}`
- `POST /api/security/findings/{id}/ack`

### Router
- `GET /api/router` → `{"gateway": "...", "detected": {"vendor": Fact, "model": Fact, "firmware": Fact, "admin_url": Fact, "admin_https": Fact, "server_header": Fact, "page_title": Fact}, "upnp": {"available": bool, "reason", "device": {...}, "wan": {"external_ip", "connection_status", "uptime_s", "bytes_received", "bytes_sent", "link_up_mbps", "link_down_mbps"}, "port_mappings": [{"external_port","internal_client","internal_port","protocol","description","enabled","lease_s"}]}, "integrations": [{"id": "openwrt", "name": "OpenWrt (ubus)", "connected": false, "detail"}], "data": {"clients": Fact, "dhcp_leases": Fact, "arp": Fact, "wifi_clients": Fact, "guest_network": Fact, "port_forwards": Fact, "upnp_status": Fact, "dns_config": Fact, "firewall": Fact, "firmware": Fact, "parental_controls": Fact, "bandwidth_per_device": Fact, "signal_per_client": Fact}, "limitations": ["..."], "alternatives": ["..."]}`
- `POST /api/router/connect` body `{"adapter": "openwrt|tr064", "url", "username", "password"}` → `{"ok", "message"}`. Credentials stay in memory only.
- `POST /api/router/disconnect`
- `POST /api/router/refresh` → `{"job_id"}`

### History and exports
- `GET /api/history?days=30` → `{"daily": [{"date": "2026-11-30", "rx_bytes", "tx_bytes", "avg_latency_ms", "avg_loss_pct", "availability_pct", "devices_seen", "new_devices", "security_events"}], "monthly": [{"month": "2026-11", ...same}], "availability": {"pct", "outages": [{"start", "end", "seconds"}]}, "speedtests": [SpeedResult], "device_events": [{"ts","device_id","device_name","kind"}], "security_events": [{"ts","severity","title","device_id"}], "new_devices": [{"ts","device_id","device_name","vendor"}]}`
- `GET /api/export/{dataset}?format=csv|xlsx|pdf&days=30` where `dataset` is `devices|speedtests|traffic|device_events|security|report`. `report` supports `pdf|xlsx`. Unavailable formats (missing optional library) return 501 with a reason.

### Settings
- `GET /api/settings` / `PUT /api/settings` (partial update) →
```json
{"consent_active_scan": false, "consent_external_lookups": true, "consent_oui_download": false,
 "plan_download_mbps": null, "plan_upload_mbps": null,
 "monitor_interval_s": 1, "quality_interval_s": 5, "discovery_interval_s": 120,
 "retention_days": 365, "ping_target": "1.1.1.1",
 "dns_logger_enabled": false, "dns_logger_port": 5353, "dns_upstream": null,
 "agent_pairing_enabled": true, "bind_lan": false}
```
- `GET /api/settings/oui` → `{"entries": 1234, "source": "builtin|ieee", "updated": 0}`; `POST /api/settings/oui/update` → job (download IEEE registry; needs consent).
- `POST /api/data/purge` body `{"what": "all|dns|history"}`.

"""CSV, Excel and PDF exports. Excel needs openpyxl, PDF needs reportlab (both optional)."""

from __future__ import annotations

import csv
import io
import time
from datetime import datetime

from .facts import val
from .history import history

DATASETS = ("devices", "speedtests", "traffic", "device_events", "security", "report")


def _ts(t):
    return datetime.fromtimestamp(t).strftime("%Y-%m-%d %H:%M:%S") if t else ""


def _fact(f):
    v = val(f)
    if isinstance(v, list):
        v = ", ".join(map(str, v))
    if isinstance(f, dict) and f.get("status") == "inferred" and v is not None:
        return f"{v} (inferred)"
    return "" if v is None else v


def rows(engine, dataset: str, days: int = 30) -> tuple[list[str], list[list]]:
    inv = engine.inv
    if dataset == "devices":
        sec = {d["id"]: d for d in (engine.security_view().get("devices") or [])}
        cols = ["Name", "IP", "MAC", "Vendor", "Category", "OS", "Model", "Connection", "Online", "Known", "First seen", "Last seen",
                "Open ports", "Services", "Risk score", "Classification confidence", "Why uncertain"]
        out = []
        for d in sorted(inv.snapshot(), key=lambda d: tuple(int(x) if x.isdigit() else 0 for x in (d.get("ip") or "0").split("."))):
            out.append([inv.display_name(d), d.get("ip"), d.get("mac"), _fact(d.get("vendor")), _fact(d.get("category")), _fact(d.get("os")),
                        _fact(d.get("model")), _fact(d.get("connection_type")), "yes" if d.get("online") else "no", "yes" if d.get("known") else "no",
                        _ts(d.get("first_seen")), _ts(d.get("last_seen")), " ".join(str(p["port"]) for p in d.get("ports") or []),
                        "; ".join(sorted({s.get("type") for s in d.get("services") or [] if s.get("type")})),
                        (sec.get(d["id"]) or {}).get("score"), (d.get("classification") or {}).get("confidence"),
                        (d.get("classification") or {}).get("uncertain_reason") or ""])
        return cols, out
    if dataset == "speedtests":
        cols = ["Time", "Download Mbps", "Upload Mbps", "Idle latency ms", "Jitter ms", "Loaded latency (down) ms", "Loaded latency (up) ms",
                "Packet loss %", "Server", "ISP", "Public IP", "Wi-Fi link Mbps", "Diagnosis"]
        out = [[_ts(s["ts"]), s.get("download_mbps"), s.get("upload_mbps"), s.get("idle_latency_ms"), s.get("idle_jitter_ms"),
                s.get("loaded_latency_down_ms"), s.get("loaded_latency_up_ms"), s.get("packet_loss_pct"),
                " ".join(x for x in ((s.get("server") or {}).get("colo"), (s.get("server") or {}).get("city")) if x),
                s.get("isp"), s.get("public_ip"), s.get("wifi_link_mbps"), (s.get("diagnosis") or {}).get("summary")]
               for s in sorted(engine.speed_history(1000), key=lambda s: s["ts"]) if s["ts"] >= time.time() - days * 86400]
        return cols, out
    if dataset == "traffic":
        h = history(engine, days)
        cols = ["Date", "Downloaded (MB)", "Uploaded (MB)", "Avg latency ms", "Avg loss %", "Availability %", "Monitored hours",
                "Devices seen", "New devices", "Security events"]
        return cols, [[d["date"], round(d["rx_bytes"] / 1e6, 1), round(d["tx_bytes"] / 1e6, 1), d["avg_latency_ms"], d["avg_loss_pct"],
                       d["availability_pct"], d["monitored_hours"], d["devices_seen"], d["new_devices"], d["security_events"]] for d in h["daily"]]
    if dataset == "device_events":
        h = history(engine, days)
        return ["Time", "Device", "Device ID", "Event"], [[_ts(e["ts"]), e["device_name"], e["device_id"], e["kind"]] for e in h["device_events"]]
    if dataset == "security":
        s = engine.security_view()
        cols = ["Severity", "Title", "Device", "Category", "Evidence", "Explanation", "Recommendation", "Status", "First seen"]
        return cols, [[f["severity"], f["title"], f.get("device_name") or "", f.get("category"), " | ".join(e for e in f["evidence"] if e),
                       f["explanation"], f["recommendation"], f.get("status"), _ts(f.get("first_seen"))] for f in s.get("findings") or []]
    raise ValueError("unknown dataset")


def to_csv(cols, data) -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(cols)
    w.writerows(data)
    return buf.getvalue().encode("utf-8-sig")


def to_xlsx(sheets: dict[str, tuple[list, list]]) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font
    wb = Workbook()
    wb.remove(wb.active)
    for name, (cols, data) in sheets.items():
        ws = wb.create_sheet(name[:31])
        ws.append(cols)
        for c in ws[1]:
            c.font = Font(bold=True)
        for r in data:
            ws.append(["" if v is None else v for v in r])
        for i, col in enumerate(cols, 1):
            width = max([len(str(col))] + [len(str(r[i - 1])) for r in data[:200] if r[i - 1] is not None])
            ws.column_dimensions[ws.cell(1, i).column_letter].width = min(60, max(10, width + 2))
        ws.freeze_panes = "A2"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def to_pdf(title: str, sections: list[tuple[str, list, list]], summary: list[str]) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=landscape(A4), leftMargin=14 * mm, rightMargin=14 * mm, topMargin=14 * mm, bottomMargin=14 * mm,
                            title=title)
    ss = getSampleStyleSheet()
    cell = ss["BodyText"].clone("cell", fontSize=7, leading=8.5)
    story = [Paragraph(title, ss["Title"]), Paragraph(f"Generated {_ts(time.time())} on this computer. Values marked "
                                                      "'(inferred)' are derived by rules, not measured.", ss["Italic"]), Spacer(1, 6)]
    for s in summary:
        story.append(Paragraph(s, ss["BodyText"]))
    for i, (name, cols, data) in enumerate(sections):
        story += [Spacer(1, 10), Paragraph(name, ss["Heading2"])]
        if not data:
            story.append(Paragraph("No data.", ss["BodyText"]))
            continue
        tbl = [[Paragraph(f"<b>{c}</b>", cell) for c in cols]] + \
              [[Paragraph(str("" if v is None else v).replace("&", "&amp;").replace("<", "&lt;")[:400], cell) for v in r] for r in data[:400]]
        t = Table(tbl, repeatRows=1)
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f2f2f4")),
                               ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#d9d9de")),
                               ("VALIGN", (0, 0), (-1, -1), "TOP")]))
        story.append(t)
        if i < len(sections) - 1 and len(data) > 30:
            story.append(PageBreak())
    doc.build(story)
    return buf.getvalue()


def export(engine, dataset: str, fmt: str, days: int = 30) -> tuple[bytes, str, str]:
    """Returns (bytes, media type, filename)."""
    stamp = datetime.now().strftime("%Y%m%d-%H%M")
    if dataset not in DATASETS:
        raise ValueError("unknown dataset")
    if dataset == "report":
        sheets = {"Devices": rows(engine, "devices", days), "Security": rows(engine, "security", days),
                  "Speed tests": rows(engine, "speedtests", days), "Daily traffic": rows(engine, "traffic", days),
                  "Device events": rows(engine, "device_events", days)}
        if fmt == "csv":
            raise ValueError("The full report is available as PDF or Excel; export individual datasets as CSV.")
    else:
        cols, data = rows(engine, dataset, days)
    if fmt == "csv":
        return to_csv(cols, data), "text/csv; charset=utf-8", f"netintel-{dataset}-{stamp}.csv"
    if fmt == "xlsx":
        try:
            import openpyxl  # noqa
        except ImportError:
            raise NotImplementedError("Excel export needs the 'openpyxl' package: pip install openpyxl")
        payload = to_xlsx(sheets if dataset == "report" else {dataset.replace("_", " ").title(): (cols, data)})
        return payload, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", f"netintel-{dataset}-{stamp}.xlsx"
    if fmt == "pdf":
        try:
            import reportlab  # noqa
        except ImportError:
            raise NotImplementedError("PDF export needs the 'reportlab' package: pip install reportlab")
        if dataset == "report":
            n = engine.network_view()
            sec = engine.security_view()
            live = engine.monitor.snapshot()
            iface = n.get("interface") or {}
            summary = [f"<b>Network</b>: {_fact(iface.get('cidr'))} via {_fact(iface.get('name'))} ({_fact(iface.get('type'))}), "
                       f"gateway {_fact(n.get('gateway'))}, DNS {_fact(n.get('dns_servers'))}.",
                       f"<b>Internet</b>: public IP {_fact((n.get('public') or {}).get('ip')) or 'not looked up'}, ISP "
                       f"{_fact((n.get('public') or {}).get('isp')) or 'unknown'}; latency "
                       f"{round(live['latency_internet_ms'], 1) if live.get('latency_internet_ms') else 'n/a'} ms.",
                       f"<b>Security score</b>: {sec.get('score') if sec.get('score') is not None else 'not assessed'} "
                       f"({sec.get('grade') or '-'}). {sec.get('summary')}",
                       f"<b>Devices</b>: {len(engine.inv.snapshot())} known to NetIntel, "
                       f"{sum(1 for d in engine.inv.snapshot() if d.get('online'))} online now."]
            sections = [(k, *v) for k, v in sheets.items()]
            return to_pdf("Home Network Intelligence Report", sections, summary), "application/pdf", f"netintel-report-{stamp}.pdf"
        return to_pdf(f"NetIntel: {dataset.replace('_', ' ')}", [(dataset.replace("_", " ").title(), cols, data)], []), \
            "application/pdf", f"netintel-{dataset}-{stamp}.pdf"
    raise ValueError("format must be csv, xlsx or pdf")

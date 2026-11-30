"""Command line: `python -m netintel serve` or `python -m netintel assess`."""

from __future__ import annotations

import argparse
import logging
import sys


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="netintel", description="Local home-network intelligence dashboard")
    sub = ap.add_subparsers(dest="cmd")
    s = sub.add_parser("serve", help="Start the dashboard (default)")
    s.add_argument("--port", type=int, default=8640)
    s.add_argument("--lan", action="store_true", help="Also listen on the local network (phones, agents); requires the access key")
    s.add_argument("--debug", action="store_true")
    a = sub.add_parser("assess", help="Run the read-only environment assessment and print a Markdown report")
    a.add_argument("--active", action="store_true", help="Also sweep the subnet and check well-known ports (you consent by passing this)")
    a.add_argument("--speedtest", action="store_true", help="Also run an internet speed test (Cloudflare)")
    a.add_argument("--no-external", action="store_true", help="Do not contact any external service")
    a.add_argument("--out", help="Where to save the report (default ~/.netintel/assessment-*.md)")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if getattr(args, "debug", False) else logging.WARNING,
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    if args.cmd == "assess":
        from .assess import run
        print(run(active=args.active, speed=args.speedtest, external=not args.no_external, out=args.out))
        return 0

    port = getattr(args, "port", 8640)
    try:
        import uvicorn
    except ImportError:
        print("Missing dependency: pip install -r requirements.txt", file=sys.stderr)
        return 1
    from .core import Engine
    from .server import create_app
    engine = Engine(port=port)
    lan = getattr(args, "lan", False) or bool(engine.settings.get("bind_lan"))
    if getattr(args, "lan", False):
        engine.settings.update({"bind_lan": True})
    engine.start()
    app = create_app(engine, port)
    host = "0.0.0.0" if lan else "127.0.0.1"
    app.state.listening_lan = lan
    print(f"\n  NetIntel dashboard:  http://127.0.0.1:{port}")
    if lan:
        ip = engine.net.get("_ipv4") or "<this-computer-ip>"
        print(f"  From your network:   http://{ip}:{port}/?key={app.state.access_key}")
        print("  (Keep that link private: it grants access to the dashboard.)")
    print("  Data is stored only in", engine.db.path, "\n")
    try:
        uvicorn.run(app, host=host, port=port, log_level="warning")
    finally:
        engine.stop()
    return 0


if __name__ == "__main__":
    sys.exit(main())

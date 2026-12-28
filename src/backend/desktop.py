"""Private desktop transport. Only the Tauri parent holds the input/output pipes."""

import asyncio
import json
import os
import re
import sys
import threading
import time
from urllib.parse import urlsplit

import httpx


async def dispatch(client, message):
    target = message["path"]
    url = urlsplit(target)
    if target == "/desktop/automatic":
        from app.services import automatic

        try:
            state = automatic.manager.command(message["payload"], message.get("destination"))
            return {"status": 200, "body": json.dumps(state)}
        except ValueError as exc:
            return {"status": 400, "body": json.dumps({"detail": str(exc)})}
        except OSError:
            return {"status": 409, "body": '{"detail":"Check folder access and disk space."}'}
    if target == "/api/dashboard/download":
        # Native WebViews have inconsistent blob download support. Use a fixed destination.
        import base64
        import os
        from pathlib import Path

        from app.services.transfers import desktop_save, reserve_download

        try:
            if "token" in message["payload"]:
                return {
                    "status": 200,
                    "body": json.dumps(
                        desktop_save(message["payload"], message.get("destination"))
                    ),
                }
            folder = Path.home() / "Downloads"
            folder.mkdir(exist_ok=True)
            data = base64.b64decode(message["payload"]["file"], validate=True)
            fd, file = reserve_download(folder)
            try:
                with os.fdopen(fd, "wb") as handle:
                    handle.write(data)
            except OSError:
                file.unlink(missing_ok=True)
                raise
            return {"status": 200, "body": json.dumps({"name": file.name})}
        except (OSError, ValueError, KeyError):
            return {"status": 400, "body": '{"detail":"Could not save the backup."}'}
    if (
        url.scheme
        or url.netloc
        or url.path
        not in {
            "/api/dashboard",
            "/api/dashboard/goals",
            "/api/dashboard/planner",
            "/api/dashboard/rates",
            "/api/dashboard/storage",
            "/api/dashboard/constellations",
        }
    ):
        return {"status": 404, "body": ""}
    payload = message.get("payload")
    response = (
        await client.get(target) if payload is None else await client.post(target, json=payload)
    )
    return {"status": response.status_code, "body": response.text}


async def main():
    # Libraries can print status messages. Keep them out of the JSON protocol.
    output, sys.stdout = sys.stdout, sys.stderr
    from pathlib import Path

    from app.desktop_ledger import prepare
    from app.migrations.access import StartupError, reserve

    try:
        with reserve(Path.cwd() / "lumen.db"):
            identity = prepare(Path.cwd())
            await serve(output, identity)
    except StartupError as exc:
        # Stay on the pipe to report the same actionable failure on retries.
        # Never dispatch commands, schedule jobs or serve a fallback database.
        reply = json.dumps({"status": 503, "body": json.dumps({"detail": str(exc)})})
        while await asyncio.to_thread(sys.stdin.buffer.readline):
            print(reply, file=output, flush=True)


async def serve(output, identity):
    before = time.perf_counter()

    def mark(stage):
        if os.environ.get("LUMEN_TIMINGS"):
            print(
                f"Ledger {stage}: {(time.perf_counter() - before) * 1000:.0f} ms", file=sys.stderr
            )

    os.environ["LUMEN_DESKTOP"] = "1"

    from app.main import app, startup_refresh
    from app.services import automatic

    stopped = threading.Event()

    def refresh_then_schedule(currency):
        try:
            startup_refresh(currency)
        finally:
            automatic.manager.ready = True
            while not stopped.is_set():
                try:
                    automatic.manager.command({"action": "tick"})
                except Exception:
                    print("Automatic backup unavailable", file=sys.stderr)
                stopped.wait(60)

    mark("imports")
    app.state.desktop = True
    app.state.identity = identity
    refresh = None

    async with app.router.lifespan_context(app):
        mark("database ready")
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
            base_url="http://local",
            trust_env=False,
        ) as client:
            while line := await asyncio.to_thread(sys.stdin.buffer.readline):
                try:
                    message = json.loads(line)
                    reply = await dispatch(client, message)
                except Exception:
                    reply = {"status": 500, "body": ""}
                print(json.dumps(reply), file=output, flush=True)
                if (
                    refresh is None
                    and reply["status"] == 200
                    and message.get("path") == "/api/dashboard"
                    and message.get("payload") is None
                ):
                    mark("first dashboard")
                    currency = str(message.get("startupCurrency", "USD"))
                    if not re.fullmatch("[A-Z]{3}", currency):
                        currency = "USD"
                    refresh = threading.Timer(0.3, refresh_then_schedule, args=(currency,))
                    refresh.daemon = True
                    refresh.start()
            stopped.set()
            if refresh:
                refresh.cancel()


if __name__ == "__main__":
    asyncio.run(main())

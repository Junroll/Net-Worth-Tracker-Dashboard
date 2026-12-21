"""Private desktop transport. Only the Tauri parent holds the input/output pipes."""

import asyncio
import json
import sys
from urllib.parse import urlsplit

import httpx


async def dispatch(client, message):
    target = message["path"]
    url = urlsplit(target)
    if target == "/api/dashboard/download":
        # Native WebViews have inconsistent blob download support. Use a fixed destination.
        import base64
        import os
        from datetime import UTC, datetime
        from pathlib import Path

        try:
            if "token" in message["payload"]:
                from app.services.transfers import desktop_save

                return {"status": 200, "body": json.dumps(desktop_save(message["payload"]))}
            folder = Path.home() / "Downloads"
            folder.mkdir(exist_ok=True)
            file = folder / datetime.now(UTC).strftime("Lumen-%Y%m%d-%H%M%S-%f.lumen")
            data = base64.b64decode(message["payload"]["file"], validate=True)
            with os.fdopen(
                os.open(file, os.O_CREAT | os.O_WRONLY | os.O_EXCL, 0o600), "wb"
            ) as handle:
                handle.write(data)
            return {"status": 200, "body": json.dumps({"name": file.name})}
        except (OSError, ValueError, KeyError):
            return {"status": 400, "body": '{"detail":"Could not save to Downloads."}'}
    if (
        url.scheme
        or url.netloc
        or url.path
        not in {
            "/api/dashboard",
            "/api/dashboard/goals",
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
    from app.main import app

    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
            base_url="http://local",
            trust_env=False,
        ) as client:
            while line := await asyncio.to_thread(sys.stdin.buffer.readline):
                try:
                    reply = await dispatch(client, json.loads(line))
                except Exception:
                    reply = {"status": 500, "body": ""}
                print(json.dumps(reply), file=output, flush=True)


if __name__ == "__main__":
    asyncio.run(main())

"""Synthetic source sidecar and optional timing drill. Never accept a profile argument."""

import asyncio
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from contextlib import closing
from datetime import timedelta
from pathlib import Path
from statistics import median
from threading import Timer
from unittest.mock import Mock

from reference_env import Clock, command, isolated, prepare
from reference_json import assert_json

BASE = "/api/dashboard"


def elapsed(start):
    return round(1000 * (time.perf_counter() - start), 2)


def seed(days, symbols):
    prepare()
    from fastapi.testclient import TestClient

    from app import storage
    from app.database import SessionLocal, engine
    from app.main import app
    from app.services import snapshots

    storage.initialize(engine)
    today = Clock.now().date()
    start = str(today - timedelta(days=min(days, 365)))
    with closing(TestClient(app)) as client:
        for fields in (
            dict(name="Bank", type="Checking", amount=500),
            dict(name="Trades", type="Brokerage", stocks={"S0": [2, 10]}),
        ):
            response = client.post(BASE, json=dict(op="create", day=start, **fields))
            assert response.status_code == 200
    dates = [str(today - timedelta(days=d)) for d in range(days, 0, -1)]
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO equity_history(ticker,date,trading_date,interval,close_price) "
            "VALUES(?,?,?,'1d',12)",
            [(f"S{i}", day, day) for i in range(symbols) for day in dates],
        )
    rebuilds = []
    for _ in range(3):
        with SessionLocal() as db:
            before = time.perf_counter()
            assert snapshots.refresh(db, force=True)
            rebuilds.append(elapsed(before))
    engine.dispose()
    print(json.dumps(dict(rebuild=rebuilds, bytes=Path("lumen.db").stat().st_size)))


def serve(mode):
    prepare(seeded=True)
    import desktop
    from app import main
    from app.services import fx, market_data

    sys._lumen_identity = (Path.cwd().name, Path.cwd().name == "app.lumen.lab")
    main.BackgroundScheduler = Mock()
    main.snapshots.pending.schedule = lambda: None
    market_data.datetime = Clock

    def offline(*args, **kwargs):
        import httpx

        raise httpx.ConnectError("Offline fixture")

    fx.httpx.get = offline

    def history(*args, **kwargs):
        if mode == "delayed" and not Path("release").exists():
            Path("waiting").touch()
            wait_for(Path("release"))
        if mode == "offline":
            raise OSError("Offline fixture")
        return []

    market_data.local_provider = Mock(history=history)
    refresh = main.startup_refresh

    def measured(currency):
        Path("currency").write_text(currency)
        refresh(currency)
        Path("done").touch()

    main.startup_refresh = measured
    asyncio.run(desktop.main())


def wait_for(path):
    deadline = time.monotonic() + 30
    while not path.exists():
        if time.monotonic() > deadline:
            raise TimeoutError(path.name)
        time.sleep(0.01)


def sample(root, mode, lab, days=1000, symbols=10, currency="CAD"):
    folder = root / ("app.lumen.lab" if lab else "app.lumen.local")
    folder.mkdir(parents=True)
    env = isolated(folder / "home")
    seed_result = subprocess.run(
        command("reference_bench.py", "seed", str(days), str(symbols)),
        cwd=folder,
        env=env,
        check=True,
        capture_output=True,
        timeout=60,
    )
    stats = json.loads(seed_result.stdout)
    env["LUMEN_TIMINGS"] = "1"
    start = time.perf_counter()
    with (
        (folder / "service.log").open("w") as log,
        subprocess.Popen(
            command("reference_bench.py", mode),
            cwd=folder,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=log,
            text=True,
        ) as child,
    ):
        # Bound a blocked pipe independently of the performance measurements.
        watchdog = Timer(60, child.kill)
        watchdog.start()

        def exchange(path=BASE, status=200, **fields):
            print(json.dumps(dict(path=path, **fields)), file=child.stdin, flush=True)
            reply = json.loads(child.stdout.readline())
            assert reply["status"] == status, reply
            return json.loads(reply["body"]) if reply["body"] else None

        try:
            first = exchange(startupCurrency=currency)
            stats["spawnToDashboard"] = elapsed(start)
            assert_json(first["quotes"], {"S0": 12}, "$.quotes")
            assert_json(
                first["historyCache"]["totals"]["2026-01-30"],
                [524, 524, 0],
                '$.historyCache.totals["2026-01-30"]',
            )
            policy = exchange("/desktop/automatic", payload=dict(action="status"))
            assert_json(policy["enabled"], False, "$.enabled")
            assert "detail" in exchange("/desktop/automatic", 400, payload=dict(action="folder"))
            assert "detail" in exchange(BASE + "/download", 400, payload=dict(file="!"))
            if mode == "delayed":
                wait_for(folder / "waiting")
                before = time.perf_counter()
                cached = exchange()
                stats["whileBlocked"] = elapsed(before)
                assert_json(cached, first)
                assert not (folder / "done").exists()
                (folder / "release").touch()
            wait_for(folder / "done")
            assert (folder / "currency").read_text() == ("CAD" if currency == "CAD" else "USD")
            reads, saves = [], []
            for i in range(5):
                before = time.perf_counter()
                current = exchange()
                reads.append(elapsed(before))
                assert_json(current["quotes"], first["quotes"], "$.quotes")
                assert len(current["events"]) == 2 + i
                before = time.perf_counter()
                saved = exchange(
                    payload=dict(
                        op="transaction", key="i1", type="Deposit", amount=1, day="2026-01-31"
                    )
                )
                saves.append(elapsed(before))
                assert_json(saved, {"key": "i1"})
            stats.update(read=median(reads), save=median(saves))
            proc = Path(f"/proc/{child.pid}/status")
            if proc.exists():
                stats["peakKiB"] = int(proc.read_text().split("VmHWM:")[1].split()[0])
            child.stdin.close()
            assert child.wait(timeout=15) == 0
        finally:
            watchdog.cancel()
            if child.poll() is None:
                child.kill()
    log = (folder / "service.log").read_text()
    assert ("Market provider unavailable" in log) == (mode == "offline")
    stats["internal"] = [line for line in log.splitlines() if line.startswith("Ledger ")]
    return stats, first


def browser(data, executable):
    # Optional external test interpreter. Intercept every URL, including static assets.
    from playwright.sync_api import sync_playwright

    dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"

    def handle(route):
        url = route.request.url
        path = url.removeprefix("http://lumen.test/")
        if path == "api/dashboard":
            route.fulfill(json=data)
        elif path.startswith(("assets/", "lumen/")) or not path:
            file = (dist / (path or "index.html")).resolve()
            assert file.is_relative_to(dist.resolve())
            route.fulfill(path=file)
        else:
            route.abort()

    with sync_playwright() as api:
        chromium = api.chromium.launch(executable_path=executable)
        page = chromium.new_page(timezone_id="America/New_York")
        page.route("**/*", handle)
        page.add_init_script("""{
          const Real = Date, now = Real.parse('2026-01-31T17:00:00Z')
          window.Date = class extends Real {
            constructor(...args) { super(...(args.length ? args : [now])) }
            static now() { return now }
          }
        }""")
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        print(chromium.version)
        for _ in range(4):
            page.goto("http://lumen.test/", wait_until="commit")
            print(
                page.evaluate("""async () => {
              while (!(document.querySelector('aside .logo') && document.querySelector('#app .hero')
                       && !document.querySelector('#launchScreen'))) {
                if (performance.now()>15000) throw Error('Overview unavailable')
                await new Promise(requestAnimationFrame)
              }
              await new Promise(requestAnimationFrame)
              return [performance.now(), performance.getEntriesByName('ledger-to-view')[0].duration]
            }""")
            )
            assert not errors, errors
            assert "524" in page.locator("#app .hero").first.inner_text()
        chromium.close()


if __name__ == "__main__":
    if len(sys.argv) == 1:
        with tempfile.TemporaryDirectory() as temp:
            for mode in ("offline", "delayed"):
                for i in range(3):
                    stats, data = sample(Path(temp) / mode / str(i), mode, True)
                    print(mode, stats, flush=True)
            if os.getenv("LUMEN_TEST_BROWSER"):
                executable = shutil.which(os.environ["LUMEN_TEST_BROWSER"])
                assert executable
                subprocess.run(
                    [os.environ["LUMEN_TEST_PYTHON"], __file__, "browser", executable],
                    input=json.dumps(data),
                    text=True,
                    check=True,
                    timeout=90,
                )
    elif sys.argv[1] == "browser":
        browser(json.load(sys.stdin), sys.argv[2])
    elif sys.argv[1] == "seed":
        seed(int(sys.argv[2]), int(sys.argv[3]))
    else:
        serve(sys.argv[1])

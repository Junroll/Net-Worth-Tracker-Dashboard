import asyncio

import httpx

from desktop import dispatch


def test_desktop_transport_limits_requests_and_preserves_status():
    requests = []

    def handle(request):
        requests.append((request.method, request.url.path, request.url.query))
        return httpx.Response(204)

    async def run():
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(handle), base_url="http://local"
        ) as client:
            assert await dispatch(client, {"path": "/api/dashboard?since_quotes=7"}) == {
                "status": 204,
                "body": "",
            }
            await dispatch(client, {"path": "/api/dashboard/goals", "payload": {}})
            for path in ("/api/ledger", "https://other.invalid/api/dashboard"):
                assert (await dispatch(client, {"path": path}))["status"] == 404

    asyncio.run(run())
    assert requests == [
        ("GET", "/api/dashboard", b"since_quotes=7"),
        ("POST", "/api/dashboard/goals", b""),
    ]


def test_no_provider_imports_on_startup():
    import subprocess
    import sys

    subprocess.run(
        [
            sys.executable,
            "-c",
            "import app.main, sys; assert not {'pandas','yfinance'} & sys.modules.keys()",
        ],
        check=True,
    )

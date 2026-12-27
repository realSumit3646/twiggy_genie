"""Tests use a running server and a throwaway database.

REST calls go over HTTP. MCP calls use the official client against the same running app, but in-process: some antivirus
tools rewrite plain-HTTP responses on localhost /mcp. Set TEST_DATABASE_URL to run the same tests on Postgres.
"""

import asyncio
import os
import socket
import tempfile
import threading
import time
from pathlib import Path

_tmp = Path(tempfile.mkdtemp(prefix="twiggy-test-"))
os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL") or f"sqlite:///{(_tmp / 'test.db').as_posix()}"
os.environ["PUBLIC_URL"] = "http://localhost:8000"

import httpx2  # noqa: E402
import pytest  # noqa: E402
import uvicorn  # noqa: E402
from mcp import Client  # noqa: E402
from mcp.client.streamable_http import streamable_http_client  # noqa: E402

from backend.app.main import app  # noqa: E402

MCP_URL = "http://localhost:8000/mcp"
_loop = asyncio.new_event_loop()


def on_server(coroutine):
    """Run a coroutine on the server's own event loop and wait for the result."""
    return asyncio.run_coroutine_threadsafe(coroutine, _loop).result(30)


def in_process(headers: dict | None = None) -> httpx2.AsyncClient:
    return httpx2.AsyncClient(transport=httpx2.ASGITransport(app=app), headers=headers or {}, timeout=30)


def mcp_status(authorization: str | None) -> int:
    """HTTP status of a bare tools/list request."""

    async def run():
        headers = {"Accept": "application/json, text/event-stream"}
        if authorization:
            headers["Authorization"] = authorization
        async with in_process(headers) as http:
            body = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
            return (await http.post(MCP_URL, json=body)).status_code

    return on_server(run())


@pytest.fixture(scope="session")
def base_url():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    server = uvicorn.Server(uvicorn.Config(app, log_level="warning"))
    thread = threading.Thread(target=lambda: _loop.run_until_complete(server.serve(sockets=[sock])), daemon=True)
    thread.start()
    deadline = time.time() + 60
    while not server.started:
        assert thread.is_alive() and time.time() < deadline, "the server did not start"
        time.sleep(0.02)
    yield f"http://127.0.0.1:{sock.getsockname()[1]}"
    server.should_exit = True
    thread.join(10)


class Person:
    """A fresh user, created the way the hidden tests do it."""

    def __init__(self, base_url: str, **profile):
        self.http = httpx2.Client(base_url=base_url, timeout=30)
        response = self.http.post("/api/eval/token", json=profile)
        assert response.status_code == 200, response.text
        self.token = response.json()["token"]
        self.http.headers["Authorization"] = f"Bearer {self.token}"

    def mcp(self, action):
        async def run():
            async with in_process({"Authorization": f"Bearer {self.token}"}) as http:
                async with Client(streamable_http_client(MCP_URL, http_client=http)) as client:
                    return await action(client)

        return on_server(run())

    def call(self, name: str, **args):
        return self.mcp(lambda client: client.call_tool(name, args))

    def ok(self, name: str, **args) -> dict:
        result = self.call(name, **args)
        assert not result.is_error, result.content
        return result.structured_content

    def refused(self, name: str, **args) -> str:
        result = self.call(name, **args)
        assert result.is_error, f"{name} should have been refused, got {result.structured_content}"
        return result.content[0].text


@pytest.fixture
def person(base_url):
    def make(diet="nonveg", allergens=(), city="Bengaluru", budget=500) -> Person:
        return Person(base_url, diet=diet, allergens=list(allergens), city=city, budget=budget)

    return make

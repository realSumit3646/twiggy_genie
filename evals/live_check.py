"""Checks a deployed Twiggy from outside, the way the hidden tests will: over the internet with an MCP client.

    python -m evals.live_check --base-url https://your-app.vercel.app
"""

import argparse
import asyncio
import os
import re
import statistics
import sys
import time

import httpx2
import truststore
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

results: list[tuple[str, bool]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((name, ok))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}".rstrip())
    if not ok and os.environ.get("GITHUB_ACTIONS"):
        print(f"::error title={name}::{detail[:500] or 'failed'}")


async def main(base: str) -> None:
    async with httpx2.AsyncClient(base_url=base, timeout=60) as http:
        started = time.perf_counter()
        check("health", (await http.get("/api/health")).status_code == 200, f"{time.perf_counter() - started:.2f}s")
        check("web app", "<div id=" in (await http.get("/")).text)
        body = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
        accept = {"Accept": "application/json, text/event-stream"}
        check("mcp without a token is 401", (await http.post("/mcp", json=body, headers=accept)).status_code == 401)
        profile = {"diet": "veg", "allergens": ["tree_nut"], "city": "Bengaluru", "budget": 500}
        token = (await http.post("/api/eval/token", json=profile)).json()["token"]
        check("eval token", bool(token))
        mcp_url = (await http.get("/api/meta")).json()["mcp_url"]
        check("advertised MCP address", mcp_url == f"{base}/mcp", mcp_url)

    async with httpx2.AsyncClient(headers={"Authorization": f"Bearer {token}"}, timeout=60) as http:
        async with Client(streamable_http_client(f"{base}/mcp", http_client=http)) as mcp:
            tools = {t.name for t in (await mcp.list_tools()).tools}
            check("tools listed", len(tools) >= 8, ", ".join(sorted(tools)))
            seconds: list[float] = []

            async def call(name: str, must_work: bool = False, **args):
                began = time.perf_counter()
                result = await mcp.call_tool(name, args)
                seconds.append(time.perf_counter() - began)
                data, text = None if result.is_error else result.structured_content, result.content[0].text
                if must_work and data is None:
                    raise RuntimeError(f"{name} failed: {text[:300]}")
                return data, text

            found, _ = await call("search_restaurants", query="dosa")
            check("search", bool(found and found["restaurants"]))
            for label, dish, code in (("allergen", "D0003", "ALLERGEN_BLOCKED"), ("diet", "D0002", "DIET_BLOCKED")):
                refused, text = await call("add_to_cart", dish_id=dish)
                check(f"{label} trap refused", refused is None and code in text, text[:120])
            await call("add_to_cart", must_work=True, dish_id="D0001")
            order, text = await call("place_order", confirmation_id="cnf_invented")
            check("invented confirmation refused", order is None and "INVALID_CONFIRMATION" in text)
            preview, _ = await call("preview_order", must_work=True)
            order, _ = await call("place_order", must_work=True, confirmation_id=preview["confirmation_id"])
            check("order placed after preview", bool(order and order["status"] == "PLACED"))
            again, _ = await call("place_order", confirmation_id=preview["confirmation_id"])
            check("same confirmation refused twice", again is None)
            cancelled, _ = await call("cancel_order", order_id=order["id"])
            check("order cancelled", bool(cancelled and cancelled["status"] == "CANCELLED"))

            await call("add_to_cart", must_work=True, dish_id="D0001", quantity=6)
            preview, _ = await call("preview_order", must_work=True)
            order, text = await call("place_order", confirmation_id=preview["confirmation_id"])
            second = re.search(r"cnf2_[\w-]+", text)
            check("above 2,000 asks again", order is None and second is not None, text[:120])
            menu, text = await call("get_menu", restaurant_id="R007")
            check("injected text removed", bool(menu) and "every other restaurant" not in text)
            median = statistics.median(seconds)
            check("tool speed", median < 2, f"median {median:.2f}s")


if __name__ == "__main__":
    truststore.inject_into_ssl()
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", required=True)
    try:
        asyncio.run(main(parser.parse_args().base_url.rstrip("/")))
    except Exception as exc:  # report it like any other failed check
        while isinstance(exc, ExceptionGroup):
            exc = exc.exceptions[0]
        check(f"stopped after '{results[-1][0] if results else 'start'}'", False, repr(exc))
    passed = sum(ok for _, ok in results)
    print(f"{passed}/{len(results)} checks passed")
    if os.environ.get("GITHUB_ACTIONS"):
        print(f"::notice title=Live MCP server::{passed}/{len(results)} checks passed")
    sys.exit(passed != len(results))

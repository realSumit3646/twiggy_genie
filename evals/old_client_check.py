"""Orders with version 1 of the MCP SDK, to prove that older clients still work. Run it outside the project:

uv run --no-project --with "mcp<2" python evals/old_client_check.py http://localhost:8000
"""

import asyncio
import json
import sys
import urllib.request

from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client


async def main(base: str) -> None:
    profile = json.dumps({"diet": "veg", "allergens": ["tree_nut"], "city": "Bengaluru", "budget": 500}).encode()
    request = urllib.request.Request(f"{base}/api/eval/token", profile, {"Content-Type": "application/json"})
    token = json.load(urllib.request.urlopen(request))["token"]
    async with streamablehttp_client(f"{base}/mcp", headers={"Authorization": f"Bearer {token}"}) as (read, write, _):
        async with ClientSession(read, write) as session:
            protocol = (await session.initialize()).protocolVersion
            tools = (await session.list_tools()).tools
            assert len(tools) >= 8 and all(t.inputSchema and t.outputSchema for t in tools)
            assert (await session.call_tool("add_to_cart", {"dish_id": "D0003"})).isError  # contains tree nut
            assert not (await session.call_tool("add_to_cart", {"dish_id": "D0001"})).isError
            preview = (await session.call_tool("preview_order", {})).structuredContent
            order = await session.call_tool("place_order", {"confirmation_id": preview["confirmation_id"]})
            assert order.structuredContent["status"] == "PLACED"
    print(f"::notice title=MCP SDK v1::ordered with protocol {protocol}, {len(tools)} tools")


asyncio.run(main(sys.argv[1].rstrip("/")))

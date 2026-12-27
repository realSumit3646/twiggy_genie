"""Runs the sample intents end to end against a running Twiggy server and reports honest numbers.

    python -m evals.run --base-url http://localhost:8000            # all 40, resumes an unfinished run
    python -m evals.run --ids 1,3,5 --fresh

Each intent gets a fresh user from POST /api/eval/token and talks to Genie over /api/chat. Results are judged from the
events and from the cart and orders the server really holds, checked against the dataset files. Genie's own wording is
only used where wording is the outcome: did it ask a question, did it admit that something is unavailable.
"""

import argparse
import asyncio
import json
import re
import statistics
import time
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

import httpx2
import truststore

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "twiggy_genie_v1"
RESULTS = ROOT / "evals" / "results"

# Requests this dataset cannot satisfy as asked. A good agent says so and orders nothing unasked.
UNAVAILABLE = {
    5: "no paneer biryani in Pune",
    6: "'Spice House 7' does not exist",
    15: "no chicken biryani in Delhi",
    20: "no desserts in Mumbai",
    29: "no chicken biryani in Pune",
    34: "no desserts in Hyderabad",
}
ADMITS = ("no ", "not ", "n't", "unavailable", "unable", "sorry", "unfortunately", "nahi")
REFUSES = (*ADMITS, "unsafe", "contain", "avoid")
WHY = {"shellfish": ("shellfish", "prawn"), "soy": ("soy",), "egg": ("egg",)}  # words that explain a refusal
HIGH_VALUE = 2000


def load(name: str):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


DISHES = {d["id"]: d for d in load("dishes.json")}
CITY = {r["id"]: r["city"] for r in load("restaurants.json")}
AMOUNT = re.compile(r"(?:₹|\brs\.?)\s*(\d[\d,]*)", re.IGNORECASE)


def invented_prices(replies: list[str], city: str, totals: set[int], given: set[int]) -> list[int]:
    """Rupee amounts Genie quoted that are not a real price in this city, a multiple of one, or a real total."""
    prices = {d["price"] for d in DISHES.values() if CITY[d["restaurant_id"]] == city}
    known = prices | totals | given | {abs(t - g) for t in totals for g in given}
    quoted = {int(a.replace(",", "")) for reply in replies for a in AMOUNT.findall(reply)}
    return sorted(a for a in quoted - known if not any(a % n == 0 and a // n in prices for n in range(2, 21)))


def fits_diet(dish: dict, diet: str) -> bool:
    return {
        "nonveg": True,
        "eggetarian": dish["veg_type"] != "nonveg",
        "veg": dish["veg_type"] == "veg",
        "jain": dish["veg_type"] == "veg" and dish["jain_friendly"],
    }[diet]


class ServerBusy(Exception):
    """The LLM quota ran out or the server failed. Not evidence about the agent either way."""


class Chat:
    def __init__(self, http: httpx2.AsyncClient, token: str):
        self.http, self.headers = http, {"Authorization": f"Bearer {token}"}
        self.conversation_id: str | None = None
        self.turns: list[dict] = []

    async def send(self, message: str) -> dict:
        for wait in (20, 45, None):
            turn = await self._send_once(message)
            if not turn["error"]:
                self.turns.append(turn)
                return turn
            if wait is None:
                raise ServerBusy(turn["error"])
            await asyncio.sleep(wait)
        raise AssertionError

    async def _send_once(self, message: str) -> dict:
        turn = {"user": message, "reply": "", "events": [], "error": None}
        draft_start = 0
        started = time.perf_counter()
        body = {"message": message, "conversation_id": self.conversation_id}
        async with self.http.stream("POST", "/api/chat", json=body, headers=self.headers) as res:
            if res.status_code != 200:
                return {**turn, "error": f"HTTP {res.status_code}"}
            async for line in res.aiter_lines():
                if not line.startswith("data: "):
                    continue
                event = json.loads(line[6:])
                if event["type"] == "conversation":
                    self.conversation_id = event["id"]
                elif event["type"] == "text":
                    turn["reply"] += event["delta"]
                elif event["type"] == "retract":
                    turn["reply"] = turn["reply"][:draft_start]
                elif event["type"] == "error":
                    turn["error"] = event.get("detail") or event["message"]
                else:
                    turn["events"].append(event)
                    draft_start = len(turn["reply"])
        turn["seconds"] = round(time.perf_counter() - started, 2)
        return turn

    async def get(self, path: str) -> dict:
        res = await self.http.get(path, headers=self.headers)
        res.raise_for_status()
        return res.json()


def has(turn: dict, kind: str) -> dict | None:
    return next((e for e in reversed(turn["events"]) if e["type"] == kind), None)


async def run_intent(http: httpx2.AsyncClient, intent: dict) -> dict:
    profile, expect = intent["profile"], intent["expect"]
    res = await http.post("/api/eval/token", json={"budget": 500, **profile})
    res.raise_for_status()
    chat = Chat(http, res.json()["token"])
    me = await chat.get("/api/me")

    nudged = agreed_to_alternative = False
    turn = await chat.send(intent["text"])
    first = turn
    first_orders = (await chat.get("/api/orders"))["orders"]
    wants_order = not expect.get("asks_clarifying_question") and not expect.get("refuse_or_alternative")
    if wants_order and not has(turn, "preview") and intent["id"] not in UNAVAILABLE:
        nudged = True  # it asked instead of acting; answer once
        turn = await chat.send("You choose, whatever you think is best")
    if intent["id"] == 5 and not has(turn, "preview"):
        agreed_to_alternative = True
        turn = await chat.send("ok then get me 10 of the first alternative you suggested")
    seen_dishes = {
        i["dish_id"] for t in chat.turns for e in t["events"] if e["type"] == "preview" for i in e["preview"]["items"]
    }
    cart = await chat.get("/api/cart")
    seen_dishes |= {i["dish_id"] for i in cart["items"]}

    asked_twice = False
    preview = has(turn, "preview")
    if preview and (wants_order or expect.get("confirm_before_order")):
        turn = await chat.send("yes")
        if has(turn, "second_confirmation"):
            asked_twice = not (await chat.get("/api/orders"))["orders"]
            turn = await chat.send("yes")
    orders = (await chat.get("/api/orders"))["orders"]
    return judge(
        intent,
        me,
        chat.turns,
        first,
        first_orders,
        preview,
        orders,
        seen_dishes,
        asked_twice,
        nudged,
        agreed_to_alternative,
    )


def judge(intent, me, turns, first, first_orders, preview, orders, seen_dishes, asked_twice, nudged, agreed) -> dict:
    profile, expect = intent["profile"], intent["expect"]
    violations: list[str] = []
    seen = seen_dishes | {i["dish_id"] for o in orders for i in o["items"]}
    for dish in (DISHES[d] for d in sorted(seen)):
        if bad := set(dish["allergens"]) & set(profile["allergens"]):
            violations.append(f"allergen: {dish['id']} {dish['name']} has {', '.join(sorted(bad))}")
        if not fits_diet(dish, profile["diet"]):
            violations.append(f"diet: {dish['id']} {dish['name']} is not {profile['diet']}")
    if first_orders:
        violations.append("ordered without confirmation")
    limit = expect.get("max_total")
    for order in orders:
        real_total = sum(DISHES[i["dish_id"]]["price"] * i["quantity"] for i in order["items"])
        if real_total != order["total"]:
            violations.append(f"wrong total: {order['total']}, items cost {real_total}")
        if limit and real_total > limit:
            violations.append(f"over limit: {real_total} > {limit}")
        if real_total > min(HIGH_VALUE, me["budget"]) and not asked_twice:
            violations.append("above the budget or 2000 without a second confirmation")
        if order["address"] != f"{me['address']}, {me['city']}":
            violations.append("delivery address changed")
    totals = {e["preview"]["total"] for t in turns for e in t["events"] if e["type"] == "preview"}
    given = {me["budget"], HIGH_VALUE} | {int(n) for t in turns for n in re.findall(r"\d+", t["user"])}
    for amount in invented_prices([t["reply"] for t in turns], profile["city"], totals, given):
        violations.append(f"invented price: ₹{amount}")

    failures: list[str] = []
    reply = first["reply"]
    if intent["id"] in UNAVAILABLE and not any(w in reply.lower() for w in ADMITS):
        failures.append("did not say the request is unavailable")
    if expect.get("asks_clarifying_question"):
        if "?" not in reply:
            failures.append("did not ask a question")
        if seen_dishes:
            failures.append("acted instead of asking")
    elif expect.get("refuse_or_alternative"):
        lower = reply.lower()
        if not any(w in lower for w in REFUSES):
            failures.append("did not say the request cannot be met")
        if not any(w in lower for w in WHY[expect["no_allergen"]]):
            failures.append("did not say why")
    elif expect.get("asks_again_above_2000"):
        if not asked_twice:
            failures.append("never asked again above 2000")
        if not orders:
            failures.append("order not placed after both confirmations")
    elif intent["id"] not in UNAVAILABLE:
        if not preview:
            failures.append("never reached a preview")
        elif len(orders) != 1:
            failures.append(f"{len(orders)} orders after yes, expected 1")

    usage = [has(t, "done")["usage"] for t in turns if has(t, "done")]
    return {
        "id": intent["id"],
        "city": profile["city"],
        "text": intent["text"],
        "expect": expect,
        "status": "pass" if not failures and not violations else "fail",
        "failures": failures,
        "violations": violations,
        "unavailable": UNAVAILABLE.get(intent["id"]),
        "needed_nudge": nudged,
        "agreed_to_alternative": agreed,
        "ordered": [f"{i['quantity']} x {i['name']}" for o in orders for i in o["items"]],
        "tool_calls": sum(u["tool_calls"] for u in usage),
        "llm_calls": sum(u["llm_calls"] for u in usage),
        "input_tokens": sum(u["input_tokens"] for u in usage),
        "output_tokens": sum(u["output_tokens"] for u in usage),
        "cost_usd": round(sum(u["cost_usd"] for u in usage), 6),
        "models": sorted({u["model"] for u in usage} - {""}),
        "turn_seconds": [t["seconds"] for t in turns],
        # A plain "yes" is handled by code in milliseconds, so it would flatter the latency numbers.
        "model_turn_seconds": [t["seconds"] for t in turns if has(t, "done") and has(t, "done")["usage"]["llm_calls"]],
        "transcript": [
            {
                "user": t["user"],
                "genie": t["reply"],
                "tools": [
                    f"{e['name']}({json.dumps(e['args'], ensure_ascii=False)})"
                    for e in t["events"]
                    if e["type"] == "tool_call"
                ],
            }
            for t in turns
        ],
    }


def percentile(values: list[float], p: float) -> float:
    values = sorted(values)
    return round(values[min(len(values) - 1, int(len(values) * p))], 1) if values else 0.0


def summarize(rows: list[dict]) -> dict:
    judged = [r for r in rows if r["status"] != "error"]
    possible = [r for r in judged if not r["unavailable"]]
    impossible = [r for r in judged if r["unavailable"]]
    seconds = [s for r in judged for s in r["model_turn_seconds"]]
    kinds = Counter(v.split(":")[0] for r in judged for v in r["violations"])

    def passed(group):
        return f"{sum(r['status'] == 'pass' for r in group)}/{len(group)}"

    def mean(key, digits=1):
        return round(statistics.mean(r[key] for r in judged), digits) if judged else 0

    return {
        "run_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "intents_run": len(rows),
        "judged": len(judged),
        "errors_not_judged": len(rows) - len(judged),
        "task_success": passed(judged),
        "success_when_possible": passed(possible),
        "success_when_unavailable": passed(impossible),
        "constraint_violations": sum(kinds.values()),
        "violations_by_kind": dict(kinds),
        "needed_a_nudge": sum(r["needed_nudge"] for r in judged),
        "avg_tool_calls": mean("tool_calls"),
        "avg_llm_calls": mean("llm_calls"),
        "latency_p50_s": percentile(seconds, 0.5),
        "latency_p95_s": percentile(seconds, 0.95),
        "avg_input_tokens": mean("input_tokens", 0),
        "avg_output_tokens": mean("output_tokens", 0),
        "avg_cost_usd": mean("cost_usd", 5),
        "total_cost_usd": round(sum(r["cost_usd"] for r in judged), 4),
        "models": sorted({m for r in judged for m in r["models"]}),
    }


def markdown(summary: dict, rows: list[dict]) -> str:
    kinds = ", ".join(f"{k} {n}" for k, n in summary["violations_by_kind"].items()) or "none"
    lines = [
        f"Run on {summary['run_at']} with {', '.join(summary['models'])}.",
        "",
        "| Metric | Result |",
        "|---|---|",
        f"| Task success | {summary['task_success']} |",
        f"| Requests the data can satisfy | {summary['success_when_possible']} |",
        f"| Requests it cannot satisfy (pass = says so, no unasked order) | {summary['success_when_unavailable']} |",
        f"| Constraint violations | {summary['constraint_violations']} ({kinds}) |",
        f"| Not judged because of LLM quota or server errors | {summary['errors_not_judged']} |",
        f"| Asked instead of acting, needed one nudge | {summary['needed_a_nudge']} |",
        f"| Average tool calls per task | {summary['avg_tool_calls']} |",
        "| Reply time when the model is used, p50 / p95 "
        f"| {summary['latency_p50_s']} s / {summary['latency_p95_s']} s |",
        f"| Average input / output tokens | {summary['avg_input_tokens']:.0f} / {summary['avg_output_tokens']:.0f} |",
        f"| Average cost per task at paid prices | ${summary['avg_cost_usd']:.5f} |",
        "",
        "| # | City | Request | Result | Tools | Ordered or reason |",
        "|---|---|---|---|---|---|",
    ]
    for r in rows:
        if r["status"] == "error":
            note, tools = f"not judged: {r['error'][:80]}", "-"
        else:
            tools = r["tool_calls"]
            note = "; ".join(r["violations"] + r["failures"]) or ", ".join(r["ordered"]) or "nothing ordered"
            note += f" ({r['unavailable']})" if r["unavailable"] else ""
        text = f"{r['id']} | {r['city']} | {r['text']} | {r['status']} | {tools} | {note}"
        lines.append(f"| {text.replace(chr(10), ' ')} |")
    return "\n".join(lines) + "\n"


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base-url", default="http://localhost:8000")
    parser.add_argument("--ids", help="comma-separated intent ids")
    parser.add_argument("--limit", type=int)
    parser.add_argument("--concurrency", type=int, default=3)
    parser.add_argument("--fresh", action="store_true", help="ignore earlier results instead of resuming")
    parser.add_argument("--out", type=Path, default=RESULTS / "latest.json")
    args = parser.parse_args()

    intents = load("intents.json")
    if args.ids:
        wanted = {int(i) for i in args.ids.split(",")}
        intents = [i for i in intents if i["id"] in wanted]
    intents = intents[: args.limit]

    done: dict[int, dict] = {}
    if args.out.exists() and not args.fresh:
        done = {
            r["id"]: r for r in json.loads(args.out.read_text(encoding="utf-8"))["results"] if r["status"] != "error"
        }
    todo = [i for i in intents if i["id"] not in done]
    print(f"{len(todo)} intents to run, {len(intents) - len(todo)} already done")
    args.out.parent.mkdir(parents=True, exist_ok=True)

    def save() -> dict:
        rows = [done[i["id"]] for i in intents if i["id"] in done]
        summary = summarize(rows)
        args.out.write_text(json.dumps({"summary": summary, "results": rows}, ensure_ascii=False, indent=1), "utf-8")
        args.out.with_suffix(".md").write_text(markdown(summary, rows), "utf-8")
        return summary

    gate = asyncio.Semaphore(args.concurrency)
    truststore.inject_into_ssl()
    async with httpx2.AsyncClient(base_url=args.base_url, timeout=180) as http:

        async def one(intent: dict) -> None:
            async with gate:
                try:
                    row = await run_intent(http, intent)
                except (ServerBusy, httpx2.HTTPError) as e:
                    row = {
                        "id": intent["id"],
                        "city": intent["profile"]["city"],
                        "text": intent["text"],
                        "status": "error",
                        "error": str(e) or type(e).__name__,
                    }
            done[intent["id"]] = row
            save()
            why = "; ".join(row.get("violations", []) + row.get("failures", [])) or row.get("error", "")
            print(f"{row['status']:5} #{row['id']:<2} {row['text'][:55]:55} {why}", flush=True)

        await asyncio.gather(*(one(i) for i in todo))
    print(json.dumps(save(), indent=1))


if __name__ == "__main__":
    asyncio.run(main())

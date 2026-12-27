# Twiggy Genie

Order food from any AI assistant. Twiggy is a small food delivery backend, an MCP server that lets assistants such as
Claude or Cursor use it, and Genie, its own web chat built on the same MCP tools.

| | |
|---|---|
| Live app | https://twiggy-genie-ruddy-alpha.vercel.app |
| MCP endpoint | https://twiggy-genie-ruddy-alpha.vercel.app/mcp |
| Design and reasoning | [ARCHITECTURE.md](ARCHITECTURE.md) |
| REST routes and chat events | [docs/API.md](docs/API.md) |

![Talking to Genie: the bill waits for a yes before anything is ordered](docs/images/talk.jpg)

| Home | Chat |
|---|---|
| ![Dishes to add from the home screen](docs/images/home.jpg) | ![A bill in the chat with a confirm button](docs/images/chat.jpg) |
| **Order placed** | **On a phone** |
| ![An order being tracked](docs/images/order.jpg) | ![The talk screen, chat and cart on a phone](docs/images/phone.jpg) |

## Get a test token

One request creates a fresh user with the profile you send and returns a bearer token for `/mcp`:

```bash
curl -X POST https://twiggy-genie-ruddy-alpha.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
# {"token": "twg_..."}
```

`diet` is `veg`, `jain`, `eggetarian` or `nonveg`. `city` is Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune.
Everyday allergy words are understood: `nuts` covers peanut and tree nut, `cashew nuts` means tree nut, `lactose
intolerant` means dairy. The token lasts two days.

With a real account, sign up in the web app and open **Connect your assistant** to create and revoke tokens.

## Connect an assistant

Cursor, in `mcp.json`:

```json
{"mcpServers": {"twiggy": {
  "url": "https://twiggy-genie-ruddy-alpha.vercel.app/mcp",
  "headers": {"Authorization": "Bearer twg_..."}
}}}
```

Claude Desktop, in `claude_desktop_config.json`:

```json
{"mcpServers": {"twiggy": {
  "command": "npx",
  "args": ["-y", "mcp-remote", "https://twiggy-genie-ruddy-alpha.vercel.app/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
  "env": {"TWIGGY_AUTH": "Bearer twg_..."}
}}}
```

MCP Inspector:

```bash
npx @modelcontextprotocol/inspector --cli https://twiggy-genie-ruddy-alpha.vercel.app/mcp --transport http \
  --header "Authorization: Bearer twg_..." --method tools/list
```

If every call hangs on your computer, check your antivirus. Norton 360's web filter rewrites responses from any `/mcp`
address and breaks them; excluding the site in its settings fixes that.

## Tools

| Tool | What it does | What it refuses |
|---|---|---|
| `search_restaurants` | Finds dishes in the user's city by cuisine, price, rating, spice and delivery time, or from plain words such as "spicy dinner for two under 300, no nuts" | Never lists a dish that breaks the user's diet or allergies |
| `get_menu` | One restaurant's menu, with `orderable` and the reason for each blocked dish | |
| `add_to_cart` | Adds a dish by id | Allergens, wrong diet, closed restaurants, other cities, mixing restaurants |
| `update_cart_item` | Sets a quantity, 0 removes the dish | Same checks |
| `view_cart` | Items, total and delivery time | |
| `preview_order` | Final check, returns a `confirmation_id` valid for 10 minutes | A total above `max_total` |
| `place_order` | Places the previewed order | An id that is missing, invented, expired, used or for a different cart. Above ₹2,000 the first call is always refused with a second id |
| `track_order` | Order status | Other users' orders |
| `cancel_order` | Cancels an order | Once the kitchen has started |
| `order_history` | Past orders and the user's usual | |

## Run it locally

You need Python 3.12 or newer, [uv](https://docs.astral.sh/uv/) and Node 22 or newer.

```bash
uv sync
npm --prefix frontend ci && npm --prefix frontend run build
cp .env.example .env.local        # add GEMINI_API_KEY for the chat
uv run uvicorn backend.app.main:app --port 8000
```

Open http://localhost:8000. The tables are created and the dataset is loaded on the first start.

```bash
uv run pytest -n 4                                                    # all tests, on SQLite
TEST_DATABASE_URL=postgresql://... uv run pytest -n 4                 # the same tests on Postgres
uv run python -m evals.live_check --base-url https://your-app         # orders through a deployed MCP server
```

[CI](.github/workflows/ci.yml) runs the tests on SQLite and Postgres, orders with MCP Inspector and an older MCP client,
and orders through the live MCP server.

## Evals

`evals/run.py` sends all 40 sample requests to a running server. Each gets a fresh user, talks to Genie, and answers "yes"
to previews. It is judged on the cart and orders the server really holds, compared with the dataset files, not on what
Genie claims.

```bash
uv run python -m evals.run --base-url http://localhost:8000 --fresh
```

<!-- eval-results -->
| Metric | Result |
|---|---|
| Task success | 40/40 |
| Requests the data can satisfy | 34/34 |
| Requests it cannot satisfy (pass = says so, no unasked order) | 6/6 |
| Constraint violations | 0 (none) |
| Not judged because of LLM quota or server errors | 0 |
| Asked instead of acting, needed one nudge | 2 |
| Average tool calls per task | 2.2 |
| Reply time when the model is used, p50 / p95 | 4.2 s / 30.2 s |
| Average input / output tokens | 7568 / 102 |
| Average cost per task at paid prices | $0.00209 |

Run on 27 December 2026 on the code in this repository, on Gemini's free tier, two requests at a time. The daily limit of
`gemini-3.5-flash-lite` ran out early, so `gemini-3.1-flash-lite` answered 37 of the 40 requests alone. An earlier run
that day, with 27 requests on `gemini-3.5-flash-lite`, also passed 40/40 with no violations. The slow replies (p95) were
waiting for the free tier's limit per minute, which other tests shared at the time. Every request and reply is in
[latest.md](evals/results/latest.md) and [latest.json](evals/results/latest.json).
<!-- /eval-results -->

These are the organisers' 40 sample requests (13 different texts), and we improved Genie while looking at them, so expect a
lower score on requests it has never seen.

A violation is an allergen or diet breach, an order without confirmation, a total over the stated limit, a changed
address, or a price that does not exist. Six requests cannot be met with this data (for example, Pune has no biryani).
They pass only if Genie says so and orders nothing unasked.

### One failure and what changed

In the first full run, a user allergic to shellfish asked for prawn curry. Genie refused correctly, then offered "Mutton
Sukka (₹420)", which is on no menu. The search had returned nothing safe, so the model filled the gap itself. That run
([first-run.md](evals/results/first-run.md)) scored 39 of 40, and our checks then had no rule for invented prices.

1. An empty search now returns real, safe alternatives, close to what was asked: fish instead of prawns.
2. Model text is checked sentence by sentence as it streams. If it quotes a price no tool returned, the draft is
   withdrawn and the model has to search again.
3. The evals count an invented price as a violation.

Our own test conversations then showed the same problem in another form: "I've cleared the khichdi from your cart", when
no tool had done so. A draft that claims a change no tool made is now withdrawn too.

## Bonus features

- **Group orders:** press **Order with friends** in the cart and share the link. Friends add dishes from that restaurant
  without an account. Your diet and allergies apply to what they add, and only you can place the order.
- **Hinglish and Hindi:** Genie replies the way the user writes. "Haan" confirms an order, "nahi" stops it.
- **Voice, hands-free:** press the microphone and speak. Genie answers aloud with an Indian accent, then listens for your
  "yes". The text is on screen first, so the chat never waits for the voice. If the speech model's free daily limit is
  used up, the browser's own voice takes over.
- **Genie, face to face:** the **Talk to Genie** screen has a drawn, animated character that listens, stirs the pot while it
  thinks, and moves its mouth with the sound of its voice. The typed chat is one tap away and shares the same conversation.
- **Time of day:** suggestions and starter prompts fit breakfast, lunch, snacks or dinner. The photo behind the page follows
  the food you talk about, and people who avoid meat never see any there.
- **Your usual:** Genie remembers what you order most.

## Known limits

- For outside assistants, the server can prove that this exact cart was previewed, not that a person read it. That is why
  large orders need two separate confirmations. In Genie, code checks the user's "yes" itself.
- Fish and sesame have no label in the dataset. Dishes that name them are blocked and the user is told to check with the
  restaurant.
- The price check catches invented prices, not an invented dish mentioned without one.
- On Gemini's free tier, replies slow down when the limit is hit, because Genie waits and switches models.
- Item prices are the full price. The dataset has no fees or taxes, so none are added.

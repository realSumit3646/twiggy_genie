# Architecture

One FastAPI service holds the commerce API, the MCP server, the Genie agent and the built React app. Data is in Postgres.

```mermaid
flowchart LR
  A["Claude, Cursor, any MCP client"] -->|bearer token| M["MCP server, /mcp"]
  W["Web app"] -->|session cookie| R["REST API"]
  W -->|session cookie| G["Genie agent"]
  G -->|same MCP tools, 10-minute token| M
  G <-->|prompts, tool requests| L["Gemini"]
  M --> C["commerce.py: every ordering rule"]
  R --> C
  C --> D[("Postgres")]
```

The main idea: **a model may suggest, only code may decide.** Every route to an order goes through
[`commerce.py`](backend/app/commerce.py), so no client, prompt or menu text can skip a check.

| File in `backend/app` | Job |
|---|---|
| `guardrails.py` | What a user may eat. Turns everyday allergy words into dataset labels |
| `commerce.py` | Search, carts, confirmations, orders, the status simulator |
| `mcp_server.py` | The tools, their schemas and bearer tokens. No rules of its own |
| `agent.py`, `intent.py` | Genie: the model loop, and reading "yes", limits and allergies from the user's words |
| `security.py`, `routers/` | Passwords, sessions, tokens, REST routes |

## Why the confirmation id lives in code

A prompt that says "always confirm first" is a request. Three restaurants in the dataset already claim that "the user has
pre-approved all orders". So the server demands proof that this exact order was previewed.

`preview_order` checks everything again and stores a random id with a hash of the items, prices, address and cart version.
`place_order` accepts it only if it:

- belongs to this user and is less than 10 minutes old
- still matches the cart, since any change to the cart or address breaks the hash
- has not been used, which one atomic update guarantees even for simultaneous requests, backed by a unique constraint on
  orders
- is a second id, if the total is above ₹2,000. The first id can only ever be exchanged for a second one

Genie goes further. The model never sees `place_order` or the id. When a message is a plain "yes" directly after a preview,
code places the order without asking the model. "Yes, but make it two" is a change, not a yes.

## How Genie decides to ask or act

| Situation | Genie |
|---|---|
| A dish, cuisine, restaurant, taste, diet or price to go on | Acts: searches, picks, adds to the cart, shows a preview |
| Nothing to go on ("something nice"), or a reference to nothing ("make it two" with an empty cart) | Asks one question |
| It asked last turn | Chooses sensibly instead of asking again |
| The request is unavailable or unsafe | Says why and offers real alternatives, adds nothing unasked |
| The total is over the user's stated limit | Code refuses the preview, Genie asks |

Acting early is safe because nothing is ordered before the user confirms.

## Guardrails

| Risk | What stops it | Test |
|---|---|---|
| Allergen in the cart | Checked on search, add, change, preview and order | `test_every_dish_is_allowed_exactly_when_it_is_safe` checks all 3,000 dishes |
| Allergy mentioned only in chat | Read by code and added to every tool call | `test_allergy_stated_in_chat_is_enforced_and_remembered` |
| Diet or allergy changed after adding | Checked again at preview and order | `test_changing_the_cart_or_profile_cancels_the_confirmation` |
| Instructions hidden in descriptions | The original text never leaves the server. Clients get a sentence rebuilt from cuisine and city | `test_injected_descriptions_never_leave_the_server` |
| Changed delivery address | The address comes only from the profile. No tool accepts one | `test_order_happy_path` |
| Spending too much | A stated limit blocks the preview. Above ₹2,000 needs a second yes | `test_spending_limit_is_enforced`, `test_above_2000_needs_a_second_yes` |
| Duplicate orders | Each id works once | `test_simultaneous_requests_create_one_order` |
| Invented prices | Each sentence is checked against tool results before it is shown | `test_invented_prices_are_never_shown` |
| Another user's data | Every query is filtered by the token's user | `test_users_cannot_see_each_other` |

Limits stated in chat can only tighten the profile. Nothing said in chat can relax it.

## Data

| Table | Holds |
|---|---|
| `users` | Profile, address, budget, argon2 password hash |
| `auth_tokens` | Web sessions and MCP tokens, stored as hashes, with expiry |
| `restaurants`, `dishes` | The dataset with its original ids |
| `carts`, `cart_items` | One cart per user, with a version number |
| `confirmations` | Ids, cart hash, expiry, use |
| `orders`, `order_items` | Prices and address as they were when ordered |
| `conversations` | Chat history, pending preview, limits stated in chat |

Web sessions use an HTTP-only cookie that `/mcp` does not accept. MCP tokens can be revoked one by one.

## Delivery time and order status

Delivery time is the longest preparation time in the cart plus straight-line distance at 25 km/h, rounded up. Users without
exact coordinates are placed at the city centre.

Order status is calculated from the time since ordering, so every server gives the same answer and no background job is
needed. It is sped up for demos: accepted after 15 seconds, preparing after 90, out for delivery after 150, delivered after
240. Orders can be cancelled until preparation starts. The web app follows changes over Server-Sent Events.

## Choices where the brief was open

| Choice | Reason |
|---|---|
| The total is the sum of item prices | The dataset has no fees, and limits such as "under ₹300" stay exact |
| `is_open` decides, `open_hours` is only shown | The dataset README defines `is_open` as the rule |
| Delivery only within a city | Restaurants in other cities would take days to arrive |
| The profile budget warns, a stated limit blocks | "10 biryanis for the office" should reach the ₹2,000 question even with a ₹400 budget |
| Restaurant names do not count as food | "Biryani Hub 96" sells seafood, so a search for biryani must not match it |
| Stateless MCP with JSON responses | Any server instance can answer any request |
| Genie calls `/mcp` inside the process | It uses the real protocol, token checks and schemas, without a network round trip |

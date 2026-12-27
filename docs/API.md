# Twiggy API

JSON in and out. Sign in with the `twiggy_session` cookie (web app) or `Authorization: Bearer <token>`.
Errors are always `{"error": {"code": "ALLERGEN_BLOCKED", "message": "..."}}` with a 4xx status.
Response shapes are defined in `backend/app/schemas.py`.

## Accounts

| Route | Body | Returns |
|---|---|---|
| `POST /api/auth/signup` | `{email, password, name, city, address, diet, allergens[], budget, lat?, lng?}` | `User`, sets cookie |
| `POST /api/auth/login` | `{email, password}` | `User`, sets cookie |
| `POST /api/auth/logout` | none | `{ok: true}` |
| `GET /api/session` | none | `{user: User or null}`, always 200, reads only the login cookie |
| `GET /api/me` | none | `User` |
| `PATCH /api/me` | any of `name, city, address, diet, allergens, budget, lat, lng` | `User` |
| `GET /api/me/tokens` | none | `[{id, label, created_at, expires_at}]` |
| `POST /api/me/tokens` | `{label}` | `{id, label, token, expires_at}` (token shown once) |
| `DELETE /api/me/tokens/{id}` | none | `{ok: true}` |
| `POST /api/eval/token` | `{diet, allergens[], city, budget}` | `{token}` for a fresh user |
| `GET /api/meta` | none | `{cities[], diets[], allergens[], cuisines[], mcp_url}` |

`User` = `{id, email, name, diet, allergens[], city, address, budget}`.
`diet` is one of `veg`, `jain`, `eggetarian`, `nonveg`.

- The three `/api/me/tokens` routes need the browser login, not a token. An assistant's token cannot change the profile either (403).
- After 10 failed logins to one account from one network address, further tries get 429 for up to 15 minutes.
- Other websites can call only `/mcp` and `/api/eval/token`.

## Ordering

| Route | Body or query | Returns |
|---|---|---|
| `GET /api/restaurants` | `query, cuisine, max_price, min_rating, min_spice, max_spice, max_eta_minutes, veg_only, include_closed, sort_by, limit` | `SearchOut` |
| `GET /api/restaurants/{id}/menu` | none | `MenuOut` |
| `GET /api/cart` | none | `CartOut` |
| `POST /api/cart/items` | `{dish_id, quantity, replace_cart}` | `CartOut` |
| `PUT /api/cart/items/{dish_id}` | `{quantity}` (0 removes) | `CartOut` |
| `DELETE /api/cart` | none | `CartOut` |
| `POST /api/orders/preview` | `{max_total?}` | `PreviewOut` |
| `POST /api/orders` | `{confirmation_id}` | `OrderOut` |
| `GET /api/orders` | none | `OrderHistoryOut` |
| `GET /api/orders/{id}` | none | `OrderOut` |
| `POST /api/orders/{id}/cancel` | none | `OrderOut` |
| `GET /api/orders/{id}/events` | none | SSE, one `OrderOut` per status change, ends when delivered or cancelled |

Above Rs 2,000 the first `POST /api/orders` fails with code `SECOND_CONFIRMATION_REQUIRED`, and the error also has
`details: {confirmation_id, total}`. Ask the user again, then post that second id. A preview that is refused cancels every earlier confirmation id of that cart.

## Group orders

Friends add dishes to the host's cart from a link. They need no account, and only the host can confirm the order.

| Route | Who | Body or query | Returns |
|---|---|---|---|
| `POST /api/group` | host | none | `HostView` with the `url` to share. Needs a cart with a dish in it. Replaces an earlier link |
| `GET /api/group` | host | none | `HostView`: `active, link_id, expires_at, items[], cart`, with who added each dish |
| `DELETE /api/group` | host | none | `{ok: true}`, and the link stops working |
| `GET /api/group/{token}` | guest | `avoid` (repeatable) | `GuestView`: `host_name, restaurant_name, cuisine, dishes[], items[], total, notes[]` |
| `POST /api/group/{token}/items` | guest | `{guest_name, dish_id, quantity, avoid_allergens[]}`, quantity 1 to 10 | `GuestView` |

- A link lasts 3 hours, and ends for good when the host orders, empties the cart or switches restaurant.
- The host's diet and allergies always apply. A guest's own allergies are added on top.
- Refusals never say why (`NOT_AVAILABLE`), unless the reason is an allergy the guest gave (`ALLERGEN_BLOCKED`). A guest
  can still notice which dishes are missing from the list.
- Guests cannot remove dishes, preview, order or see the host's address, delivery time, budget or orders.
- Each addition cancels any confirmation id the host already has. Code `GROUP_ORDER_ENDED` (404) means the link is over.

## Genie chat

`POST /api/chat` with `{message, conversation_id?}` returns Server-Sent Events. Each is `data: <json>`:

| `type` | Other fields |
|---|---|
| `conversation` | `id` |
| `text` | `delta` |
| `retract` | none. Drop the text received since the last tool step: it failed a check, and a new version follows |
| `tool_call` | `id, name, args` |
| `tool_result` | `id, name, ok, summary, error_code?`, and after a search `dishes[]`: `{dish_id, name, restaurant_name, price, rating, eta_minutes, veg_type, spice_level, over_budget}` |
| `cart` | `cart` (`CartOut`) after any cart change |
| `preview` | `preview` (`PreviewOut`): show it with a confirm button that sends the message "yes" |
| `second_confirmation` | `confirmation_id, total, message`: ask again, the button sends "yes" |
| `order` | `order` (`OrderOut`) after placing, tracking or cancelling |
| `done` | `usage: {model, input_tokens, output_tokens, llm_calls, tool_calls, cost_usd, latency_ms}` |
| `error` | `message, code` (`LLM_UNAVAILABLE` or `INTERNAL`) |

After 30 messages in 5 minutes the answer is 429.

`GET /api/chat/{conversation_id}/speech` returns Genie's last reply as raw sound (16-bit PCM, 24 kHz, mono) while it is
generated, or 503 when no speech model can start in time. The web app then uses the browser's voice.

`GET /api/chat/latest` returns `{conversation_id, messages: [{role: "user"|"assistant", text}], waiting}` (id null if
none). `waiting` is the `preview` or `second_confirmation` event that a "yes" would still answer, or null.

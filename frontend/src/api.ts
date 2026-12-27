// Types mirror backend/app/schemas.py. Routes are documented in docs/API.md.

export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg'
export type OrderStatus = 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED'

export interface User {
  id: string
  email: string | null
  name: string
  diet: Diet
  allergens: string[]
  city: string
  address: string
  budget: number
}
export interface Meta { cities: string[]; diets: string[]; allergens: string[]; cuisines: string[]; mcp_url: string }
export interface LineItem { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number }
export interface Cart {
  restaurant_id: string | null
  restaurant_name: string | null
  items: LineItem[]
  item_count: number
  total: number
  eta_minutes: number | null
  budget: number
  over_budget: boolean
  notes: string[]
}
export interface Preview {
  confirmation_id: string
  expires_at: string
  restaurant_id: string
  restaurant_name: string
  items: LineItem[]
  total: number
  eta_minutes: number
  address: string
  budget: number
  over_budget: boolean
  requires_second_confirmation: boolean
  warnings: string[]
  message: string
}
export interface Order {
  id: string
  status: OrderStatus
  restaurant_id: string
  restaurant_name: string
  items: LineItem[]
  total: number
  address: string
  eta_minutes: number
  placed_at: string
  timeline: { status: OrderStatus; at: string; reached: boolean }[]
  can_cancel: boolean
  message: string
}
export interface Usual { restaurant_id: string; restaurant_name: string; items: LineItem[]; times_ordered: number }
export interface OrderHistory { orders: Order[]; usual: Usual | null }
export interface SharedLine extends LineItem { host_quantity: number; added_by: { name: string; quantity: number }[] }
export interface HostGroup {
  active: boolean
  link_id: string | null
  url: string | null
  expires_at: string | null
  items: SharedLine[]
  cart: Cart
}
export interface GuestDish { id: string; name: string; veg_type: string; spice_level: number; allergens: string[]; price: number }
export interface GuestView {
  host_name: string
  restaurant_name: string
  cuisine: string
  expires_at: string
  dishes: GuestDish[]
  items: SharedLine[]
  total: number
  notes: string[]
}
export interface McpToken { id: string; label: string; created_at?: string; expires_at: string; token?: string }
export interface Usage {
  model: string
  input_tokens: number
  output_tokens: number
  llm_calls: number
  tool_calls: number
  cost_usd: number
  latency_ms: number
}

/** A dish as a search shows it: enough for a card with an Add button. */
export interface DishPick {
  dish_id: string
  name: string
  restaurant_name: string
  price: number
  rating: number
  eta_minutes: number | null
  veg_type: string // veg, egg or nonveg
  spice_level: number // 0 to 5
  over_budget?: boolean
}
/** The part of GET /api/restaurants that the home screen shows. */
export interface SearchResult {
  restaurants: { name: string; dishes: (Omit<DishPick, 'dish_id' | 'restaurant_name' | 'over_budget'> & { id: string; orderable: boolean })[] }[]
}

export type ChatEvent =
  | { type: 'conversation'; id: string }
  | { type: 'text'; delta: string }
  | { type: 'retract' }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; ok: boolean; summary: string; error_code?: string | null; dishes?: DishPick[] }
  | { type: 'cart'; cart: Cart }
  | { type: 'preview'; preview: Preview }
  | { type: 'second_confirmation'; confirmation_id: string; total: number; message: string }
  | { type: 'order'; order: Order }
  | { type: 'done'; usage: Usage }
  | { type: 'error'; message: string }

export class ApiError extends Error {
  constructor(message: string, readonly code: string, readonly status: number) {
    super(message)
  }
}

export const SESSION_EXPIRED = 'twiggy:session-expired'

async function toError(res: Response, path: string): Promise<ApiError> {
  let message = res.status >= 500 ? 'Twiggy had a problem on its side. Please try again.' : 'That did not work. Please try again.'
  let code = 'HTTP_' + res.status
  try {
    const body = await res.json()
    if (body?.error) {
      message = body.error.message ?? message
      code = body.error.code ?? code
    } else if (Array.isArray(body?.detail) && body.detail[0]?.msg) {
      const field = body.detail[0].loc?.at(-1)
      message = `${field ? `Check "${field}": ` : ''}${String(body.detail[0].msg).replace(/^Value error, /, '')}`
    } else if (typeof body?.detail === 'string') {
      message = body.detail
    }
  } catch {
    // The body was not JSON, so the general message stands.
  }
  if (res.status === 401 && !path.startsWith('/api/auth/') && path !== '/api/me') {
    window.dispatchEvent(new Event(SESSION_EXPIRED))
  }
  return new ApiError(message, code, res.status)
}

async function request(path: string, method: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      signal,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError('Could not reach Twiggy. Check your connection and try again.', 'NETWORK', 0)
  }
  if (!res.ok) throw await toError(res, path)
  return res
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  return (await request(path, method, body)).json() as Promise<T>
}

/** Sends a chat message and calls onEvent for each Server-Sent Event in the reply. */
export async function streamChat(
  body: { message: string; conversation_id?: string },
  onEvent: (event: ChatEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await request('/api/chat', 'POST', body, signal)
  if (!res.body) throw new ApiError('Your browser could not read the reply.', 'NO_STREAM', 0)
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    buffer = (buffer + (value ?? '')).replace(/\r\n/g, '\n')
    const blocks = buffer.split('\n\n')
    buffer = done ? '' : (blocks.pop() ?? '')
    for (const block of blocks) {
      const data = block
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n')
      if (data) onEvent(JSON.parse(data) as ChatEvent)
    }
    if (done) return
  }
}

import type { OrderStatus } from './api'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
export const rupees = (n: number) => inr.format(n)

export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

export const dietLabel: Record<string, string> = { veg: 'Veg', jain: 'Jain', eggetarian: 'Veg and egg', nonveg: 'Non-veg' }
export const words = (s: string) => s.replace(/_/g, ' ')
export const sentence = (s: string) => {
  const w = words(s).toLowerCase()
  return w.charAt(0).toUpperCase() + w.slice(1)
}

export const statusLabel: Record<OrderStatus, string> = {
  PLACED: 'Order placed',
  ACCEPTED: 'Restaurant accepted',
  PREPARING: 'Being prepared',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
}
export const isFinished = (s: OrderStatus) => s === 'DELIVERED' || s === 'CANCELLED'

export function statusLine(status: OrderStatus, restaurant: string): string {
  switch (status) {
    case 'ACCEPTED': return `${restaurant} accepted your order.`
    case 'PREPARING': return `${restaurant} is preparing your food.`
    case 'OUT_FOR_DELIVERY': return `Your order from ${restaurant} is on its way.`
    case 'DELIVERED': return `Your order from ${restaurant} was delivered. Enjoy!`
    case 'CANCELLED': return `Your order from ${restaurant} was cancelled.`
    default: return `Your order from ${restaurant} is placed.`
  }
}

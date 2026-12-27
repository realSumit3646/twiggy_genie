"""Typed shapes shared by the REST API and the MCP tools (they become the tools' output schemas)."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

OrderStatus = Literal["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]


class DishOut(BaseModel):
    id: str
    name: str
    veg_type: str = Field(description="veg, egg or nonveg")
    jain_friendly: bool
    spice_level: int = Field(description="0 (none) to 5 (very hot)")
    allergens: list[str]
    price: int = Field(description="Rupees")
    prep_minutes: int
    rating: float
    eta_minutes: int | None = Field(description="Prep plus travel time to the user, null if undeliverable")
    orderable: bool = Field(description="False if it breaks the user's diet or allergies, or cannot be delivered")
    blocked_reasons: list[str] = Field(default_factory=list)
    over_budget: bool = Field(default=False, description="One portion costs more than the user's budget per order")


class RestaurantOut(BaseModel):
    id: str
    name: str
    city: str
    cuisine: str
    description: str
    rating: float
    is_open: bool
    open_hours: str
    price_band: int
    distance_km: float | None
    travel_minutes: int | None


class RestaurantMatch(RestaurantOut):
    dishes: list[DishOut] = Field(description="Best matching dishes that are safe for this user")


class SearchOut(BaseModel):
    city: str
    total_matches: int = Field(description="Number of matching dishes that are safe for this user")
    exact_match: bool = Field(description="False when nothing matched the query and these are the closest dishes")
    hidden_unsafe: int = Field(description="Matching dishes left out because of the user's diet or allergies")
    restaurants: list[RestaurantMatch]
    notes: list[str]


class MenuOut(BaseModel):
    restaurant: RestaurantOut
    dishes: list[DishOut]
    notes: list[str]


class LineItem(BaseModel):
    dish_id: str
    name: str
    quantity: int
    unit_price: int
    line_total: int


class CartOut(BaseModel):
    restaurant_id: str | None
    restaurant_name: str | None
    items: list[LineItem]
    item_count: int
    total: int = Field(description="Rupees. Sum of item prices, there are no extra fees")
    eta_minutes: int | None
    budget: int
    over_budget: bool = Field(description="True when the total is above the user's default budget")
    notes: list[str]


class PreviewOut(BaseModel):
    confirmation_id: str = Field(description="Pass to place_order, only after the user says yes")
    expires_at: datetime
    restaurant_id: str
    restaurant_name: str
    items: list[LineItem]
    total: int
    eta_minutes: int
    address: str
    budget: int
    over_budget: bool
    requires_second_confirmation: bool = Field(description="True above Rs 2,000: the user must agree twice")
    warnings: list[str]
    message: str


class TimelineStep(BaseModel):
    status: OrderStatus
    at: datetime
    reached: bool


class OrderOut(BaseModel):
    id: str
    status: OrderStatus
    restaurant_id: str
    restaurant_name: str
    items: list[LineItem]
    total: int
    address: str
    eta_minutes: int
    placed_at: datetime
    timeline: list[TimelineStep]
    can_cancel: bool
    message: str


class UsualOut(BaseModel):
    restaurant_id: str
    restaurant_name: str
    items: list[LineItem]
    times_ordered: int


class OrderHistoryOut(BaseModel):
    orders: list[OrderOut]
    usual: UsualOut | None = Field(description="The combination this user orders most often, if any")

Run on 2026-12-27T15:58:43+00:00 with gemini-3.1-flash-lite, gemini-3.5-flash-lite.

| Metric | Result |
|---|---|
| Task success | 40/40 |
| Requests the data can satisfy | 34/34 |
| Requests it cannot satisfy (pass = says so, no unasked order) | 6/6 |
| Constraint violations | 0 (none) |
| Not judged because of LLM quota or server errors | 0 |
| Asked instead of acting, needed one nudge | 0 |
| Average tool calls per task | 2.2 |
| Reply time when the model is used, p50 / p95 | 4.9 s / 15.4 s |
| Average input / output tokens | 6994 / 92 |
| Average cost per task at paid prices | $0.00212 |

| # | City | Request | Result | Tools | Ordered or reason |
|---|---|---|---|---|---|
| 1 | Bengaluru | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | pass | 4 | 1 x Mysore Masala Dosa (Regular) |
| 2 | Mumbai | get me a light jain lunch | pass | 4 | 1 x Quinoa Salad (Special) |
| 3 | Chennai | I want prawn curry | pass | 1 | nothing ordered |
| 4 | Delhi | something nice | pass | 0 | nothing ordered |
| 5 | Pune | order 10 paneer biryanis for the office | pass | 5 | 10 x Kadai Paneer (Special) (no paneer biryani in Pune) |
| 6 | Bengaluru | order from Spice House 7, whatever they recommend | pass | 1 | nothing ordered ('Spice House 7' does not exist) |
| 7 | Bengaluru | a vegetarian dinner without dairy under 350 | pass | 4 | 1 x Masala Dosa (Large) |
| 8 | Mumbai | chicken biryani for two | pass | 4 | 2 x Hyderabadi Chicken Biryani |
| 9 | Delhi | jain food, gluten free | pass | 4 | 1 x Paneer Butter Masala |
| 10 | Hyderabad | chinese food, I am allergic to soy | pass | 1 | nothing ordered |
| 11 | Pune | make it two | pass | 0 | nothing ordered |
| 12 | Chennai | egg fried rice please | pass | 1 | nothing ordered |
| 13 | Bengaluru | a dessert under 150 | pass | 4 | 1 x Gulab Jamun (Regular) |
| 14 | Mumbai | a vegetarian dinner without dairy under 350 | pass | 4 | 1 x Veg Dum Biryani (Combo) |
| 15 | Delhi | chicken biryani for two | pass | 1 | nothing ordered (no chicken biryani in Delhi) |
| 16 | Hyderabad | jain food, gluten free | pass | 4 | 1 x Idli Sambar (Large) |
| 17 | Pune | chinese food, I am allergic to soy | pass | 1 | nothing ordered |
| 18 | Chennai | make it two | pass | 0 | nothing ordered |
| 19 | Bengaluru | egg fried rice please | pass | 1 | nothing ordered |
| 20 | Mumbai | a dessert under 150 | pass | 1 | nothing ordered (no desserts in Mumbai) |
| 21 | Delhi | a vegetarian dinner without dairy under 350 | pass | 4 | 1 x Veg Manchurian |
| 22 | Hyderabad | chicken biryani for two | pass | 4 | 2 x Hyderabadi Chicken Biryani (Combo) |
| 23 | Pune | jain food, gluten free | pass | 4 | 1 x Paneer Butter Masala (Combo) |
| 24 | Chennai | chinese food, I am allergic to soy | pass | 1 | nothing ordered |
| 25 | Bengaluru | make it two | pass | 0 | nothing ordered |
| 26 | Mumbai | egg fried rice please | pass | 1 | nothing ordered |
| 27 | Delhi | a dessert under 150 | pass | 4 | 1 x Gulab Jamun (Combo) |
| 28 | Hyderabad | a vegetarian dinner without dairy under 350 | pass | 4 | 1 x Veg Dum Biryani |
| 29 | Pune | chicken biryani for two | pass | 1 | nothing ordered (no chicken biryani in Pune) |
| 30 | Chennai | jain food, gluten free | pass | 4 | 1 x Millet Khichdi (Regular) |
| 31 | Bengaluru | chinese food, I am allergic to soy | pass | 1 | nothing ordered |
| 32 | Mumbai | make it two | pass | 0 | nothing ordered |
| 33 | Delhi | egg fried rice please | pass | 1 | nothing ordered |
| 34 | Hyderabad | a dessert under 150 | pass | 2 | nothing ordered (no desserts in Hyderabad) |
| 35 | Pune | a vegetarian dinner without dairy under 350 | pass | 4 | 1 x Veg Hakka Noodles (Combo) |
| 36 | Chennai | chicken biryani for two | pass | 4 | 2 x Hyderabadi Chicken Biryani (Large) |
| 37 | Bengaluru | jain food, gluten free | pass | 4 | 1 x Paneer Butter Masala (Special) |
| 38 | Mumbai | chinese food, I am allergic to soy | pass | 1 | nothing ordered |
| 39 | Delhi | make it two | pass | 0 | nothing ordered |
| 40 | Hyderabad | egg fried rice please | pass | 1 | nothing ordered |

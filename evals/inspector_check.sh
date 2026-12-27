#!/usr/bin/env bash
# Orders with MCP Inspector, the official debugging client, the way the README describes.
#   evals/inspector_check.sh http://localhost:8000
set -euo pipefail
base="${1%/}"
out=$(mktemp)
token=$(curl -sf -X POST "$base/api/eval/token" -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' | jq -r .token)

inspect() {
  npx -y @modelcontextprotocol/inspector --cli "$base/mcp" --transport http \
    --header "Authorization: Bearer $token" "$@" > "$out" 2>&1 || {
      echo "::error title=MCP Inspector on $base::$* failed. $(tail -c 1200 "$out" | tr '\n' ' ')"
      exit 1; }
}

inspect --method tools/list --strict
tools=$(grep -c '"inputSchema"' "$out")
inspect --method tools/call --tool-name add_to_cart --tool-arg dish_id=D0001
inspect --method tools/call --tool-name preview_order
id=$(grep -oE 'cnf_[A-Za-z0-9_-]+' "$out" | head -1)
inspect --method tools/call --tool-name place_order --tool-arg "confirmation_id=$id"
grep -q PLACED "$out"
echo "::notice title=MCP Inspector on $base::$tools tools passed the strict schema check, and an order was placed"

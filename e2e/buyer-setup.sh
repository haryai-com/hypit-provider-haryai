#!/usr/bin/env bash
# The /docs/hypit setup as a buyer's agent runs it, on the OS keychain:
# install the published Provider, copy the example Runtime Profile, pipe the
# key into `hypit auth login`, check `hypit auth status` and the vocabulary,
# then one Build that must reach HaryAI with the stored key (402: the
# format-check key has no balance, nothing is charged).
set -uo pipefail
: "${HARYAI_KEY:?HARYAI_KEY is required}"
here=$(cd "$(dirname "$0")" && pwd)
proj=$(mktemp -d)
cp "$here/main.svml" "$proj/"
cd "$proj"
cat > package.json <<JSON
{ "name": "buyer-video", "private": true, "type": "module", "hypit": { "project": true } }
JSON
npm install --no-audit --no-fund hypit-provider-haryai@latest >/dev/null
echo "Provider $(node -p "require('./node_modules/hypit-provider-haryai/package.json').version")"
cp node_modules/hypit-provider-haryai/hypit.runtime.example.json hypit.runtime.json
fail=0
if printf '%s' "$HARYAI_KEY" | hypit auth login haryai.default --runtime hypit.runtime.json; then echo "PASS auth login (piped)"; else echo "FAIL auth login"; fail=1; fi
status=$(hypit auth status haryai.default --runtime hypit.runtime.json 2>&1); echo "$status"
hypit runtime use hypit.runtime.json
hypit runtime up || true
if hypit vocabulary hypit-provider-haryai | grep -q "kling-4-5-preview"; then echo "PASS vocabulary"; else echo "FAIL vocabulary"; fail=1; fi
for output in kling official; do
  printf '<?svml using="@hypit/markup/run@1"?>\n<svrun version="1">\n  <author source="./main.svml"/>\n  <target output="%s.video"/>\n</svrun>\n' "$output" > "$output.svrun"
  log=$(hypit build "$output.svrun" --follow 2>&1)
  id=$(echo "$log" | grep -oE 'bld_[0-9A-Za-z_]+' | head -1)
  [ -n "$id" ] && full=$(hypit logs "$id" --lines 200 2>&1) || full=""
  if echo "$log $full" | grep -qE "insufficient_user_quota|HTTP 402"; then echo "PASS $output: the stored key reached HaryAI (402, no balance)"
  else echo "FAIL $output"; echo "$log" | tail -20; echo "$full" | tail -20; fail=1; fi
done
exit $fail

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
# main.svml's still image and voice clip.
$(command -v python3 || command -v python) - <<'PY'
import math, struct, wave, zlib
w = h = 640
raw = b"".join(b"\x00" + bytes([240, 150, 40]) * w for _ in range(h))
chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
open("still.png", "wb").write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))
with wave.open("voice.wav", "wb") as f:
    f.setnchannels(1); f.setsampwidth(2); f.setframerate(24000)
    f.writeframes(b"".join(struct.pack("<h", int(8000 * math.sin(2 * math.pi * 330 * i / 24000))) for i in range(24000 * 3)))
PY
cat > package.json <<JSON
{ "name": "buyer-video", "private": true, "type": "module", "hypit": { "project": true } }
JSON
npm install --no-audit --no-fund hypit-provider-haryai@latest >/dev/null
echo "Provider $(node -p "require('./node_modules/hypit-provider-haryai/package.json').version")"
cp node_modules/hypit-provider-haryai/hypit.runtime.example.json hypit.runtime.json
fail=0
# /docs/hypit tells the agent to run it again on Windows if the first try
# times out (Hypit's credential store gives PowerShell 10 s).
login() { printf '%s' "$HARYAI_KEY" | hypit auth login haryai.default --runtime hypit.runtime.json; }
if login; then echo "PASS auth login (piped, first try)"
elif login; then echo "PASS auth login (piped, second try)"
else echo "FAIL auth login twice"; fail=1; fi
status=$(hypit auth status haryai.default --runtime hypit.runtime.json 2>&1); echo "$status"
hypit runtime use hypit.runtime.json
hypit runtime up || true
if hypit vocabulary hypit-provider-haryai | grep -q "kling-4-5-preview"; then echo "PASS vocabulary"; else echo "FAIL vocabulary"; fail=1; fi
for output in kling-unlock official; do
  printf '<?svml using="@hypit/markup/run@1"?>\n<svrun version="1">\n  <author source="./main.svml"/>\n  <target output="%s.video"/>\n</svrun>\n' "$output" > "$output.svrun"
  log=$(hypit build "$output.svrun" --follow 2>&1)
  id=$(echo "$log" | grep -oE 'bld_[0-9A-Za-z_]+' | head -1)
  [ -n "$id" ] && full=$(hypit logs "$id" --lines 200 2>&1) || full=""
  if echo "$log $full" | grep -qE "insufficient_user_quota|HTTP 402"; then echo "PASS $output: the stored key reached HaryAI (402, no balance)"
  else echo "FAIL $output"; echo "$log" | tail -20; echo "$full" | tail -20; fail=1; fi
done
exit $fail

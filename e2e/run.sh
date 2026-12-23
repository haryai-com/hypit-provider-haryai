#!/usr/bin/env bash
# End-to-end check inside a real Hypit install, spending nothing: HaryAI's
# format-check key has no balance, so a request HaryAI accepts comes back
# 402 (insufficient_user_quota) before anything reaches a model, and a
# malformed one comes back 400. Every output below is one Build; each must
# fail at HaryAI with the balance error, which proves the markup compiled,
# Hypit routed the capability to this Provider and HaryAI took the request.
# The curl controls show the key tells a bad request from a good one.
set -uo pipefail
: "${HARYAI_KEY:?HARYAI_KEY is required}"
here=$(cd "$(dirname "$0")" && pwd)
proj=$(mktemp -d)
cp "$here/main.svml" "$here/hypit.runtime.json" "$proj/"
cd "$proj"
python3 - <<'PY'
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
{ "name": "haryai-e2e", "private": true, "type": "module", "hypit": { "project": true },
  "dependencies": { "hypit-provider-haryai": "file:$PACKAGE_TGZ" } }
JSON
npm install --no-audit --no-fund >/dev/null
hypit version
hypit runtime use hypit.runtime.json
hypit runtime up || true

fail=0
hypit vocabulary hypit-provider-haryai | head -60
if hypit vocabulary hypit-provider-haryai | grep -q "kling-4-5-preview"; then echo "PASS vocabulary"; else echo "FAIL vocabulary"; fail=1; fi

# A value the model doesn't take fails when the Source compiles, before any request.
sed 's|model="kling-4-5-preview" prompt={shot} duration="3" resolution="480p"|model="kling-4-5-preview" prompt={shot} duration="3" resolution="720p"|' main.svml > bad.svml
printf '<?svml using="@hypit/markup/run@1"?>\n<svrun version="1">\n  <author source="./bad.svml"/>\n  <target output="kling.video"/>\n</svrun>\n' > bad.svrun
if bad=$(hypit plan bad.svrun 2>&1); then echo "FAIL compile refusal: plan passed"; fail=1
elif echo "$bad" | grep -q "resolution"; then echo "PASS compile refusal: $(echo "$bad" | grep -m1 resolution)"; else echo "FAIL compile refusal: $bad"; fail=1; fi
for output in seedance-2-6 flash flash-ref kling kling-unlock wan wan-auto nb3 gpt gpt-edit seedream speech official; do
  kind=video; case $output in nb3|gpt|gpt-edit|seedream) kind=image;; speech) kind=audio;; esac
  cat > "$output.svrun" <<RUN
<?svml using="@hypit/markup/run@1"?>
<svrun version="1">
  <author source="./main.svml"/>
  <target output="$output.$kind"/>
</svrun>
RUN
  echo "::group::$output"
  hypit plan "$output.svrun" 2>&1 | tail -25
  log=$(hypit build "$output.svrun" --follow 2>&1); echo "$log" | tail -30
  id=$(echo "$log" | grep -oE 'bld_[0-9A-Za-z_]+' | head -1)
  [ -n "$id" ] && full=$(hypit logs "$id" --lines 200 2>&1) || full=""
  echo "$full" | grep -iE "haryai|quota|HTTP" | tail -10
  echo "::endgroup::"
  if echo "$log $full" | grep -qE "insufficient_user_quota|HTTP 402"; then
    echo "PASS $output: HaryAI accepted the request (402, no balance)"
  else
    echo "FAIL $output"; fail=1
  fi
done

# The package's example profile as a buyer copies it (key from the env
# instead of the keychain): its two Endpoints must not leave any capability
# ambiguous, so every model plans and is accepted.
jq '.credentials = {"env": {"use": "@hypit/credential-store-env"}} | .endpoints[].config.apiKey = {"store": "env", "key": "HARYAI_KEY"}' \
  node_modules/hypit-provider-haryai/hypit.runtime.example.json > example.runtime.json
hypit runtime use example.runtime.json
for output in kling nb3 speech official; do
  if out=$(hypit plan "$output.svrun" 2>&1); then echo "PASS example profile plans $output"
  else echo "FAIL example profile $output: $(echo "$out" | tail -5)"; fail=1; fi
done
hypit runtime use hypit.runtime.json

# Controls on the same key: good requests 402, malformed ones 400.
control() {
  local name=$1 want=$2 path=$3 body=$4
  local got; got=$(curl -s -o /tmp/control.json -w '%{http_code}' "https://api.haryai.com$path" \
    -H "Authorization: Bearer $HARYAI_KEY" -H "Content-Type: application/json" -d "$body")
  if [ "$got" = "$want" ]; then echo "PASS control $name: $got"; else echo "FAIL control $name: $got (wanted $want) $(head -c 300 /tmp/control.json)"; fail=1; fi
}
control kling-good 402 /api/v3/contents/generations/tasks '{"model":"kling-4.5-preview-cn","content":[{"type":"text","text":"a kite"}],"resolution":"480p","duration":3}'
control kling-reference-image 400 /api/v3/contents/generations/tasks '{"model":"kling-4.5-preview-cn","content":[{"type":"text","text":"a kite"},{"type":"image_url","image_url":{"url":"https://haryai.com/og.png"},"role":"reference_image"}],"resolution":"480p","duration":3}'
control flash-1080p 400 /api/v3/contents/generations/tasks '{"model":"doubao-seedance-2-5-flash-261115","content":[{"type":"text","text":"a kite"}],"resolution":"1080p","duration":4}'
# No GPT-Image control: HaryAI holds the price before GPT-Image checks its
# fields, so a malformed GPT-Image request also answers 402 here.
control audio-unknown-field 400 /api/v3/contents/generations '{"model":"doubao-seed-audio-1-5-261128","content":[{"type":"text","text":"hello"}],"speed":2}'
exit $fail

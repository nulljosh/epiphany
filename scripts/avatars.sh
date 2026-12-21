#!/bin/bash
# Render 18 Wall Street objects through Higgsfield Soul v2, 512px jpg named 0..17.
out=${1:-public/avatars/street}; mkdir -p "$out"
K=$(grep HIGGSFIELD_API_KEY ~/.config/fish/secrets.fish | sed "s/.*'\(.*\)'/\1/")
things=("a small bronze bull, head lowered, mid charge" "a small bronze bear standing on its hind legs" "a curl of paper ticker tape spilling from a brass stock ticker machine under a glass dome" "a polished brass trading floor bell with a wooden mallet" "a stack of gold bars" "a vintage gold pocket watch, open" "a black top hat and a silver-tipped cane" "a fanned stack of crisp hundred dollar bills held by a gold money clip" "an ornate engraved antique stock certificate, rolled and tied with red ribbon" "a black rotary desk telephone" "a crystal tumbler of whiskey with one ice cube" "a gold fountain pen resting on a leather ledger" "a cigar resting in a heavy glass ashtray, a wisp of smoke" "a silk striped necktie, loosely knotted" "a stack of gold coins, one standing on its edge" "a pair of tortoiseshell reading glasses on a folded financial newspaper" "a classic leather briefcase with brass clasps" "a vintage green banker's desk lamp, glowing")
bgs=("deep forest green" "deep navy" "oxblood red" "charcoal" "deep teal" "warm black")
for i in "${!things[@]}"; do (
  p="Square app avatar. A single object centered: ${things[$i]}. Still life product photograph, warm golden side light, flat ${bgs[$((i % 6))]} background, rich shadows, soft film grain, minimal, elegant, no text, no logos, no people"
  body=$(python3 -c 'import json,sys; print(json.dumps({"prompt": sys.argv[1], "aspect_ratio": "1:1"}))' "$p")
  id=$(curl -s -X POST https://api.higgsfield.ai/higgsfield-ai/soul/v2/standard -H "Authorization: Key $K" -H "Content-Type: application/json" -d "$body" | python3 -c "import json,sys; print(json.load(sys.stdin)['request_id'])")
  for n in $(seq 1 80); do s=$(curl -s "https://api.higgsfield.ai/requests/$id/status" -H "Authorization: Key $K"); st=$(echo "$s"|python3 -c "import json,sys;print(json.load(sys.stdin).get('status'))"); case $st in completed|failed|nsfw|canceled) break;; esac; sleep 4; done
  if [ "$st" = completed ]; then u=$(echo "$s"|python3 -c "import json,sys;print(json.load(sys.stdin)['images'][0]['url'])"); curl -sL -o $out/$i.png "$u"; sips -Z 512 -s format jpeg -s formatOptions 82 $out/$i.png --out $out/$i.jpg >/dev/null; rm $out/$i.png; echo "$i ok"; else echo "$i $st"; fi
) & done; wait

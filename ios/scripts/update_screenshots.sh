#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# FROM_RUN=<run id>: use the screenshots GitHub took (gh workflow run apps.yml -f shots=true), no simulator here.
if [ -n "${FROM_RUN:-}" ]; then
  GOT="$(mktemp -d)"
  gh run download "$FROM_RUN" -n shots -D "$GOT"
  mkdir -p fastlane/screenshots/en-US
  cp "$GOT"/shots/*.png fastlane/screenshots/en-US/
  rm -rf "$GOT"
else
  echo "==> Regenerating Xcode project"
  xcodegen generate

  # No login: PreviewScreenshot falls back to UITEST_DEMO (sample data) when these are not set.
  # Clear them so a real account in the shell never reaches the App Store or the repo.
  unset SNAPSHOT_EMAIL SNAPSHOT_PASSWORD TEST_RUNNER_SNAPSHOT_EMAIL TEST_RUNNER_SNAPSHOT_PASSWORD

  echo "==> Running fastlane snapshot"
  fastlane snapshot
fi

DEVICE="iPhone 17 Pro Max"
SHOTS=("1-situation" "2-markets" "3-stock-detail" "4-portfolio" "5-settings")

echo "==> Copying screenshots into screenshots/appstore"
for shot in "${SHOTS[@]}"; do
  cp "fastlane/screenshots/en-US/${DEVICE}-${shot}.png" "screenshots/appstore/${shot}.png"
done

echo "==> Copying screenshots into public/ for the README and the book"
# ponytail: fastlane shot name -> public image name (bash 3.2, no assoc arrays)
for shot in "${SHOTS[@]}"; do
  case "$shot" in
    1-situation)   name=situation ;;
    2-markets)     name=markets ;;
    3-stock-detail) name=stocks ;;
    4-portfolio)   name=portfolio ;;
    5-settings)    name=settings ;;
  esac
  cp "fastlane/screenshots/en-US/${DEVICE}-${shot}.png" "../public/screenshots/screenshot-${name}-new.png"
done

echo "==> Remaking the book's chapter art from the new screenshots"
python3 ../tools/gen-plates.py || echo "!! Book art not remade (needs Pillow), run tools/gen-plates.py later"

echo "==> Remaking the link preview banner from the new screenshots"
node ../tools/gen-og.mjs || echo "!! Banner not remade (needs Playwright's Chromium), run tools/gen-og.mjs later"

echo "==> Retaking the landing page pictures"
node ../scripts/landing-shots.mjs || echo "!! Landing pictures not retaken, run node scripts/landing-shots.mjs later"

echo "==> Uploading to App Store Connect"
VERSION="$(awk '/MARKETING_VERSION:/ {print $2; exit}' project.yml)"
# The 6.5 inch slot does not take 1320x2868, so it gets copies resized to 1284x2778.
SMALL_DIR="$(mktemp -d)"
trap 'rm -rf "$SMALL_DIR"' EXIT
mkdir "$SMALL_DIR/en-US"
for shot in "${SHOTS[@]}"; do
  sips -z 2778 1284 "fastlane/screenshots/en-US/${DEVICE}-${shot}.png" \
    --out "$SMALL_DIR/en-US/${DEVICE}-${shot}.png" >/dev/null
done
DEVICES="IPHONE_65 IPHONE_67"
# A live version's pictures are locked (and --replace deletes first), so they wait for the next one.
if asc versions list --app 6779522175 --platform IOS --limit 20 --output json | python3 -c 'import json,sys
sys.exit(not any(v["attributes"]["versionString"] == sys.argv[1] and v["attributes"]["appStoreState"] == "READY_FOR_SALE" for v in json.load(sys.stdin)["data"]))' "$VERSION"; then
  echo "!! $VERSION is live: run this again once the next version exists to upload these"
  DEVICES=""
fi
for device in $DEVICES; do
  case "$device" in
    IPHONE_65) shots_path="$SMALL_DIR" ;;
    *)         shots_path=fastlane/screenshots ;;
  esac
  asc screenshots upload --app 6779522175 --version "$VERSION" \
    --path "$shots_path" --device-type "$device" --replace --confirm \
    || echo "!! ASC upload failed for $device, screenshots still updated locally"
done

echo "==> Staging screenshots + README"
cd ..
for shot in "${SHOTS[@]}"; do
  git add -f "ios/screenshots/appstore/${shot}.png"
done
git add ios/README.md public/screenshots public/landing public/book/art public/og.png index.html

if git diff --cached --quiet; then
  echo "==> No changes to commit"
  exit 0
fi

echo "==> Committing"
git commit -m "$(cat <<'EOF'
Update Epiphany iOS App Store screenshots

Regenerated via fastlane snapshot, including 3-stock-detail.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
EOF
)"

echo "==> Pushing"
git push

echo "==> Done"

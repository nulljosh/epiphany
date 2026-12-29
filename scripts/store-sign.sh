#!/bin/bash
# Signs the apps GitHub built unsigned (gh workflow run apps.yml --ref <branch> -f store=true) for the App Store:
#   scripts/store-sign.sh ios|macos <Epiphany-unsigned.zip> <out folder>
# GitHub builds them because the store wants the newest Xcode; the certificates never leave this Mac. It doesn't upload or submit.
# Profiles (asc profiles create) in ~/.appstoreconnect/epiphany: IOS, IOS_WIDGET, MAC, MAC_WIDGET .mobileprovision
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
KEYS=${KEYS:-$HOME/.appstoreconnect}; KIND=$1; ZIP=$2; OUT=$(mkdir -p "$3" && cd "$3" && pwd)
PASS="$KEYS/ios/dist.p12.pass"
case $KIND in
  ios) P=IOS; APPID=application-identifier; OPTS=; SRC=$HERE/ios/Epiphany.entitlements; WSRC=$HERE/widgets-ios/EpiphanyWidgets.entitlements ;;
  macos) P=MAC; APPID=com.apple.application-identifier; OPTS="--options runtime"; SRC=$HERE/macos/Epiphany.entitlements; WSRC=$HERE/macos/EpiphanyWidgets.entitlements ;;
  *) echo "ios or macos"; exit 1 ;;
esac
WORK=$(mktemp -d); KC="$WORK/sign.keychain-db"; KP=$(uuidgen)
BEFORE=$(security list-keychains -d user | tr -d '" ')
cleanup() { security list-keychains -d user -s $BEFORE; security delete-keychain "$KC" 2>/dev/null || true; rm -rf "${WORK:?}"; }
trap cleanup EXIT

# On macOS 13 a new keychain sometimes can't find Apple's chain, so each one is tried on a small file first
keys() {
  security list-keychains -d user -s $BEFORE; security delete-keychain "$KC" 2>/dev/null || true
  KC="$WORK/sign$(uuidgen).keychain-db"
  security create-keychain -p "$KP" "$KC"; security unlock-keychain -p "$KP" "$KC"; security set-keychain-settings "$KC"
  security import "$KEYS/ios/dist.p12" -k "$KC" -P "$(cat "$PASS")" -T /usr/bin/codesign > /dev/null
  [ $KIND = ios ] || security import "$KEYS/temida/installer.p12" -k "$KC" -P "$(cat "$PASS")" -T /usr/bin/productbuild -T /usr/bin/productsign > /dev/null
  security import "$KEYS/wwdr-g3.cer" -k "$KC" > /dev/null
  security set-key-partition-list -S apple-tool:,apple: -s -k "$KP" "$KC" > /dev/null
  security list-keychains -d user -s "$KC" $BEFORE
  WHO=$(security find-identity -v -p codesigning "$KC" | awk '/Apple Distribution/ {print $2; exit}')
  [ -n "$WHO" ] || return 1
  cp /bin/ls "$WORK/try"; codesign --force -s "$WHO" "$WORK/try" 2> /dev/null && echo "keychain ready after $n"
}
for n in 1 2 3 4 5 6 7 8 9 10; do keys && break; [ $n = 10 ] && { echo "codesign can't use the certificate"; exit 1; }; sleep 15; done

mkdir "$WORK/Payload"; ditto -x -k "$ZIP" "$WORK/Payload"; APP="$WORK/Payload/Epiphany.app"
IN=$APP; PROF=embedded.mobileprovision
[ $KIND = ios ] || { IN=$APP/Contents; PROF=embedded.provisionprofile; }
[ "$(defaults read "$IN/Info.plist" CFBundleIdentifier)" = com.heyitsmejosh.epiphany ] || { echo "not Epiphany"; exit 1; }
VERSION=$(defaults read "$IN/Info.plist" CFBundleShortVersionString)

# sign <bundle> <its Contents or itself> <profile> <entitlements from the project>
sign() {
  cp "$3" "$2/$PROF"; xattr -cr "$1"; chmod -R a+rX "$1"
  security cms -D -i "$3" > "$WORK/p.plist"; cp "$4" "$WORK/e.plist"
  for key in "$APPID" com.apple.developer.team-identifier; do
    /usr/libexec/PlistBuddy -c "Add :$key string $(/usr/libexec/PlistBuddy -c "Print :Entitlements:$key" "$WORK/p.plist")" "$WORK/e.plist"
  done
  [ $KIND != ios ] || /usr/libexec/PlistBuddy -c "Add :get-task-allow bool false" -c "Add :beta-reports-active bool true" "$WORK/e.plist"
  codesign --force $OPTS --timestamp --entitlements "$WORK/e.plist" -s "$WHO" "$1"
}
find "$APP" \( -name "*.framework" -o -name "*.dylib" \) -prune -exec codesign --force $OPTS --timestamp -s "$WHO" {} \;
for W in "$IN"/PlugIns/*.appex; do
  [ $KIND = ios ] && WIN=$W || WIN=$W/Contents
  sign "$W" "$WIN" "$KEYS/epiphany/${P}_WIDGET.mobileprovision" "$WSRC"
done
sign "$APP" "$IN" "$KEYS/epiphany/$P.mobileprovision" "$SRC"
codesign --verify --strict --deep "$APP"

if [ $KIND = ios ]; then
  (cd "$WORK" && rm -f "$OUT/Epiphany-$VERSION.ipa" && zip -qry "$OUT/Epiphany-$VERSION.ipa" Payload)
  echo "ready: $OUT/Epiphany-$VERSION.ipa"
else
  INST=$(security find-identity -v "$KC" | awk -F'"' '/Mac Developer Installer/ {print $2; exit}')
  productbuild --component "$APP" /Applications --sign "$INST" --keychain "$KC" "$OUT/Epiphany-$VERSION.pkg" > /dev/null
  echo "ready: $OUT/Epiphany-$VERSION.pkg"
fi

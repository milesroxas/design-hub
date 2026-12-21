#!/usr/bin/env bash
# Build the Mac app for release: a universal Design Hub.app, its DMG, the archive the updater
# installs, and latest.json, the file the updater reads.
#
#   scripts/release.sh
#
# Everything lands in src-tauri/target/release-out/. Nothing is uploaded: publishing is the
# last line this prints, a GitHub release tagged desktop-v<version>, which a person runs. The
# app reads https://github.com/milesroxas/design-hub/releases/latest/download/latest.json, so
# desktop releases are the only GitHub releases this repo makes.
#
# Signing, only when the environment names it (never in a file in the repo):
#   DESIGN_HUB_SIGN_APP        a "Developer ID Application" identity: signs the app, hardened runtime
#   DESIGN_HUB_NOTARY_PROFILE  a `xcrun notarytool store-credentials` profile: notarizes and staples
#   DESIGN_HUB_UPDATER_KEY     the updater's private key file (default ~/.tauri/design-hub-desktop.key).
#                              Its public half is `plugins.updater.pubkey` in tauri.conf.json. An app
#                              installs only updates this key signed: lose it, and no installed app
#                              can update again.
# Without the first two it builds unsigned and says so: Gatekeeper refuses such an app on another
# Mac, so that build is for this Mac only.
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
TAURI="$HERE/src-tauri"
TARGET="universal-apple-darwin"
BUNDLE="$TAURI/target/$TARGET/release/bundle"
OUT="$TAURI/target/release-out"
REPO="milesroxas/design-hub"

say() { printf 'desktop: %s\n' "$*" >&2; }
die() { say "$*"; exit 1; }

[ "$(uname -s)" = Darwin ] || die "the Mac app builds on a Mac only"
installed="$(rustup target list --installed 2>/dev/null || true)"
for t in aarch64-apple-darwin x86_64-apple-darwin; do
  grep -qx "$t" <<<"$installed" || die "the Rust target $t is missing: rustup target add $t"
done

sign="${DESIGN_HUB_SIGN_APP:-}"
notary="${DESIGN_HUB_NOTARY_PROFILE:-}"
key="${DESIGN_HUB_UPDATER_KEY:-$HOME/.tauri/design-hub-desktop.key}"
[ -z "$notary" ] || [ -n "$sign" ] || die "DESIGN_HUB_NOTARY_PROFILE needs DESIGN_HUB_SIGN_APP: Apple notarizes only signed work"
[ -f "$key" ] || die "the updater key is missing at $key (DESIGN_HUB_UPDATER_KEY names another)"

version="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$TAURI/tauri.conf.json" | head -1)"
[ -n "$version" ] || die "no version in tauri.conf.json"

export TAURI_SIGNING_PRIVATE_KEY="$key"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"
if [ -n "$sign" ]; then
  export APPLE_SIGNING_IDENTITY="$sign"
  say "signing as $sign"
else
  say "no DESIGN_HUB_SIGN_APP: this build is unsigned, for this Mac only"
fi

say "building Design Hub $version ($TARGET)"
(cd "$HERE" && pnpm exec tauri build --target "$TARGET" >&2)

dmg="$(ls "$BUNDLE"/dmg/*.dmg | head -1)"
archive="$BUNDLE/macos/Design Hub.app.tar.gz"
[ -f "$dmg" ] && [ -f "$archive" ] && [ -f "$archive.sig" ] || die "the build left no DMG or no signed update archive"

notarized=false
if [ -n "$notary" ]; then
  say "notarizing the DMG (this waits on Apple)"
  xcrun notarytool submit "$dmg" --keychain-profile "$notary" --wait >&2
  xcrun stapler staple "$dmg" >&2
  notarized=true
fi

rm -rf "$OUT"
mkdir -p "$OUT"
cp "$dmg" "$OUT/Design-Hub-$version.dmg"
cp "$archive" "$OUT/Design-Hub.app.tar.gz"
# The updater takes one archive for both kinds of Mac: the app is universal.
url="https://github.com/$REPO/releases/download/desktop-v$version/Design-Hub.app.tar.gz"
python3 - "$version" "$url" "$archive.sig" "$OUT/latest.json" <<'PY'
import json, sys, datetime
version, url, sig, out = sys.argv[1:]
signature = open(sig).read().strip()
one = {"signature": signature, "url": url}
json.dump(
    {
        "version": version,
        "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": {"darwin-aarch64": one, "darwin-x86_64": one},
    },
    open(out, "w"),
    indent=2,
)
PY

say "built: signed=$([ -n "$sign" ] && echo true || echo false) notarized=$notarized"
say "in $OUT"
say "to publish: gh release create desktop-v$version --repo $REPO --title \"Design Hub app $version\" --notes \"\" \"$OUT\"/*"

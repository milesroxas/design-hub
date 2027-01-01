#!/usr/bin/env bash
# Build the Mac app for release: a universal Design Hub.app, its DMG, the archive the updater
# installs, and latest.json, the file the updater reads.
#
#   scripts/release.sh                      compiles the app for both kinds of Mac, then packs it
#   scripts/release.sh --compiled <folder>  packs the two already compiled, by
#                                           `tauri build --target <target> --no-bundle`:
#                                           <folder>/<target>/design-hub-desktop
#
# Everything lands in src-tauri/target/release-out/, and the version's CHANGELOG.md entry in
# src-tauri/target/release-notes.md. Nothing is uploaded. A release is a `desktop-v<version>` tag
# on main: .github/workflows/desktop.yml runs this script and publishes what it built. Run here,
# it is a rehearsal, or the way out when GitHub cannot build: the last line it prints publishes.
# The app reads https://github.com/milesroxas/design-hub/releases/latest/download/latest.json, so
# desktop releases are the only GitHub releases this repo makes.
#
# The version is written in four files (scripts/version.mjs sets them all), and CHANGELOG.md
# must have an entry for it: the entry goes into latest.json, where a running app reads what the
# update brings, and into the release on GitHub.
#
# Signing, only when the environment names it (never in a file in the repo):
#   DESIGN_HUB_SIGN_APP        a "Developer ID Application" identity: signs the app, hardened runtime
#   DESIGN_HUB_NOTARY_PROFILE  a `xcrun notarytool store-credentials` profile: notarizes and staples
#   DESIGN_HUB_NOTARY_KEY      or an App Store Connect API key file (AuthKey_<id>.p8), with
#   DESIGN_HUB_NOTARY_KEY_ID   its ID and
#   DESIGN_HUB_NOTARY_ISSUER   its issuer ID: the same, where no keychain holds a profile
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
BIN="design-hub-desktop"
BUNDLE="$TAURI/target/$TARGET/release/bundle"
OUT="$TAURI/target/release-out"
REPO="milesroxas/design-hub"

say() { printf 'desktop: %s\n' "$*" >&2; }
die() { say "$*"; exit 1; }

[ "$(uname -s)" = Darwin ] || die "the Mac app builds on a Mac only"
compiled=""
if [ $# -gt 0 ]; then
  [ "$1" = --compiled ] && [ $# -eq 2 ] || die "usage: scripts/release.sh [--compiled <folder>]"
  compiled="$2"
fi
installed="$(rustup target list --installed 2>/dev/null || true)"
for t in aarch64-apple-darwin x86_64-apple-darwin; do
  if [ -n "$compiled" ]; then
    [ -f "$compiled/$t/$BIN" ] || die "$compiled has no $t/$BIN"
  else
    grep -qx "$t" <<<"$installed" || die "the Rust target $t is missing: rustup target add $t"
  fi
done

sign="${DESIGN_HUB_SIGN_APP:-}"
notary="${DESIGN_HUB_NOTARY_PROFILE:-}"
key="${DESIGN_HUB_UPDATER_KEY:-$HOME/.tauri/design-hub-desktop.key}"
notary_key="${DESIGN_HUB_NOTARY_KEY:-}"
notary_with=()
if [ -n "$notary" ]; then
  notary_with=(--keychain-profile "$notary")
elif [ -n "$notary_key" ]; then
  [ -f "$notary_key" ] || die "DESIGN_HUB_NOTARY_KEY names no file: $notary_key"
  [ -n "${DESIGN_HUB_NOTARY_KEY_ID:-}" ] && [ -n "${DESIGN_HUB_NOTARY_ISSUER:-}" ] ||
    die "DESIGN_HUB_NOTARY_KEY needs DESIGN_HUB_NOTARY_KEY_ID and DESIGN_HUB_NOTARY_ISSUER"
  notary_with=(--key "$notary_key" --key-id "$DESIGN_HUB_NOTARY_KEY_ID" --issuer "$DESIGN_HUB_NOTARY_ISSUER")
fi
[ ${#notary_with[@]} -eq 0 ] || [ -n "$sign" ] || die "notarizing needs DESIGN_HUB_SIGN_APP: Apple notarizes only signed work"
[ -f "$key" ] || die "the updater key is missing at $key (DESIGN_HUB_UPDATER_KEY names another)"

version="$(node "$HERE/scripts/version.mjs")" || die "the version files disagree: node scripts/version.mjs <version> sets them all"
notes="$TAURI/target/release-notes.md"
mkdir -p "$TAURI/target"
node "$HERE/scripts/version.mjs" --notes > "$notes" || die "CHANGELOG.md has no entry for $version"

export TAURI_SIGNING_PRIVATE_KEY="$key"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"
if [ -n "$sign" ]; then
  export APPLE_SIGNING_IDENTITY="$sign"
  say "signing as $sign"
else
  say "no DESIGN_HUB_SIGN_APP: this build is unsigned, for this Mac only"
fi

say "building Design Hub $version ($TARGET)"
if [ -n "$compiled" ]; then
  # What `tauri build` does for a universal app once it has compiled both.
  app="$TAURI/target/$TARGET/release/$BIN"
  mkdir -p "$(dirname "$app")"
  lipo -create -output "$app" "$compiled/aarch64-apple-darwin/$BIN" "$compiled/x86_64-apple-darwin/$BIN"
  chmod 755 "$app"
  (cd "$HERE" && pnpm exec tauri bundle --target "$TARGET" >&2)
else
  (cd "$HERE" && pnpm exec tauri build --target "$TARGET" >&2)
fi
lipo "$BUNDLE/macos/Design Hub.app/Contents/MacOS/$BIN" -verify_arch arm64 x86_64 ||
  die "the app does not run on both kinds of Mac"

dmg="$(ls "$BUNDLE"/dmg/*.dmg | head -1)"
archive="$BUNDLE/macos/Design Hub.app.tar.gz"
[ -f "$dmg" ] && [ -f "$archive" ] && [ -f "$archive.sig" ] || die "the build left no DMG or no signed update archive"

notarized=false
if [ ${#notary_with[@]} -gt 0 ]; then
  say "notarizing the DMG (this waits on Apple)"
  xcrun notarytool submit "$dmg" "${notary_with[@]}" --wait >&2
  xcrun stapler staple "$dmg" >&2
  notarized=true
fi

rm -rf "$OUT"
mkdir -p "$OUT"
cp "$dmg" "$OUT/Design-Hub-$version.dmg"
cp "$archive" "$OUT/Design-Hub.app.tar.gz"
# The updater takes one archive for both kinds of Mac: the app is universal.
url="https://github.com/$REPO/releases/download/desktop-v$version/Design-Hub.app.tar.gz"
python3 - "$version" "$url" "$archive.sig" "$OUT/latest.json" "$notes" <<'PY'
import json, sys, datetime
version, url, sig, out, notes = sys.argv[1:]
signature = open(sig).read().strip()
one = {"signature": signature, "url": url}
json.dump(
    {
        "version": version,
        "notes": open(notes).read().strip(),
        "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": {"darwin-aarch64": one, "darwin-x86_64": one},
    },
    open(out, "w"),
    indent=2,
)
PY

say "built: signed=$([ -n "$sign" ] && echo true || echo false) notarized=$notarized"
say "in $OUT"
say "a tag publishes it: git tag desktop-v$version && git push origin desktop-v$version"
say "by hand instead: gh release create desktop-v$version --repo $REPO --title \"Design Hub app $version\" --notes-file \"$notes\" \"$OUT\"/*"

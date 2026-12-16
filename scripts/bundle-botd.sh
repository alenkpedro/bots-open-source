#!/bin/zsh
# Xcode build phase (Mac app): puts everything the app installs on a new Mac inside Bots.app,
# so nobody needs Terminal, Homebrew or Node:
#   Resources/runtime/node            the official Node (universal, system libraries only)
#   Resources/runtime/botd/           botd, sealed (botd/seal: no readable source), and its production packages
#   Resources/runtime/VERSION         changes whenever any of that changes (the app reinstalls then)
#   Resources/setup/                  the VM recipe and the voice installer
set -euo pipefail
ROOT="${SRCROOT:-$(cd "$(dirname "$0")/../BotMac" && pwd)}/.."
OUT="${TARGET_BUILD_DIR:?}/${UNLOCALIZED_RESOURCES_FOLDER_PATH:?}"
STAGE="${DERIVED_FILE_DIR:-/tmp}/botd-stage"
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"

NODE="${BOTS_NODE:-/usr/local/bin/node}"   # the nodejs.org build; Homebrew's needs Homebrew's libraries
[[ -x "$NODE" ]] || { echo "error: official Node not found at $NODE (install it from nodejs.org or set BOTS_NODE)"; exit 1; }
if otool -L "$NODE" | grep -q /opt/homebrew; then echo "error: $NODE links Homebrew libraries; use the nodejs.org build"; exit 1; fi

# Stage botd sealed, with production packages only (re-pruned only when the lockfile changes).
# Sealed: one scrambled .mjs per program instead of the .ts source (Alex, 26/10); its tools have
# their own lockfile (botd/seal), so botd's, which agent updates compare, stays the same.
mkdir -p "$STAGE"
SEAL="$ROOT/botd/seal"
if ! cmp -s "$SEAL/package-lock.json" "$SEAL/node_modules/.seal-lock" 2>/dev/null; then
  (cd "$SEAL" && npm ci --no-audit --no-fund >/dev/null) && cp "$SEAL/package-lock.json" "$SEAL/node_modules/.seal-lock"
fi
"$NODE" "$SEAL/seal.mjs" "$STAGE" >/dev/null
# Only main.ts (it just loads main.mjs) may be TypeScript in there.
if [[ -n "$(cd "$STAGE/src" && find . -name '*.ts' ! -path "./main.ts")" ]]; then echo "error: botd source left in the sealed agent"; exit 1; fi
if ! cmp -s "$ROOT/botd/package-lock.json" "$STAGE/.pruned-lock" 2>/dev/null; then
  rsync -a --delete "$ROOT/botd/node_modules/" "$STAGE/node_modules/"
  (cd "$STAGE" && npm prune --omit=dev --no-audit --no-fund >/dev/null)
  cp "$ROOT/botd/package-lock.json" "$STAGE/.pruned-lock"
fi

mkdir -p "$OUT/runtime/botd" "$OUT/setup"
rsync -a --delete --exclude .pruned-lock --exclude .built-at --exclude .built-fp --exclude BUILT_AT "$STAGE/" "$OUT/runtime/botd/"
# When this agent was built: an agent update (scripts/release-agent.sh) runs only if it's newer.
# Kept while the code doesn't change, so rebuilding the same code doesn't skip a published update.
NEW_FP=$(find "$OUT/runtime/botd/src" "$OUT/runtime/botd/boot.mjs" -type f -print0 | sort -z | xargs -0 shasum | shasum | cut -c1-16)
if [[ "$(cat "$STAGE/.built-fp" 2>/dev/null)" != "$NEW_FP" || ! -f "$STAGE/.built-at" ]]; then date +%s > "$STAGE/.built-at"; echo "$NEW_FP" > "$STAGE/.built-fp"; fi
cp "$STAGE/.built-at" "$OUT/runtime/botd/BUILT_AT"
# An Apple-Silicon-only build carries only Node's arm64 half (half the size).
if [[ "${ARCHS:-}" == "arm64" ]]; then
  [[ -f "$OUT/runtime/node" && "$(lipo -archs "$OUT/runtime/node")" == "arm64" ]] || lipo -thin arm64 "$NODE" -output "$OUT/runtime/node"
else
  cmp -s "$NODE" "$OUT/runtime/node" 2>/dev/null || install -m 755 "$NODE" "$OUT/runtime/node"
fi
chmod 755 "$OUT/runtime/node"
rsync -a "$ROOT/vm/bots-computer.yaml" "$ROOT/vm/desktop.sh" "$ROOT/scripts/voice/" "$OUT/setup/"
cp "$ROOT/botd/src/kokoro-server.py" "$OUT/setup/kokoro-server.py"   # the voice server lives with botd (agent updates carry it)
[[ -f "$ROOT/BotiOS/Resources/supabase.json" ]] && cp "$ROOT/BotiOS/Resources/supabase.json" "$OUT/supabase.json"

# A fingerprint of what's installed: code, packages and Node.
{ find "$OUT/runtime/botd/src" "$OUT/runtime/botd/boot.mjs" -type f -print0 | sort -z | xargs -0 shasum; shasum "$STAGE/package-lock.json" "$OUT/runtime/node"; } | shasum | cut -c1-16 > "$OUT/runtime/VERSION"
echo "bundled botd $(cat "$OUT/runtime/VERSION")"

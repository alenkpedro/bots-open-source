#!/bin/zsh
# A .dmg like the good Mac apps ship: a dark window with the app on the left, Aplicativos on the
# right and an arrow between them, no toolbar, big icons. The background (background.png and @2x)
# is Iago's, drawn in the site's style with its Inter font, which isn't installed here, so it ships
# as images instead of being drawn at build time like background.swift did.
#   scripts/dmg/make-dmg.sh <path/Bots.app> <out.dmg>
# The window layout (icon places, background, window size) lives in the .DS_Store template next to
# this script, made once with Finder (the else branch below) and with the window size set by hand
# (Finder kept the size of the screen it opened on). Every build just copies it, no Finder needed.
set -euo pipefail
APP="${1:?app}"; OUT="${2:?out.dmg}"
HERE="${0:A:h}"; VOL="Bots"
WORK=$(mktemp -d); MNT="/Volumes/$VOL"
trap 'hdiutil detach "$MNT" -quiet 2>/dev/null || true; rm -rf "$WORK"' EXIT

[[ -d "$MNT" ]] && hdiutil detach "$MNT" -quiet || true
SIZE=$(( $(du -sm "$APP" | cut -f1) + 80 ))
hdiutil create -size ${SIZE}m -fs HFS+ -volname "$VOL" -ov "$WORK/rw.dmg" -quiet
hdiutil attach "$WORK/rw.dmg" -mountpoint "$MNT" -nobrowse -noautoopen -quiet
ditto "$APP" "$MNT/Bots.app"
ln -s /Applications "$MNT/Aplicativos"
mkdir "$MNT/.background"
tiffutil -cathidpicheck "$HERE/background.png" "$HERE/background@2x.png" -out "$MNT/.background/background.tiff" 2>/dev/null

if [[ -f "$HERE/DS_Store" ]]; then
  cp "$HERE/DS_Store" "$MNT/.DS_Store"
else
  # Once: Finder lays the window out, and its .DS_Store becomes the template.
  hdiutil detach "$MNT" -quiet && hdiutil attach "$WORK/rw.dmg" -mountpoint "$MNT" -noautoopen -quiet
  osascript <<APPLESCRIPT
tell application "Finder"
  tell disk "$VOL"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set the bounds of container window to {200, 120, 860, 548}
    set opts to the icon view options of container window
    set arrangement of opts to not arranged
    set icon size of opts to 112
    set text size of opts to 13
    set background picture of opts to file ".background:background.tiff"
    set position of item "Bots.app" of container window to {175, 200}
    set position of item "Aplicativos" of container window to {485, 200}
    update without registering applications
    delay 1
    close
  end tell
end tell
APPLESCRIPT
  sleep 2
  cp "$MNT/.DS_Store" "$HERE/DS_Store"
fi
SetFile -a V "$MNT/.background" 2>/dev/null || chflags hidden "$MNT/.background"
sync
hdiutil detach "$MNT" -quiet
rm -f "$OUT"
hdiutil convert "$WORK/rw.dmg" -format ULFO -o "$OUT" -quiet   # lzfse: smaller, macOS 10.11+
echo "✓ $OUT ($(du -h "$OUT" | cut -f1))"

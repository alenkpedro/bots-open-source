// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bots' computer's look (Alex, 29/10: "deixar o computador dos Bots mais bonito", instead of a heavier
// desktop like Omarchy, which doesn't even start without a graphics card). The same light desktop
// (Openbox on a virtual screen, the Plank dock), dressed like the app: dark windows and menus, Inter,
// Papirus icons, a dock of its own and a new wallpaper. botd applies it when the computer starts in a
// boot it hasn't seen (vm.ts settle), so the computers that already exist get it too, on the Mac, on
// Windows and in the cloud; LOOK_VERSION going up applies it again. Idempotent; runs as the computer's user.

export const LOOK_VERSION = 2;

/**
 * Chromium's own pop-ups, outside the page, are where a Bot got stuck: it reaches the page through DevTools
 * and can't see "Permitir notificações?", "Salvar senha?" or a location prompt (Alex, 29/10). Fixed rules
 * (Chromium's managed policies) so they never come up. Downloads stay as they are: the Bot picks where a
 * file goes (Alex, 29/10). A browser already open takes them when it starts again.
 */
export const CHROMIUM_POLICY = {
  DefaultNotificationsSetting: 2,       // no "show notifications?"
  DefaultGeolocationSetting: 2,         // no "know your location?"
  DefaultSensorsSetting: 2,
  DefaultWebUsbGuardSetting: 2, DefaultWebHidGuardSetting: 2, DefaultSerialGuardSetting: 2, DefaultWebBluetoothGuardSetting: 2,
  PasswordManagerEnabled: false,        // no "save password?" (the Bots' logins come from yours)
  AutofillCreditCardEnabled: false,     // no "save card?"
  AutofillAddressEnabled: false,        // no "save address?"
  TranslateEnabled: false,              // no "translate this page?"
  DefaultBrowserSettingEnabled: false,  // no "make Chromium your default browser"
  PromotionalTabsEnabled: false,
  BrowserSignin: 0,
};

/** Plank colors are "r;;g;;b;;a" (0-255). */
const OPENBOX_THEME = `border.width: 0
padding.width: 10
padding.height: 7
window.handle.width: 0
window.client.padding.width: 0
window.client.padding.height: 0
window.label.text.justify: center
window.active.title.bg: flat solid
window.active.title.bg.color: #232427
window.inactive.title.bg: flat solid
window.inactive.title.bg.color: #1a1b1e
window.active.label.bg: parentrelative
window.inactive.label.bg: parentrelative
window.active.label.text.color: #ececec
window.inactive.label.text.color: #8b8d93
window.active.border.color: #232427
window.inactive.border.color: #1a1b1e
window.active.client.color: #232427
window.inactive.client.color: #1a1b1e
window.active.button.unpressed.bg: parentrelative
window.active.button.unpressed.image.color: #b9bbc1
window.active.button.hover.bg: flat solid
window.active.button.hover.bg.color: #34363b
window.active.button.hover.image.color: #ffffff
window.active.button.pressed.bg: flat solid
window.active.button.pressed.bg.color: #2f6fe4
window.active.button.pressed.image.color: #ffffff
window.active.button.disabled.bg: parentrelative
window.active.button.disabled.image.color: #55575c
window.active.button.toggled.bg: parentrelative
window.active.button.toggled.image.color: #2f6fe4
window.inactive.button.unpressed.bg: parentrelative
window.inactive.button.unpressed.image.color: #5f6167
window.inactive.button.hover.bg: parentrelative
window.inactive.button.hover.image.color: #b9bbc1
window.inactive.button.pressed.bg: parentrelative
window.inactive.button.pressed.image.color: #ffffff
window.inactive.button.disabled.bg: parentrelative
window.inactive.button.disabled.image.color: #3c3e43
window.inactive.button.toggled.bg: parentrelative
window.inactive.button.toggled.image.color: #8b8d93
menu.border.width: 1
menu.border.color: #33353a
menu.separator.color: #33353a
menu.separator.padding.height: 4
menu.title.bg: flat solid
menu.title.bg.color: #1a1b1e
menu.title.text.color: #8b8d93
menu.title.text.justify: left
menu.items.bg: flat solid
menu.items.bg.color: #232427
menu.items.text.color: #ececec
menu.items.disabled.text.color: #6a6c72
menu.items.active.bg: flat solid
menu.items.active.bg.color: #2f6fe4
menu.items.active.text.color: #ffffff
osd.border.width: 1
osd.border.color: #33353a
osd.bg: flat solid
osd.bg.color: #232427
osd.label.text.color: #ececec
osd.hilight.bg: flat solid
osd.hilight.bg.color: #2f6fe4
osd.unhilight.bg: flat solid
osd.unhilight.bg.color: #33353a
`;

const PLANK_THEME = `[PlankTheme]
TopRoundness=14
BottomRoundness=14
LineWidth=1
OuterStrokeColor=255;;255;;255;;26
FillStartColor=36;;37;;41;;225
FillEndColor=28;;29;;32;;225
InnerStrokeColor=255;;255;;255;;10

[PlankDockTheme]
HorizPadding=6
TopPadding=6
BottomPadding=6
ItemPadding=8
IndicatorSize=4
IconShadowSize=1
UrgentBounceHeight=1.6666666666666667
LaunchBounceHeight=0.625
FadeOpacity=1
ClickTime=300
UrgentBounceTime=600
LaunchBounceTime=600
ActiveTime=300
SlideTime=300
FadeTime=250
HideTime=150
GlowSize=30
GlowTime=10000
GlowPulseTime=2000
UrgentHueShift=150
ItemMoveTime=350
CascadeHide=true
`;

const GTK = `[Settings]
gtk-theme-name=Adwaita-dark
gtk-application-prefer-dark-theme=1
gtk-icon-theme-name=Papirus-Dark
gtk-font-name=Inter 10
gtk-cursor-theme-name=Adwaita
gtk-decoration-layout=:minimize,maximize,close
`;

const TERMINAL = `[Configuration]
FontName=DejaVu Sans Mono 11
ColorForeground=#e6e6e6
ColorBackground=#141517
ColorCursor=#2f6fe4
ColorSelection=#2f6fe4
ColorSelectionUseDefault=FALSE
ColorBold=#ffffff
ColorBoldUseDefault=FALSE
ColorPalette=#1a1b1e;#ff6b6b;#5fd38d;#f2c14e;#5b8def;#c792ea;#5cd9d1;#d7d7d7;#55575c;#ff8787;#7ee2a8;#f6d47a;#82a8f5;#d7a9f0;#86e6df;#ffffff
MiscMenubarDefault=FALSE
MiscToolbarDefault=FALSE
MiscBordersDefault=TRUE
ScrollingBar=TERMINAL_SCROLLBAR_NONE
MiscCursorBlinks=TRUE
MiscDefaultGeometry=96x28
`;

/** The script itself: packages (once), the files, the wallpaper, then live where it can be. */
export function lookScript(): string {
  return `set -u
export DEBIAN_FRONTEND=noninteractive
# Packages: Inter, the Papirus icons, the dark GTK theme, gsettings (the dock reads its theme there) and the SVG loader (Papirus is all SVG). Without the internet it goes on without them.
missing=""
for p in fonts-inter papirus-icon-theme gnome-themes-extra libglib2.0-bin librsvg2-common; do dpkg -s "$p" >/dev/null 2>&1 || missing="$missing $p"; done
if [ -n "$missing" ]; then sudo apt-get -o DPkg::Lock::Timeout=600 install -y --no-install-recommends $missing >/tmp/bots-look.log 2>&1 || { sudo apt-get -o DPkg::Lock::Timeout=600 update >>/tmp/bots-look.log 2>&1 && sudo apt-get -o DPkg::Lock::Timeout=600 install -y --no-install-recommends $missing >>/tmp/bots-look.log 2>&1; }; fi

mkdir -p ~/.themes/Bots/openbox-3 ~/.config/openbox ~/.config/gtk-3.0 ~/.local/share/plank/themes/Bots ~/.config/xfce4/terminal
cat > ~/.themes/Bots/openbox-3/themerc <<'EOF'
${OPENBOX_THEME}EOF
cat > ~/.local/share/plank/themes/Bots/dock.theme <<'EOF'
${PLANK_THEME}EOF
cat > ~/.config/gtk-3.0/settings.ini <<'EOF'
${GTK}EOF
printf 'gtk-theme-name="Adwaita-dark"\\ngtk-icon-theme-name="Papirus-Dark"\\ngtk-font-name="Inter 10"\\n' > ~/.gtkrc-2.0
cat > ~/.config/xfce4/terminal/terminalrc <<'EOF'
${TERMINAL}EOF

# Openbox: our theme, Inter in the title bars, no window icon on the left.
[ -f ~/.config/openbox/rc.xml ] || cp /etc/xdg/openbox/rc.xml ~/.config/openbox/rc.xml
sed -i -e '/<theme>/,/<\\/theme>/{s|<name>[^<]*</name>|<name>Bots</name>|;s|<titleLayout>[^<]*</titleLayout>|<titleLayout>LIMC</titleLayout>|}' \\
  -e '/<font place=/,/<\\/font>/{s|<name>[^<]*</name>|<name>Inter</name>|;s|<size>[^<]*</size>|<size>10</size>|}' ~/.config/openbox/rc.xml

# The wallpaper: near-black with the app's blue and a teal glowing softly from two corners, and a fine grain.
if command -v convert >/dev/null; then
  convert -size 1280x800 xc:'#0f1012' \\
    \\( -size 1280x800 -define gradient:center=1100,780 -define gradient:radii=980,740 radial-gradient:'#2f6fe4'-'#000000' -level 0%,100%,0.75 -evaluate multiply 0.42 \\) -compose screen -composite \\
    \\( -size 1280x800 -define gradient:center=100,30 -define gradient:radii=760,540 radial-gradient:'#2bb3a6'-'#000000' -level 0%,100%,0.75 -evaluate multiply 0.22 \\) -compose screen -composite \\
    \\( -size 1280x800 xc:'#808080' -attenuate 0.6 +noise Gaussian -colorspace gray \\) -compose soft-light -composite \\
    -depth 8 /tmp/bots-wallpaper.png && sudo install -m 644 /tmp/bots-wallpaper.png /usr/share/backgrounds/bots.png
fi

# The dock's icons, Papirus's (Alex, 29/10: "gostei demais"): the dock didn't take the icon theme, so each of
# its launchers points to a copy of its app with the icon's file itself. The dock sees the change right away.
P=/usr/share/icons/Papirus/64x64/apps
if [ -f "$P/chromium-browser.svg" ]; then
  mkdir -p ~/.local/share/applications ~/.config/plank/dock1/launchers
  for item in "bots-browser:chromium-browser" "pcmanfm:system-file-manager" "xfce4-terminal:utilities-terminal"; do
    app="\${item%%:*}"; src="/usr/share/applications/$app.desktop"; dst="$HOME/.local/share/applications/$app.desktop"
    [ -f "$src" ] || continue
    sed "s|^Icon=.*|Icon=$P/\${item#*:}.svg|" "$src" > "$dst"
    printf '[PlankDockItemPreferences]\\nLauncher=file://%s\\n' "$dst" > ~/.config/plank/dock1/launchers/"$app".dockitem
  done
fi

# Chromium's pop-ups outside the page, off by fixed rules (CHROMIUM_POLICY above).
sudo mkdir -p /etc/chromium/policies/managed
printf '%s\\n' '${JSON.stringify(CHROMIUM_POLICY)}' | sudo tee /etc/chromium/policies/managed/bots.json >/dev/null

# Live on every screen that's on: the windows' theme, the wallpaper, the dock (its own session's settings).
for pid in $(pgrep -u "$(id -u)" -x openbox); do
  envf="/proc/$pid/environ"; [ -r "$envf" ] || continue
  d=$(tr '\\0' '\\n' < "$envf" | sed -n 's/^DISPLAY=//p'); bus=$(tr '\\0' '\\n' < "$envf" | sed -n 's/^DBUS_SESSION_BUS_ADDRESS=//p')
  [ -n "$d" ] || continue
  DISPLAY="$d" openbox --reconfigure 2>/dev/null
  DISPLAY="$d" feh --no-fehbg --bg-fill /usr/share/backgrounds/bots.png 2>/dev/null
  if [ -n "$bus" ]; then
    DBUS_SESSION_BUS_ADDRESS="$bus" gsettings set net.launchpad.plank.dock.settings:/net/launchpad/plank/docks/dock1/ theme 'Bots' 2>/dev/null
    DBUS_SESSION_BUS_ADDRESS="$bus" gsettings set net.launchpad.plank.dock.settings:/net/launchpad/plank/docks/dock1/ icon-size 40 2>/dev/null
  fi
done
# A screen that starts later reads them from here (no session bus yet: one just for this).
command -v dbus-run-session >/dev/null && dbus-run-session -- sh -c "gsettings set net.launchpad.plank.dock.settings:/net/launchpad/plank/docks/dock1/ theme 'Bots'; gsettings set net.launchpad.plank.dock.settings:/net/launchpad/plank/docks/dock1/ icon-size 40" 2>/dev/null
echo ${LOOK_VERSION} > ~/.config/bots-look
echo look-ok`;
}

#!/bin/bash
# The Bots' computer desktop: our own wallpaper, a dock (browser, files, terminal), and the
# browser started once at login (open to Playwright on 127.0.0.1:9222). Idempotent.
# Run inside the VM as the normal user:  limactl shell bots-computer -- bash -s < vm/desktop.sh
set -eu
export DEBIAN_FRONTEND=noninteractive
sudo apt-get install -y --no-install-recommends plank pcmanfm xfce4-terminal feh xcompmgr imagemagick >/dev/null

# Wallpaper: a soft diagonal gradient made here (not anyone's artwork).
sudo mkdir -p /usr/share/backgrounds
if [ ! -f /usr/share/backgrounds/bots.png ]; then
  sudo convert -size 1280x800 gradient:'#2b3445-#11141b' \( -size 1280x800 radial-gradient:'#4b5d7d'-'#00000000' \) \
    -compose screen -composite /usr/share/backgrounds/bots.png
fi

# The browser, always with the same profile and DevTools port, from the dock or from botd.
mkdir -p ~/.local/share/applications ~/.local/bin
cat > ~/.local/bin/bots-browser <<'EOF'
#!/bin/sh
# The browser of one screen (BOTS_SCREEN, 1 by default) with its DevTools port. Its profile is the
# Bot's own (BOTS_PROFILE), else the screen's; it starts with the logins shared last (~/.bot-logins).
# Keep it the same as BROWSER_SCRIPT in botd/src/screens.ts.
n="${BOTS_SCREEN:-1}"
if [ -n "${BOTS_PROFILE:-}" ]; then profile="$BOTS_PROFILE"; elif [ "$n" = 1 ]; then profile="$HOME/.bot-chrome"; else profile="$HOME/.bot-chrome-$n"; fi
shared="$HOME/.bot-logins"
mkdir -p "$profile/Default"
# A lock left by a Chromium that isn't running anymore (bots-singleton-v1).
if ! pgrep -f -- "[c]hromium.*--user-data-dir=$profile( |$)" >/dev/null; then rm -f "$profile/SingletonLock" "$profile/SingletonSocket" "$profile/SingletonCookie"; fi
# Cookies and the sites' local storage (Discord keeps its sign-in there, not in a cookie).
if [ -f "$shared/Cookies" ] && { [ ! -f "$profile/Default/Cookies" ] || [ "$shared/Cookies" -nt "$profile/Default/Cookies" ]; }; then
  cp -f "$shared/Cookies" "$profile/Default/Cookies"
  if [ -d "$shared/Local Storage" ]; then rm -rf "$profile/Default/Local Storage"; cp -a "$shared/Local Storage" "$profile/Default/Local Storage"; fi
fi
exec chromium --no-first-run --no-default-browser-check --disable-features=Translate --hide-crash-restore-bubble --restore-last-session --start-maximized \
  --password-store=basic --user-data-dir="$profile" --remote-debugging-address=127.0.0.1 --remote-debugging-port=$((9221 + n)) "$@"
EOF
chmod +x ~/.local/bin/bots-browser
sudo tee /usr/share/applications/bots-browser.desktop >/dev/null <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=Navegador
Exec=$HOME/.local/bin/bots-browser %U
Icon=chromium
Terminal=false
StartupWMClass=chromium
Categories=Network;WebBrowser;
EOF

# Dock: browser, files, terminal.
mkdir -p ~/.config/plank/dock1/launchers
rm -f ~/.config/plank/dock1/launchers/*.dockitem
for item in "bots-browser:/usr/share/applications/bots-browser.desktop" \
            "pcmanfm:/usr/share/applications/pcmanfm.desktop" \
            "xfce4-terminal:/usr/share/applications/xfce4-terminal.desktop"; do
  printf '[PlankDockItemPreferences]\nLauncher=file://%s\n' "${item#*:}" > ~/.config/plank/dock1/launchers/"${item%%:*}".dockitem
done
gsettings set net.launchpad.plank.dock.settings:/net/launchpad/plank/docks/dock1/ dock-items \
  "['bots-browser.dockitem', 'pcmanfm.dockitem', 'xfce4-terminal.dockitem']" 2>/dev/null || true

# Session: compositor (dock shadows), wallpaper, dock. The desktop starts empty; the browser opens
# from the dock, or botd opens it when a Bot needs it.
mkdir -p ~/.config/openbox
cat > ~/.config/openbox/autostart <<'EOF'
xcompmgr -n &
feh --no-fehbg --bg-fill /usr/share/backgrounds/bots.png &
(sleep 1; plank) &
EOF

# Apply now: restart the desktop session (it re-runs the autostart above).
pkill -f 'chromium.*bot-chrome' || true
sudo systemctl restart bots-desktop
echo desktop ok

#!/bin/bash
# The Bots' computer on Windows: the same Linux desktop as on the Mac (vm/bots-computer.yaml), set up
# inside a WSL2 distro of its own ("BotsComputer", imported from a Debian rootfs by the app).
# Run as root inside the distro:  wsl -d BotsComputer -u root -- bash /tmp/wsl-setup.sh <workspace> <vm-shared>
#   <workspace>  the Windows folder the Bots see at /workspace (…\BotComputer\workspace)
#   <vm-shared>  the folder with the screen's password (…\BotComputer\vm-shared), read-only at /mnt/bots
# Differences from Lima, on purpose:
#  - Windows' drives are NOT mounted and Windows programs can't be started from inside: the Bots
#    see only /workspace, like on the Mac.
#  - No port forwarding to set up: the screen (noVNC) listens on 47080 and the browser's DevTools on
#    47222 inside the distro, and WSL makes them 127.0.0.1:47080 / :47222 on Windows.
# Idempotent: running it again repairs the setup. Prints "▸ step" lines the app shows.
set -eu
WORKSPACE_WIN="${1:?workspace path}"
SHARED_WIN="${2:?vm-shared path}"
U=bots
export DEBIAN_FRONTEND=noninteractive

echo "▸ Criando o usuário dos Bots…"
id "$U" >/dev/null 2>&1 || useradd -m -s /bin/bash "$U"
echo "$U ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/bots && chmod 440 /etc/sudoers.d/bots
H="$(getent passwd "$U" | cut -d: -f6)"

# Only the workspace and the password folder come from Windows (drvfs through fstab).
mkdir -p /workspace /mnt/bots
cat > /etc/wsl.conf <<CONF
[boot]
systemd=true
[user]
default=$U
[automount]
enabled=false
mountFsTab=true
[interop]
enabled=false
appendWindowsPath=false
[network]
hostname=bots-computer
CONF
esc() { printf '%s' "$1" | sed 's/ /\\040/g'; }
cat > /etc/fstab <<FSTAB
$(esc "$WORKSPACE_WIN") /workspace drvfs rw,noatime,uid=1000,gid=1000,metadata 0 0
$(esc "$SHARED_WIN") /mnt/bots drvfs ro,noatime,uid=1000,gid=1000 0 0
FSTAB
mount -a 2>/dev/null || true

if [ ! -f /var/lib/bots-computer-provisioned ]; then
  echo "▸ Instalando a tela, o navegador e as ferramentas (alguns minutos)…"
  apt-get update -q
  apt-get install -y -q --no-install-recommends \
    systemd systemd-sysv dbus sudo \
    xvfb x11vnc openbox xdotool x11-utils xauth dbus-x11 chromium \
    fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji fonts-dejavu-core \
    novnc websockify ca-certificates xterm locales plank pcmanfm xfce4-terminal feh xcompmgr \
    git curl wget unzip jq python3 python3-pip python3-venv nodejs npm ffmpeg imagemagick build-essential procps
  sed -i 's/^# *pt_BR.UTF-8/pt_BR.UTF-8/; s/^# *en_US.UTF-8/en_US.UTF-8/' /etc/locale.gen && locale-gen
  touch /var/lib/bots-computer-provisioned
fi

echo "▸ Arrumando a tela e o navegador dele…"
install -d -o "$U" -g "$U" "$H/.config/openbox" "$H/.vnc" "$H/.bot-chrome" "$H/.local/bin"
mkdir -p /usr/share/backgrounds
[ -f /usr/share/backgrounds/bots.png ] || convert -size 1280x800 gradient:'#2b3445-#11141b' \( -size 1280x800 radial-gradient:'#4b5d7d'-'#00000000' \) \
  -compose screen -composite /usr/share/backgrounds/bots.png

# The browser: same profile as on the Mac; DevTools on 47222 (the port botd uses on this side).
cat > "$H/.local/bin/bots-browser" <<'EOF'
#!/bin/sh
exec chromium --no-first-run --no-default-browser-check --disable-features=Translate --hide-crash-restore-bubble --restore-last-session --start-maximized \
  --user-data-dir="$HOME/.bot-chrome" --remote-debugging-address=127.0.0.1 --remote-debugging-port=47222 "$@"
EOF
chmod +x "$H/.local/bin/bots-browser"
cat > /usr/share/applications/bots-browser.desktop <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=Navegador
Exec=$H/.local/bin/bots-browser %U
Icon=chromium
Terminal=false
StartupWMClass=chromium
Categories=Network;WebBrowser;
EOF
mkdir -p "$H/.config/plank/dock1/launchers"
rm -f "$H"/.config/plank/dock1/launchers/*.dockitem
for item in "bots-browser:/usr/share/applications/bots-browser.desktop" "pcmanfm:/usr/share/applications/pcmanfm.desktop" "xfce4-terminal:/usr/share/applications/xfce4-terminal.desktop"; do
  printf '[PlankDockItemPreferences]\nLauncher=file://%s\n' "${item#*:}" > "$H/.config/plank/dock1/launchers/${item%%:*}.dockitem"
done
cat > "$H/.config/openbox/autostart" <<'EOF'
xcompmgr -n &
feh --no-fehbg --bg-fill /usr/share/backgrounds/bots.png &
(sleep 1; plank) &
EOF
chown -R "$U:$U" "$H/.config" "$H/.bot-chrome" "$H/.local" "$H/.vnc"

unit() { cat > "/etc/systemd/system/$1.service"; }
unit bots-xvfb <<UNIT
[Unit]
Description=Bots screen
[Service]
User=$U
ExecStart=/usr/bin/Xvfb :1 -screen 0 1280x800x24 -nolisten tcp
Restart=always
[Install]
WantedBy=multi-user.target
UNIT
unit bots-desktop <<UNIT
[Unit]
Description=Bots desktop session
After=bots-xvfb.service
Requires=bots-xvfb.service
[Service]
User=$U
Environment=DISPLAY=:1
Environment=LANG=pt_BR.UTF-8
ExecStartPre=/bin/sleep 1
ExecStart=/usr/bin/dbus-launch --exit-with-session /usr/bin/openbox-session
Restart=always
[Install]
WantedBy=multi-user.target
UNIT
unit bots-vnc <<UNIT
[Unit]
Description=Bots screen sharing
After=bots-xvfb.service
Requires=bots-xvfb.service
[Service]
User=$U
ExecStartPre=/bin/sh -c 'x11vnc -storepasswd "\$(cat /mnt/bots/vnc-password)" $H/.vnc/passwd'
ExecStart=/usr/bin/x11vnc -display :1 -rfbauth $H/.vnc/passwd -localhost -forever -shared -rfbport 5901 -noxdamage -quiet
Restart=always
[Install]
WantedBy=multi-user.target
UNIT
unit bots-novnc <<UNIT
[Unit]
Description=Bots screen viewer
After=bots-vnc.service
[Service]
User=$U
ExecStart=/usr/bin/websockify --web /usr/share/novnc 127.0.0.1:47080 127.0.0.1:5901
Restart=always
[Install]
WantedBy=multi-user.target
UNIT
# systemd only runs after the distro restarts with the wsl.conf above; enable the units now.
for u in bots-xvfb bots-desktop bots-vnc bots-novnc; do ln -sf "/etc/systemd/system/$u.service" "/etc/systemd/system/multi-user.target.wants/$u.service"; done
echo "computer ok"

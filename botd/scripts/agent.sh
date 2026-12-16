#!/bin/zsh
# Runs botd as a login agent: starts with your session, restarts if it crashes.
#   scripts/agent.sh install | uninstall | restart | status | logs
set -euo pipefail

LABEL="com.pedroalencar.botclone.botd"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
BOTD_DIR="${0:A:h:h}"                       # .../Bots/botd
NODE="${BOTD_NODE:-/opt/homebrew/bin/node}"
LOG_DIR="$HOME/Library/Logs/BotClone"
DOMAIN="gui/$(id -u)"

write_plist() {
  mkdir -p "$LOG_DIR" "$HOME/Library/LaunchAgents"
  cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>--env-file-if-exists=../.env.local</string>
    <string>src/main.ts</string>
  </array>
  <key>WorkingDirectory</key><string>$BOTD_DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$LOG_DIR/botd.log</string>
  <key>StandardErrorPath</key><string>$LOG_DIR/botd.log</string>
</dict>
</plist>
PLIST
  plutil -lint -s "$PLIST"
}

case "${1:-status}" in
  install)
    [[ -x "$NODE" ]] || { echo "node not found at $NODE (set BOTD_NODE)"; exit 1; }
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    write_plist
    launchctl bootstrap "$DOMAIN" "$PLIST"
    echo "installed: $PLIST"; echo "logs: $LOG_DIR/botd.log" ;;
  uninstall)
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"; echo "removed $LABEL" ;;
  restart)
    launchctl kickstart -k "$DOMAIN/$LABEL" ;;
  status)
    launchctl print "$DOMAIN/$LABEL" 2>/dev/null | grep -E "state =|pid =|last exit" || echo "not installed" ;;
  logs)
    tail -n 50 -f "$LOG_DIR/botd.log" ;;
  *) echo "usage: $0 install|uninstall|restart|status|logs"; exit 2 ;;
esac

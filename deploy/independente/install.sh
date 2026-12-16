#!/usr/bin/env bash
# Instalação por usuário. O banco fica fora do código.
set -euo pipefail
cd "$(dirname "$0")/../../botd"
[[ "$(uname -s)" == Linux && "$(id -u)" != 0 ]] || { echo 'Use um usuário Linux dedicado, sem root.' >&2; exit 1; }
node -e 'if (+process.versions.node.split(".")[0] < 24) throw Error("Instale Node.js 24 ou posterior")'
systemctl --user show-environment >/dev/null
node_bin="$(command -v node)"
case "$PWD$node_bin" in *[!a-zA-Z0-9_./+-]*) echo 'Use caminhos simples, sem espaços, para Node e Bots.' >&2; exit 1;; esac
unit="$HOME/.config/systemd/user/bots-independente.service"
if [[ -e "$unit" ]]; then echo "Serviço já configurado em $unit. Consulte o guia para atualizar." >&2; exit 1; fi
test -d ../supabase/migrations
npm ci --omit=dev --no-audit --no-fund
umask 077
mkdir -p "$(dirname "$unit")"
set -C
cat > "$unit" <<UNIT
[Unit]
Description=Bots independente
After=network.target

[Service]
WorkingDirectory=$PWD
ExecStart=$node_bin scripts/standalone.ts
Environment=PATH=$(dirname "$node_bin"):%h/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=BOTD_DATA_DIR=%h/.local/share/BotClone
Environment=BOTD_BOLSO_PORT=54322
UMask=0077
Restart=always
RestartSec=10
NoNewPrivileges=true

[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now bots-independente.service
echo 'Serviço ativado. Consulte journalctl --user -u bots-independente e configure o HTTPS antes de parear.'

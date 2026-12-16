#!/bin/zsh
# Installs the local voice (Phonon) and ear (Parakeet) for this app as a login service, on a Mac with Apple
# silicon: it starts with your session, restarts if it crashes, and loads the models only while they're used.
# An Intel Mac needs nothing: the Bots speak there with the cloud voice (Fish Audio).
# Double-click it in Finder, or run it in Terminal. Run "Remover voz local.command" to undo.

APP_NAME="Bots"
LABEL="app.bots.kokoro-voice"
PORT=8881
SUPPORT="$HOME/Library/Application Support/$APP_NAME/Voz local"
LOG="$HOME/Library/Logs/$APP_NAME/voz-local.log"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
HERE="${0:A:h}"
DOMAIN="gui/$(id -u)"

say_step() { print "\n▸ $1"; }
# BOTS_IN_APP: run by the app's own installer (no window to read from, so no prompts).
finish() { [[ -n "$BOTS_IN_APP" ]] || { print ""; read "?Pressione Enter para fechar."; }; exit "${1:-0}"; }
fail() { print "✗ $1"; finish 1; }

print "Voz local para o $APP_NAME (roda neste Mac, sem internet depois da instalação)."
if [[ "$(uname -m)" != "arm64" ]]; then
  print "\nEste Mac é Intel: os Bots falam pela voz na nuvem (Fish Audio), sem instalar nada aqui."
  finish 0
fi

# 1. uv runs the server and installs what it needs (Python included) in its own corner.
UV="$(command -v uv || true)"
[[ -z "$UV" && -x /opt/homebrew/bin/uv ]] && UV=/opt/homebrew/bin/uv
[[ -z "$UV" && -x "$HOME/.local/bin/uv" ]] && UV="$HOME/.local/bin/uv"
if [[ -z "$UV" ]]; then
  BREW="$(command -v brew || ls /opt/homebrew/bin/brew /usr/local/bin/brew 2>/dev/null | head -1)"
  if [[ -n "$BREW" && -z "$BOTS_IN_APP" ]]; then
    read "?Falta o uv (gerenciador de Python). Instalar agora com o Homebrew? [s/N] " yes
    if [[ "$yes" == [sS]* ]]; then "$BREW" install uv || finish 1; UV="$("$BREW" --prefix)/bin/uv"; else finish 1; fi
  else
    # No Homebrew (most Macs): uv's own installer, into ~/.local/bin, no password.
    say_step "Instalando o uv (gerenciador de Python, instalador oficial)…"
    curl -LsSf https://astral.sh/uv/install.sh | sh || fail "Não deu para instalar o uv. Veja sua internet e tente de novo."
    UV="$HOME/.local/bin/uv"
  fi
fi

if lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1 && ! launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
  fail "A porta $PORT já está em uso por outro programa. Feche-o e tente de novo."
fi

# 2. The server lives in the app's folder, so moving or deleting this download doesn't break it.
say_step "Copiando o servidor de voz"
mkdir -p "$SUPPORT" "${LOG:h}" "$HOME/Library/LaunchAgents"
# Inside the app it sits next to this script; in the repository it lives with botd (agent updates carry it).
SERVER="$HERE/kokoro-server.py"; [[ -f "$SERVER" ]] || SERVER="$HERE/../../botd/src/kokoro-server.py"
cp "$SERVER" "$SUPPORT/kokoro-server.py" || fail "Não deu para copiar o servidor de voz."

# 3. The login service.
say_step "Criando o serviço de login"
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$UV</string><string>run</string><string>--quiet</string><string>--script</string>
    <string>$SUPPORT/kokoro-server.py</string><string>--port</string><string>$PORT</string>
  </array>
  <key>WorkingDirectory</key><string>$SUPPORT</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${UV:h}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST
plutil -lint -s "$PLIST" || fail "Não deu para criar o serviço de voz."
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null
for i in {1..20}; do launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1 || break; sleep 0.5; done   # let a reinstall's old copy go
launchctl bootstrap "$DOMAIN" "$PLIST" || fail "O macOS não ligou o serviço de voz."

# 4. First start: uv prepares Python and the packages (a few minutes, once).
say_step "Preparando (na primeira vez baixa uns 1,5 GB e leva alguns minutos)"
for i in {1..300}; do
  curl -s --max-time 2 "http://127.0.0.1:$PORT/health" >/dev/null && break
  (( i % 15 == 0 )) && print "  ainda preparando… ($((i * 2)) s)"
  sleep 2
done
if ! curl -s --max-time 2 "http://127.0.0.1:$PORT/health" >/dev/null; then
  fail "O servidor de voz não respondeu. Registro em ~/Library/Logs/$APP_NAME/voz-local.log"
fi

# 5. The voice model (Phonon, 117 MB, once) and a test sentence. It's gated on Hugging Face: without access
# the Bots speak with the cloud voice, and this says how to get it.
say_step "Baixando a voz e testando"
TEST="${TMPDIR:-/tmp}/voz-local-teste.mp3"
CODE=$(curl -s --max-time 900 -X POST "http://127.0.0.1:$PORT/v1/audio/speech" -H 'content-type: application/json' \
     -d '{"input":"Oi! A voz local está funcionando.","voice":"ph_padrao","response_format":"mp3"}' -o "$TEST" -w '%{http_code}')
if [[ "$CODE" == 503 ]]; then
  print "\nA voz deste Mac (Phonon) precisa de acesso no Hugging Face. Enquanto isso, os Bots falam pela voz na nuvem."
  print "Para liberar: aceite os termos em https://huggingface.co/gradium/phonon-40m-pt e rode no Terminal:"
  print "  uvx --from huggingface_hub hf auth login"
  finish 0
fi
if [[ "$CODE" == 200 && -s "$TEST" ]]; then
  [[ -n "$BOTS_IN_APP" ]] || afplay "$TEST" 2>/dev/null
  print "\nPronto. A voz local fica ligada em http://127.0.0.1:$PORT/v1 e volta sozinha quando você liga o Mac."
  finish 0
else
  fail "O teste de voz falhou. Registro em ~/Library/Logs/$APP_NAME/voz-local.log"
fi

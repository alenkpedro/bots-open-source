#!/bin/zsh
cd "${0:A:h}" || exit 1
if [[ -x /Applications/Bots.app/Contents/Resources/runtime/node ]]; then
  exec /Applications/Bots.app/Contents/Resources/runtime/node Assistente.mjs
else
  echo "Coloque o Bots em Aplicativos antes de recuperar."
  read
fi

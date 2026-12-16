#!/bin/zsh
# Removes the local voice service for this app. The downloaded model stays in the Hugging Face
# cache (~/.cache/huggingface) so other apps can keep using it; delete it there if you want the space.

APP_NAME="Bots"
LABEL="app.bots.kokoro-voice"
SUPPORT="$HOME/Library/Application Support/$APP_NAME/Voz local"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
rm -rf "$SUPPORT"
print "A voz local do $APP_NAME foi removida."
print ""
read "?Pressione Enter para fechar."

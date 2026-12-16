// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { LOOK_VERSION, lookScript } from "../src/look.ts";

test("the computer's look is a valid bash script that marks its version last (Alex, 29/10)", () => {
  const s = lookScript();
  execFileSync("bash", ["-n"], { input: s });   // throws on a syntax error
  assert.ok(s.trimEnd().endsWith(`echo ${LOOK_VERSION} > ~/.config/bots-look\necho look-ok`), "marked only after everything else ran");
  assert.match(s, /<name>Bots<\/name>/, "Openbox gets our theme");
  assert.match(s, /gtk-theme-name=Adwaita-dark/);
  assert.match(s, /theme 'Bots'/, "the dock gets its theme");
  assert.match(s, /libglib2\.0-bin/, "gsettings is there to set it");
  assert.match(s, /\/usr\/share\/backgrounds\/bots\.png/, "the same wallpaper path the desktops already load");
  assert.ok(!/systemctl (restart|stop)/.test(s), "never restarts the desktop under a Bot");
  assert.match(s, /\/etc\/chromium\/policies\/managed\/bots\.json/, "Chromium's own pop-ups off");
  assert.match(s, /"DefaultNotificationsSetting":2/);
  assert.match(s, /"PasswordManagerEnabled":false/);
  assert.ok(!/Download/.test(s), "downloads left as they are: the Bot picks where (Alex, 29/10)");
});

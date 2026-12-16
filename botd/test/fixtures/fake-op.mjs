#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Stands in for the 1Password CLI (op) in tests: one vault with a Discord login and a Google one.
const a = process.argv.slice(2).join(" ");
const out = (o) => process.stdout.write(JSON.stringify(o));
if (a.startsWith("account list")) out([{ email: "pedro@exemplo.com", url: "my.1password.com" }]);
else if (a.startsWith("item list")) out([
  { id: "g1", title: "Google", urls: [{ href: "https://accounts.google.com" }] },
  { id: "d1", title: "Discord", urls: [{ primary: true, href: "https://discord.com/login" }] },
]);
else if (a.startsWith("item get d1")) out({ fields: [{ purpose: "USERNAME", value: "pedro@exemplo.com" }, { purpose: "PASSWORD", value: "s3nh@-do-discord" }] });
else if (a.startsWith("item get g1")) out({ fields: [{ purpose: "USERNAME", value: "demo@example.invalid" }, { purpose: "PASSWORD", value: "outra" }] });
else { process.stderr.write("[ERROR] unknown command"); process.exit(1); }

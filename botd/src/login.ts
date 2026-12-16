// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// One-time sign-in for botd:  npm run login -- you@example.com
// With a password you set in the app (Definir senha):  npm run login -- you@example.com --password
// Sends you an e-mail; type the code from it, or paste its "Sign in" link (right-click → copy link).
// The link works with Supabase's default template, so no custom SMTP is needed. botd then keeps its own session.
// The Supabase URL and publishable key come from .env.local (SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY).

import { createInterface } from "node:readline/promises";
import { dataDir as appDataDir } from "./platform.ts";
import { mkdirSync } from "node:fs";
import { loadConfig, saveConfig, makeClient, forgetSession } from "./supabase-auth.ts";
import { parseEmailLink } from "./login-link.ts";

const dataDir = appDataDir();
mkdirSync(dataDir, { recursive: true, mode: 0o700 });

const email = process.argv[2];
const withPassword = process.argv.includes("--password");
// Anything else after the e-mail is a mistake (often the password itself, typed in the wrong place).
if (process.argv.slice(3).some((a) => a !== "--password")) {
  console.error("Only --password goes after the e-mail. Type it literally; the password is asked for afterwards, hidden.");
  console.error("Usage: npm run login -- you@example.com --password");
  process.exit(1);
}
const config = loadConfig(dataDir);
if (!config) {
  console.error("Missing SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY. Copy .env.example to .env.local and fill them in.");
  process.exit(1);
}
if (!email || !email.includes("@")) {
  console.error("Usage: npm run login -- you@example.com");
  process.exit(1);
}
saveConfig(dataDir, config); // the Mac app reads the same file to find the project

forgetSession(dataDir);
const supabase = makeClient(dataDir, config);

if (withPassword) {
  const password = await askHidden("Password: ");
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.session) { console.error("Couldn't sign in:", error?.message ?? "no session"); process.exit(1); }
  console.log(`Signed in as ${data.user?.email}. botd will use this session from now on.`);
  process.exit(0);
}

/** Reads a line without echoing it. */
function askHidden(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    process.stdout.write(prompt);
    const stdin = process.stdin;
    stdin.setRawMode?.(true); stdin.resume(); stdin.setEncoding("utf8");
    let typed = "";
    stdin.on("data", (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") { stdin.setRawMode?.(false); stdin.pause(); process.stdout.write("\n"); resolve(typed); return; }
        if (ch === "\u0003") process.exit(130);
        if (ch === "\u007f") typed = typed.slice(0, -1); else typed += ch;
      }
    });
  });
}

const { error } = await supabase.auth.signInWithOtp({ email });
if (error) { console.error("Couldn't send the code:", error.message); process.exit(1); }

const rl = createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question(`E-mail sent to ${email}.\nType the code, or paste the "Sign in" link (right-click → copy link, don't open it): `)).trim();
rl.close();

const link = parseEmailLink(answer);
const { data, error: verifyError } = link
  ? await supabase.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type })
  : await supabase.auth.verifyOtp({ email, token: answer.replace(/\s/g, ""), type: "email" });
if (verifyError || !data.session) { console.error("That code didn't work:", verifyError?.message ?? "no session"); process.exit(1); }
console.log(`Signed in as ${data.user?.email}. botd will use this session from now on.`);
process.exit(0);


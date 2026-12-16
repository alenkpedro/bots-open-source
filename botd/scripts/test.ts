// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// npm test: the suite with no system keychain and no Bots' computer, on any OS (an inline
// VAR=value prefix in package.json only works in POSIX shells, not in Windows' cmd).
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// botd's data in a throwaway folder: no test writes to the real one (suggestions, screens, secrets).
// Lima's folder too (screens.ts reads its ssh.config): this Mac's own VM never counts in a test.
const env = { ...process.env, BOTD_NO_KEYCHAIN: "1", BOTD_RETRY_WAITS: "10,20", BOTD_LIMACTL: "", BOTD_WSL: "", BOTD_DATA_DIR: mkdtempSync(join(tmpdir(), "botd-test-data-")),
  BOTD_LIMA_HOME: join(mkdtempSync(join(tmpdir(), "botd-test-lima-")), "none") };
const files = process.argv.slice(2);
// --test-force-exit: PGlite 0.5 (the database on this computer, src/bolso) keeps a test file's process alive
// after its tests pass when a test leaves its in-memory database open; the file ends once its tests have.
const r = spawnSync(process.execPath, ["--test", "--test-timeout=20000", "--test-force-exit", ...(files.length ? files : ["test/*.test.ts"])], { stdio: "inherit", env });
process.exit(r.status ?? 1);

// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A test bench for the supervisor on a real machine, without Supabase (Bots na nuvem): it opens one
// person's bridge into a running container named botd-<id> and keeps their computer on `machine`.
// Then, from inside that container, `node exec-client.ts exec -- …` and the screens' ports work as
// they will for a real cloud botd.
//   sudo -E /opt/node24/bin/node scripts/nuvem-harness.ts <user-uuid> <computer-machine-id> [minutes]
// (INSTABOX_API_KEY in the environment; nothing else.)

import { Supervisor } from "../src/cloud/supervisor.ts";
import { providerFromEnv } from "../src/cloud/provider.ts";

const [user, machine, minutes = "15"] = process.argv.slice(2);
if (!user || !machine) { console.error("usage: nuvem-harness.ts <user-uuid> <machine-id> [minutes]"); process.exit(2); }
const sup = new Supervisor({
  stateDir: process.env.BOTS_STATE_DIR ?? "/data/bots-nuvem-test", supabaseUrl: "http://unused", supabaseKey: "unused", secret: "unused", privateKeyPem: "", centralUrl: "http://unused", centralToken: "unused",
  botdImage: "unused", computerImage: process.env.BOTS_COMPUTER_IMAGE ?? "bots-computer:latest", capacity: 4, wakePort: 0, uid: 1000, remoteDocker: "sudo -n docker",
}, await providerFromEnv());
// Only this machine keeps computers here (no labels needed for the bench).
(sup as unknown as { computerMachines: () => Promise<string[]> }).computerMachines = async () => [machine];
await sup.bridge(user);
console.log("bridge up; ensure:", JSON.stringify(await sup.ensure(user)));
console.log("state:", await sup.computerState(user));
setTimeout(() => process.exit(0), Number(minutes) * 60_000);

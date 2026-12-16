// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { readFileSync } from "node:fs";
import { dataPath } from "../src/platform.ts";

const read = (file: string) => readFileSync(dataPath("independente", "bolso", file), "utf8").trim();
const { url } = JSON.parse(read("local.json"));
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) throw new Error("Endereço local inválido");
const { user_id, independent } = JSON.parse(read("ativo.json"));
if (!independent) throw new Error("Servidor incompatível");
const login = await fetch(url + "/auth/v1/token?grant_type=bots_local", { method: "POST", redirect: "error",
  body: JSON.stringify({ key: read("app-key"), user_id }) });
if (!login.ok) throw new Error("O servidor recusou o acesso local");
const { access_token } = await login.json() as {access_token: string};
const headers = { Authorization: "Bearer " + access_token };
const result = await fetch(url + "/bolso/v1/pair", { method: "POST", headers, redirect: "error" });
await fetch(url + "/auth/v1/logout?scope=local", {method:"POST", headers, redirect:"error"});
if (!result.ok) throw new Error("Não foi possível gerar o código");
console.log("Código pessoal de uso único, válido por 10 minutos:", (await result.json() as {code: string}).code);

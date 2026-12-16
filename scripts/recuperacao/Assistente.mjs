// SPDX-License-Identifier: AGPL-3.0-only
import { createInterface } from "node:readline/promises";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
process.chdir(import.meta.dirname);
const rl=createInterface({input:process.stdin,output:process.stdout});
try {
  console.log("Recuperar histórico do Bots\nFeche o Bots. Mantenha seu backup anterior e use um perfil sem instalação ativa.");
  const file="conta.botsrec";
  const args=existsSync(file) ? ["importar",file,(await rl.question("Cole o SHA-256 confirmado em canal privado pelo responsável pela recuperação: ")).trim()] : ["pedido"];
  if(args[0]==="pedido" && existsSync("pedido-publico.pem")) {
    console.log("O pedido já existe. Coloque conta.botsrec nesta pasta e abra novamente.");
  } else {
    const result=spawnSync(process.execPath,[join(import.meta.dirname,"recuperar.mjs"),...args],{stdio:"inherit"});
    process.exitCode=result.status ?? 1;
  }
} finally {await rl.question("Pressione Enter para sair.");rl.close();}

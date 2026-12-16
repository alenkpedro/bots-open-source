// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCipheriv, publicEncrypt, randomBytes, randomUUID, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { newKey, seal } from "../src/e2e.ts";
import { openBolso } from "../src/bolso/db.ts";

test("recuperação individual exige o arquivo íntegro e a chave original, sem substituir dados",async()=>{
  const root=mkdtempSync(join(tmpdir(),"bots-rec-"));
  const run=(...args:string[])=>spawnSync(process.execPath,[join(import.meta.dirname,"../scripts/recuperar.ts"),...args],{
    cwd:root,env:{...process.env,BOTD_DATA_DIR:root,HOME:root},encoding:"utf8"});
  try {
    assert.equal(run("pedido").status,0);
    const id=randomUUID(), old=newKey(), file=id+"/demo.txt";
    const pkg={id,email:"teste@example.invalid",data:{bots:[{user_id:id,name:"Teste"}],conversations:[],
      conversation_bots:[],messages:[],memories:[],routines:[],skills:[],files:[],pages:[],user_settings:[],
      e2e_keys:[{user_id:id,check_value:seal(old,"bots-e2e-ok")}]},files:{[file]:"b2s="}};
    const k=randomBytes(32),iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",k,iv);
    cipher.setAAD(Buffer.from("Bots-1"));
    const raw=Buffer.concat([publicEncrypt({key:readFileSync(join(root,"pedido-publico.pem")),oaepHash:"sha256"},k),
      iv,cipher.update(gzipSync(JSON.stringify(pkg))),cipher.final(),cipher.getAuthTag()]);
    writeFileSync(join(root,"pacote"),raw);
    const hash=createHash("sha256").update(raw).digest("hex");
    const restore=()=>run("importar","pacote",hash);
    assert.equal(run("importar","pacote","errado").status,1);
    writeFileSync(join(root,"e2e.key"),newKey().toString("base64"));
    assert.match(restore().stderr,/chave do histórico/);
    const dir=join(root,"independente","bolso");
    assert.equal(existsSync(dir),false);
    writeFileSync(join(root,"e2e.key"),old.toString("base64"));
    const result=restore();
    assert.equal(result.status,0,result.stderr);
    assert.equal(readFileSync(join(dir,"arquivos","uploads",file),"utf8"),"ok");
    assert.match(restore().stderr,/Instalação existente/);
    const {db}=await openBolso(join(dir,"banco"));
    try {assert.equal((await db.query<{id:string}>("select id from auth.users")).rows[0].id,id);}
    finally {await db.close();}
  } finally {rmSync(root,{recursive:true,force:true});}
});

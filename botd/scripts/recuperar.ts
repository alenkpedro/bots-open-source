// SPDX-License-Identifier: AGPL-3.0-only
import { createDecipheriv, createHash, createPublicKey, generateKeyPairSync, privateDecrypt } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { dataDir } from "../src/platform.ts";
import { openBolso } from "../src/bolso/db.ts";
import { addAccount } from "../src/bolso/server.ts";
import { localKeys } from "../src/bolso/backup.ts";
import { accountKey } from "../src/bolso/independent.ts";
import { open } from "../src/e2e.ts";
import type { PGlite } from "@electric-sql/pglite";

const tables = ["bots","conversations","conversation_bots","messages","memories","routines","skills","files","pages","e2e_keys","user_settings"];
type Package = { id:string; email:string; data:Record<string,Record<string,unknown>[]>; files:Record<string,string> };
function check(ok:unknown, reason:string): asserts ok { if (!ok) throw new Error(reason); }

export async function populate(db:PGlite, p:Package) {
  check(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(p.id) && p.email, "Conta inválida.");
  check(!(await db.query("select 1 from auth.users")).rows.length,"Destino ocupado.");
  await addAccount(db,p.id,p.email);
  await db.transaction(async tx => {
    await tx.exec("set local session_replication_role = replica");
    for (const table of tables) {
      const rows=p.data[table];
      check(rows.every(r=>r.user_id===p.id),"Outra conta no pacote.");
      if (table==="routines") for (const r of rows) r.enabled=false;
      if (table==="user_settings") for (const r of rows) {
        r.cloud_standby=false; r.bots_paused=true; r.auto_review_rules={allow:[],ask:[]};
      }
      if (table==="files") for (const r of rows) {
        r.local_path=null;
        check(!r.storage_path || Object.hasOwn(p.files,String(r.storage_path)),"Anexo ausente.");
      }
      if (!rows.length) continue;
      await tx.query('delete from public."'+table+'" where user_id=$1',[p.id]);
      const columns=(await tx.query<{name:string}>("select attname as name from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped and attgenerated='' ",["public."+table])).rows;
      const cols=columns.filter(c=>Object.hasOwn(rows[0],c.name)).map(c=>'"'+c.name+'"').join(",");
      for(let i=0;i<rows.length;i+=300) {
        await tx.query('insert into public."'+table+'" ('+cols+') select '+cols+' from jsonb_populate_recordset(null::public."'+table+'",$1::jsonb)',[JSON.stringify(rows.slice(i,i+300))]);
      }
      check((await tx.query<{n:number}>('select count(*)::int n from public."'+table+'"')).rows[0].n===rows.length,"Contagem divergente.");
    }
  });
}

async function main() {
  const root=dataDir(), dest=join(root,"independente"), priv=join(root,"recuperacao.pem");
  const [action,file,sha]=process.argv.slice(2);
  mkdirSync(root,{recursive:true,mode:0o700});
  if(action==="pedido") {
    if(!existsSync(priv)) {
      const key=generateKeyPairSync("rsa",{modulusLength:3072}).privateKey;
      writeFileSync(priv,key.export({format:"pem",type:"pkcs8"}),{flag:"wx",mode:0o600});
    }
    writeFileSync("pedido-publico.pem",createPublicKey(readFileSync(priv)).export({format:"pem",type:"spki"}),{flag:"wx"});
    console.log("Envie somente pedido-publico.pem pelo canal privado confirmado.");
    return;
  }
  check(action==="importar" && file && sha,"Use pedido ou importar ARQUIVO SHA256.");
  check(!existsSync(dest) && !existsSync(join(root,"bolso")) && !existsSync(join(root,"central","session.json")), "Instalação existente. Preserve-a e use um perfil limpo.");
  const buf=readFileSync(file);
  check(createHash("sha256").update(buf).digest("hex")===sha,"Resumo incorreto.");
  const key=privateDecrypt({key:readFileSync(priv),oaepHash:"sha256"},buf.subarray(0,384));
  const dec=createDecipheriv("aes-256-gcm",key,buf.subarray(384,396));
  dec.setAAD(Buffer.from("Bots-1")); dec.setAuthTag(buf.subarray(-16));
  const p:Package=JSON.parse(gunzipSync(Buffer.concat([dec.update(buf.subarray(396,-16)),dec.final()]),{maxOutputLength:1024**3}).toString());
  const proof=p.data.e2e_keys[0]?.check_value;
  const old=typeof proof==="string" && proof.startsWith("e1:") ? localKeys(root).find(k=>open(k,proof)==="bots-e2e-ok") : undefined;
  check(old || (!proof && !p.data.messages.some(m=>String(m.body).startsWith("e1:"))),"Recupere a chave do histórico no aparelho original.");
  const stage=mkdtempSync(join(root,".recuperacao-"));
  try {
    const dir=join(stage,"bolso");
    mkdirSync(dir,{mode:0o700});
    const {db}=await openBolso(join(dir,"banco"));
    try {
      check(!(await db.query("select 1 from auth.users")).rows.length,"Destino ocupado.");
      await populate(db,p);
      if(old) writeFileSync(join(stage,"e2e.key"),old.toString("base64"),{mode:0o600});
      await accountKey(db,stage,p.id);
      for(const [name,encoded] of Object.entries(p.files)) {
        check(name.startsWith(p.id+"/") && name.split("/").every(part=>part && part!=="." && part!==".." && !/[\\:\x00]/.test(part) && !/[. ]$/.test(part)),"Caminho inválido.");
        const path=join(dir,"arquivos","uploads",name), bytes=Buffer.from(encoded,"base64");
        mkdirSync(dirname(path),{recursive:true,mode:0o700});
        writeFileSync(path,bytes,{flag:"wx",mode:0o600});
        await db.query("insert into storage.objects(bucket_id,name,owner,metadata) values ('uploads',$1,$2,$3)",[name,p.id,JSON.stringify({size:bytes.length})]);
      }
    } finally {await db.close();}
    writeFileSync(join(dir,"ativo.json"),JSON.stringify({user_id:p.id,email:p.email,independent:true,migrated:true,since:new Date().toISOString()}),{mode:0o600});
    check(!existsSync(dest),"Destino ocupado.");
    renameSync(stage,dest);
    console.log("Recuperado. Bots e rotinas pausados.",p.data.messages.length,"mensagens,",Object.keys(p.files).length,"anexos.");
  } finally {rmSync(stage,{force:true,recursive:true});}
}
if(import.meta.main) main().catch(e=>{console.error(e.constructor===Error && !("code" in e) ? e.message : "Falha na recuperação. Confira o pedido, a chave e o arquivo."); process.exitCode=1;});

import pg from "pg";
import setup from "../tests/isolated.mjs";
import fs from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import assert from "node:assert/strict";
import { assertTestDatabaseUrl } from "../tests/databaseSafety.ts";

const {DATABASE_URL}=dotenv.parse(await fs.readFile(".env.test"));
assertTestDatabaseUrl(DATABASE_URL);
const client=new pg.Client({connectionString:DATABASE_URL});
await client.connect();
const root=await fs.mkdtemp(path.join(tmpdir(),"ss-restore-"));
const backup=path.join(root,"archives");
await fs.mkdir(backup);
const uploads=path.join(root,"source"), restored=path.join(root,"restored");
const teardown=await setup();
const schema=process.env.SAMRAT_TEST_SCHEMA;
assert.match(schema,/^test_[a-f0-9]{32}$/);
const run=(...args)=>execFileSync(process.execPath,["src/scripts/backup.mjs",...args],{
  encoding:"utf8",stdio:"pipe",windowsHide:true,env:{...process.env,DOTENV_CONFIG_PATH:".env.test",
    NODE_ENV:"test",BACKUP_DIR:backup,UPLOAD_DIR:uploads,RESTORE_UPLOAD_DIR:restored,
    DATABASE_URL,RESTORE_DATABASE_URL:DATABASE_URL,OBJECT_STORAGE_ENDPOINT:"",OBJECT_STORAGE_BUCKET:""}
});
let original=true, copy=false;
try {
  await client.query("INSERT INTO "+schema+".brands(name) VALUES ('Fixture')");
  await fs.mkdir(path.join(uploads,"catalogue-imports"),{recursive:true});
  await fs.writeFile(path.join(uploads,"catalogue-imports","bill.csv"),"sample bill");
  run("backup");
  const id=(await fs.readdir(backup)).find(x=>x.startsWith("samrat-"));
  assert.ok(id);
  assert.throws(()=>run("restore",id));
  await teardown();
  original=false;
  run("restore",id);
  copy=true;
  assert.deepEqual((await client.query("SELECT name FROM "+schema+".brands")).rows,[{name:"Fixture"}]);
  assert.equal(await fs.readFile(path.join(restored,"catalogue-imports","bill.csv"),"utf8"),"sample bill");
  console.log("Restored synthetic record and private attachment. Existing target refused.");
} finally {
  if(original) await teardown();
  if(copy) await client.query("DROP SCHEMA "+schema+" CASCADE");
  await client.end();
  if(path.dirname(root)===path.resolve(tmpdir()) && /^ss-restore-[A-Za-z0-9_-]+$/.test(path.basename(root)))
    await fs.rm(root,{recursive:true,force:true});
}

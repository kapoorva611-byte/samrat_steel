import "dotenv/config";
import path from "node:path";
import { createReadStream, createWriteStream } from "node:fs";
import * as fs from "node:fs/promises";
import { createGzip, createGunzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";

const env = process.env;
const namePattern = /^samrat-\d{13}-[a-f0-9-]{36}$/;
const folders = ["images","catalogue-imports"];
const privateFile = {mode:0o600,flag:"wx"};
function check(ok, reason) { if (!ok) throw new Error(reason); }
function fileName(key) {
  check(/^(images|catalogue-imports)\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(key), "Unexpected upload path");
  return key;
}
function inside(dir, target) {
  const rel = path.relative(dir,target);
  return !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".."+path.sep);
}
function database(raw) {
  const url = new URL(raw);
  check(["postgres:","postgresql:"].includes(url.protocol) && /^\/[\w-]+$/.test(url.pathname), "Use a PostgreSQL URL");
  check([...url.searchParams.keys()].every(k=>k==="sslmode" || (k==="schema" && url.searchParams.get(k)==="public")), "Unsupported database URL options");
  return {
    PGHOST:url.hostname.replace(/^\[|\]$/g,""), PGPORT:url.port || "5432", PGDATABASE:url.pathname.slice(1),
    PGUSER:decodeURIComponent(url.username), PGPASSWORD:decodeURIComponent(url.password),
    PGSSLMODE:url.searchParams.get("sslmode") || "prefer",
  };
}
function tool(cmd, args, db) {
  const exe = env.PG_BIN ? path.join(env.PG_BIN,cmd) : cmd;
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,["--no-password","--no-owner","--no-privileges",...args],{
      env:{PATH:env.PATH,SystemRoot:env.SystemRoot,HOME:env.HOME,USERPROFILE:env.USERPROFILE,
        TEMP:env.TEMP, TMP:env.TMP,...db},windowsHide:true,stdio:"ignore",
    });
    child.on("error",reject);
    child.on("close",code=>code===0 ? resolve() : reject(new Error(cmd+" failed")));
  });
}
async function hash(file) {
  const digest=createHash("sha256");
  for await(const bytes of createReadStream(file)) digest.update(bytes);
  return digest.digest("hex");
}
async function localFiles(dir) {
  const entries=await fs.readdir(dir,{withFileTypes:true}).catch(e=>{if(e.code==="ENOENT") return []; throw e;});
  check(!(await fs.lstat(dir).catch(()=>null))?.isSymbolicLink(), "Linked upload folder");
  check(entries.every(e=>e.isFile()),"Unexpected linked or nested upload");
  return entries;
}
async function copyUploads(source, dir) {
  const files = {};
  async function save(key, stream) {
    const target=path.join(dir,fileName(key)+".gz");
    await pipeline(stream,createGzip({level:3}),createWriteStream(target,{flags:"wx",mode:0o600}));
    files[key]=await hash(target);
  }
  for(const folder of folders) {
    await fs.mkdir(path.join(dir,folder),{mode:0o700});
    for (const entry of await localFiles(path.join(source,folder))) {
      const key=folder+"/"+entry.name;
      await save(key,createReadStream(path.join(source,key)));
    }
  }
  if(env.OBJECT_STORAGE_ENDPOINT || env.OBJECT_STORAGE_BUCKET) {
    const Bucket=env.OBJECT_STORAGE_BUCKET;
    check(Bucket && env.OBJECT_STORAGE_ENDPOINT && !env.SAMRAT_TEST_SCHEMA, "Check object storage configuration");
    const { S3Client, ListObjectsV2Command, GetObjectCommand }=await import("@aws-sdk/client-s3");
    const client=new S3Client({endpoint:env.OBJECT_STORAGE_ENDPOINT,region:env.OBJECT_STORAGE_REGION||"us-east-1",
      forcePathStyle:env.OBJECT_STORAGE_FORCE_PATH_STYLE!=="false",
      ...(env.OBJECT_STORAGE_ACCESS_KEY && {credentials:{accessKeyId:env.OBJECT_STORAGE_ACCESS_KEY,secretAccessKey:env.OBJECT_STORAGE_SECRET_KEY}})});
    try {
      for(const folder of folders) {
        let ContinuationToken;
        do {
          const page=await client.send(new ListObjectsV2Command({Bucket,Prefix:folder+"/",ContinuationToken}));
          for(const {Key,ETag} of page.Contents??[]) {
            if(Key===folder+"/") continue;
            const response=await client.send(new GetObjectCommand({Bucket,Key:fileName(Key),IfMatch:ETag}));
            await save(Key,response.Body);
          }
          ContinuationToken=page.NextContinuationToken;
        } while(ContinuationToken);
      }
    } finally {client.destroy();}
  }
  return files;
}

async function readManifest(dir) {
  check((await fs.lstat(dir)).isDirectory(),"Invalid backup directory");
  const data=JSON.parse(await fs.readFile(path.join(dir,"manifest.json"),"utf8"));
  check(data.format==="samrat-v1" && data.id===path.basename(dir),"Invalid backup");
  for (const key of Object.keys(data.files)) fileName(key);
  for (const name of folders) check((await fs.lstat(path.join(dir,name))).isDirectory(),"Invalid upload folder");
  return data;
}
async function expire(root,days,current) {
  for(const id of await fs.readdir(root)) {
    if(id===current || !namePattern.test(id) || Number(id.slice(7,20)) > Date.now()-days*86400000) continue;
    const dir=path.resolve(root,id);
    check(path.dirname(dir)===root,"Invalid retention path");
    const data=await readManifest(dir).catch(()=>null);
    if(!data || data.schema) continue;
    // Never recursively delete a directory. Only remove files owned by this snapshot.
    for(const key of Object.keys(data.files)) await fs.unlink(path.join(dir,key+".gz"));
    for(const name of folders) await fs.rmdir(path.join(dir,name));
    await fs.unlink(path.join(dir,"database.dump"));
    await fs.unlink(path.join(dir,"manifest.json"));
    await fs.rmdir(dir);
  }
}
async function main() {
  process.umask(0o077);
  const [, ,command,id]=process.argv;
  const db=database(env.DATABASE_URL);
  const schema=env.SAMRAT_TEST_SCHEMA || null;
  if(schema) check(env.NODE_ENV==="test" && /^test_[0-9a-f]{32}$/.test(schema) && db.PGDATABASE==="samrat_steel_test" &&
    ["localhost","127.0.0.1","::1"].includes(db.PGHOST),"Invalid test schema");
  check(env.BACKUP_DIR && path.isAbsolute(env.BACKUP_DIR),"Set an absolute BACKUP_DIR");
  const root=await fs.realpath(env.BACKUP_DIR);
  const source=path.resolve(env.UPLOAD_DIR||"uploads");
  check(!inside(path.resolve(".."),root) && !inside(source,root) && path.dirname(root)!==root,"Choose a private folder outside the project");
  if(command==="backup") {
    const days=Number(env.BACKUP_RETENTION_DAYS || 14);
    check(Number.isInteger(days)&&days>=1,"Invalid retention");
    const id="samrat-"+Date.now()+"-"+randomUUID(), dir=path.join(root,id);
    await fs.mkdir(dir,{mode:0o700});
    const dump=path.join(dir,"database.dump");
    await tool("pg_dump",["--format=custom","--compress=6","--file",dump,...(schema?["--schema",schema]:[])],db);
    const files=await copyUploads(source,dir);
    const created=new Date().toISOString();
    await fs.writeFile(path.join(dir,"manifest.json"),JSON.stringify({format:"samrat-v1",id,created,schema,files,digest:await hash(dump)}),privateFile);
    const temp=path.join(root,id+".tmp");
    await fs.writeFile(temp,created,privateFile);
    await fs.rename(temp,path.join(root,"latest.txt"));
    if(!schema) await expire(root,days,id);
    console.log("Backup complete",id);
    return;
  }
  check(command==="restore" && namePattern.test(id),"Pass the backup folder name to restore");
  check(env.NODE_ENV!=="production","Restore on a separate local machine");
  const target=database(env.RESTORE_DATABASE_URL);
  check(["localhost","127.0.0.1","::1"].includes(target.PGHOST),"Restore only to localhost");
  check(schema ? target.PGDATABASE===db.PGDATABASE : /^samrat_restore_[a-z0-9_]+$/.test(target.PGDATABASE) &&
    target.PGDATABASE!==db.PGDATABASE,"Use a fresh restore database");
  const dir=path.join(root,id), dump=path.join(dir,"database.dump");
  const data=await readManifest(dir);
  check(data.schema===schema && await hash(dump)===data.digest,"Wrong scope or damaged dump");
  const client=new pg.Client({connectionString:env.RESTORE_DATABASE_URL});
  await client.connect();
  try {
    const checkEmpty = schema
      ? await client.query("SELECT 1 FROM pg_namespace WHERE nspname=$1",[schema])
      : await client.query("SELECT 1 FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname NOT IN ('public','information_schema') UNION ALL SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace LIMIT 1");
    check(checkEmpty.rowCount===0,"Restore target must be empty");
  } finally {await client.end();}
  const out=env.RESTORE_UPLOAD_DIR;
  check(out && path.isAbsolute(out) && !inside(source,out) && !inside(root,out),"Set a new RESTORE_UPLOAD_DIR");
  await fs.mkdir(out,{mode:0o700});
  for (const folder of folders) await fs.mkdir(path.join(out,folder),{mode:0o700});
  for(const [key,digest] of Object.entries(data.files)) {
    const file=path.join(dir,key+".gz");
    check(await hash(file)===digest,"Damaged upload");
    await pipeline(createReadStream(file),createGunzip(),createWriteStream(path.join(out,key),{flags:"wx",mode:0o600}));
  }
  await tool("pg_restore",["--single-transaction","--exit-on-error","--dbname",target.PGDATABASE,dump],target);
  console.log("Restored database and private local uploads.");
}
main().catch(error=>{
  console.error("Backup or restore failed. Check the private directories, database, snapshot and PostgreSQL tools.",error.code ?? "");
  process.exitCode=1;
});

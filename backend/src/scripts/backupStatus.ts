import { readFile } from "node:fs/promises";
import path from "node:path";

export async function backupStatus() {
  const folder=process.env.BACKUP_DIR;
  if (!folder || !path.isAbsolute(folder)) return null;
  try {
    const timestamp=(await readFile(path.join(folder,"latest.txt"),"utf8")).trim();
    return new Date(timestamp).toISOString();
  } catch { return null; }
}

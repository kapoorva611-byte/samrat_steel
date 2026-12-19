import dotenv from "dotenv";
import os from "node:os";
import path from "node:path";
import { assertTestDatabaseUrl } from "./databaseSafety.js";

dotenv.config({ path: ".env.test", override: true });
process.env.UPLOAD_DIR = path.join(os.tmpdir(), "samrat-steel-test-uploads");
assertTestDatabaseUrl();

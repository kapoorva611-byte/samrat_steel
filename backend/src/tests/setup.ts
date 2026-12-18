import dotenv from "dotenv";
import { assertTestDatabaseUrl } from "./databaseSafety.js";

dotenv.config({ path: ".env.test", override: true });
assertTestDatabaseUrl();

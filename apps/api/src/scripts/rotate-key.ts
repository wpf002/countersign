import { createDb } from "../db.js";
import { encryptionKeys, loadEnv } from "../env.js";
import { reencryptDocuments } from "../lib/rotate.js";

const env = loadEnv();
const db = createDb(env.DATABASE_URL);
const rewritten = await reencryptDocuments(db, encryptionKeys(env));
await db.$disconnect();
process.stdout.write(`Re-encrypted ${rewritten} documents under the current FILE_ENCRYPTION_KEY. Remove FILE_ENCRYPTION_KEY_PREVIOUS once this has run everywhere.\n`);

import { createDb } from "../db.js";
import { encryptionKeys, loadEnv } from "../env.js";
import { reencryptDocuments, reencryptIntegrationSecrets } from "../lib/rotate.js";

const env = loadEnv();
const db = createDb(env.DATABASE_URL);
const rewritten = await reencryptDocuments(db, encryptionKeys(env));
const secrets = await reencryptIntegrationSecrets(db, encryptionKeys(env));
await db.$disconnect();
process.stdout.write(`Re-encrypted ${rewritten} documents and ${secrets} integration secrets under the current FILE_ENCRYPTION_KEY. Remove FILE_ENCRYPTION_KEY_PREVIOUS once this has run everywhere.\n`);

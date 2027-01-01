import { resolve, dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { backupKey, decryptBackup } from '../../lib/integrations/offsite-backups.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
try {
  try { process.loadEnvFile(join(root, '.env')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Usage: node scripts/backup/restore-offsite.mjs encrypted.sqlite.enc new-folder/wedding.sqlite');
  if (resolve(input) === resolve(output)) throw new Error('Source and destination must be different.');
  mkdirSync(dirname(resolve(output)), { recursive: true });
  await decryptBackup(resolve(input), resolve(output), backupKey(process.env.BACKUP_ENCRYPTION_KEY));
  console.log('Verified database restored to a new file: ' + resolve(output));
} catch (e) { console.error(e.message); process.exitCode = 1; }

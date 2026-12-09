import { closeSync, existsSync, openSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const target = process.argv[2];
if (!target) throw new Error('用法：npm run backup -- /安全目录/账本备份.sqlite');
const directory = process.env.LEDGER_DATA_DIR || fileURLToPath(new URL('../data', import.meta.url));
const source = resolve(join(directory, 'ledger.sqlite'));
if (!existsSync(source)) throw new Error('找不到公司账本。请核对 LEDGER_DATA_DIR。');
const output = resolve(target);
const database = new DatabaseSync(source, { readOnly: true });
try {
  closeSync(openSync(output, 'wx', 0o600));
  try {
    await backup(database, output);
    const copy = new DatabaseSync(output);
    try {
      copy.exec('DELETE FROM sessions');
      if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('SQLite 备份校验失败。');
    } finally { copy.close(); }
  } catch (error) {
    unlinkSync(output);
    throw error;
  }
  console.log(`账本与合同已备份到 ${output}`);
} finally {
  database.close();
}

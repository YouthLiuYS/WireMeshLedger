import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageDesktop } from './package-desktop.mjs';

const output = resolve(process.argv[2] || fileURLToPath(new URL('./dist', import.meta.url)));
for (const path of await packageDesktop('darwin', output)) console.log(path);

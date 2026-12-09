import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { packageDesktop, windowsIcon } from './package-desktop.mjs';
import { windowsArchitectures, windowsInstallerName } from './updates.mjs';

const run = promisify(execFile);
const desktop = fileURLToPath(new URL('.', import.meta.url));
const { version, productName } = JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'));
const output = resolve(process.argv[2] || join(desktop, 'dist', 'windows', version));
const makensis = process.env.WIREMESH_MAKENSIS || 'makensis';
const option = process.platform === 'win32' ? '/' : '-';
await mkdir(output, { recursive: true });
const staging = await mkdtemp(join(output, '.setup-'));

try {
  await run(makensis, [`${option}VERSION`]);
  await packageDesktop('win32', staging);
  const results = await Promise.allSettled(Object.entries(windowsArchitectures).map(async ([arch, label]) => {
    const name = windowsInstallerName(version, arch);
    const definitions = {
      APP_DIR: join(staging, `${productName}-win32-${arch}`),
      APP_ICON: windowsIcon,
      ARCHITECTURE: label,
      OUTPUT: join(staging, name),
      VERSION: version,
    };
    const args = Object.entries(definitions).map(([key, value]) => `${option}D${key}=${value}`);
    const result = await run(makensis, [`${option}V2`, `${option}INPUTCHARSET`, 'UTF8', ...args, join(desktop, 'windows-installer.nsi')]);
    if (result.stdout.trim()) process.stdout.write(result.stdout);
    return name;
  }));
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  for (const { value: name } of results) {
    const file = join(output, name);
    await rename(join(staging, name), file);
    console.log(file);
  }
} finally {
  await rm(staging, { recursive: true, force: true });
}

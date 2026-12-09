import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const desktopDirectory = fileURLToPath(new URL('.', import.meta.url));
const project = resolve(desktopDirectory, '..');
const output = resolve(process.argv[2] || join(desktopDirectory, 'dist'));
const releaseDirectory = process.env.WIREMESH_ELECTRON_RELEASE_DIR;
const metadata = JSON.parse(await readFile(join(desktopDirectory, 'package.json'), 'utf8'));
const staging = await mkdtemp(join(tmpdir(), 'wiremesh-ledger-mac-build-'));

try {
  const payload = join(staging, 'app');
  await mkdir(payload);
  const { name, productName, version, main, type } = metadata;
  await writeFile(join(payload, 'package.json'), JSON.stringify({ name, productName, version, main, type, private: true }));
  for (const file of [main, 'updates.mjs', 'updates-preload.cjs', 'apply-update.sh']) {
    await cp(join(desktopDirectory, file), join(payload, file));
  }
  await cp(join(project, 'public'), join(payload, 'public'), { recursive: true });

  const png = await readFile(join(project, 'public', 'assets', 'icon-512.png'));
  const header = Buffer.alloc(16);
  header.write('icns', 0);
  header.writeUInt32BE(header.length + png.length, 4);
  header.write('ic09', 8); // A 512×512 PNG in the macOS icon container.
  header.writeUInt32BE(8 + png.length, 12);
  const icon = join(staging, 'ledger.icns');
  await writeFile(icon, Buffer.concat([header, png]));

  const packages = await packager({
    dir: payload,
    out: output,
    platform: 'darwin',
    arch: ['arm64', 'x64'],
    name: productName,
    executableName: 'WiremeshLedger',
    appBundleId: 'com.wiremesh.ledger',
    appCategoryType: 'public.app-category.finance',
    electronVersion: metadata.devDependencies.electron,
    electronZipDir: releaseDirectory,
    asar: true,
    icon,
    prune: false,
    overwrite: true,
  });
  for (const path of packages) console.log(path);
} finally {
  await rm(staging, { recursive: true, force: true });
}

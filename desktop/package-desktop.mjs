import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const desktop = fileURLToPath(new URL('.', import.meta.url));
const project = resolve(desktop, '..');
export const windowsIcon = join(desktop, 'assets', 'wiremesh-ledger.ico');

export async function packageDesktop(platform, output) {
  const metadata = JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'));
  const staging = await mkdtemp(join(tmpdir(), 'wiremesh-ledger-build-'));
  try {
    const payload = join(staging, 'app');
    await mkdir(payload);
    const { name, productName, version, main, type } = metadata;
    await writeFile(join(payload, 'package.json'), JSON.stringify({ name, productName, version, main, type, private: true }));
    for (const file of [main, 'updates.mjs', 'updates-preload.cjs', 'apply-update.sh']) {
      await cp(join(desktop, file), join(payload, file));
    }
    await cp(join(project, 'public'), join(payload, 'public'), { recursive: true });

    const mac = platform === 'darwin';
    let icon = windowsIcon;
    if (mac) {
      const png = await readFile(join(project, 'public', 'assets', 'icon-512.png'));
      const header = Buffer.alloc(16);
      header.write('icns', 0);
      header.writeUInt32BE(header.length + png.length, 4);
      header.write('ic09', 8);
      header.writeUInt32BE(8 + png.length, 12);
      icon = join(staging, 'ledger.icns');
      await writeFile(icon, Buffer.concat([header, png]));
    }
    return await packager({
      dir: payload,
      out: output,
      platform,
      arch: ['arm64', 'x64'],
      name: productName,
      executableName: 'WiremeshLedger',
      appVersion: version,
      appBundleId: 'com.wiremesh.ledger',
      appCategoryType: 'public.app-category.finance',
      electronVersion: metadata.devDependencies.electron,
      electronZipDir: process.env.WIREMESH_ELECTRON_RELEASE_DIR,
      extraResource: mac ? undefined : [windowsIcon],
      win32metadata: mac ? undefined : { CompanyName: productName },
      asar: true,
      icon,
      prune: false,
      overwrite: true,
    });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

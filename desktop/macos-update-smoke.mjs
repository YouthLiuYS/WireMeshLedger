import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { frameworkPath, macArchiveName, sha256, unpackUpdate, verifyBundle } from './updates.mjs';

const run = promisify(execFile);
const input = process.argv[2];
const arch = process.arch;
const bundle = '丝网账本.app';
const { version } = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
const work = await mkdtemp(join(input, 'wiremesh-macos-smoke-'));

try {
  const full = join(work, 'full');
  await mkdir(full);
  await unpackUpdate(join(input, macArchiveName(version, arch)), full);
  await verifyBundle(join(full, bundle), version, arch);
  console.log(`The Mac ${arch} full update preserves file names and passes codesign verification in the C locale.`);

  if (process.env.INCLUDE_MAC_REPAIR === 'true') {
    const old = join(work, 'previous');
    const patch = join(work, 'small');
    const kit = join(work, 'repair');
    const oldBundle = join(old, bundle);
    const newBundle = join(patch, bundle);
    const metadata = new URL('../.wiremesh-release/', import.meta.url);
    const manifest = JSON.parse(await readFile(new URL('manifest.json', metadata), 'utf8'));
    const archive = new URL(`macos-${arch}.zip`, metadata);

    await run('/usr/bin/ditto', ['-x', '-k', join(input, macArchiveName('2.3.0', arch)), old]);
    await verifyBundle(oldBundle, '2.3.0', arch);
    assert.equal(await sha256(archive), manifest.packages[arch].sha256);
    assert.equal(await sha256(join(oldBundle, frameworkPath, 'Electron Framework')), manifest.packages[arch].frameworkSha256);
    await mkdir(patch);
    await unpackUpdate(fileURLToPath(archive), patch);
    await run('/usr/bin/ditto', [join(oldBundle, frameworkPath), join(newBundle, frameworkPath)]);
    await verifyBundle(newBundle, version, arch);
    console.log(`The Mac ${arch} small update passes with the runtime already installed in 2.3.0.`);

    await run('/usr/bin/ditto', ['-x', '-k', join(input, `Wiremesh-Ledger-${version}-macOS-Repair.zip`), kit]);
    const launcher = join(kit, '丝网账本更新修复', '修复丝网账本更新.command');
    const { stdout } = await run(launcher, [oldBundle], { timeout: 120_000 });
    console.log(stdout.trim());
    await verifyBundle(oldBundle, version, arch);
    console.log(`The one-time repair replaced the released Mac ${arch} 2.3.0 app with ${version}.`);
  }
} finally {
  await rm(work, { recursive: true, force: true });
}

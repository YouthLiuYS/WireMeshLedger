import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createReleaseSource, frameworkPath, macArchiveName, windowsInstallerName } from './updates.mjs';

const repo = 'test-owner/wiremesh-ledger';
const token = 'test-read-only-token';
const digest = value => createHash('sha256').update(value).digest('hex');
const fileResponse = content => {
  const bytes = Buffer.from(content);
  return Response.json({ type: 'file', encoding: 'base64', size: bytes.length, content: bytes.toString('base64') });
};
const release = (version, assets = []) => Response.json({ tag_name: `v${version}`, assets, prerelease: false, draft: false });

async function temporary(t) {
  const work = await mkdtemp(join(tmpdir(), 'wiremesh-updates-test-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  return work;
}

test('checks a newer release and verifies the small update read directly from GitHub', async t => {
  const work = await temporary(t);
  const framework = Buffer.from('installed Electron framework');
  const payload = Buffer.from('update archive fixture');
  await mkdir(join(work, frameworkPath), { recursive: true });
  await writeFile(join(work, frameworkPath, 'Electron Framework'), framework);
  const source = createReleaseSource(repo, async (address, options) => {
    assert.equal(new URL(address).origin, 'https://api.github.com');
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    if (address.endsWith('/releases/latest')) return release('2.4.0');
    if (address.includes('/manifest.json?ref=v2.4.0')) {
      return fileResponse(JSON.stringify({
        version: '2.4.0', packages: { arm64: { sha256: digest(payload), frameworkSha256: digest(framework) } },
      }));
    }
    assert.ok(address.includes('/macos-arm64.zip?ref=v2.4.0'));
    return fileResponse(payload);
  });
  const candidate = await source.check('2.3.0', 'arm64', token);
  assert.equal(candidate.state, 'available');
  const archive = join(work, 'update.zip');
  assert.equal(await source.download(candidate, token, archive, work), 'small');
  assert.deepEqual(await readFile(archive), payload);
  await assert.rejects(() => source.download({ ...candidate, small: { ...candidate.small, sha256: '0'.repeat(64) } }, token,
    join(work, 'tampered.zip'), work), /校验失败/);
});

test('cannot downgrade a newer installation', async () => {
  const source = createReleaseSource(repo, async address => {
    assert.ok(address.endsWith('/releases/latest'));
    return release('2.3.0');
  });
  assert.equal((await source.check('2.10.0', 'arm64', token)).state, 'current');
});

test('Windows checks select the correct installer even when the release also has Mac assets', async () => {
  const version = '2.5.0';
  const names = [macArchiveName(version, 'x64'), windowsInstallerName(version, 'x64'), windowsInstallerName(version, 'arm64')];
  const assets = names.map((name, index) => ({
    id: index + 1, name, state: 'uploaded', size: 100, digest: `sha256:${digest(name)}`,
  }));
  const source = createReleaseSource(repo, async address => {
    assert.ok(address.endsWith('/releases/latest'));
    return release(version, assets);
  });
  for (const arch of ['x64', 'arm64']) {
    const state = await source.check('2.4.0', arch, token, 'win32');
    assert.equal(state.state, 'available');
    assert.equal(state.full.sha256, digest(windowsInstallerName(version, arch)));
    assert.equal(state.small, null);
  }
  assets.pop();
  assert.match((await source.check('2.4.0', 'arm64', token, 'win32')).message, /暂未提供/);
});

test('distinguishes unavailable credentials from a readable repository without a release', async () => {
  const privateRepo = createReleaseSource(repo, async () => new Response(null, { status: 404 }));
  const emptyRepo = createReleaseSource(repo, async address => address.endsWith('/releases/latest')
    ? new Response(null, { status: 404 }) : Response.json({ private: true }));
  assert.equal((await privateRepo.check('2.3.0', 'arm64', '')).state, 'access');
  assert.match((await emptyRepo.check('2.3.0', 'arm64', token)).message, /没有发布/);
});

test('full download verifies its digest and keeps private credentials off the download host', async t => {
  const work = await temporary(t);
  const payload = Buffer.from('full app fixture');
  let redirected = false;
  const source = createReleaseSource(repo, async (address, options) => {
    const url = new URL(address);
    if (url.hostname === 'release-assets.githubusercontent.com') {
      assert.equal(options.headers.Authorization, undefined);
      redirected = true;
      return new Response(payload);
    }
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    if (url.pathname.endsWith('/releases/latest')) {
      return release('2.4.0', [{
        id: 110, name: macArchiveName('2.4.0', 'x64'), state: 'uploaded', size: payload.length, digest: 'sha256:' + digest(payload),
      }]);
    }
    if (url.pathname.includes('/contents/')) return new Response(null, { status: 404 });
    assert.ok(url.pathname.endsWith('/releases/assets/110'));
    return Response.redirect('https://release-assets.githubusercontent.com/signed-asset', 302);
  });
  const candidate = await source.check('2.3.0', 'x64', token);
  const archive = join(work, 'update.zip');
  assert.equal(await source.download(candidate, token, archive, work), 'full');
  assert.deepEqual(await readFile(archive), payload);
  assert.ok(redirected);
  await assert.rejects(() => source.download({ ...candidate, full: { ...candidate.full, sha256: '0'.repeat(64) } },
    token, join(work, 'tampered.zip'), work), /校验失败/);
});

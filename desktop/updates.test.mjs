import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createReleaseSource, frameworkPath, macArchiveName, windowsInstallerName } from './updates.mjs';

const repo = 'test-owner/wiremesh-ledger';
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
    assert.equal(options.headers.Authorization, undefined);
    if (address.endsWith('/releases/latest')) return release('2.4.0');
    if (address.includes('/manifest.json?ref=v2.4.0')) {
      return fileResponse(JSON.stringify({
        version: '2.4.0', packages: { arm64: { sha256: digest(payload), frameworkSha256: digest(framework) } },
      }));
    }
    assert.ok(address.includes('/macos-arm64.zip?ref=v2.4.0'));
    return fileResponse(payload);
  });
  const candidate = await source.check('2.3.0', 'arm64');
  assert.equal(candidate.state, 'available');
  const archive = join(work, 'update.zip');
  assert.equal(await source.download(candidate, archive, work), 'small');
  assert.deepEqual(await readFile(archive), payload);
  await assert.rejects(() => source.download({ ...candidate, small: { ...candidate.small, sha256: '0'.repeat(64) } },
    join(work, 'tampered.zip'), work), /校验失败/);
});

test('cannot downgrade a newer installation', async () => {
  const source = createReleaseSource(repo, async address => {
    assert.ok(address.endsWith('/releases/latest'));
    return release('2.3.0');
  });
  assert.equal((await source.check('2.10.0', 'arm64')).state, 'current');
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
    const state = await source.check('2.4.0', arch, 'win32');
    assert.equal(state.state, 'available');
    assert.equal(state.full.sha256, digest(windowsInstallerName(version, arch)));
    assert.equal(state.small, null);
  }
  assets.pop();
  assert.match((await source.check('2.4.0', 'arm64', 'win32')).message, /暂未提供/);
});

test('distinguishes an inaccessible repository from a readable repository without a release', async () => {
  const privateRepo = createReleaseSource(repo, async () => new Response(null, { status: 404 }));
  const emptyRepo = createReleaseSource(repo, async address => address.endsWith('/releases/latest')
    ? new Response(null, { status: 404 }) : Response.json({ private: false }));
  await assert.rejects(privateRepo.check('2.3.0', 'arm64'), /无法访问公开更新仓库/);
  assert.match((await emptyRepo.check('2.3.0', 'arm64')).message, /没有发布/);
});

test('refused and rate-limited checks produce retryable errors', async () => {
  for (const status of [401, 403, 429]) {
    const source = createReleaseSource(repo, async () => new Response(null, { status }));
    await assert.rejects(source.check('2.5.2', 'x64'), status === 429 ? /限制了访问次数/ : /拒绝了更新请求/);
  }
  const limited = createReleaseSource(repo, async () =>
    new Response(null, { status: 403, headers: { 'X-RateLimit-Remaining': '0' } }));
  await assert.rejects(limited.check('2.5.2', 'arm64'), /限制了访问次数/);
});

test('full download verifies its digest and stays anonymous across redirects', async t => {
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
    assert.equal(options.headers.Authorization, undefined);
    if (url.pathname.endsWith('/releases/latest')) {
      return release('2.4.0', [{
        id: 110, name: macArchiveName('2.4.0', 'x64'), state: 'uploaded', size: payload.length, digest: 'sha256:' + digest(payload),
      }]);
    }
    if (url.pathname.includes('/contents/')) return new Response(null, { status: 404 });
    assert.ok(url.pathname.endsWith('/releases/assets/110'));
    return Response.redirect('https://release-assets.githubusercontent.com/signed-asset', 302);
  });
  const candidate = await source.check('2.3.0', 'x64');
  const archive = join(work, 'update.zip');
  assert.equal(await source.download(candidate, archive, work), 'full');
  assert.deepEqual(await readFile(archive), payload);
  assert.ok(redirected);
  await assert.rejects(() => source.download({ ...candidate, full: { ...candidate.full, sha256: '0'.repeat(64) } },
    join(work, 'tampered.zip'), work), /校验失败/);
});

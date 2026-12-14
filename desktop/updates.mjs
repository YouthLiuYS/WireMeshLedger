import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream, constants } from 'node:fs';
import { access, lstat, mkdir, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const api = 'https://api.github.com';
const downloadHosts = new Set(['api.github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const bundleName = '丝网账本.app';
const bundleId = 'com.wiremesh.ledger';
export const frameworkPath = 'Contents/Frameworks/Electron Framework.framework';
export const updateDirectory = '.wiremesh-release';
export const macArchitectures = { arm64: 'Apple-Silicon', x64: 'Intel' };
export const windowsArchitectures = { x64: 'x64', arm64: 'ARM64' };
export const maxSmallUpdate = 900_000;
export const releaseRepository = 'YouthLiuYS/WireMeshLedger';
const digestPattern = /^[a-f0-9]{64}$/;
const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

export function macArchiveName(version, arch) {
  return `Wiremesh-Ledger-${version}-macOS-${macArchitectures[arch]}.zip`;
}

export function windowsInstallerName(version, arch) {
  return `Wiremesh-Ledger-${version}-Windows-${windowsArchitectures[arch]}-Setup.exe`;
}

export async function sha256(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}

class UpdateError extends Error {}

function newerVersion(latest, current) {
  if (!versionPattern.test(latest) || !versionPattern.test(current)) return false;
  const installed = current.split('.').map(Number);
  const incoming = latest.split('.').map(Number);
  const index = incoming.findIndex((part, i) => part !== installed[i]);
  return index >= 0 && incoming[index] > installed[index];
}

function headers(accept = 'application/vnd.github+json') {
  return {
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Wiremesh-Ledger',
  };
}

function assetInfo(asset, repository) {
  const digest = /^sha256:([a-f0-9]{64})$/.exec(asset?.digest ?? '')?.[1];
  if (!digest || asset.state !== 'uploaded' || !Number.isSafeInteger(asset.id) || asset.id <= 0
      || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > 1_000_000_000) return null;
  return { path: `/repos/${repository}/releases/assets/${asset.id}`, sha256: digest, size: asset.size };
}

function checkAccess(response) {
  if (response.status === 429 || (response.status === 403 &&
      (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')))) {
    throw new UpdateError('GitHub 暂时限制了访问次数，请稍后再检查更新。');
  }
  if (response.status === 401 || response.status === 403) {
    throw new UpdateError('GitHub 拒绝了更新请求，请稍后重试。');
  }
}

export function createReleaseSource(repository, fetcher = fetch) {
  if (!/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(repository)) throw new TypeError('Invalid GitHub repository');
  const repoPath = `/repos/${repository}`;

  async function request(path) {
    const response = await fetcher(api + path, {
      headers: headers(), redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    checkAccess(response);
    return response;
  }

  async function contents(tag, filename) {
    const response = await request(`${repoPath}/contents/${updateDirectory}/${filename}?ref=${encodeURIComponent(tag)}`);
    if (response.status === 404) return null;
    if (!response.ok) throw new UpdateError('暂时无法读取 GitHub 上的更新文件。');
    const file = await response.json();
    if (file.type !== 'file' || file.encoding !== 'base64' || typeof file.content !== 'string'
        || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > maxSmallUpdate
        || file.content.length > 1_400_000) return null;
    const buffer = Buffer.from(file.content, 'base64');
    return buffer.length === file.size ? buffer : null;
  }

  return {
    async check(current, arch, platform = 'darwin') {
      const response = await request(`${repoPath}/releases/latest`);
      if (response.status === 404) {
        const repo = await request(repoPath);
        if (repo.ok) return { state: 'current', message: '更新仓库目前没有发布可用的正式版本。' };
        throw new UpdateError('暂时无法访问公开更新仓库，请稍后重试。');
      }
      if (!response.ok) throw new UpdateError('暂时无法连接 GitHub，请稍后再检查。');
      const release = await response.json();
      const tag = release.tag_name;
      const version = typeof tag === 'string' && tag.startsWith('v') ? tag.slice(1) : '';
      if (release.draft || release.prerelease || !newerVersion(version, current)) return { state: 'current' };

      const filename = platform === 'win32' ? windowsInstallerName(version, arch) : macArchiveName(version, arch);
      const asset = Array.isArray(release.assets) ? release.assets.find(item => item.name === filename) : undefined;
      const full = assetInfo(asset, repository);
      const manifest = platform === 'darwin' ? await contents(tag, 'manifest.json') : null;
      let small = null;
      if (manifest) {
        let value;
        try { value = JSON.parse(manifest); }
        catch { throw new UpdateError('此版本的更新清单格式无效。'); }
        const item = value?.packages?.[arch];
        if (value?.version === version && digestPattern.test(item?.sha256 ?? '') && digestPattern.test(item?.frameworkSha256 ?? '')) {
          small = { sha256: item.sha256, frameworkSha256: item.frameworkSha256 };
        }
      }
      if (!small && !full) return { state: 'current', message: '最新版本暂未提供适合这台电脑的更新包。' };
      return { state: 'available', version, tag, arch, small, full };
    },

    async download(candidate, archive, currentBundle) {
      if (candidate.small && await sha256(join(currentBundle, frameworkPath, 'Electron Framework')) === candidate.small.frameworkSha256) {
        const bytes = await contents(candidate.tag, `macos-${candidate.arch}.zip`);
        if (!bytes || createHash('sha256').update(bytes).digest('hex') !== candidate.small.sha256) {
          throw new UpdateError('更新包校验失败，已停止安装。');
        }
        await writeFile(archive, bytes, { mode: 0o600, flag: 'wx' });
        return 'small';
      }

      if (!candidate.full) throw new UpdateError('此版本需要完整安装包，当前发布未提供该文件。');
      const signal = AbortSignal.timeout(360_000);
      let address = new URL(api + candidate.full.path);
      let response;
      for (let redirects = 0; redirects <= 3; redirects += 1) {
        if (address.protocol !== 'https:' || address.username || address.password || address.port || !downloadHosts.has(address.hostname)) {
          throw new UpdateError('更新文件的下载地址校验失败。');
        }
        response = await fetcher(address, {
          headers: address.origin === api ? headers('application/octet-stream') : {},
          redirect: 'manual', signal,
        });
        checkAccess(response);
        if (![301, 302, 303, 307, 308].includes(response.status)) break;
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location) throw new UpdateError('无法找到更新文件的下载地址。');
        address = new URL(location, address);
      }
      if (!response?.ok || !response.body) throw new UpdateError('更新下载失败，请稍后重试。');

      let size = 0;
      const hash = createHash('sha256');
      const verifier = new Transform({
        transform(bytes, _encoding, done) {
          size += bytes.length;
          if (size > candidate.full.size) return done(new UpdateError('更新文件大小超出发布记录。'));
          hash.update(bytes);
          done(null, bytes);
        },
      });
      await pipeline(Readable.fromWeb(response.body), verifier, createWriteStream(archive, { mode: 0o600, flags: 'wx' }), { signal });
      if (size !== candidate.full.size || hash.digest('hex') !== candidate.full.sha256) {
        throw new UpdateError('更新包校验失败，已停止安装。');
      }
      return 'full';
    },
  };
}

export async function unpackUpdate(archive, work) {
  // macOS unzip replaces some bytes of UTF-8 file names in its listing.
  const { stdout } = await run('/usr/bin/tar', ['-tf', archive], {
    timeout: 15_000,
    env: { ...process.env, LC_ALL: 'en_US.UTF-8' },
  });
  const files = stdout.trimEnd().split('\n');
  if (!files.includes(`${bundleName}/Contents/Info.plist`) || files.some(file =>
    !(file.startsWith(`${bundleName}/`) || file.startsWith('Licenses/'))
    || file.includes('\\') || file.split('/').some(part => part === '..' || part === '.'))) {
    throw new UpdateError('更新包目录校验失败。');
  }
  await run('/usr/bin/ditto', ['-x', '-k', archive, work], { timeout: 120_000 });
}

export async function verifyBundle(bundle, version, arch) {
  const plist = join(bundle, 'Contents', 'Info.plist');
  const readProperty = async key => (await run('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist], { timeout: 5_000 })).stdout.trim();
  const [identifier, bundleVersion] = await Promise.all([readProperty('CFBundleIdentifier'), readProperty('CFBundleShortVersionString')]);
  const executable = await open(join(bundle, 'Contents', 'MacOS', 'WiremeshLedger'), 'r');
  const header = Buffer.alloc(8);
  try { await executable.read(header); }
  finally { await executable.close(); }
  if (identifier !== bundleId || bundleVersion !== version || header.readUInt32LE(0) !== 0xfeedfacf
      || header.readUInt32LE(4) !== (arch === 'arm64' ? 0x0100000c : 0x01000007)) {
    throw new UpdateError('更新包的应用、版本或芯片型号校验失败。');
  }
  try { await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { timeout: 90_000 }); }
  catch { throw new UpdateError('更新包的应用签名验证失败。'); }
}

export function registerUpdates({ app, ipcMain, getWindow, homeUrl, repository }) {
  const releases = createReleaseSource(repository);
  const current = app.getVersion();
  const resultFile = join(app.getPath('userData'), 'update-result');
  const windows = process.platform === 'win32';
  const windowsCache = join(app.getPath('userData'), 'update-installers');
  const supported = app.isPackaged && (windows || process.platform === 'darwin')
    && Object.hasOwn(windows ? windowsArchitectures : macArchitectures, process.arch);
  let active = false;
  let candidate;

  async function check() {
    candidate = undefined;
    const result = await releases.check(current, process.arch, process.platform);
    if (result.state === 'available') candidate = result;
    return { state: result.state, version: result.version, message: result.message };
  }

  async function startInstaller(executable, args, cwd) {
    const helper = spawn(executable, args, { cwd, detached: true, stdio: 'ignore' });
    await once(helper, 'spawn');
    helper.unref();
    setImmediate(() => app.quit());
    return { state: 'restarting' };
  }

  async function installWindows() {
    const local = process.env.LOCALAPPDATA;
    const executable = app.getPath('exe');
    if (!local || executable.toLowerCase() !== join(local, 'Programs', 'Wiremesh Ledger', 'WiremeshLedger.exe').toLowerCase()) {
      throw new UpdateError('请先使用 Windows 安装包安装丝网账本，再检查更新。');
    }
    await mkdir(windowsCache, { recursive: true });
    const work = await mkdtemp(join(windowsCache, 'update-'));
    try {
      const installer = join(work, windowsInstallerName(candidate.version, process.arch));
      await releases.download(candidate, installer);
      const file = await open(installer, 'r');
      try {
        const header = Buffer.alloc(2);
        await file.read(header);
        if (header.toString('ascii') !== 'MZ') throw new UpdateError('Windows 安装包校验失败。');
      } finally {
        await file.close();
      }
      return await startInstaller(installer, ['/S', `/UPDATEPID=${process.pid}`], work);
    } catch (error) {
      await rm(work, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  async function installMac() {
    const destination = dirname(dirname(dirname(app.getPath('exe'))));
    const parent = dirname(destination);
    try {
      if (basename(destination) !== bundleName || !(await lstat(destination)).isDirectory()) throw new Error();
      await access(parent, constants.W_OK);
    } catch { throw new UpdateError('请先将丝网账本放进「应用程序」文件夹，再检查更新。'); }
    const work = await mkdtemp(join(parent, '.wiremesh-update.'));
    try {
      const archive = join(work, 'update.zip');
      const staged = join(work, bundleName);
      const kind = await releases.download(candidate, archive, destination);
      await unpackUpdate(archive, work);
      if (kind === 'small') {
        await run('/usr/bin/ditto', [join(destination, frameworkPath), join(staged, frameworkPath)], { timeout: 120_000 });
      }
      await verifyBundle(staged, candidate.version, process.arch);
      const script = join(work, 'apply-update.sh');
      await writeFile(script, await readFile(new URL('./apply-update.sh', import.meta.url)), { mode: 0o700 });
      return await startInstaller('/bin/bash', [script, String(process.pid), destination, work, resultFile], work);
    } catch (error) {
      await rm(work, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  async function install() {
    if (!candidate) throw new UpdateError('请先检查更新。');
    return windows ? installWindows() : installMac();
  }

  function handler(name, operation) {
    ipcMain.handle(`ledger-update:${name}`, async event => {
      const contents = getWindow()?.webContents;
      if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame || event.senderFrame.url !== homeUrl) {
        return { state: 'error', message: '请从丝网账本中打开软件更新。' };
      }
      if (!supported) return { current, state: 'error', message: '请从已安装的丝网账本桌面版检查更新。' };
      if (active) return { current, state: 'error', message: '软件更新正在进行。' };
      active = true;
      try { return { current, ...await operation() }; }
      catch (error) {
        return { current, state: 'error', message: error instanceof UpdateError ? error.message : '暂时无法完成更新，请检查网络后重试。' };
      } finally { active = false; }
    });
  }

  handler('check', check);
  handler('install', install);

  return {
    async readResult() {
      // Retire only the updater's encrypted cache from earlier desktop versions.
      for (const filename of ['update-access', 'update-access.tmp']) {
        await rm(join(app.getPath('userData'), filename), { force: true }).catch(() => {});
      }
      if (windows) await rm(windowsCache, { recursive: true, force: true }).catch(() => {});
      try {
        const result = (await readFile(resultFile, 'utf8')).trim();
        await rm(resultFile, { force: true });
        return result;
      } catch { return ''; }
    },
  };
}

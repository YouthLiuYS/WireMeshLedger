import { execFileSync } from 'node:child_process';
import { access, copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frameworkPath, macArchitectures, macArchiveName, maxSmallUpdate, releaseRepository, sha256, updateDirectory } from './updates.mjs';

const desktop = fileURLToPath(new URL('.', import.meta.url));
const project = resolve(desktop, '..');
const { productName, version } = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
const bundleName = `${productName}.app`;
const buildDirectory = join(desktop, 'dist', 'bundles');
const releases = join(desktop, 'dist', 'releases');
const output = join(releases, version);
const tag = `v${version}`;

function command(program, args, options = {}) {
  return (execFileSync(program, args, { cwd: project, encoding: 'utf8', ...options }) ?? '').trim();
}

function git(args, options) { return command('git', args, options); }

function sourceCommit() {
  if (git(['status', '--porcelain', '--untracked-files=no'])) {
    throw new Error('请先提交源代码，再制作对应版本的发布包。');
  }
  return git(['rev-parse', 'HEAD']);
}

async function prepare() {
  const source = sourceCommit();
  const signer = process.env.WIREMESH_RCODESIGN;
  if (!signer && process.platform !== 'darwin') throw new Error('请在 Mac 上打包，或用 WIREMESH_RCODESIGN 指定 apple-codesign。');
  await mkdir(releases, { recursive: true });
  const staging = await mkdtemp(join(releases, '.build-'));
  try {
    command(process.execPath, [join(desktop, 'package-macos.mjs'), buildDirectory], { stdio: 'inherit' });
    const metadata = join(staging, updateDirectory);
    await mkdir(metadata);
    const packages = {};
    for (const arch of Object.keys(macArchitectures)) {
      const build = join(buildDirectory, `${productName}-darwin-${arch}`);
      const bundle = join(build, bundleName);
      if (signer) command(signer, ['sign', bundle], { stdio: 'inherit' });
      else {
        command('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' });
        command('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' });
      }
      const licenses = join(build, 'Licenses');
      await mkdir(licenses, { recursive: true });
      await writeFile(join(licenses, 'Electron.txt'), await readFile(join(build, 'LICENSE')));
      await writeFile(join(licenses, 'Chromium.html'), await readFile(join(build, 'LICENSES.chromium.html')));
      command('zip', ['-qyr9', join(staging, macArchiveName(version, arch)), bundleName, 'Licenses'], { cwd: build });
      const small = join(metadata, `macos-${arch}.zip`);
      const excluded = `${bundleName}/${frameworkPath}/`;
      command('zip', ['-qyr9', small, bundleName, '-x', excluded, `${excluded}*`], { cwd: build });
      if ((await stat(small)).size <= maxSmallUpdate) {
        packages[arch] = {
          sha256: await sha256(small),
          frameworkSha256: await sha256(join(bundle, frameworkPath, 'Electron Framework')),
        };
      } else await rm(small);
    }
    await writeFile(join(metadata, 'manifest.json'), JSON.stringify({ version, packages }) + '\n');
    await writeFile(join(staging, 'source-commit'), source + '\n');
    await rename(staging, output);
    process.stdout.write(`发布文件已生成在 ${output}\n`);
  } finally { await rm(staging, { recursive: true, force: true }); }
}

async function prepareRepair() {
  const metadata = join(output, updateDirectory);
  const manifest = JSON.parse(await readFile(join(metadata, 'manifest.json'), 'utf8'));
  if (manifest.version !== version) throw new Error('修复包版本和更新清单不一致。');
  const staging = await mkdtemp(join(output, '.repair-'));
  try {
    const name = '丝网账本更新修复';
    const instructions = join(staging, name);
    await mkdir(instructions);
    const launcher = await readFile(join(desktop, 'macos-repair.command'));
    await writeFile(join(instructions, '修复丝网账本更新.command'), launcher, { mode: 0o755 });
    await copyFile(join(desktop, 'apply-update.sh'), join(instructions, 'apply-update.sh'));
    for (const arch of Object.keys(macArchitectures)) {
      const patch = join(metadata, `macos-${arch}.zip`);
      const item = manifest.packages[arch];
      if (!item || await sha256(patch) !== item.sha256) throw new Error(`缺少 ${arch} 的有效更新包。`);
      await copyFile(patch, join(instructions, `macos-${arch}.zip`));
      await writeFile(join(instructions, `macos-${arch}.txt`),
        `${version} ${item.sha256} ${item.frameworkSha256}\n`);
    }
    await writeFile(join(instructions, '使用说明.txt'),
      '先在丝网账本里按 ⌘Q 退出。双击「修复丝网账本更新.command」，程序会验证并替换应用。\n' +
      '现有账本继续从这一台 Mac 读取。修复后，后续版本可用菜单「丝网账本 → 检查更新…」升级。\n');
    const repair = join(staging, `Wiremesh-Ledger-${version}-macOS-Repair.zip`);
    command('zip', ['-qyr9', repair, name], { cwd: staging });
    await rename(repair, join(output, `Wiremesh-Ledger-${version}-macOS-Repair.zip`));
  } finally { await rm(staging, { recursive: true, force: true }); }
}

async function publish() {
  const source = sourceCommit();
  if ((await readFile(join(output, 'source-commit'), 'utf8')).trim() !== source) {
    throw new Error('发布包与当前提交不一致，请重新打包。');
  }
  const remote = git(['remote', 'get-url', 'origin']);
  if (remote !== `https://github.com/${releaseRepository}.git` && remote !== `git@github.com:${releaseRepository}.git`) {
    throw new Error(`origin 应指向 ${releaseRepository}。`);
  }
  const assets = Object.keys(macArchitectures).map(arch => join(output, macArchiveName(version, arch)));
  await Promise.all(assets.map(path => access(path)));
  const staging = await mkdtemp(join(tmpdir(), 'wiremesh-release-index-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(staging, 'index'), GIT_WORK_TREE: output, GIT_DIR: git(['rev-parse', '--absolute-git-dir']) };
    const existing = git(['ls-remote', '--refs', 'origin', `refs/tags/${tag}`]);
    git(['read-tree', source], { env });
    git(['add', '-f', '--', updateDirectory], { cwd: output, env });
    const tree = git(['write-tree'], { env });
    if (existing) {
      git(['fetch', '--no-tags', 'origin', `refs/tags/${tag}`], { stdio: 'inherit' });
      if (git(['rev-parse', 'FETCH_HEAD^{tree}']) !== tree) throw new Error('该版本标签已经发布了不同的内容。请提高版本号。');
    } else {
      const release = git(['commit-tree', tree, '-p', source, '-m', `Prepare macOS update ${tag}`], { env });
      git(['push', 'origin', `${release}:refs/tags/${tag}`], { stdio: 'inherit' });
    }
    command('gh', ['release', 'create', tag, ...assets, '--repo', releaseRepository, '--verify-tag', '--generate-notes', '--latest'], { stdio: 'inherit' });
  } finally { await rm(staging, { recursive: true, force: true }); }
}

if (process.argv[2] === 'publish') await publish();
else if (process.argv[2] === 'repair') await prepareRepair();
else if (!process.argv[2] || process.argv[2] === 'prepare') await prepare();
else throw new Error('用法：npm run release:mac -- prepare、repair 或 publish');

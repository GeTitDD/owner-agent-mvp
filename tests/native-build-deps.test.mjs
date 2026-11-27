// 跨平台构建必须携带目标平台依赖；不能拿宿主机安装成功代替目标产物正确。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { prepareNativeDependency } from '../scripts/lib/native-build-deps.mjs';
import { montyPlatformSpec, resolveMontyWorkerPath } from '../src/monty-platform.mjs';
import beforePack from '../scripts/prepare-native-deps.mjs';

// 最小 USTAR 仅生成固定的普通文件，解包仍走实际系统 tar，不伪造准备流程。
const archive = (files) => gzipSync(Buffer.concat([...Object.entries(files).flatMap(([name, content]) => {
  const body = Buffer.from(content), header = Buffer.alloc(512);
  header.write(`package/${name}`);
  for (const [offset, length, value] of [[100,8,0o755],[108,8,0],[116,8,0],[124,12,body.length],[136,12,0]])
    header.write(value.toString(8).padStart(length - 1, '0') + '\0', offset);
  header.fill(32, 148, 156); header.write('0', 156); header.write('ustar\0', 257); header.write('00', 263);
  header.write([...header].reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ', 148);
  return [header, body, Buffer.alloc((512 - body.length % 512) % 512)];
}), Buffer.alloc(1024)]));

const setup = (t, { badHash = false, badName = false, missingWorker = false } = {}) => {
  const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-native-build-'));
  t.after(() => fs.rmSync(appDir, { recursive: true, force: true }));
  const spec = { name: '@pydantic/monty-win32-x64-msvc', version: '1.5.0', os: ['win32'], cpu: ['x64'], main: 'monty.win32-x64-msvc.node' };
  const files = { 'package.json': JSON.stringify({ ...spec, ...(badName ? { name: 'wrong-package' } : {}) }), [spec.main]: 'native fixture', ...(!missingWorker ? { 'monty.exe': 'worker fixture' } : {}) };
  const bytes = archive(files), integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
  const lock = { packages: { 'node_modules/@pydantic/monty': { version: spec.version, optionalDependencies: { [spec.name]: spec.version } }, [`node_modules/${spec.name}`]: { ...spec, resolved: 'https://registry.npmjs.org/locked-native.tgz', integrity: badHash ? 'sha512-' + Buffer.alloc(64).toString('base64') : integrity } } };
  fs.writeFileSync(path.join(appDir, 'package-lock.json'), JSON.stringify(lock));
  const scope = path.join(appDir, 'node_modules', '@pydantic'); fs.mkdirSync(scope, { recursive: true });
  const host = path.join(scope, 'monty-darwin-arm64'); fs.mkdirSync(host); fs.writeFileSync(path.join(host, 'monty'), 'preserve host');
  return { appDir, scope, bytes, spec, options: { appDir, platform: 'win32', arch: 'x64', download: async () => bytes } };
};

test('跨平台准备实际校验并解包锁定的 Windows 包，保留宿主依赖', async (t) => {
  const f = setup(t); const result = await prepareNativeDependency(f.options);
  assert.equal(result.packageName, f.spec.name);
  assert.equal(fs.readFileSync(path.join(f.scope, 'monty-win32-x64-msvc', 'monty.exe'), 'utf8'), 'worker fixture');
  assert.equal(fs.readFileSync(path.join(f.scope, 'monty-darwin-arm64', 'monty'), 'utf8'), 'preserve host');
  assert.equal(resolveMontyWorkerPath(f.scope, { platform: 'win32', arch: 'x64' }), path.join(f.scope, 'monty-win32-x64-msvc', 'monty.exe'));
  await prepareNativeDependency({ ...f.options, download: async () => { throw Error('不得重复下载'); } });
});

test('构建钩子从真实 PackContext 层级取得 appDir 与数字架构', async (t) => {
  const f = setup(t); await prepareNativeDependency(f.options);
  await beforePack({ packager: { info: { appDir: f.appDir } }, electronPlatformName: 'win32', arch: 1 });
});

for (const [name, flags, message] of [
  ['摘要损坏', { badHash: true }, /摘要|integrity/u],
  ['包身份错误', { badName: true }, /身份|identity/u],
  ['缺少 worker', { missingWorker: true }, /解包|extract|tar/iu]
]) test(`${name}阻断安装且无半成品`, async (t) => {
  const f = setup(t, flags);
  await assert.rejects(prepareNativeDependency(f.options), message);
  assert.deepEqual(fs.readdirSync(f.scope), ['monty-darwin-arm64']);
});

test('不支持的构建目标不得退回宿主平台或发起下载', async (t) => {
  const f = setup(t); let requested = false;
  await assert.rejects(prepareNativeDependency({ ...f.options, arch: 'arm64', download: async () => { requested = true; return f.bytes; } }), /不支持/u);
  assert.equal(requested, false);
});

test('锁定版本与可选依赖不一致时在下载前阻断', async (t) => {
  const f = setup(t), file = path.join(f.appDir, 'package-lock.json'), lock = JSON.parse(fs.readFileSync(file));
  lock.packages[`node_modules/${f.spec.name}`].version = '9.9.9'; fs.writeFileSync(file, JSON.stringify(lock));
  await assert.rejects(prepareNativeDependency({ ...f.options, download: async () => { throw Error('不应下载'); } }), /版本|version/u);
});

test('并发准备同一锁定目标时只发布完整目录，不覆盖宿主依赖', async (t) => {
  const f = setup(t);
  const results = await Promise.all([prepareNativeDependency(f.options), prepareNativeDependency(f.options)]);
  assert.equal(results.length, 2);
  assert.deepEqual(fs.readdirSync(f.scope).sort(), ['monty-darwin-arm64', 'monty-win32-x64-msvc']);
  assert.equal(fs.readFileSync(path.join(f.scope, 'monty-win32-x64-msvc', f.spec.main), 'utf8'), 'native fixture');
});

test('运行时在同机多架构包并存时精确选择，目标缺失不取另一个 worker', (t) => {
  const f = setup(t); const x64 = path.join(f.scope, 'monty-darwin-x64'); fs.mkdirSync(x64); fs.writeFileSync(path.join(x64, 'monty'), 'x64');
  assert.equal(resolveMontyWorkerPath(f.scope, { platform: 'darwin', arch: 'x64' }), path.join(x64, 'monty'));
  assert.equal(resolveMontyWorkerPath(f.scope, { platform: 'win32', arch: 'x64' }), null);
  assert.equal(resolveMontyWorkerPath(f.scope, { platform: 'darwin', arch: 'arm64' }), path.join(f.scope, 'monty-darwin-arm64', 'monty'));
  assert.equal(montyPlatformSpec('linux', 'arm64').packageName, '@pydantic/monty-linux-arm64-gnu');
});

test('打包运行时优先选择对应架构的 asar 解包文件', (t) => {
  const f = setup(t), virtual = path.join(f.appDir, 'app.asar', 'node_modules', '@pydantic');
  const physical = path.join(f.appDir, 'app.asar.unpacked', 'node_modules', '@pydantic', 'monty-win32-x64-msvc', 'monty.exe');
  fs.mkdirSync(path.dirname(physical), { recursive: true }); fs.writeFileSync(physical, 'worker');
  assert.equal(resolveMontyWorkerPath(virtual, { platform: 'win32', arch: 'x64' }), physical);
});

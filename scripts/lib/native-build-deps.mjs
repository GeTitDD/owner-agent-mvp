// npm 只安装宿主平台可选包；交叉打包前补齐锁定的目标包，不运行下载包的脚本。
import fs from 'node:fs';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { montyPlatformSpec } from '../../src/monty-platform.mjs';

const exec = promisify(execFile);
const downloadArchive = async (url) => {
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.username || target.password) throw Error('原生包下载地址必须是无凭据 HTTPS 地址');
  const response = await fetch(target, { signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw Error(`原生包下载失败：HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 128 * 1024 * 1024) throw Error('原生包大小超过构建上限');
  return bytes;
};

const validate = (directory, spec, version, platform, arch) => {
  for (const name of ['package.json', spec.binding, spec.worker]) {
    if (!fs.lstatSync(path.join(directory, name)).isFile()) throw Error(`目标原生包不是普通文件：${name}`);
  }
  const file = path.join(directory, 'package.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (manifest.name !== spec.packageName || manifest.version !== version
    || manifest.main !== spec.binding || !manifest.os?.includes(platform) || !manifest.cpu?.includes(arch))
    throw Error(`目标原生包身份或版本不符：${spec.packageName}`);
};

export async function prepareNativeDependency({ appDir, platform, arch, download = downloadArchive }) {
  const spec = montyPlatformSpec(platform, arch);
  if (!spec) throw Error(`不支持的 Monty 构建目标：${platform}/${arch}`);
  const lock = JSON.parse(fs.readFileSync(path.join(appDir, 'package-lock.json'), 'utf8'));
  const parent = lock.packages?.['node_modules/@pydantic/monty'];
  const pinned = lock.packages?.[`node_modules/${spec.packageName}`];
  if (!pinned || !parent?.version || pinned.version !== parent.version
    || parent.optionalDependencies?.[spec.packageName] !== pinned.version)
    throw Error(`缺少一致的目标原生包锁定版本：${spec.packageName}`);
  if (!/^sha512-[A-Za-z0-9+/]+={0,2}$/u.test(pinned.integrity ?? '') || !pinned.resolved)
    throw Error(`目标原生包缺少锁定下载地址或完整性摘要：${spec.packageName}`);
  const destination = path.join(appDir, 'node_modules', spec.packageName);
  if (fs.existsSync(destination)) {
    validate(destination, spec, pinned.version, platform, arch);
    return { packageName: spec.packageName, version: pinned.version, downloaded: false };
  }
  const bytes = await download(pinned.resolved);
  const actual = createHash('sha512').update(bytes).digest();
  const expected = Buffer.from(pinned.integrity.slice(7), 'base64');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
    throw Error(`目标原生包完整性摘要不符，未安装：${spec.packageName}`);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const stage = fs.mkdtempSync(path.join(path.dirname(destination), '.owner-native-package-'));
  try {
    const archive = path.join(stage, 'package.tgz'); fs.writeFileSync(archive, bytes);
    // 只解包三份确定文件；不提取附带脚本、符号链接目录或任意项目路径。
    try {
      await exec('tar', ['-xzf', archive, '-C', stage, 'package/package.json', `package/${spec.binding}`, `package/${spec.worker}`], { timeout: 60000 });
    } catch (error) { throw Error(`目标原生包解包失败，请确认 tar 可用：${error.message}`); }
    const extracted = path.join(stage, 'package');
    validate(extracted, spec, pinned.version, platform, arch);
    // 同文件系统原子发布；并发构建若已准备完成，仅核对，不覆盖它。
    try { fs.renameSync(extracted, destination); }
    catch (error) { if (!fs.existsSync(destination)) throw error; }
    validate(destination, spec, pinned.version, platform, arch);
    return { packageName: spec.packageName, version: pinned.version, downloaded: true };
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

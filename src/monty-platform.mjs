// 构建和运行时共用目标映射，避免多平台依赖并存时误用宿主 worker。
import fs from 'node:fs';
import path from 'node:path';

export function montyPlatformSpec(platform, arch) {
  const suffix = {
    'darwin:arm64': 'darwin-arm64', 'darwin:x64': 'darwin-x64',
    'win32:x64': 'win32-x64-msvc',
    'linux:arm64': 'linux-arm64-gnu', 'linux:x64': 'linux-x64-gnu'
  }[`${platform}:${arch}`];
  return suffix ? { packageName: `@pydantic/monty-${suffix}`, directory: `monty-${suffix}`,
    binding: `monty.${suffix}.node`, worker: platform === 'win32' ? 'monty.exe' : 'monty' } : null;
}

export function resolveMontyWorkerPath(scopeDir, { platform = process.platform, arch = process.arch } = {}) {
  const spec = montyPlatformSpec(platform, arch);
  if (!spec) return null;
  const raw = path.join(scopeDir, spec.directory, spec.worker);
  const unpacked = raw.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
  if (unpacked !== raw && fs.existsSync(unpacked)) return unpacked;
  return fs.existsSync(raw) ? raw : null;
}

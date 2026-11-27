// electron-builder 钩子：打包成功前，先确保目标平台的原生运行依赖齐全。
import { createRequire } from 'node:module';
import { prepareNativeDependency } from './lib/native-build-deps.mjs';

export default async function beforePack(context) {
  const { Arch } = createRequire(import.meta.url)('electron-builder');
  const result = await prepareNativeDependency({ appDir: context.packager.info.appDir,
    platform: context.electronPlatformName, arch: Arch[context.arch] });
  console.log(`[native-deps] ${result.packageName}@${result.version} ${result.downloaded ? '已校验并准备' : '已核对'}`);
}

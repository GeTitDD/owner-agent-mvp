// 启动前只读核对组件，避免把漫长且不可见的下载塞进首次打开应用的动作。
import path from 'node:path';
import {spawn} from 'node:child_process';
import {installedRuntime,setupEnvironment} from './lib/setup-runtime.mjs';
try{
  const root=path.resolve(import.meta.dirname,'..');setupEnvironment();const runtime=installedRuntime(root);
  if(!runtime)throw Error('桌面运行组件尚未就绪。先执行 npm run setup；下载受限时使用 npm run setup -- --source=mirror。');
  const child=spawn(runtime.binary,[path.join(root,'desktop/main.cjs'),...process.argv.slice(2)],{stdio:'inherit',env:process.env});
  child.once('error',()=>{console.error('桌面组件未能启动，请运行 npm run setup 重新检查。');process.exitCode=1;});
  child.once('exit',code=>{process.exitCode=code??1;});
}catch(error){console.error(error.message);process.exitCode=1;}

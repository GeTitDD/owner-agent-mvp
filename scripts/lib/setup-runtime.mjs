// 安装只操作当前源码目录及 node_modules；标记绑定锁文件与平台，网络失败可从组件阶段继续。
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {montyPlatformSpec} from '../../src/monty-platform.mjs';

export const runtimePath=platform=>platform==='darwin'?'Electron.app/Contents/MacOS/Electron':platform==='win32'?'electron.exe':'electron';
export function installedRuntime(root,{platform=process.platform}={}) {
  const dir=path.join(root,'node_modules/electron');
  try{
    const pkg=JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8'));
    const executable=runtimePath(platform);
    if(fs.readFileSync(path.join(dir,'dist/version'),'utf8').trim().replace(/^v/u,'')!==pkg.version)return null;
    if(fs.readFileSync(path.join(dir,'path.txt'),'utf8').trim()!==executable)return null;
    const binary=path.join(dir,'dist',executable);if(!fs.statSync(binary).isFile())return null;
    return{binary,version:pkg.version};
  }catch{return null;}
}
export function setupEnvironment({nodeVersion=process.versions.node,platform=process.platform,arch=process.arch}={}){
  const [major,minor]=nodeVersion.split('.').map(Number);
  if(!Number.isInteger(major)||major<22||(major===22&&minor<13))throw Error('需要 Node.js 22.13 或更新版本，请先升级 Node.js。');
  if(!montyPlatformSpec(platform,arch))throw Error(`暂不支持 ${platform}/${arch} 的原生运行组件。`);
  return{nodeVersion,platform,arch};
}
export function setupOptions(args=[]){
  const options={source:'official',retries:1,check:false};
  for(const arg of args){
    if(arg==='--check')options.check=true;
    else if(arg==='--help'||arg==='-h')options.help=true;
    else if(arg.startsWith('--source='))options.source=arg.slice(9);
    else if(/^--retries=[0-2]$/u.test(arg))options.retries=Number(arg.slice(10));
    else throw Error(`不认识的参数：${arg}。使用 npm run setup -- --help 查看用法。`);
  }
  if(!['official','mirror'].includes(options.source))throw Error('下载来源只能是 official 或 mirror。');
  return options;
}
const safeOutput=value=>String(value).replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/giu,'$1[凭据已隐藏]@').replace(/\b(?:sk-[\w-]{16,}|gh[pousr]_[\w]{20,})\b/gu,'[凭据已隐藏]');
export function runSetupProcess(command,args,{cwd,env=process.env,signal,onOutput=()=>{},timeoutMs=600000}={}){
  return new Promise((resolve,reject)=>{
    const child=spawn(command,args,{cwd,env,stdio:['ignore','pipe','pipe'],windowsHide:true,signal});
    let last='';let timedOut=false;
    const output=chunk=>{const text=safeOutput(chunk);last=(last+text).slice(-2000);onOutput(text);};
    child.stdout.on('data',output);child.stderr.on('data',output);
    const timer=setTimeout(()=>{timedOut=true;child.kill();},timeoutMs);
    child.once('error',error=>{clearTimeout(timer);reject(error);});
    child.once('close',code=>{clearTimeout(timer);if(code===0)resolve();else reject(Error(signal?.aborted?'已取消安装，可重新执行以继续。':timedOut?'本阶段超时，检查网络后可重试。':`命令退出 ${code??'未知'}${last?'：'+last.trim():''}`));});
  });
}
// 标记只证明曾经安装过；恢复被删除的直接依赖和当前平台的原生文件。
function dependenciesReady(root,pkg,lock,environment){
  const names=Object.keys({...pkg.dependencies,...pkg.devDependencies});
  const native=montyPlatformSpec(environment.platform,environment.arch);
  if(names.includes('@pydantic/monty'))names.push(native.packageName);
  try{
    for(const name of names){
      const dir=path.join(root,'node_modules',name);
      if(JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8')).version!==lock.packages?.['node_modules/'+name]?.version)return false;
      if(name===native.packageName)for(const file of [native.binding,native.worker])if(!fs.statSync(path.join(dir,file)).isFile())return false;
    }
    return true;
  }catch{return false;}
}
export async function setupRuntime({root,options=setupOptions(),environment=setupEnvironment(),env=process.env,signal,print=console.log,run=runSetupProcess}={}){
  if(options.help){print('npm run setup [-- --source=official|mirror --retries=0|1|2 --check]\n默认官方来源；mirror 使用 npmmirror，可选第三方镜像，仍校验包自带摘要。');return{help:true};}
  print(`[1/4] 环境：Node ${environment.nodeVersion} · ${environment.platform}/${environment.arch}`);
  await run('git',['--version'],{cwd:root,env,signal,onOutput:text=>print(text.trim())});
  const lock=fs.readFileSync(path.join(root,'package-lock.json'));
  const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
  const key=createHash('sha256').update(lock).update(JSON.stringify([environment.platform,environment.arch,environment.nodeVersion.split('.')[0],pkg.dependencies,pkg.devDependencies,pkg.overrides])).digest('hex');
  const markerFile=path.join(root,'node_modules/.owner-setup.json');let marker={};
  try{marker=JSON.parse(fs.readFileSync(markerFile,'utf8'));}catch{/* 首次运行没有标记。 */}
  const dependenciesOk=dependenciesReady(root,pkg,JSON.parse(lock),environment);
  let runtime=installedRuntime(root,environment);
  if(options.check){const ready=marker.key===key&&dependenciesOk&&runtime!==null;print(ready?'检查通过：可执行 npm start。':'尚未完成安装，请执行 npm run setup。');return{ready,runtime};}
  const npmCli=env.npm_execpath;
  if(!npmCli)throw Error('请通过 npm run setup 执行安装，以便使用当前 Node 配套的 npm。');
  const save=()=>{fs.mkdirSync(path.dirname(markerFile),{recursive:true});fs.writeFileSync(markerFile,JSON.stringify({key,source:options.source})+'\n');};
  if(marker.key!==key||!dependenciesOk){
    print('[2/4] 安装锁定依赖；下载信息会继续显示，请勿同时启动应用。');
    await run(process.execPath,[npmCli,'ci','--no-fund','--no-audit'],{cwd:root,env:{...env,ELECTRON_SKIP_BINARY_DOWNLOAD:'1'},signal,onOutput:text=>print(text.trimEnd())});
    if(!dependenciesReady(root,pkg,JSON.parse(lock),environment))throw Error('依赖或本平台原生组件不完整，请核对 npm 配置未禁用可选依赖后重试。');
    save();runtime=installedRuntime(root,environment);
  }else print('[2/4] 依赖已核对，继续未完成的阶段。');
  if(!runtime){
    const downloadEnv={...env,OWNER_SETUP_SOURCE:options.source};
    for(const name of Object.keys(downloadEnv))if(/^ELECTRON_(?:MIRROR|CUSTOM_|INSTALL_|OVERRIDE_|USE_REMOTE|GET_NO_PROGRESS)/u.test(name)||/^npm_config_electron_(?:mirror|custom_|use_remote)/iu.test(name))delete downloadEnv[name];
    print(`[3/4] 下载运行组件：${options.source==='official'?'GitHub 官方':'npmmirror（第三方镜像）'}，保留完整性校验。`);
    let last;
    for(let attempt=0;attempt<=options.retries;attempt++){
      if(signal?.aborted)throw Error('已取消安装，可重新执行以继续。');
      try{await run(process.execPath,[path.join(root,'scripts/install-electron.mjs')],{cwd:root,env:downloadEnv,signal,onOutput:text=>print(text.trimEnd())});last=null;break;}
      catch(error){last=error;if(signal?.aborted)throw error;if(attempt<options.retries)print(`下载未完成，正在重试 ${attempt+1}/${options.retries}…`);}
    }
    if(last)throw Error(`运行组件未就绪，已保留依赖安装进度。\n${last.message}\n可重试 npm run setup${options.source==='official'?'，或明确选择镜像：npm run setup -- --source=mirror':''}`);
    runtime=installedRuntime(root,environment);if(!runtime)throw Error('运行组件校验失败，请重新执行 npm run setup。');
  }else print('[3/4] 运行组件已就绪，不重复下载。');
  print('[4/4] 验证桌面运行组件…');
  await run(runtime.binary,['-p','process.versions.electron'],{cwd:root,env:{...env,ELECTRON_RUN_AS_NODE:'1'},signal,onOutput:text=>print(text.trim()),timeoutMs:15000});
  save();print('安装完成。执行 npm start 打开应用；首次在齿轮中连接模型。');return{ready:true,runtime};
}

// 只从明确选择的来源下载；摘要来自锁定的 Electron 包，进度和超时由当前安装流程控制。
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {runtimePath} from './lib/setup-runtime.mjs';
const root=path.resolve(import.meta.dirname,'..'),electronDir=path.join(root,'node_modules/electron');
const require=createRequire(path.join(electronDir,'package.json'));
const {version}=require('./package.json');
const {downloadArtifact}=require('@electron/get');
const {extract}=require('@electron-internal/extract-zip');
const controller=new AbortController(),cancel=()=>controller.abort();
process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
let stage,backup,swapped=false;let lastAt=0;
const destination=path.join(electronDir,'dist'),pathFile=path.join(electronDir,'path.txt');
const previousPath=fs.existsSync(pathFile)?fs.readFileSync(pathFile):null;
try{
  const timer=setTimeout(cancel,540000);
  let zip;
  try{zip=await downloadArtifact({version,platform:process.platform,arch:process.arch,artifactName:'electron',checksums:require('./checksums.json'),cacheRoot:process.env.electron_config_cache,
    mirrorOptions:{resolveAssetURL:()=>`${process.env.OWNER_SETUP_SOURCE==='mirror'?'https://npmmirror.com/mirrors/electron/'+version:'https://github.com/electron/electron/releases/download/v'+version}/electron-v${version}-${process.platform}-${process.arch}.zip`},
    downloadOptions:{quiet:true,signal:controller.signal,getProgressCallback:({transferred,total,percent})=>{if(Date.now()-lastAt<1000&&percent<1)return;lastAt=Date.now();console.log(`下载 ${total?Math.round(percent*100)+'%':'进行中'} · ${(transferred/1048576).toFixed(1)}${total?'/'+(total/1048576).toFixed(1):''} MiB`);}}});}
  finally{clearTimeout(timer);}
  if(controller.signal.aborted)throw Error('下载已取消');
  console.log('摘要校验通过，正在解包…');stage=fs.mkdtempSync(path.join(electronDir,'.owner-runtime-'));
  await extract(zip,{dir:stage});
  if(controller.signal.aborted)throw Error('解包已取消');
  if(fs.readFileSync(path.join(stage,'version'),'utf8').trim().replace(/^v/u,'')!==version||!fs.statSync(path.join(stage,runtimePath(process.platform))).isFile())throw Error('组件版本或可执行文件无效');
  if(fs.existsSync(destination)){backup=path.join(electronDir,`.owner-old-runtime-${Date.now()}`);fs.renameSync(destination,backup);}
  fs.renameSync(stage,destination);stage=null;swapped=true;
  fs.writeFileSync(path.join(electronDir,'path.txt'),runtimePath(process.platform));
  if(backup){const old=backup;backup=null;try{fs.rmSync(old,{recursive:true,force:true});}catch{console.log('旧运行组件暂未清理，可稍后删除 node_modules/electron/.owner-old-runtime-*。');}}
  console.log('运行组件安装完成。');
}catch(error){
  if(swapped)fs.rmSync(destination,{recursive:true,force:true});
  if(backup)fs.renameSync(backup,destination);
  if(swapped){if(previousPath)fs.writeFileSync(pathFile,previousPath);else fs.rmSync(pathFile,{force:true});}
  console.error(`组件下载或安装失败：${controller.signal.aborted?'已取消或超时':error.message}`);process.exitCode=1;
}finally{
  if(stage)fs.rmSync(stage,{recursive:true,force:true});
  process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);
}

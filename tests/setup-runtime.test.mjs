// 安装进度与阶段恢复使用隔离文件系统，子进程在测试中替代，避免下载或删除真实依赖。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setupEnvironment,setupOptions,setupRuntime,installedRuntime,runtimePath} from '../scripts/lib/setup-runtime.mjs';
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'setup-runtime-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({dependencies:{},devDependencies:{}}));fs.writeFileSync(path.join(root,'package-lock.json'),'{}');
 const calls=[],output=[];let fail=false;
 const install=()=>{const dir=path.join(root,'node_modules/electron');fs.mkdirSync(path.join(dir,'dist',path.dirname(runtimePath(process.platform))),{recursive:true});fs.writeFileSync(path.join(dir,'package.json'),'{"version":"45.2.3"}');fs.writeFileSync(path.join(dir,'dist/version'),'45.2.3');fs.writeFileSync(path.join(dir,'path.txt'),runtimePath(process.platform));fs.writeFileSync(path.join(dir,'dist',runtimePath(process.platform)),'fixture');};
 const run=async(command,args,options)=>{calls.push({command,args,env:options.env});if(args.includes('ci')){const packages=JSON.parse(fs.readFileSync(path.join(root,'package-lock.json'),'utf8')).packages||{};for(const [name,pkg] of Object.entries(packages)){const dir=path.join(root,name);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify(pkg));}}if(args[0]?.endsWith('install-electron.mjs')){if(fail)throw Error('网络中断');install();}};
 const setup=(options=setupOptions())=>setupRuntime({root,options,run,print:text=>output.push(text),env:{npm_execpath:'/isolated/npm-cli.js'}});
 return{root,calls,output,setup,install,fail:value=>{fail=value;}};
}
test('环境检查覆盖旧 Node、不支持的平台和参数错误',()=>{
 assert.throws(()=>setupEnvironment({nodeVersion:'22.12.0'}),/22.13/u);assert.throws(()=>setupEnvironment({nodeVersion:'20.9.0'}));
 assert.throws(()=>setupEnvironment({nodeVersion:'22.13.0',platform:'win32',arch:'arm64'}),/不支持/u);
 assert.equal(setupOptions(['--source=mirror','--retries=2']).source,'mirror');assert.throws(()=>setupOptions(['--source=http://elsewhere']));
});
test('从零先安装锁定依赖，再下载和验证；重复执行不重装',async t=>{
 const f=fixture(t);assert.equal((await f.setup()).ready,true);assert.ok(installedRuntime(f.root));
 assert.equal(f.calls.filter(c=>c.args.includes('ci')).length,1);assert.equal(f.calls.filter(c=>c.args[0]?.endsWith('install-electron.mjs')).length,1);
 await f.setup();assert.equal(f.calls.filter(c=>c.args.includes('ci')).length,1);assert.equal(f.calls.filter(c=>c.args[0]?.endsWith('install-electron.mjs')).length,1);
});
test('下载失败保留依赖标记，显式切换镜像后从组件阶段继续',async t=>{
 const f=fixture(t);f.fail(true);await assert.rejects(()=>f.setup(setupOptions(['--retries=0'])),/保留依赖安装进度/u);
 assert.ok(fs.existsSync(path.join(f.root,'node_modules/.owner-setup.json')));f.fail(false);await f.setup(setupOptions(['--source=mirror']));
 assert.equal(f.calls.filter(c=>c.args.includes('ci')).length,1);assert.equal(f.calls.at(-2).env.OWNER_SETUP_SOURCE,'mirror');
});
test('锁文件改变需要重新安装，check 模式只读且不发下载请求',async t=>{
 const f=fixture(t);assert.equal((await f.setup(setupOptions(['--check']))).ready,false);assert.equal(f.calls.length,1);
 await f.setup();fs.writeFileSync(path.join(f.root,'package-lock.json'),'{"version":2}');await f.setup();assert.equal(f.calls.filter(c=>c.args.includes('ci')).length,2);
});
test('组件版本损坏不会被当成已完成，需要重新校验恢复',async t=>{
 const f=fixture(t);await f.setup();fs.writeFileSync(path.join(f.root,'node_modules/electron/dist/version'),'1.0.0');assert.equal(installedRuntime(f.root),null);
 await f.setup();assert.equal(f.calls.filter(c=>c.args[0]?.endsWith('install-electron.mjs')).length,2);
});
test('依赖被删除后 check 拒绝就绪，setup 重新安装依赖',async t=>{
 const f=fixture(t),pkg=path.join(f.root,'package.json'),lock=path.join(f.root,'package-lock.json');
 fs.writeFileSync(pkg,JSON.stringify({dependencies:{ignore:'7.0.8'}}));fs.writeFileSync(lock,JSON.stringify({packages:{'node_modules/ignore':{version:'7.0.8'}}}));
 await f.setup();const dir=path.join(f.root,'node_modules/ignore');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'package.json'),'{"version":"7.0.8"}');
 assert.equal((await f.setup(setupOptions(['--check']))).ready,true);
 fs.rmSync(dir,{recursive:true});assert.equal((await f.setup(setupOptions(['--check']))).ready,false);
 await f.setup();assert.equal(f.calls.filter(c=>c.args.includes('ci')).length,2);
});

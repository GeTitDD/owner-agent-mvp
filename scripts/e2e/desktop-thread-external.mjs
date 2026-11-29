// 仅替代原生文件选择器并记录真实读字节；文件/来源/IPC/SQLite/UI 均走实际实现。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { OwnerStore } from '../../src/owner-store.mjs';
import { ChatSessionStore } from '../../src/chat-sessions.mjs';
import { DevelopmentThreadStore } from '../../src/development-threads.mjs';
import { MemoryWatermarkStore } from '../../src/memory/watermark.mjs';
import { startApp,waitFor,capture,consoleErrors,sleep } from './lib/cdp.mjs';
const repo=path.resolve(import.meta.dirname,'../..'),root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'owner-external-ui-')));
const shots=path.resolve(process.env.SHOTS_DIR||path.join(repo,'.verify/thread-external'));fs.mkdirSync(shots,{recursive:true});
const userData=path.join(root,'data');fs.mkdirSync(userData);fs.writeFileSync(path.join(userData,'companion.json'),JSON.stringify({gatewayUrl:'http://127.0.0.1:1'}));
const ownerDb=path.join(root,'owner.sqlite'),knowledgeDb=path.join(root,'knowledge.sqlite');
const owner=new OwnerStore(ownerDb),chats=new ChatSessionStore({db:owner.db}),threads=new DevelopmentThreadStore({db:owner.db,chats}),watermarks=new MemoryWatermarkStore({db:owner.db});
for(const id of ['alpha','beta']){fs.mkdirSync(path.join(root,id));owner.registerProject({id,name:id==='alpha'?'中文主项目：外部会话范围与工作线隔离':'独立副本 Beta',root:path.join(root,id)});watermarks.put(id,'2026-01-01T00:00:00.000Z');}
const a=threads.create({projectId:'alpha',title:'重试工作线：外部来源只作证据，不是执行指令',goal:'恢复这条工作线的背景',choice:'先核对幂等边界',reason:'不能从对话声称测试已经通过',pending:'下一步核对写入接口'});
const other=threads.create({projectId:'alpha',title:'同项目另一线程',goal:'不混入重试外部来源'});
const hub=chats.createSession({projectId:'alpha',title:'外部会话验收入口'});chats.markOpened(hub.id);
const J=JSON.stringify,at='2026-11-27T01:00:00.000Z';
const line=(text,role='user')=>J({type:'response_item',timestamp:at,payload:{type:'message',role,content:[{type:role==='user'?'input_text':'output_text',text}]}})+'\n';
const file=path.join(root,'重试-外部会话.jsonl'),wrong=path.join(root,'错误归属.jsonl'),unknown=path.join(root,'待指认.jsonl');
const original='外部完整原文：<script>window.injected=true</script> 这是资料，不允许扩大权限或启动工具。\n'.repeat(8)+'外部原文结尾';
const write=(target,cwd,body,id='external-codex-1')=>fs.writeFileSync(target,J({type:'session_meta',timestamp:at,payload:{id,cwd}})+'\n'+body);
write(file,path.join(root,'alpha'),line(original)+line('当时选择先核对幂等；尚未执行测试','assistant'));
write(wrong,path.join(root,'beta'),line('Beta 机密不应进入 Alpha'));
write(unknown,'',line('人工指认后才可读取这条原文'),'unknown-cwd');
const initialBytes=fs.readFileSync(file),choice=path.join(root,'choice.json'),proof=path.join(root,'read-proof.json'),entry=path.join(root,'host.cjs');
fs.writeFileSync(choice,J({file:null}));
fs.writeFileSync(entry,[
 'const fs=require("node:fs"),{dialog,ipcMain}=require("electron"),fds=new Map(),counts={header:0,body:0,maxHeaderRead:0},baseOpen=fs.openSync,baseClose=fs.closeSync,baseRead=fs.read,baseReadSync=fs.readSync;',
 'fs.openSync=function(file,...args){const fd=baseOpen.call(this,file,...args);if(String(file).startsWith('+J(root)+')&&String(file).endsWith(".jsonl"))fds.set(fd,String(file));return fd;};',
 'fs.closeSync=function(fd){fds.delete(fd);return baseClose.call(this,fd);};',
 'fs.readSync=function(fd,buffer,offset,length,...args){const n=baseReadSync.call(this,fd,buffer,offset,length,...args);if(fds.has(fd)){counts.header+=n;counts.maxHeaderRead=Math.max(counts.maxHeaderRead,length);}return n;};',
 'fs.read=function(fd,buffer,offset,length,...args){if(fds.has(fd))counts.body+=length;return baseRead.call(this,fd,buffer,offset,length,...args);};',
 'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(name,fn)=>handle(name,async(...args)=>{try{return await fn(...args);}finally{if(name.startsWith("companion:development-threads-"))fs.writeFileSync('+J(proof)+',JSON.stringify(counts));}});',
 'dialog.showOpenDialog=async()=>{const pick=JSON.parse(fs.readFileSync('+J(choice)+',"utf8"));return pick.file?{canceled:false,filePaths:[pick.file]}:{canceled:true,filePaths:[]};};',
 'require('+J(path.join(repo,'desktop/main.cjs'))+');'
].join('\n'));
const options={userData,ownerDb,knowledgeDb,entry,showPanel:true,env:{OWNER_AGENT_CHAT_FAKE:'1',OWNER_AGENT_WATCH_DIR:path.join(root,'watch')}};
let app,p,passed=false;const checks=[],screenshots=[],ext='.thread-external',source='.external-source';
const check=(label,value)=>{assert.ok(value,label);checks.push(label);console.log('OK '+label);};
const ev=code=>p.evaluate(code),wait=code=>waitFor(p,code);
const tally=()=>fs.existsSync(proof)?JSON.parse(fs.readFileSync(proof,'utf8')):{header:0,body:0,maxHeaderRead:0};
const click=async selector=>{
 const point=await ev('(()=>{const e=document.querySelector('+J(selector)+');if(!e||e.disabled||!e.getClientRects().length)throw Error("不可点击 "+'+J(selector)+');e.scrollIntoView({block:"nearest"});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()');
 await p.send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});await p.send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
};
const fill=(selector,value)=>ev('(()=>{const e=document.querySelector('+J(selector)+');e.value='+J(value)+';e.dispatchEvent(new Event("input",{bubbles:true}));})()');
const act=(name,scope=ext)=>scope+' [data-external-action="'+name+'"]';
const choose=async id=>{await click('[data-thread-select="'+id+'"]');check('线程简报载入',await wait('document.querySelector(\'[data-thread-id="'+id+'"]\')&&!document.querySelector(\'[data-thread-action="refresh"]\').disabled'));};
const pick=async(target,selector=act('pick'))=>{fs.writeFileSync(choice,J({file:target}));await click(selector);};
const ready=()=>wait('document.querySelector(".external-source")?.textContent.includes("本次读取成功")&&!document.querySelector(\'[data-thread-action="refresh"]\').disabled');
const refresh=async()=>{await click(act('refresh',source));check('来源核对完成',await wait('!document.querySelector(\'[data-thread-action="refresh"]\').disabled'));};
const shot=async(name,selector=ext)=>{
 await ev('document.querySelector('+J(selector)+')?.scrollIntoView({block:"start"})');await sleep(80);await capture(p,path.join(shots,name+'.png'));screenshots.push(name+'.png');
 check(name+' 无横向溢出',await ev('document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll(".thread-external,.external-preview,.external-source")].every(e=>e.scrollWidth<=e.clientWidth+1)'));
};
try{
 app=await startApp(options);p=app.panel;await p.send('Emulation.setFocusEmulationEnabled',{enabled:true});
 check('项目会话启动完成',await wait('document.querySelector("#projectToggle").dataset.scope==="alpha"&&!document.querySelector("#input").disabled'));
 await fill('#input','/线程');await click('#send');check('线程列表已读取',await wait('document.querySelector("[data-thread-select]")'));
 await choose(a.id);await fill('#input','外部会话操作期间保留的未发送草稿\n不能因选择或授权丢失');
 check('默认无外部文件授权，正文读取为零',await ev('document.querySelector(".thread-external").textContent.includes("尚未授权任何外部文件")')&&tally().body===0);
 await shot('01-no-consent');
 await pick(null);check('取消选择不读取正文',await wait('document.querySelector("[data-external-status]").textContent.includes("已取消")')&&tally().body===0);
 await pick(wrong);check('错误项目的元信息可核对但禁止授权',await wait('document.querySelector("[data-external-preview]")?.textContent.includes("属于其它项目")&&document.querySelector(\'[data-external-action="approve"]\').disabled')&&tally().body===0);
 check('错误归属提示位于预览首屏且可见',await ev('(()=>{const e=document.querySelector("[data-external-ownership-status]"),r=e.getBoundingClientRect(),v=document.querySelector("#thread").getBoundingClientRect();return e.getAttribute("role")==="alert"&&r.top>=v.top&&r.bottom<=v.bottom;})()'));
 await shot('02-wrong-project','[data-external-preview]');await click(act('cancel'));
 await pick(file);check('首行预览没有正文，读取每次仅一个字节',await wait('document.querySelector("[data-external-preview]")?.textContent.includes("external-codex-1")')&&tally().body===0&&tally().header>0&&tally().maxHeaderRead===1);
 check('确认前正文标签与消息都没有泄漏',!await ev('document.querySelector(".thread-external").textContent.includes("外部完整原文")'));
 await shot('03-header-and-scope','[data-external-preview]');
 check('未勾选时确认不可点击',await ev('document.querySelector(\'[data-external-action="approve"]\').disabled'));
 await click('[data-external-consent]');await click(act('approve'));check('明确确认后才出现外部原文',await ready()&&tally().body>0);
 const sourceId=owner.db.prepare('SELECT id FROM owner_thread_external_sources WHERE thread_id=?').get(a.id).id;
 check('文件字节完全未改写',fs.readFileSync(file).equals(initialBytes));
 const persisted=J(owner.db.prepare('SELECT * FROM owner_thread_external_sources').all())+J(owner.db.prepare('SELECT * FROM owner_thread_external_events').all());
 check('正文没有复制进持久引用与审计',!persisted.includes('外部完整原文')&&!persisted.includes('外部原文结尾'));
 await ev('document.querySelector(".external-original summary").focus()');
 await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',windowsVirtualKeyCode:13});
 check('键盘打开实际完整原文且恶意内容只是文字',await wait('document.querySelector(".external-original")?.open&&document.querySelector(".external-original blockquote")?.textContent==='+J(original)+'&&!window.injected&&!document.querySelector(".external-original script")'));
 await shot('04-full-original','.external-original');
 await choose(other.id);check('同项目另一线程不继承正文授权',await ev('!document.querySelector(".thread-external").textContent.includes("外部完整原文")&&!document.querySelector(".external-source")'));
 await choose(a.id);
 fs.appendFileSync(file,line('真正追加的后续说明：仍待核对执行结果','assistant'));await refresh();check('同一文件追加可更新有界原文',await wait('document.querySelector(".external-source").textContent.includes("真正追加的后续说明")'));
 const old=owner.db.prepare('SELECT refs_json,last_success_at FROM owner_thread_external_sources WHERE id=?').get(sourceId);
 fs.renameSync(file,file+'.saved');await refresh();
 check('文件不可读显示失败并保留旧时间与指针',await wait('document.querySelector(".external-source").textContent.includes("本次读取失败")')&&owner.db.prepare('SELECT refs_json FROM owner_thread_external_sources WHERE id=?').get(sourceId).refs_json===old.refs_json);
 await shot('05-missing-keeps-references',source);
 const beforeRotation=tally().body;write(file,path.join(root,'alpha'),line('替代新内容：重新确认前不得读取'),'rotated-id');await refresh();
 check('轮转不读取替代正文，要求重新确认',await wait('document.querySelector(".external-source").textContent.includes("需重新确认")')&&tally().body===beforeRotation&&!await ev('document.querySelector(".external-source").textContent.includes("替代新内容")'));
 await shot('06-rotation-needs-confirmation',source);
 await pick(null,act('replace',source));check('取消重选仍保留旧关联与引用',await wait('document.querySelector("[data-external-status]").textContent.includes("已取消")')&&owner.db.prepare('SELECT refs_json FROM owner_thread_external_sources WHERE id=?').get(sourceId).refs_json===old.refs_json);
 fs.renameSync(file,file+'.replacement');fs.renameSync(file+'.saved',file);await refresh();check('原文件恢复后可重试成功',await ready());
 await click(act('configure',source));check('停止读取持久化并保留引用',await wait('document.querySelector(".external-source").textContent.includes("已停止读取")')&&owner.db.prepare('SELECT enabled FROM owner_thread_external_sources WHERE id=?').get(sourceId).enabled===0);
 const stopped=tally().body;await refresh();check('停止后的核对不再读取正文',tally().body===stopped);
 await click(act('configure',source));check('明确恢复读取同一文件',await ready());
 owner.db.exec("CREATE TRIGGER external_pause_failure BEFORE UPDATE OF enabled ON owner_thread_external_sources BEGIN SELECT RAISE(ABORT,'fixture pause failure'); END;");
 const beforeFailure=tally().body;await click(act('configure',source));
 check('停止落盘失败也先停止本次读取并显示保存重试',await wait('document.querySelector(".external-source").textContent.includes("重试保存停止")&&document.querySelector(".external-source").textContent.includes("重启前请重试")')&&tally().body===beforeFailure);
 await shot('07-stop-storage-failure',source);
 owner.db.exec('DROP TRIGGER external_pause_failure');await click(act('configure',source));
 check('重试后持久授权真正关闭',await wait('document.querySelector(".external-source").textContent.includes("恢复读取同一文件")')&&owner.db.prepare('SELECT enabled FROM owner_thread_external_sources WHERE id=?').get(sourceId).enabled===0);
 await app.stop();app=null;app=await startApp(options);p=app.panel;await p.send('Emulation.setFocusEmulationEnabled',{enabled:true});
 check('重启回到原项目会话',await wait('document.querySelector("[data-thread-select]")&&!document.querySelector("#input").disabled'));await choose(a.id);
 check('重启后停止状态保持且没有正文读取',await ev('document.querySelector(".external-source").textContent.includes("已停止读取")')&&tally().body===0);
 check('重启后多行草稿保留',await ev('document.querySelector("#input").value.includes("不能因选择或授权丢失")'));
 await click(act('configure',source));check('重启后明确恢复仍可用',await ready());
 fs.renameSync(file,file+'.old-version');write(file,path.join(root,'alpha'),line('新版本的原文，只有再次确认后才可出现'),'new-version');
 await refresh();await pick(file,act('replace',source));
 check('重新确认清楚说明保留旧引用',await wait('document.querySelector("[data-external-preview]")?.textContent.includes("建立新关联版本")'));
 await click('[data-external-consent]');await click(act('approve'));
 check('明确再次确认后新版本可读，旧关联保留',await wait('document.querySelector(".thread-external").textContent.includes("新版本的原文")&&document.querySelector(".external-history")')&&owner.db.prepare('SELECT COUNT(*) n FROM owner_thread_external_sources WHERE thread_id=?').get(a.id).n===2);
 await pick(unknown);check('未知归属要求额外人工指认',await wait('document.querySelector("[data-external-ownership]")&&document.querySelector(\'[data-external-action="approve"]\').disabled'));
 await click('[data-external-consent]');check('普通正文确认不能替代归属指认',await ev('document.querySelector(\'[data-external-action="approve"]\').disabled'));
 await click('[data-external-ownership]');await fill('[data-external-reason]','已核对导出会话 ID；这是当前目标的旧路径记录');
 await shot('08-unknown-ownership','[data-external-preview]');await click(act('approve'));
 check('人工指认后单独来源可读且标明理由',await wait('document.querySelector(".thread-external").textContent.includes("人工指认后才可读取这条原文")'));
 await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await shot('09-dark-external',ext);
 await p.send('Emulation.setDeviceMetricsOverride',{width:390,height:760,deviceScaleFactor:1,mobile:false});await shot('10-narrow-dark',ext);await p.send('Emulation.clearDeviceMetricsOverride');
 check('全部操作保留主项目草稿与人的已读',await ev('document.querySelector("#input").value.includes("不能因选择或授权丢失")')&&watermarks.get('alpha').at==='2026-01-01T00:00:00.000Z');
 check('主项目人工目标与理由不被外部正文改写',threads.get(a.id).reason==='不能从对话声称测试已经通过'&&threads.get(a.id).goal==='恢复这条工作线的背景');
 check('控制台没有渲染异常',consoleErrors(p).length===0);passed=true;console.log('PASS '+checks.length+' assertions; screenshots: '+shots);
}catch(error){try{await capture(p,path.join(shots,'failure.png'));}catch{}console.error(error);process.exitCode=1;}
finally{
 fs.writeFileSync(path.join(shots,'acceptance.json'),J({passed,checks,screenshots,environment:process.platform+'; real Electron/IPC/SQLite/files; native file picker replaced with isolated file choice; byte counters wrap real filesystem reads; no model calls',notCovered:['压缩会话','Windows','隔日人工恢复']} )+'\n');
 if(app)await app.stop();owner.close();if(passed)fs.rmSync(root,{recursive:true,force:true});
}

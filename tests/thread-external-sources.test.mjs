// 全部使用隔离文件与真实 SQLite；读取计数来自真实读路径，没有个人会话目录或模型。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OwnerStore } from '../src/owner-store.mjs';
import { ChatSessionStore } from '../src/chat-sessions.mjs';
import { DevelopmentThreadStore } from '../src/development-threads.mjs';
import { ThreadExternalSources } from '../src/thread-external-sources.mjs';
const at='2026-11-27T01:00:00.000Z';
const line=(text,role='user',extra={})=>JSON.stringify({type:'response_item',timestamp:at,payload:{type:'message',role,content:[{type:role==='user'?'input_text':'output_text',text}],...extra}})+'\n';
function fixture(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'owner-external-test-'));
 for(const id of ['a','b','a/nested'])fs.mkdirSync(path.join(root,id),{recursive:true});
 const owner=new OwnerStore(':memory:');
 for(const id of ['a','b'])owner.registerProject({id,name:id,root:path.join(root,id)});
 const chats=new ChatSessionStore({db:owner.db}),threads=new DevelopmentThreadStore({db:owner.db,chats});
 const a=threads.create({projectId:'a',title:'重试',goal:'恢复重试背景'}),b=threads.create({projectId:'b',title:'搜索',goal:'独立目标'});
 let clock=at;const counts={header:0,body:0};const service=new ThreadExternalSources({db:owner.db,threads,now:()=>clock,onRead:({kind,bytes})=>{counts[kind]+=bytes;}});
 const file=path.join(root,'chosen.jsonl');
 const write=(cwd=path.join(root,'a'),body=line('中文原文：选择指数退避','user')+line('理由：降低并发压力','assistant'),id='session-1')=>fs.writeFileSync(file,JSON.stringify({type:'session_meta',timestamp:at,payload:{id,cwd}})+'\n'+body);
 write();
 const prepare=()=>service.prepare({id:a.id,file});
 const approve=(p=prepare(),extra={})=>service.approve({id:a.id,token:p.token,expectedRevision:p.revision,consent:true,...extra});
 return{root,owner,chats,threads,a,b,service,file,write,prepare,approve,counts,setClock:value=>{clock=value;},close:()=>{owner.close();fs.rmSync(root,{recursive:true,force:true});}};
}
test('选择只读取首行元信息，取消和未授权刷新零正文读取',async()=>{
 const f=fixture();try{
  const before=fs.readFileSync(f.file),p=f.prepare();
  assert.equal(p.ownership,'matched');assert.equal(f.counts.body,0);
  assert.equal(f.counts.header,before.indexOf(10)+1);
  assert.deepEqual(await f.service.refresh(f.a.id),[]);
  f.service.cancel({id:f.a.id,token:p.token});
  assert.throws(()=>f.approve(p),/已失效/);
  assert.equal(f.counts.body,0);assert.deepEqual(fs.readFileSync(f.file),before);
 }finally{f.close();}
});
test('明确正文授权之后才读取；持久数据只留指针和角色时间，不归档原文',async()=>{
 const f=fixture();try{
  const p=f.prepare();assert.throws(()=>f.service.approve({id:f.a.id,token:p.token,expectedRevision:p.revision}),/明确确认/);
  const {sourceId}=f.approve(p);assert.equal(f.counts.body,0);
  const result=await f.service.read(f.a.id,sourceId);
  assert.equal(result.state,'ready');assert.equal(result.messages.length,2);
  assert.ok(result.messages[0].excerpt.includes('中文原文'));
  const persisted=JSON.stringify(f.owner.db.prepare('SELECT * FROM owner_thread_external_sources').all())+JSON.stringify(f.owner.db.prepare('SELECT * FROM owner_thread_external_events').all());
  assert.ok(!persisted.includes('选择指数退避'));assert.ok(!persisted.includes('降低并发压力'));
  const ref=result.refs[0],source=await f.service.source({id:f.a.id,sourceId,offset:ref.offset,hash:ref.hash});
  assert.equal(source.text,'中文原文：选择指数退避');assert.equal(source.at,at);
 }finally{f.close();}
});
test('明确其它项目及嵌套子项目不能被错配；不读取任何正文',()=>{
 const f=fixture();try{
  f.write(path.join(f.root,'b'));assert.equal(f.prepare().ownership,'mismatch');assert.throws(()=>f.approve(),/其它项目/);
  f.owner.registerProject({id:'nested',name:'nested',root:path.join(f.root,'a','nested')});
  f.write(path.join(f.root,'a','nested'));assert.throws(()=>f.approve(),/其它项目/);assert.equal(f.counts.body,0);
 }finally{f.close();}
});
test('归属未知留待人工指认，额外确认与理由均不可省略',()=>{
 const f=fixture();try{
  f.write('');const p=f.prepare();assert.equal(p.ownership,'unknown');
  assert.throws(()=>f.approve(p),/人工指认/);assert.throws(()=>f.approve(p,{ownershipConfirmed:true}),/填写理由/);
  const {sourceId}=f.approve(p,{ownershipConfirmed:true,ownershipReason:'这是导出的旧路径会话，我核对了会话 ID'});
  assert.equal(f.service.view(f.service.row(f.a.id,sourceId)).ownership,'unknown');assert.equal(f.counts.body,0);
 }finally{f.close();}
});
test('令牌有线程归属、过期和配置修订边界，路径不能从确认请求替换',()=>{
 const f=fixture();try{
  let p=f.prepare();assert.throws(()=>f.service.approve({id:f.b.id,token:p.token,expectedRevision:p.revision,consent:true}),/失效/);
  f.setClock('2026-11-27T01:06:00.000Z');assert.throws(()=>f.approve(p),/失效/);
  p=f.prepare();f.threads.update({...f.threads.get(f.a.id),expectedRevision:p.revision,reason:'新理由'});
  assert.throws(()=>f.approve(p),/另一处更新/);assert.equal(f.counts.body,0);
 }finally{f.close();}
});
test('不能把同一文件自动混入另一线程；不同文件需要各自授权',()=>{
 const f=fixture();try{
  f.approve();const other=f.threads.create({projectId:'a',title:'另一线程',goal:'另一目标'});
  const p=f.service.prepare({id:other.id,file:f.file});
  assert.throws(()=>f.service.approve({id:other.id,token:p.token,expectedRevision:p.revision,consent:true}),/已关联其它线程/);
  assert.equal(f.service.rows(other.id).length,0);
 }finally{f.close();}
});
test('消息排除工具、系统和思考，只处理完整行；追加半行不假冒完整资料',async()=>{
 const f=fixture();try{
  f.write(path.join(f.root,'a'),line('系统秘密','system')+line('内部思考','assistant',{channel:'analysis'})+JSON.stringify({type:'response_item',payload:{type:'function_call_output',output:'工具秘密'}})+'\n'+line('允许原文','user')+'{"type":"response_item"');
  const {sourceId}=f.approve(),r=await f.service.read(f.a.id,sourceId);
  assert.equal(r.messages.length,1);assert.equal(r.messages[0].excerpt,'允许原文');assert.ok(r.coverage.unfinishedBytes>0);
  assert.ok(!JSON.stringify(r).includes('系统秘密'));assert.ok(!JSON.stringify(r).includes('内部思考'));
 }finally{f.close();}
});
test('中文按字节定位，完整原文不由截断摘要替代',async()=>{
 const f=fixture();try{
  const text='中文多行原文\n'.repeat(80);f.write(path.join(f.root,'a'),line(text));
  const {sourceId}=f.approve(),r=await f.service.read(f.a.id,sourceId),ref=r.refs[0];
  assert.equal(r.messages[0].truncated,true);
  assert.equal((await f.service.source({id:f.a.id,sourceId,offset:ref.offset,hash:ref.hash})).text,text);
  await assert.rejects(f.service.source({id:f.b.id,sourceId,offset:ref.offset,hash:ref.hash}),/没有关联/);
  await assert.rejects(f.service.source({id:f.a.id,sourceId,offset:ref.offset+1,hash:ref.hash}),/指针已变化/);
 }finally{f.close();}
});
test('来源被原地改写时按摘要拒绝打开旧指针，不用同序号新内容顶替',async()=>{
 const f=fixture();try{
  const {sourceId}=f.approve(),r=await f.service.read(f.a.id,sourceId),ref=r.refs[0];
  f.write(path.join(f.root,'a'),line('完全不同的新内容（同一文件）'.repeat(12))+line('另一条'.repeat(12)));
  await assert.rejects(f.service.source({id:f.a.id,sourceId,offset:ref.offset,hash:ref.hash}),/原文内容已变化/);
 }finally{f.close();}
});
test('删除、替换和会话头变化保留旧引用，不自动搜索另一个文件',async()=>{
 const f=fixture();try{
  const {sourceId}=f.approve(),first=await f.service.read(f.a.id,sourceId);
  fs.renameSync(f.file,f.file+'.old');
  let r=await f.service.read(f.a.id,sourceId);assert.equal(r.state,'error');assert.deepEqual(r.refs,first.refs);
  f.write();r=await f.service.read(f.a.id,sourceId);assert.equal(r.state,'needs-confirmation');assert.deepEqual(r.refs,first.refs);
  assert.equal(r.lastSuccessAt,first.lastSuccessAt);
 }finally{f.close();}
});
test('文件截短需要重确认，重新选择保留旧关联版本与引用',async()=>{
 const f=fixture();try{
  const {sourceId}=f.approve(),first=await f.service.read(f.a.id,sourceId);
  fs.truncateSync(f.file,first.refs[1].offset);
  await assert.rejects(f.service.source({id:f.a.id,sourceId,offset:first.refs[0].offset,hash:first.refs[0].hash}),/截短/);
  const r=await f.service.read(f.a.id,sourceId);assert.equal(r.state,'needs-confirmation');assert.deepEqual(r.refs,first.refs);
  f.service.configure({id:f.a.id,sourceId,expectedRevision:f.threads.get(f.a.id).revision,enabled:false});
  assert.throws(()=>f.service.configure({id:f.a.id,sourceId,expectedRevision:f.threads.get(f.a.id).revision,enabled:true}),/截短/);
  f.write(path.join(f.root,'a'),'');
  const p=f.prepare();assert.ok(p.replaces);const next=f.approve(p);
  const old=f.service.row(f.a.id,sourceId);assert.equal(old.enabled,0);assert.equal(old.superseded_by,next.sourceId);assert.deepEqual(JSON.parse(old.refs_json),first.refs);
  assert.equal(f.service.rows(f.a.id).length,2);
 }finally{f.close();}
});
test('暂停不再读取正文，原文访问被拒绝；恢复需核对原文件身份',async()=>{
 const f=fixture();try{
  const {sourceId}=f.approve(),r=await f.service.read(f.a.id,sourceId),ref=r.refs[0],before=f.counts.body;
  f.service.configure({id:f.a.id,sourceId,expectedRevision:f.threads.get(f.a.id).revision,enabled:false});
  assert.equal((await f.service.read(f.a.id,sourceId)).state,'paused');assert.equal(f.counts.body,before);
  await assert.rejects(f.service.source({id:f.a.id,sourceId,offset:ref.offset,hash:ref.hash}),/停止读取/);
  f.service.configure({id:f.a.id,sourceId,expectedRevision:f.threads.get(f.a.id).revision,enabled:true});
  assert.equal((await f.service.read(f.a.id,sourceId)).state,'ready');
 }finally{f.close();}
});
test('读到一半停止授权会丢弃迟到正文及成功结果',async()=>{
 const f=fixture();try{
  const {sourceId}=f.approve();
  f.service.afterRead=async()=>{f.service.configure({id:f.a.id,sourceId,expectedRevision:f.threads.get(f.a.id).revision,enabled:false});};
  const r=await f.service.read(f.a.id,sourceId);assert.ok(r.discarded);assert.equal(r.messages.length,0);assert.equal(r.lastSuccessAt,'');
 }finally{f.close();}
});
test('单条原文读取中撤权，正文不会从异步接口返回',async()=>{
 const f=fixture();try{
  const {sourceId}=f.approve(),r=await f.service.read(f.a.id,sourceId),ref=r.refs[0];
  f.service.afterRead=async()=>{f.service.configure({id:f.a.id,sourceId,expectedRevision:f.threads.get(f.a.id).revision,enabled:false});};
  await assert.rejects(f.service.source({id:f.a.id,sourceId,offset:ref.offset,hash:ref.hash}),/迟到正文已丢弃/);
 }finally{f.close();}
});
test('授权审计失败原子回滚，取消不留下授权或修订；重试可成功',()=>{
 const f=fixture();try{
  const p=f.prepare(),rev=f.threads.get(f.a.id).revision;
  f.owner.db.exec("CREATE TRIGGER fail_external_audit BEFORE INSERT ON owner_thread_external_events BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END;");
  assert.throws(()=>f.approve(p),/fixture audit failure/);
  assert.equal(f.service.rows(f.a.id).length,0);assert.equal(f.threads.get(f.a.id).revision,rev);
  f.owner.db.exec('DROP TRIGGER fail_external_audit');assert.ok(f.approve(p).sourceId);
 }finally{f.close();}
});
test('非普通文件、软链接、错误格式和超长会话头均拒绝，不读取正文',()=>{
 const f=fixture();try{
  const wrong=path.join(f.root,'wrong.jsonl');fs.writeFileSync(wrong,'{"type":"user","text":"不是会话头"}\n');
  assert.throws(()=>f.service.prepare({id:f.a.id,file:wrong}),/会话头/);
  fs.writeFileSync(wrong,' '.repeat(16384)+'\n');assert.throws(()=>f.service.prepare({id:f.a.id,file:wrong}),/16KiB/);
  if(process.platform!=='win32'){const link=path.join(f.root,'link.jsonl');fs.symlinkSync(f.file,link);assert.throws(()=>f.service.prepare({id:f.a.id,file:link}),/符号链接/);}
  assert.throws(()=>f.service.prepare({id:f.a.id,file:f.file+'.zst'}),/压缩/);assert.equal(f.counts.body,0);
 }finally{f.close();}
});
test('超过窗口和超长行会说明覆盖，读取字节有界且只显示最近十二条',async()=>{
 const f=fixture();try{
  f.write(path.join(f.root,'a'),line('x'.repeat(2200000)) + Array.from({length:20},(_,i)=>line('近期中文 '+i)).join(''));
  const {sourceId}=f.approve(),r=await f.service.read(f.a.id,sourceId);
  assert.ok(r.coverage.clipped);assert.equal(r.messages.length,12);assert.equal(r.messages.at(-1).excerpt,'近期中文 19');
  assert.ok(f.counts.body<=2*1024*1024);
 }finally{f.close();}
});
test('停止授权落盘失败也立即停止本进程读取，重试保存后持久关闭',async()=>{
 const f=fixture();try{
  const {sourceId}=f.approve();await f.service.read(f.a.id,sourceId);const bytes=f.counts.body;
  f.owner.db.exec("CREATE TRIGGER fail_pause BEFORE UPDATE OF enabled ON owner_thread_external_sources BEGIN SELECT RAISE(ABORT,'fixture pause failure'); END;");
  assert.throws(()=>f.service.configure({id:f.a.id,sourceId,expectedRevision:f.threads.get(f.a.id).revision,enabled:false}),/fixture pause failure/);
  const r=await f.service.read(f.a.id,sourceId);assert.equal(r.enabled,false);assert.equal(r.pauseNotPersisted,true);assert.equal(f.counts.body,bytes);
  f.owner.db.exec('DROP TRIGGER fail_pause');f.service.configure({id:f.a.id,sourceId,expectedRevision:f.threads.get(f.a.id).revision,enabled:false});
  assert.equal(f.service.row(f.a.id,sourceId).enabled,0);
 }finally{f.close();}
});
test('读到一半轮转不能返回旧句柄结果，必须重新确认',async()=>{
 const f=fixture();try{
  const {sourceId}=f.approve();
  f.service.afterRead=async()=>{fs.renameSync(f.file,f.file+'.old');f.write();};
  const r=await f.service.read(f.a.id,sourceId);assert.equal(r.state,'needs-confirmation');assert.equal(r.messages.length,0);assert.equal(r.lastSuccessAt,'');
 }finally{f.close();}
});
test('选择后新增嵌套项目改变归属时拒绝旧确认，已授权来源也需重核',async()=>{
 const f=fixture();try{
  f.write(path.join(f.root,'a','nested'));const p=f.prepare(),{sourceId}=f.approve(p);
  f.owner.registerProject({id:'nested',name:'nested',root:path.join(f.root,'a','nested')});
  const r=await f.service.read(f.a.id,sourceId);assert.equal(r.state,'needs-confirmation');assert.equal(f.counts.body,0);
 }finally{f.close();}
});
test('同一文件的正常追加被采用，文件字节保持原样且旧指针仍可核对',async()=>{
 const f=fixture();try{
  const {sourceId}=f.approve(),first=await f.service.read(f.a.id,sourceId),ref=first.refs[0];
  fs.appendFileSync(f.file,line('新增的后续选择','assistant'));const expected=fs.readFileSync(f.file);
  const next=await f.service.read(f.a.id,sourceId);assert.equal(next.messages.at(-1).excerpt,'新增的后续选择');
  assert.equal((await f.service.source({id:f.a.id,sourceId,offset:ref.offset,hash:ref.hash})).text,'中文原文：选择指数退避');
  assert.deepEqual(fs.readFileSync(f.file),expected);
 }finally{f.close();}
});
test('读取成功审计不能落盘时不推进资料指针，不伪装成成功',async()=>{
 const f=fixture();try{
  const {sourceId}=f.approve(),first=await f.service.read(f.a.id,sourceId);
  fs.appendFileSync(f.file,line('尚未被成功提交的新资料'));
  f.owner.db.exec("CREATE TRIGGER fail_read_audit BEFORE INSERT ON owner_thread_external_events WHEN NEW.event='read-success' BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END;");
  const r=await f.service.read(f.a.id,sourceId);assert.equal(r.state,'error');assert.deepEqual(r.refs,first.refs);assert.equal(r.messages.length,0);
  assert.equal(r.lastSuccessAt,first.lastSuccessAt);
 }finally{f.close();}
});
test('不可信会话头不能诱导探测任意目录或 UNC 共享',()=>{
 const f=fixture();const original=fs.realpathSync;let touched=false;
 try{
  const untrusted=process.platform==='win32'?'\\\\unapproved.invalid\\share':'/unapproved-external-session/cwd';
  f.write(untrusted);
  fs.realpathSync=function(target,...args){if(String(target)===untrusted){touched=true;throw Error('未授权路径不应被探测');}return original.call(this,target,...args);};
  assert.equal(f.prepare().ownership,'unknown');assert.equal(touched,false);assert.equal(f.counts.body,0);
 }finally{fs.realpathSync=original;f.close();}
});
test('权限字段必须是明确布尔值，字符串不能冒充确认或停止',()=>{
 const f=fixture();try{
  const p=f.prepare();
  assert.throws(()=>f.approve(p,{consent:'false'}),/明确确认/);assert.equal(f.service.rows(f.a.id).length,0);
  const {sourceId}=f.approve(p),revision=f.threads.get(f.a.id).revision;
  assert.throws(()=>f.service.configure({id:f.a.id,sourceId,expectedRevision:revision,enabled:'false'}),/必须是明确/);
  assert.equal(f.service.row(f.a.id,sourceId).enabled,1);assert.equal(f.threads.get(f.a.id).revision,revision);
  assert.equal(f.counts.body,0);
 }finally{f.close();}
});

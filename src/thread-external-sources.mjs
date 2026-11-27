// 单文件授权：核对会话头不等于读取正文；来源不能扩张为目录扫描或模型外发。
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DevelopmentThreadError } from './development-threads.mjs';
const HEADER_LIMIT=16*1024, WINDOW_BYTES=2*1024*1024, LINE_LIMIT=256*1024, TEXT_LIMIT=64*1024;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=(message,status=400,code='')=>{throw Object.assign(new DevelopmentThreadError(message,status),{code});};
const stamp=value=>Number.isFinite(Date.parse(value))?new Date(value).toISOString():'';
const identity=info=>({dev:String(info.dev),ino:String(info.ino)});
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const inside=(root,cwd)=>{const rel=path.relative(root,cwd);return rel===''||(rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel));};
const safeError=error=>error instanceof DevelopmentThreadError?error:new DevelopmentThreadError('来源文件不可读取，请核对位置与权限后重试；上次成功时间与引用指针已保留。');
const bodyOf=bytes=>{
 let row;try{row=JSON.parse(bytes.toString('utf8'));}catch{return null;}
 const p=row?.payload;
 if(row?.type!=='response_item'||p?.type!=='message'||!['user','assistant'].includes(p.role)||p.channel==='analysis'||p.phase==='analysis'||!Array.isArray(p.content))return null;
 const text=p.content.filter(b=>['input_text','output_text','text'].includes(b?.type)&&typeof b.text==='string').map(b=>b.text).join('\n');
 return !text||Buffer.byteLength(text)>TEXT_LIMIT?null:{text,role:p.role,at:stamp(row.timestamp)};
};
const readAsync=(fd,bytes,position)=>new Promise((resolve,reject)=>fs.read(fd,bytes,0,bytes.length,position,(error,count)=>error?reject(error):resolve(count)));

export class ThreadExternalSources{
 constructor({db,threads,now=()=>new Date().toISOString(),onRead=()=>{},afterRead=async()=>{}}){
  this.db=db;this.threads=threads;this.now=now;this.onRead=onRead;this.afterRead=afterRead;this.previews=new Map();this.localDenials=new Set();
  db.exec([
   "CREATE TABLE IF NOT EXISTS owner_thread_external_sources(id TEXT PRIMARY KEY,thread_id TEXT NOT NULL REFERENCES owner_development_threads(id) ON DELETE CASCADE,pin_json TEXT NOT NULL,enabled INTEGER NOT NULL,epoch INTEGER NOT NULL DEFAULT 1,state TEXT NOT NULL,error TEXT NOT NULL DEFAULT '',refs_json TEXT NOT NULL DEFAULT '[]',coverage_json TEXT NOT NULL DEFAULT '{}',last_size INTEGER NOT NULL DEFAULT 0,last_success_at TEXT NOT NULL DEFAULT '',last_attempt_at TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,superseded_by TEXT NOT NULL DEFAULT '')",
   'CREATE INDEX IF NOT EXISTS owner_external_by_thread ON owner_thread_external_sources(thread_id)',
   'CREATE TABLE IF NOT EXISTS owner_thread_external_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,source_id TEXT NOT NULL,thread_id TEXT NOT NULL REFERENCES owner_development_threads(id) ON DELETE CASCADE,event TEXT NOT NULL,record_json TEXT NOT NULL,at TEXT NOT NULL)'
  ].join(';'));
 }
 projectIdentity(projectId){
  const project=this.threads.project(projectId),root=fs.realpathSync(project.root),info=fs.statSync(root);
  if(!info.isDirectory())fail('主项目目录不可用；未读取外部正文',409,'reconfirm');
  return{id:project.id,root,...identity(info)};
 }
 ownership(cwd,projectId){
  if(!cwd||!path.isAbsolute(cwd)||/^[\\/]{2}/u.test(cwd))return'unknown';let canonical;
  const projects=this.db.prepare('SELECT id,root FROM owner_projects').all();
  // 来源中的 cwd 是不可信资料；不为核对归属探测任意路径或 UNC 共享。
  let declared=path.resolve(cwd);
  // macOS 的已知系统别名不等于陌生来源；只解析固定系统前缀，不探测来源提供的任意祖先。
  if(process.platform==='darwin')for(const alias of ['/var','/tmp','/etc']){
   if(declared===alias||declared.startsWith(alias+path.sep)){
    try{declared=path.join(fs.realpathSync(alias),path.relative(alias,declared));}catch{}break;
   }
  }
  if(!projects.some(p=>inside(path.resolve(p.root),declared)))return'unknown';
  try{canonical=fs.realpathSync(declared);if(!fs.statSync(canonical).isDirectory())return'unknown';}catch{return'unknown';}
  const candidates=projects.flatMap(p=>{
   try{const root=fs.realpathSync(p.root);return inside(root,canonical)?[{id:p.id,root}]:[];}catch{return[];}
  }).sort((a,b)=>b.root.length-a.root.length);
  return candidates[0]?.id===projectId?'matched':'mismatch';
 }
 open(file,expected=null){
  let fd;
  try{
   if(!path.isAbsolute(file)||path.extname(file).toLowerCase()!=='.jsonl')fail('请选择一个普通 Codex .jsonl 会话文件；压缩文件本轮尚不支持');
   if(/^[\\/]{2}/u.test(file))fail('本入口只支持明确的本机文件，不读取 UNC 或网络共享路径');
   const link=fs.lstatSync(file);
   if(!link.isFile()||link.isSymbolicLink())fail('请选择真实的普通文件，不读取目录、符号链接或设备');
   const canonical=fs.realpathSync(file);
   fd=fs.openSync(canonical,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));
   const info=fs.fstatSync(fd);
   if(!info.isFile()||!same(identity(link),identity(info))||fs.realpathSync(file)!==canonical)fail('选择期间文件身份变化，请重新选择',409,'reconfirm');
   // 换行即停，不用头部缓冲顺便取到下一行尚未授权的正文。
   const header=Buffer.alloc(HEADER_LIMIT),byte=Buffer.alloc(1);let length=0,complete=false;
   while(length<HEADER_LIMIT){const count=fs.readSync(fd,byte,0,1,length);this.onRead({kind:'header',bytes:count});if(!count)break;header[length++]=byte[0];if(byte[0]===10){complete=true;break;}}
   if(!complete)fail('会话头不完整或超过 16KiB；未读取消息正文');
   let row;try{row=JSON.parse(header.subarray(0,length).toString('utf8').replace(/^\uFEFF/u,''));}catch{fail('首行不是有效会话头；未读取消息正文');}
   if(row?.type!=='session_meta'||typeof row.payload?.id!=='string'||!/^[a-zA-Z0-9._-]{1,120}$/u.test(row.payload.id))fail('这不是可识别的 Codex 会话头；未读取消息正文');
   const pin={file:canonical,...identity(info),headerHash:digest(header.subarray(0,length)),headerEnd:length,sessionId:String(row.payload.id),cwd:typeof row.payload.cwd==='string'?row.payload.cwd.slice(0,4096):'',at:stamp(row.timestamp)};
   if(expected&&(canonical!==expected.file||!same(pin,expected)||pin.headerHash!==expected.headerHash))fail('来源文件已替换、轮转或会话头变化；请重新选择并确认，不会读取替代文件',409,'reconfirm');
   return{fd,info,pin};
  }catch(error){if(fd!==undefined)fs.closeSync(fd);throw safeError(error);}
 }
 prepare({id,file,replacesSourceId=''}){
  const thread=this.threads.get(id),opened=this.open(String(file));
  try{
   const project=this.projectIdentity(thread.projectId),ownership=this.ownership(opened.pin.cwd,thread.projectId);
   const prior=replacesSourceId?this.row(id,replacesSourceId):this.rows(id).find(r=>!r.superseded_by&&JSON.parse(r.pin_json).file===opened.pin.file);
   if(prior?.superseded_by)fail('这个旧关联已被替代，请核对最新来源',409);
   if(this.rows(id).some(r=>!r.superseded_by&&r.id!==prior?.id&&JSON.parse(r.pin_json).file===opened.pin.file))fail('此文件已有当前关联，请核对现有来源',409);
   for(const [key,p]of this.previews)if(p.expires<Date.parse(this.now()))this.previews.delete(key);
   if(this.previews.size>=32)fail('待确认文件过多，请取消旧选择后重试');
   const token=randomUUID();
   this.previews.set(token,{threadId:thread.id,revision:thread.revision,project,pin:opened.pin,ownership,replaces:prior?.id||'',expires:Date.parse(this.now())+5*60000});
   return{token,projectId:thread.projectId,projectName:thread.projectName,revision:thread.revision,file:opened.pin.file,sessionId:opened.pin.sessionId,cwd:opened.pin.cwd,at:opened.pin.at,ownership,replaces:Boolean(prior),scope:'只核对了首行会话头，尚未读取消息正文。确认后仅在打开或核对本线程时读取此文件的最近 2MiB；不扫描相邻文件，不调用模型或外发。'};
  }finally{fs.closeSync(opened.fd);}
 }
 cancel({id,token}){if(this.previews.get(token)?.threadId===id)this.previews.delete(token);return{canceled:true};}
 rows(id){return this.db.prepare('SELECT * FROM owner_thread_external_sources WHERE thread_id=? ORDER BY created_at DESC,id').all(String(id));}
 row(id,sourceId){
  this.threads.get(id);const row=this.db.prepare('SELECT * FROM owner_thread_external_sources WHERE id=? AND thread_id=?').get(String(sourceId),String(id));
  if(!row)fail('外部来源没有关联当前线程',403);return row;
 }
 view(row){
  const pin=JSON.parse(row.pin_json);
  const denied=this.localDenials.has(row.id),pauseNotPersisted=Boolean(denied&&row.enabled);
  return{id:row.id,threadId:row.thread_id,file:pin.file,label:path.basename(pin.file),sessionId:pin.sessionId,cwd:pin.cwd,ownership:pin.ownership,ownershipReason:pin.ownershipReason,enabled:Boolean(row.enabled&&!denied),state:denied?'paused':row.state,error:pauseNotPersisted?'本次运行已停止读取，但停止状态尚未保存；重启前请重试保存，避免恢复旧授权。':row.error,pauseNotPersisted,epoch:row.epoch,lastSuccessAt:row.last_success_at,lastAttemptAt:row.last_attempt_at,refs:JSON.parse(row.refs_json),coverage:JSON.parse(row.coverage_json),superseded:Boolean(row.superseded_by)};
 }
 event(row,event){this.db.prepare('INSERT INTO owner_thread_external_events(source_id,thread_id,event,record_json,at) VALUES(?,?,?,?,?)').run(row.id,row.thread_id,event,JSON.stringify({...this.view(row),enabled:Boolean(row.enabled),state:row.state,pauseNotPersisted:false,pin:JSON.parse(row.pin_json)}),this.now());}
 mutate(id,expectedRevision,action){
  return this.threads.transaction(()=>{
   const thread=this.threads.get(id);this.threads.assertRevision(thread,expectedRevision);const result=action(thread);
   this.db.prepare('UPDATE owner_development_threads SET revision=revision+1,updated_at=? WHERE id=?').run(this.now(),thread.id);
   this.threads.audit(id);return result;
  });
 }
 approve({id,token,expectedRevision,consent=false,ownershipConfirmed=false,ownershipReason=''}){
  const p=this.previews.get(token);
  if(!p||p.threadId!==id||p.expires<Date.parse(this.now()))fail('文件选择已失效，请重新选择；尚未读取正文',409);
  if(consent!==true)fail('需要明确确认读取这一个文件的正文');
  if(p.ownership==='mismatch')fail('会话工作目录属于其它项目；请选择正确线程，不会错配来源',403);
  if(p.ownership==='unknown'&&(ownershipConfirmed!==true||typeof ownershipReason!=='string'||!ownershipReason.trim()||ownershipReason.length>500))fail('归属尚不明确，请人工指认并填写理由后再确认');
  if(p.revision!==expectedRevision)fail('线程记录已变化，请重新选择并核对归属',409);
  const project=this.projectIdentity(p.project.id);
  if(!same(project,p.project)||project.root!==p.project.root)fail('主项目目录身份变化，请重新核对',409);
  if(this.ownership(p.pin.cwd,p.project.id)!==p.ownership)fail('会话归属信息已变化，请重新选择并核对',409);
  const opened=this.open(p.pin.file,p.pin);fs.closeSync(opened.fd);
  const sourceId=this.mutate(id,expectedRevision,()=>{
   if(this.rows(id).filter(r=>!r.superseded_by&&r.id!==p.replaces).length>=5)fail('每条线程最多保留 5 个当前外部文件来源');
   const other=this.db.prepare('SELECT thread_id,pin_json FROM owner_thread_external_sources WHERE superseded_by=?').all('');
   if(other.some(r=>r.thread_id!==id&&JSON.parse(r.pin_json).file===p.pin.file))fail('这个文件已关联其它线程；不会把它自动混入当前线程',409);
   const sourceId='external_'+randomUUID(),at=this.now(),pin={...p.pin,project,ownership:p.ownership,ownershipReason:p.ownership==='unknown'?ownershipReason.trim():''};
   this.db.prepare('INSERT INTO owner_thread_external_sources(id,thread_id,pin_json,enabled,state,created_at) VALUES(?,?,?,1,?,?)').run(sourceId,id,JSON.stringify(pin),'waiting',at);
   if(p.replaces){const previous=this.row(id,p.replaces);this.db.prepare('UPDATE owner_thread_external_sources SET enabled=0,epoch=epoch+1,state=?,superseded_by=? WHERE id=?').run('superseded',sourceId,previous.id);this.event(this.row(id,previous.id),'replaced');}
   this.event(this.row(id,sourceId),'consent');return sourceId;
  });
  this.previews.delete(token);return{sourceId,thread:this.threads.get(id)};
 }
 assertProject(pin){
  const p=this.projectIdentity(pin.project.id);
  if(p.root!==pin.project.root||!same(p,pin.project))fail('主项目目录身份变化；外部来源需重新核对',409,'reconfirm');
  const ownership=this.ownership(pin.cwd,pin.project.id);
  if(ownership==='mismatch'||(pin.ownership==='matched'&&ownership!=='matched'))fail('会话归属信息已变化；外部来源需重新核对',409,'reconfirm');
 }
 assertPath(pin){
  const info=fs.lstatSync(pin.file);
  if(!info.isFile()||info.isSymbolicLink()||!same(identity(info),pin)||fs.realpathSync(pin.file)!==pin.file)fail('来源文件已替换或轮转；请重新选择并确认',409,'reconfirm');
 }
 assertSize(row,info){if(info.size<row.last_size)fail('来源文件已截短；请重新选择并确认，旧引用已保留',409,'reconfirm');}
 configure({id,sourceId,expectedRevision,enabled}){
  if(typeof enabled!=='boolean')fail('读取开关必须是明确的开启或停止');
  const original=this.row(id,sourceId);
  if(original.superseded_by)fail('旧关联已被替代，不能恢复其授权；旧引用仍保留',409);
  if(enabled){const pin=JSON.parse(original.pin_json);this.assertProject(pin);const opened=this.open(pin.file,pin);try{this.assertSize(original,opened.info);}finally{fs.closeSync(opened.fd);}}
  // 保存失败也先撤销本进程读取能力；未持久化状态必须明确提醒并允许重试。
  if(!enabled)this.localDenials.add(sourceId);
  const result=this.mutate(id,expectedRevision,()=>{
   this.db.prepare('UPDATE owner_thread_external_sources SET enabled=?,epoch=epoch+1,state=?,error=? WHERE id=?').run(enabled?1:0,enabled?'waiting':'paused','',original.id);
   const row=this.row(id,sourceId);this.event(row,enabled?'resume':'pause');return row;
  });
  this.localDenials.delete(sourceId);return this.view(result);
 }
 current(row,revision){
  const actual=this.row(row.thread_id,row.id);
  return Boolean(actual.enabled&&!this.localDenials.has(row.id)&&!actual.superseded_by&&actual.epoch===row.epoch&&this.threads.get(row.thread_id).revision===revision);
 }
 async read(id,sourceId){
  const row=this.row(id,sourceId);
  if(!row.enabled||this.localDenials.has(row.id)||row.superseded_by)return{...this.view(row),messages:[]};
  const revision=this.threads.get(id).revision,pin=JSON.parse(row.pin_json);let opened;
  try{
   this.assertProject(pin);opened=this.open(pin.file,pin);
   this.assertSize(row,opened.info);
   const start=Math.max(pin.headerEnd,opened.info.size-WINDOW_BYTES),bytes=Buffer.alloc(opened.info.size-start);
   const count=bytes.length?await readAsync(opened.fd,bytes,start):0;this.onRead({kind:'body',bytes:count});await this.afterRead();
   const current=fs.fstatSync(opened.fd);
   this.assertPath(pin);
   if(count!==bytes.length||current.size!==opened.info.size||current.mtimeMs!==opened.info.mtimeMs)fail('文件仍在追加或修改，本次未形成稳定窗口；可重试，上次引用保留');
   const messages=[];let offset=0,skipped=0;
   if(start>pin.headerEnd){const end=bytes.indexOf(10);offset=end<0?bytes.length:end+1;}
   while(offset<bytes.length){
    const end=bytes.indexOf(10,offset);if(end<0)break;
    const length=end-offset+1,raw=bytes.subarray(offset,end+1),message=length<=LINE_LIMIT?bodyOf(raw):null;
    if(message)messages.push({...message,offset:start+offset,length,hash:digest(raw)});else skipped++;
    offset=end+1;
   }
   const recent=messages.slice(-12),refs=recent.map(({text,...ref})=>ref);
   const coverage={start,end:opened.info.size,windowBytes:WINDOW_BYTES,clipped:start>pin.headerEnd,unfinishedBytes:bytes.length-offset,skippedLines:skipped,textMessagesInWindow:messages.length,note:'仅最近 2MiB 完整行中最多 12 条用户/助手文本；跳过工具、系统与思考，截断窗口不代表完整会话。'};
   if(!this.current(row,revision))return{...this.view(this.row(id,sourceId)),messages:[],discarded:true};
   this.threads.transaction(()=>{
    this.db.prepare('UPDATE owner_thread_external_sources SET refs_json=?,coverage_json=?,last_size=?,last_success_at=?,last_attempt_at=?,state=?,error=? WHERE id=?').run(JSON.stringify(refs),JSON.stringify(coverage),opened.info.size,this.now(),this.now(),'ready','',sourceId);
    this.event(this.row(id,sourceId),'read-success');
   });
   return{...this.view(this.row(id,sourceId)),messages:recent.map(({text,...ref})=>({...ref,excerpt:text.slice(0,280),truncated:text.length>280}))};
  }catch(error){
   if(!this.current(row,revision))return{...this.view(this.row(id,sourceId)),messages:[],discarded:true};
   const failure=safeError(error);
   try{this.threads.transaction(()=>{this.db.prepare('UPDATE owner_thread_external_sources SET state=?,error=?,last_attempt_at=? WHERE id=?').run(error.code==='reconfirm'?'needs-confirmation':'error',failure.message,this.now(),sourceId);this.event(this.row(id,sourceId),'read-failure');});}
   catch{return{...this.view(row),state:'error',error:'读取记录未能保存；本次结果未采纳，旧引用保留。',messages:[]};}
   return{...this.view(this.row(id,sourceId)),messages:[]};
  }finally{if(opened)fs.closeSync(opened.fd);}
 }
 async refresh(id){
  this.threads.get(id);
  return Promise.all(this.rows(id).map(r=>r.superseded_by?{...this.view(r),messages:[]}:this.read(id,r.id)));
 }
 async source({id,sourceId,offset,hash:expectedHash}){
  const row=this.row(id,sourceId);if(!row.enabled||this.localDenials.has(row.id)||row.superseded_by)fail('此来源已停止读取；旧引用保留，正文不再打开',403);
  const ref=JSON.parse(row.refs_json).find(r=>r.offset===offset&&r.hash===expectedHash);
  if(!ref)fail('原文指针已变化或不属于此来源，请核对最新简报',409);
  const pin=JSON.parse(row.pin_json),revision=this.threads.get(id).revision;let opened;
  try{
   this.assertProject(pin);opened=this.open(pin.file,pin);this.assertSize(row,opened.info);
   const bytes=Buffer.alloc(ref.length),count=await readAsync(opened.fd,bytes,ref.offset);this.onRead({kind:'body',bytes:count});await this.afterRead();
   if(!this.current(row,revision))fail('读取授权或线程记录已变化；迟到正文已丢弃',409);
   this.assertPath(pin);
   const current=fs.fstatSync(opened.fd);
   if(current.size!==opened.info.size||current.mtimeMs!==opened.info.mtimeMs)fail('来源读取期间发生变化，请核对最新简报',409);
   if(count!==bytes.length||digest(bytes)!==expectedHash)fail('原文内容已变化，不用另一段内容替代；请核对最新简报',409);
   const message=bodyOf(bytes);if(!message)fail('原文当前无法解析，请核对来源',409);
   return{...message,sessionId:pin.sessionId,file:pin.file,offset,hash:expectedHash};
  }catch(error){throw safeError(error);}finally{if(opened)fs.closeSync(opened.fd);}
 }
}

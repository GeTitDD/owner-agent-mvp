// 流内启用只调用已核对的本机版本操作；渲染器不能提供正文、证据或跨项目版本。
import {canonical,sha256} from '../utils.mjs';
import {readMemoryRevision} from './active-memory.mjs';
const check=(condition,message)=>{if(!condition)throw Error(message);};
const hash=value=>sha256(canonical(value));
const names={duplicate:'替代本项目的重复来源参与后续召回；原文与修订保留',coexist:'保留原来源，并追加不同条件下的补充说明',cross_project_guide:'只追加到当前主项目；来源项目和领域范围不改变'};
const time=value=>new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false,timeZoneName:'short'}).format(new Date(value));

export class MemoryDesktop{
 constructor({versions,ownerStore}={}){this.versions=versions;this.personal=versions.personal;this.owner=ownerStore;}
 #project(context){return`${this.owner.getProject(context.projectId)?.name||context.projectId} [${context.projectId}]`;}
 #version(id,context){
  check(this.personal.db.prepare('SELECT id FROM knowledge_memory_versions WHERE id=? AND project_id=?').get(id,context.projectId),'版本不属于当前项目或不存在，未读取正文');
  return this.versions.version(id);
 }
 entry(context){const head=this.versions.head(context.projectId);return{type:'kv',title:'活跃记忆',projectId:context.projectId,
  rows:[['当前版本',head.versionId?`r${head.revision}`:'尚未启用整理版本；普通知识照常使用'],['范围','只管理整理涉及的条目，不冻结整个项目知识']],
  actions:[{id:'dreaming-memory-current',label:'当前版本 / 回退'},{id:'dreaming-memory-history',label:'版本历史'}]};}
 #sourceBlocks(plan,context){return plan.sources.map(row=>({type:'kv',title:`启用依据 · ${row.title} · r${row.revision}`,detailsLabel:'展开固定原文与证据',rows:[['项目',`${this.owner.getProject(row.projectId)?.name||row.projectId} [${row.projectId}]`],['原文',row.content],['引用',row.ref],['来源摘要',row.sourceHash],['证据',row.evidenceRefs.join('\n')||'未记录']]}));}
 preview(candidateId,context){
  const plan=this.versions.prepare({projectId:context.projectId,candidateId});
  const blocks=[...this.#sourceBlocks(plan,context),{type:'kv',title:'拟启用内容',detailsLabel:'展开拟启用全文、影响与本地检查',rows:[['正文',plan.payload.content],['落点',this.#project(context)],['影响',names[plan.kind]||'当前类型不可直接启用'],['当前版本',`r${plan.headRevision}`],['验证状态','新知识保持待验证；人工核对不等于实验验证'],['已解析证据',plan.proofs.map(row=>`${row.ref} · ${row.projectId} · ${row.independentExecution?'独立执行身份':'可追溯来源，不代表独立执行'}\n${row.hash}`).join('\n')||'没有可解析证据']]}];
  if(!plan.ready)blocks.push({type:'kv',title:'暂不能启用',projectId:context.projectId,dreaming:{candidateId},rows:[['原因',plan.issues.join('\n')],['下一步','先处理来源或冲突，再重新整理；勾选不能绕过这些检查']],actions:[{id:'dreaming-memory-preview',label:'重新检查'},{id:'dreaming-memory-current',label:'查看当前版本'}]});
  else blocks.push({type:'review',kind:'dreaming',editKind:'dreaming-activation',title:'启用前人工核对',proposalId:candidateId,projectId:context.projectId,expectedHash:plan.previewHash,
   editValues:{reviewedContent:'',conditions:'',scope:'',reason:''},rows:[['项目',this.#project(context)],['将替换的活跃版本',`r${plan.headRevision}`]],
   dreaming:{candidateId},actions:[{id:'dreaming-memory-activate',label:'明确启用本次整理'},{id:'dreaming-memory-later',label:'稍后核对'}],note:'本地校验通过仅表示来源与范围可核对；启用后影响新提问，原文、历史回答和验证状态保留。'});
  return{text:plan.ready?'先展开上方完整依据与拟启用内容，再逐项核对并说明理由。尚未切换活跃记忆。':'本次检查未通过，活跃记忆保持不变。',blocks};
 }
 #bindings(bindings,context){
  return Object.entries(bindings).filter(([,binding])=>binding.enabled).map(([id,binding])=>{
   const row=readMemoryRevision(this.personal,id,binding.revision,context.projectId);
   return{type:'kv',title:`${row.title} · r${row.revision}`,detailsLabel:'展开本版本固定正文',rows:[['原文',row.content],['引用',`knowledge:${id}@${row.revision}`],['说明','此处展示清单绑定修订；工作台可能另有更新正文。']]};
  });
 }
 current(context){
  const head=this.versions.head(context.projectId);let blocks=[],warning='';
  try{blocks=this.#bindings(head.version.bindings,context);}catch(error){warning=error.message;}
  return{text:warning?`当前活跃投影不可用：${warning}。未用最新正文替代；可核对版本历史与回退目标。`:'当前清单只管理整理影响的条目，未列出的普通知识仍按原确认流程使用。',blocks:[{type:'kv',title:`当前活跃记忆 · r${head.revision}`,projectId:context.projectId,
   dreaming:{versionId:head.versionId||'',headRevision:head.revision},rows:[['项目',this.#project(context)],['版本',head.versionId||'尚无整理版本'],['状态',warning||'按固定修订读取'],['已绑定条目',`${Object.keys(head.version.bindings).length} 条；下方展开已启用正文`]],
   actions:[...(head.versionId?[{id:'dreaming-memory-rollback-preview',label:'回退这次切换'}]:[]),{id:'dreaming-memory-history',label:'查看版本历史'}]},...blocks]};
 }
 #rollbackPlan(input,context){
  const head=this.versions.head(context.projectId);
  check(head.versionId&&input.versionId===head.versionId&&input.headRevision===head.revision,'当前版本已改变，请重新打开当前版本再准备回退');
  const targets=this.#bindings(head.version.beforeBindings,context),identity={projectId:context.projectId,versionId:head.versionId,headRevision:head.revision,target:head.version.beforeBindings};
  return{head,targets,identity,expectedHash:hash(identity)};
 }
 rollbackPreview(input,context){
  const plan=this.#rollbackPlan(input,context);
  return{text:'下方是回退后将恢复的具体修订，不是工作台最新正文。回退会产生新的审计版本；尚未执行。',blocks:[...plan.targets,{type:'review',kind:'dreaming',editKind:'dreaming-rollback',title:'回退前核对',proposalId:plan.head.versionId,projectId:context.projectId,expectedHash:plan.expectedHash,
   dreaming:{versionId:plan.head.versionId,headRevision:plan.head.revision},editValues:{reason:''},rows:[['项目',this.#project(context)],['当前版本',`r${plan.head.revision}`],['目标','恢复本次切换前的绑定；当前派生条目退出参与但不删除']],
   actions:[{id:'dreaming-memory-rollback',label:'明确回退这次切换'},{id:'dreaming-memory-later',label:'暂不回退'}],note:'只影响后续新提问；既有回答、引用、反馈和原文修订不改变。不需要模型或网络。'}]};
 }
 #receipt(result,context){return{text:`${result.duplicate?'已有同一操作记录，没有再次切换。':result.operation==='activate'?'已明确启用整理结果，新知识仍待验证。':'已回退到切换前的具体依据。'} 当前活跃版本 r${result.currentHead.revision}；后续新提问使用该版本，历史回答与引用保留。`,blocks:[{type:'kv',title:'活跃记忆切换回执',projectId:context.projectId,
  dreaming:{versionId:result.currentHead.versionId||'',headRevision:result.currentHead.revision},rows:[['操作记录',`${result.operation==='activate'?'启用':'回退'} · r${result.headRevision}`],['操作版本',result.versionId],['当前活跃',`r${result.currentHead.revision}`],['项目',this.#project(context)],['验证状态','保持原状态；新整理知识为待验证']],
  actions:[{id:'dreaming-memory-current',label:'核对当前版本 / 回退'},{id:'dreaming-memory-history',label:'查看版本历史'}]}]};}
 history(input,context){
  const offset=input.offset??0;check(Number.isSafeInteger(offset)&&offset>=0,'历史分页位置无效');const rows=this.versions.history(context.projectId),items=rows.slice(offset,offset+10);
  return{text:`共 ${rows.length} 次活跃版本操作，本页 ${items.length} 次。历史版本只读，不会因打开而切换。`,blocks:[...items.map(row=>({type:'kv',title:`r${row.headRevision} · ${row.operation==='activate'?'启用':'回退'}`,projectId:context.projectId,dreaming:{versionId:row.versionId,headRevision:row.headRevision},rows:[['时间',time(row.at)],['人工说明',row.details.reviewed?.reason||row.details.reason||'未记录'],['操作者',row.actor],['版本',row.versionId]],actions:[{id:'dreaming-memory-version',label:'核对该版本绑定'}]})),
   ...(offset+items.length<rows.length?[{type:'kv',title:'更多版本记录',projectId:context.projectId,dreaming:{offset:offset+items.length},rows:[['进度',`${offset+items.length}/${rows.length}`]],actions:[{id:'dreaming-memory-history',label:'下一页版本记录'}]}]:[]),this.entry(context)]};
 }
 request(action,input,context){
  if(action==='memory-preview')return{reply:this.preview(input.candidateId,context)};
  if(action==='memory-current')return{reply:this.current(context)};
  if(action==='memory-history')return{reply:this.history(input,context)};
  if(action==='memory-version'){
   const version=this.#version(input.versionId,context);let blocks=[],warning='';try{blocks=this.#bindings(version.bindings,context);}catch(error){warning=error.message;}
   return{reply:{text:`历史版本 ${version.id}，仅供核对，当前活跃版本未改变。${warning?`部分固定来源不可用：${warning}`:''}`,blocks:[...blocks,this.entry(context)]}};
  }
  if(action==='memory-rollback-preview')return{reply:this.rollbackPreview(input,context)};
  if(action==='memory-activate'){
   const values=input.values??{};check(values&&typeof values==='object'&&!Array.isArray(values)&&Object.keys(values).every(key=>['reviewedContent','conditions','scope','reason'].includes(key)),'启用表单含不允许的字段');
   const result=this.versions.activate({projectId:context.projectId,candidateId:input.candidateId,expectedHash:input.expectedHash,attestation:{reviewedContent:values.reviewedContent==='yes',conditions:values.conditions==='yes',scope:values.scope==='yes',reason:values.reason},actor:'local-user'});
   return{reply:this.#receipt(result,context)};
  }
  if(action==='memory-rollback'){
   // 底座幂等收据允许重试已执行操作；预览身份只绑定旧指针和目标，不以当前头重造请求。
   const version=this.#version(input.versionId,context),identity={projectId:context.projectId,versionId:version.id,headRevision:input.headRevision,target:version.beforeBindings};
   check(hash(identity)===input.expectedHash,'回退预览身份无效，请重新核对');
   check(input.values&&typeof input.values==='object'&&!Array.isArray(input.values)&&Object.keys(input.values).every(key=>key==='reason'),'回退表单只允许人工理由');
   const result=this.versions.rollback({projectId:context.projectId,expectedVersionId:version.id,expectedHeadRevision:input.headRevision,reason:input.values?.reason,actor:'local-user'});
   return{reply:this.#receipt(result,context)};
  }
  throw Error('未知活跃记忆操作');
 }
}

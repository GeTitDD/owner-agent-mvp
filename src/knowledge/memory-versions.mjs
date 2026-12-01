// 活跃版本只绑定真实知识修订；正文仍由 PersonalKnowledgeStore 管理，不创建第二份可编辑内容。
import { randomUUID } from 'node:crypto';
import { canonical, requireId, sha256 } from '../utils.mjs';
import { rejectObviousSecrets } from '../evolution.mjs';
import { DreamingStore } from './dreaming-store.mjs';
import { assertDreamingSources } from './dreaming-contract.mjs';
import { readActiveMemory, readMemoryRevision } from './active-memory.mjs';
const check=(condition,message)=>{if(!condition)throw Error(message);};
const digest=value=>sha256(canonical(value));
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
const note=value=>{check(typeof value==='string'&&value.trim()&&value.length<=2000&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(value),'请填写不超过二千字的人工核对理由');rejectObviousSecrets(value);return value.trim();};

export class MemoryVersions {
  #personal;#db;#dreaming;#projectExists;#resolveEvidence;#clock;
  constructor({personalStore,dreamingStore,projectExists,resolveEvidence=null,clock=()=>new Date()}={}){
    check(personalStore?.atomicKnowledgeWrite&&typeof projectExists==='function','活跃版本缺少知识库或项目登记检查');
    this.#personal=personalStore;this.#db=personalStore.db;this.#dreaming=dreamingStore??new DreamingStore({personalStore,clock});
    this.#projectExists=projectExists;this.#resolveEvidence=resolveEvidence;this.#clock=clock;
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS knowledge_memory_versions (
        id TEXT PRIMARY KEY,project_id TEXT NOT NULL,created_at TEXT NOT NULL,payload TEXT NOT NULL,payload_hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS knowledge_memory_heads (
        project_id TEXT PRIMARY KEY,version_id TEXT NOT NULL REFERENCES knowledge_memory_versions(id),revision INTEGER NOT NULL CHECK(revision>0)
      );
      CREATE TABLE IF NOT EXISTS knowledge_memory_generated (
        unit_id TEXT PRIMARY KEY REFERENCES personal_units(id),project_id TEXT NOT NULL,candidate_id TEXT NOT NULL,decision_hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS knowledge_memory_events (
        id TEXT PRIMARY KEY,project_id TEXT NOT NULL,version_id TEXT NOT NULL REFERENCES knowledge_memory_versions(id),
        previous_version_id TEXT,head_revision INTEGER NOT NULL,operation TEXT NOT NULL CHECK(operation IN ('activate','rollback')),
        actor TEXT NOT NULL,at TEXT NOT NULL,request_hash TEXT NOT NULL UNIQUE,details TEXT NOT NULL,details_hash TEXT NOT NULL
      );
    `);
  }
  #now(){const value=new Date(this.#clock());check(Number.isFinite(value.getTime()),'版本时钟无效');return value.toISOString();}
  #project(id){requireId(id,'project id');check(this.#projectExists(id),'项目已移除，活跃版本未改变');}
  #version(projectId,id){
    // 先按范围查元数据，拒绝跨项目 ID 后才加载正文；调用方无需补写 SQL 预检。
    check(this.#db.prepare('SELECT id FROM knowledge_memory_versions WHERE id=? AND project_id=?').get(id,projectId),'版本不属于当前项目或不存在，未读取正文');
    const row=this.#db.prepare('SELECT * FROM knowledge_memory_versions WHERE id=? AND project_id=?').get(id,projectId);
    check(row&&sha256(row.payload)===row.payload_hash,'记忆版本摘要不匹配');
    const body=JSON.parse(row.payload);
    check(body.contract==='active-memory/v1'&&body.projectId===projectId,'记忆版本归属或格式无效');
    return{...body,id:row.id,projectId:row.project_id,createdAt:row.created_at,hash:row.payload_hash};
  }
  head(projectId){
    this.#project(projectId);const row=this.#db.prepare('SELECT * FROM knowledge_memory_heads WHERE project_id=?').get(projectId);
    return row?{projectId,revision:row.revision,versionId:row.version_id,version:this.#version(projectId,row.version_id)}:{projectId,revision:0,versionId:null,version:{bindings:{}}};
  }
  inspect({projectId,versionId=null,point='current'}={}){
    this.#project(projectId);check(['current','before'].includes(point),'版本读取位置无效');
    this.#db.exec('SAVEPOINT memory_inspect');
    try{
      const head=this.head(projectId),version=versionId?this.#version(projectId,versionId):head.version;
      const bindings=(point==='before'?version.beforeBindings:version.bindings)??{};
      let records=[],warning='';
      try{records=Object.entries(bindings).filter(([,binding])=>binding.enabled).map(([id,binding])=>this.#revision(id,binding.revision,projectId));}
      catch(error){warning=error.message;}
      this.#db.exec('RELEASE SAVEPOINT memory_inspect');
      return{head:{projectId,revision:head.revision,versionId:head.versionId},versionId:version.id??null,bindingCount:Object.keys(bindings).length,records,warning};
    }catch(error){this.#db.exec('ROLLBACK TO SAVEPOINT memory_inspect');this.#db.exec('RELEASE SAVEPOINT memory_inspect');throw error;}
  }
  #rollbackIdentity(projectId,versionId,headRevision){
    const version=this.#version(projectId,versionId);
    return{projectId,versionId,headRevision,target:version.beforeBindings};
  }
  prepareRollback({projectId,expectedVersionId,expectedHeadRevision}={}){
    const current=this.inspect({projectId,versionId:expectedVersionId,point:'before'});
    check(current.head.versionId&&current.head.versionId===expectedVersionId&&current.head.revision===expectedHeadRevision,'当前版本已改变，活跃版本已在另一处改变，请重新打开当前版本再准备回退');
    check(!current.warning,current.warning);
    return{head:current.head,records:current.records,expectedHash:digest(this.#rollbackIdentity(projectId,expectedVersionId,expectedHeadRevision))};
  }
  #revision(id,revision,projectId,requireCurrent=false){
    return readMemoryRevision(this.#personal,id,revision,projectId,{requireCurrent});
  }

  #proof(ref,source,material){
    const match=/^knowledge:([A-Za-z0-9._-]{1,200})@(\d+)$/u.exec(ref);
    let proof;
    if(match){
      check(!material.sources.some(row=>row.id===match[1]),'待整理条目之间的循环引用不能充当独立依据');
      const target=this.#revision(match[1],Number(match[2]),source.projectId,true);
      proof={ref,projectId:source.projectId,kind:'knowledge',hash:digest(target),recordId:match[1],independentExecution:false};
    }else proof=this.#resolveEvidence?.(ref,{source,projectIds:material.projectIds});
    check(proof&&typeof proof.then!=='function'&&proof.ref===ref&&proof.projectId===source.projectId&&hex(proof.hash)
      &&['knowledge','idea','execution'].includes(proof.kind),'证据不可追溯，未启用；需要实际来源解析，不能用任意文字引用替代');
    const result={ref,projectId:proof.projectId,kind:proof.kind,hash:proof.hash,
      recordId:typeof proof.recordId==='string'?proof.recordId:'',independentExecution:proof.kind==='execution'&&proof.independentExecution===true};
    check(result.recordId&&result.recordId.length<=200,'证据缺少可追溯身份');return result;
  }
  prepare({projectId,candidateId}={}){
    this.#project(projectId);const prefix=`${projectId}:`;
    check(this.#db.prepare(`SELECT 1 FROM knowledge_dreaming_run_candidates links JOIN knowledge_dreaming_runs r ON r.id=links.run_id
      WHERE links.candidate_id=? AND substr(json_extract(r.request_json,'$.contextKey'),1,?)=? LIMIT 1`).get(candidateId,prefix.length,prefix),'候选不属于本项目的已确认整理运行');
    const card=this.#dreaming.candidate(candidateId),head=this.head(projectId),issues=[],proofs=[];
    if(card.decision!=='accepted')issues.push('候选的最新决定不是已接受');
    try{assertDreamingSources(this.#personal,card.material);}catch{issues.push('来源已变化或不可用，需要重新整理');}
    if(!card.material.projectIds.every(id=>this.#projectExists(id)))issues.push('来源项目已移除');
    if(card.initial.kind!=='cross_project_guide'&&card.material.projectIds.some(id=>id!==projectId))issues.push('不能改写其它项目的范围');
    if(['conflict','reverify'].includes(card.initial.kind)||card.material.sources.some(row=>['disputed','needs_reverification'].includes(row.verificationStatus)||Object.keys(row.relations||{}).includes('contradicts')))
      issues.push('冲突或待复核依据尚未解决；处理来源后重新整理，接受不等于解决');
    for(const source of card.material.sources){
      const binding=head.version.bindings[source.id];
      if(source.projectId===projectId&&binding&&(!binding.enabled||binding.revision!==source.revision))issues.push('来源不是当前活跃修订，需要从实际活跃版本重新整理');
      const refs=source.evidenceRefs.filter(ref=>card.draft.evidenceRefs.includes(ref));
      if(!refs.length)issues.push('有来源未保留可追溯依据');
      for(const ref of refs)try{proofs.push(this.#proof(ref,source,card.material));}catch(error){issues.push(error.message);}
    }
    if(card.initial.kind==='cross_project_guide'){
      const facts=proofs.filter(row=>row.independentExecution),owners=new Map();
      for(const fact of facts){const key=fact.recordId;if(!owners.has(key))owners.set(key,new Set());owners.get(key).add(fact.projectId);}
      if(new Set(facts.filter(row=>owners.get(row.recordId).size===1).map(row=>row.projectId)).size<2)issues.push('跨项目指南缺少两个项目的实际独立执行依据');
    }
    const common=card.material.sources[0].domains.filter(domain=>card.material.sources.every(row=>row.domains.includes(domain)));
    const payload={title:card.draft.title,content:`${card.draft.proposal}\n\n适用条件：${card.draft.applicability.join('；')}\n例外 / 边界：${card.draft.exceptions.join('；')}\n待核对：${card.draft.unknowns.join('；')}`,
      kind:'claim',scope:'project',layer:'project',projectId,domains:common,tags:['memory-activation'],verificationStatus:'unverified',
      evidenceRefs:card.draft.evidenceRefs,relations:{related_to:card.material.sources.map(row=>row.id)},sourceRef:`dreaming:${card.id}@${card.history[0]?.decisionHash||'unknown'}`};
    const state={projectId,candidateId,candidateHash:card.expectedHash,decisionHash:card.history[0]?.decisionHash??null,
      headVersionId:head.versionId,headRevision:head.revision,materialHash:card.material.inputHash,proofs,payload,issues:[...new Set(issues)]};
    return{...state,ready:state.issues.length===0,previewHash:digest(state),sources:card.material.sources,kind:card.initial.kind};
  }
  #receipt(event,duplicate=false){return{eventId:event.id,operation:event.operation,versionId:event.version_id,headRevision:event.head_revision,duplicate,currentHead:this.head(event.project_id)};}
  #prior(requestHash){return this.#db.prepare('SELECT * FROM knowledge_memory_events WHERE request_hash=?').get(requestHash);}
  #publish({projectId,head,bindings,beforeBindings,operation,actor,requestHash,details,candidate=null}){
    // 先验证所有将参与的新绑定；写入故障由最外层知识事务一并回滚。
    for(const[id,binding]of Object.entries(bindings))if(binding.enabled)this.#revision(id,binding.revision,projectId);
    const id=randomUUID(),at=this.#now(),body=canonical({contract:'active-memory/v1',projectId,parentVersionId:head.versionId,bindings,beforeBindings,candidate});
    this.#db.prepare('INSERT INTO knowledge_memory_versions(id,project_id,created_at,payload,payload_hash) VALUES(?,?,?,?,?)').run(id,projectId,at,body,sha256(body));
    this.#db.prepare('INSERT INTO knowledge_memory_heads(project_id,version_id,revision) VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET version_id=excluded.version_id,revision=excluded.revision').run(projectId,id,head.revision+1);
    const eventId=randomUUID(),audit=canonical(details);
    this.#db.prepare('INSERT INTO knowledge_memory_events(id,project_id,version_id,previous_version_id,head_revision,operation,actor,at,request_hash,details,details_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(eventId,projectId,id,head.versionId,head.revision+1,operation,actor,at,requestHash,audit,sha256(audit));
    return this.#receipt(this.#prior(requestHash));
  }
  activate({projectId,candidateId,expectedHash,attestation,actor='local-user'}={}){
    this.#project(projectId);check(hex(expectedHash),'缺少启用前检查版本');check(typeof actor==='string'&&actor.trim()&&actor.length<=80,'操作者无效');
    check(attestation?.reviewedContent===true&&attestation.conditions===true&&attestation.scope===true,'请明确核对正文、适用条件/例外和项目范围');
    const reviewed={reviewedContent:true,conditions:true,scope:true,reason:note(attestation.reason)},requestHash=digest({operation:'activate',projectId,candidateId,expectedHash,reviewed,actor});
    return this.#personal.atomicKnowledgeWrite(()=>{
      const prior=this.#prior(requestHash);if(prior)return this.#receipt(prior,true);
      const plan=this.prepare({projectId,candidateId});check(plan.previewHash===expectedHash,'启用前检查已变化，未覆盖；请重新比较');check(plan.ready,plan.issues.join('；'));
      const head=this.head(projectId),beforeBindings=structuredClone(head.version.bindings),bindings=structuredClone(head.version.bindings);
      for(const source of plan.sources)if(source.projectId===projectId){
        if(!beforeBindings[source.id])beforeBindings[source.id]={enabled:true,revision:source.revision};
        bindings[source.id]={enabled:plan.kind!=='duplicate',revision:source.revision};
      }
      const unit=this.#personal.create(plan.payload,{actor,note:`Activated reviewed dreaming ${candidateId}`});
      this.#db.prepare('INSERT INTO knowledge_memory_generated(unit_id,project_id,candidate_id,decision_hash) VALUES(?,?,?,?)').run(unit.id,projectId,candidateId,plan.decisionHash);
      bindings[unit.id]={enabled:true,revision:unit.revision};
      return this.#publish({projectId,head,bindings,beforeBindings,operation:'activate',actor,requestHash,
        candidate:{id:candidateId,decisionHash:plan.decisionHash,previewHash:expectedHash,unitId:unit.id},details:{reviewed,proofs:plan.proofs,verificationStatus:'unverified'}});
    });
  }
  rollback({projectId,expectedVersionId,expectedHeadRevision,expectedHash,reason,actor='local-user'}={}){
    this.#project(projectId);reason=note(reason);check(typeof actor==='string'&&actor.trim()&&actor.length<=80,'操作者无效');
    check(typeof expectedVersionId==='string'&&Number.isSafeInteger(expectedHeadRevision)&&expectedHeadRevision>0,'缺少待回退版本');
    check(hex(expectedHash)&&digest(this.#rollbackIdentity(projectId,expectedVersionId,expectedHeadRevision))===expectedHash,'回退预览身份无效，请重新核对');
    const requestHash=digest({operation:'rollback',projectId,expectedVersionId,expectedHeadRevision,reason,actor});
    return this.#personal.atomicKnowledgeWrite(()=>{
      const prior=this.#prior(requestHash);if(prior)return this.#receipt(prior,true);
      const head=this.head(projectId);check(head.versionId===expectedVersionId&&head.revision===expectedHeadRevision,'活跃版本已在另一处改变，未执行旧回退');
      return this.#publish({projectId,head,bindings:head.version.beforeBindings,beforeBindings:head.version.bindings,operation:'rollback',actor,requestHash,details:{reason,restoresPriorVersionId:head.version.parentVersionId}});
    });
  }
  projectRecords(projectId){
    this.#project(projectId);const result=readActiveMemory({personalStore:this.#personal,projectIds:[projectId],includeLessons:false}),head=result.heads[0];
    return{projectId,versionId:head.versionId,headRevision:head.revision,records:result.records.filter(({row})=>row.kind!=='decision').map(({row})=>row)};
  }

  history(projectId){
    this.#project(projectId);return this.#db.prepare('SELECT * FROM knowledge_memory_events WHERE project_id=? ORDER BY head_revision DESC').all(projectId).map(row=>{
      check(sha256(row.details)===row.details_hash,'记忆审计摘要不匹配');return{id:row.id,versionId:row.version_id,headRevision:row.head_revision,operation:row.operation,actor:row.actor,at:row.at,details:JSON.parse(row.details)};
    });
  }
}

// 模型读取统一经过活跃投影；完整工作台与同步仍读取原知识库，不能因回退丢失审计正文。
import { canonical, requireId, sha256 } from '../utils.mjs';
const check=(condition,message)=>{if(!condition)throw Error(message);};
const hash=value=>sha256(canonical(value));

/** 先检查当前归属及撤回状态，再读取固定修订；不能拿当前正文冒充历史引用。 */
export function readMemoryRevision(personal,id,revision,projectId,{requireCurrent=false}={}){
  check(Number.isSafeInteger(revision)&&revision>0,'所需修订号无效');
  const current=personal.db.prepare(`SELECT created_at,revision,json_extract(payload,'$.verificationStatus') status FROM personal_units
    WHERE id=? AND sync_archived_at IS NULL AND json_extract(payload,'$.scope')='project'
    AND json_extract(payload,'$.projectId')=? AND json_extract(payload,'$.kind')!='decision'`).get(id,projectId);
  check(current,'所需修订已归档、移除或归属改变，未切换版本');
  check(current.status!=='disputed','当前条目仍有未解决争议，未切换版本');
  check(!requireCurrent||current.revision===revision,'证据已有新修订，需要重新核对来源');
  const row=personal.db.prepare('SELECT payload,payload_hash,timestamp FROM personal_revisions WHERE unit_id=? AND revision=?').get(id,revision);
  check(row&&sha256(row.payload)===row.payload_hash,'所需知识修订缺失或摘要不匹配');
  const body=JSON.parse(row.payload);check(body.projectId===projectId&&body.scope==='project'&&body.kind!=='decision','旧修订不属于当前项目');
  check(current.status!=='needs_reverification'||body.verificationStatus==='needs_reverification','当前条目需要重新验证，固定旧修订不能掩盖新风险');
  return{id,revision,createdAt:current.created_at,updatedAt:row.timestamp,...body,decisionStatus:null};
}

/** 项目与领域须由宿主先授权；多项目读取使用同一个 SQLite 快照，禁止默默回落到最新行。 */
export function readActiveMemory({personalStore:personal,projectIds=[],domainIds=[],includeLessons=true,knowledgeIds=null}={}){
  projectIds=[...new Set(projectIds)].sort();domainIds=[...new Set(domainIds)].sort();
  if(knowledgeIds!==null){check(Array.isArray(knowledgeIds),'所选知识身份无效');knowledgeIds=[...new Set(knowledgeIds)];knowledgeIds.forEach(id=>requireId(id,'knowledge id'));}
  projectIds.forEach(id=>requireId(id,'project id'));domainIds.forEach(id=>requireId(id,'domain id'));
  // 兼容无 SQLite 的注入式只读测试适配器；真实宿主没有绕过活跃指针的备用读取。
  if(!personal?.db)return{records:personal?.syncRecords?.()??[],heads:[],fingerprint:hash({projectIds,domainIds,heads:[]})};
  const db=personal.db;db.exec('SAVEPOINT active_memory_read');
  try{
    const names=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('knowledge_memory_heads','knowledge_memory_versions','knowledge_memory_generated')").all().map(row=>row.name));
    check(names.size===0||names.size===3,'活跃版本结构不完整，未读取最新内容替代');
    const heads=projectIds.map(projectId=>{
      const row=names.size?db.prepare('SELECT version_id,revision FROM knowledge_memory_heads WHERE project_id=?').get(projectId):null;
      if(!row)return{projectId,versionId:null,revision:0,bindings:{},hash:null};
      const version=db.prepare('SELECT project_id,payload,payload_hash FROM knowledge_memory_versions WHERE id=?').get(row.version_id);
      check(version&&version.project_id===projectId&&sha256(version.payload)===version.payload_hash,'记忆版本摘要不匹配');
      const body=JSON.parse(version.payload);
      check(body.contract==='active-memory/v1'&&body.projectId===projectId&&body.bindings&&typeof body.bindings==='object'&&!Array.isArray(body.bindings),'活跃版本绑定无效');
      return{projectId,versionId:row.version_id,revision:row.revision,bindings:body.bindings,hash:version.payload_hash};
    });
    const clauses=[],params=[];
    if(projectIds.length){clauses.push(`(json_extract(payload,'$.scope')='project' AND json_extract(payload,'$.projectId') IN (${projectIds.map(()=>'?').join(',')}))`);params.push(...projectIds);}
    if(domainIds.length){clauses.push(`(json_extract(payload,'$.scope')='domain' AND EXISTS(SELECT 1 FROM json_each(personal_units.payload,'$.domains') d WHERE d.value IN (${domainIds.map(()=>'?').join(',')})))`);params.push(...domainIds);}
    const selection=knowledgeIds===null?'':` AND id IN (${knowledgeIds.map(()=>'?').join(',')||'NULL'})`;
    const ids=clauses.length?db.prepare(`SELECT id FROM personal_units WHERE sync_archived_at IS NULL AND (${clauses.join(' OR ')})${selection} ORDER BY id`).all(...params,...(knowledgeIds??[])):[];
    const managed=new Set(heads.flatMap(head=>Object.keys(head.bindings)));
    // 全局派生身份不可因移动归属或退回后重新变成普通记录；这里只读取身份元数据。
    const generated=new Set(names.size?db.prepare('SELECT unit_id FROM knowledge_memory_generated').all().map(row=>row.unit_id):[]);
    const records=ids.filter(({id})=>!managed.has(id)&&!generated.has(id)).map(({id})=>({kind:'knowledge',row:personal.get(id)})).filter(({row})=>!row.sourceRef?.startsWith('dreaming:'));
    for(const head of heads)for(const[id,binding]of Object.entries(head.bindings)){
      check(binding&&typeof binding.enabled==='boolean'&&Number.isSafeInteger(binding.revision)&&binding.revision>0,'活跃版本绑定无效');
      if(binding.enabled&&(knowledgeIds===null||knowledgeIds.includes(id)))records.push({kind:'knowledge',row:readMemoryRevision(personal,id,binding.revision,head.projectId)});
    }
    if(includeLessons){
      // 原知识退出活跃集合后，它曾替代的经验也不能从底层重新冒出来。
      const retiredLessons=new Set();
      for(const head of heads)for(const[id,binding]of Object.entries(head.bindings))if(!binding.enabled){
        const old=db.prepare('SELECT payload,payload_hash FROM personal_revisions WHERE unit_id=? AND revision=?').get(id,binding.revision);
        check(old&&sha256(old.payload)===old.payload_hash,'被替代来源修订缺失或摘要不匹配');
        const payload=JSON.parse(old.payload);check(payload.scope==='project'&&payload.projectId===head.projectId,'被替代来源归属不符');
        if(payload.sourceRef?.startsWith('knowledge-loop:lesson:'))retiredLessons.add(payload.sourceRef.slice('knowledge-loop:lesson:'.length));
      }
      const where=[],values=[];
      if(projectIds.length){where.push(`(scope_layer='project' AND COALESCE(json_extract(payload,'$.scope.projectId'),project_id) IN (${projectIds.map(()=>'?').join(',')}))`);values.push(...projectIds);}
      if(domainIds.length){where.push(`(scope_layer='domain' AND EXISTS(SELECT 1 FROM json_each(knowledge_lessons.payload,'$.scope.domainIds') d WHERE d.value IN (${domainIds.map(()=>'?').join(',')})))`);values.push(...domainIds);}
      const lessons=where.length?db.prepare(`SELECT id FROM knowledge_lessons WHERE sync_archived_at IS NULL AND (${where.join(' OR ')}) ORDER BY id`).all(...values):[];
      for(const item of lessons)if(!retiredLessons.has(item.id))records.push({kind:'lesson',row:personal.getLesson(item.id)});
    }
    const state=heads.map(({bindings,...head})=>head);
    const result={records,heads:state,fingerprint:hash({projectIds,domainIds,heads:state})};
    db.exec('RELEASE SAVEPOINT active_memory_read');return result;
  }catch(error){db.exec('ROLLBACK TO SAVEPOINT active_memory_read');db.exec('RELEASE SAVEPOINT active_memory_read');throw error;}
}

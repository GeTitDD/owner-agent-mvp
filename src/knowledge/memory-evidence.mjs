// 只解析应用自有审计中的精确身份，不扫描目录、不抓取 ref 中的路径或网址。
import { canonical, sha256 } from '../utils.mjs';
import { readIdeaExtractionSource } from '../knowledge-loop/idea-extraction.mjs';
import { TERMINAL } from '../execution-status.mjs';
const check=(value,message)=>{if(!value)throw Error(message);};
const fingerprint=value=>sha256(canonical(value));
const verifiedBody=row=>{check(row&&typeof row.content==='string'&&sha256(row.content)===row.content_hash,'执行证据正文缺失或摘要不匹配');return row;};

/** 宿主重新解析当前真实来源；人工原文、任务、提案和假运行均不能冒充独立实验。 */
export function createMemoryEvidenceResolver({ownerStore:owner}={}){
  check(owner?.db,'宿主证据解析缺少本机审计库');
  return(ref,{source,projectIds}={})=>{
    const projectId=source?.projectId;
    check(projectIds?.includes(projectId)&&owner.getProject(projectId),'证据项目未登记或不在本次明确范围');
    const db=owner.db;db.exec('SAVEPOINT memory_evidence_read');
    try{
      let body,recordId,independentExecution=false,kind='execution';
      const idea=/^idea:([A-Za-z0-9][A-Za-z0-9._-]{0,79})@([a-f0-9]{64})(?::([1-8]))?$/u.exec(ref);
      if(idea){
        const material=readIdeaExtractionSource({ownerStore:owner,projectId,ideaId:idea[1]});
        check(material.source.sourceHash===idea[2]&&(!idea[3]||material.evidence.some(row=>row.ref===ref)),'人工原文或证据片段已变化，需要重新核对');
        body={source:material.source,record:material.record,evidence:idea[3]?material.evidence.find(row=>row.ref===ref):material.evidence};
        kind='idea';recordId=material.record.id;
      }else{
        const match=/^(sandbox|evidence|job|attempt|patch|task):([A-Za-z0-9._-]{1,200})(?::([A-Za-z0-9._-]{1,40}))?$/u.exec(ref);
        check(match&&((match[1]==='evidence')===Boolean(match[3])),'证据引用无法解析为本机审计身份');
        const[,type,id,extra]=match;
        const table={sandbox:'owner_sandbox_runs',evidence:'owner_sandbox_runs',job:'owner_jobs',attempt:'owner_job_attempts',patch:'owner_patch_proposals',task:'owner_tasks'}[type];
        const header=type==='attempt'
          ?db.prepare('SELECT j.project_id,j.status,a.job_id FROM owner_job_attempts a JOIN owner_jobs j ON j.id=a.job_id WHERE a.id=?').get(id)
          :db.prepare(`SELECT project_id,status FROM ${table} WHERE id=?`).get(id);
        check(header?.project_id===projectId,'证据不存在或属于其它项目，未读取正文');
        if(type==='sandbox'||type==='evidence'){
          check(TERMINAL.sandbox.has(header.status),'执行尚未终结，不能作为整理启用依据');
          const run=owner.getSandboxRun(id);
          const evidence=run.evidence.map(item=>verifiedBody(owner.getSandboxEvidence(id,item.kind)));
          check(type!=='evidence'||evidence.some(item=>item.kind===extra),'所引用的运行证据不存在');
          body={run,evidence};recordId=`job:${run.job_id}`;
          independentExecution=['docker','podman','native'].includes(run.provider)&&Boolean(run.started_at&&run.finished_at)
            &&['completed','failed'].includes(run.status)&&['completed','failed'].includes(run.execution_status)
            &&evidence.length>0;
        }else if(type==='job'||type==='attempt'){
          check(TERMINAL.job.has(header.status),'执行尚未终结，不能作为整理启用依据');
          const job=owner.getJob(type==='attempt'?header.job_id:id);
          const results=owner.listJobResults(job.id).map(item=>verifiedBody(owner.getJobResult(item.id)));
          body={job,results};recordId=`job:${job.id}`;
          // 生成/分析作业只能证明发生过生成，不能证明建议经过独立运行。
        }else if(type==='patch'){
          check(TERMINAL.patch.has(header.status),'补丁尚未终结，不能作为整理启用依据');
          const patch=owner.getPatchProposal(id),artifacts=patch.artifacts.map(item=>verifiedBody(owner.getPatchArtifact(id,item.kind)));
          body={patch,artifacts};recordId=`job:${patch.job_id}`;
        }else{body=owner.getTask(id);recordId=`task:${id}`;}
      }
      const result={ref,projectId,kind,recordId,independentExecution,hash:fingerprint(body)};
      db.exec('RELEASE SAVEPOINT memory_evidence_read');return result;
    }catch(error){db.exec('ROLLBACK TO SAVEPOINT memory_evidence_read');db.exec('RELEASE SAVEPOINT memory_evidence_read');throw error;}
  };
}

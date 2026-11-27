// 整理流内表单与只读状态绑定；来源、许可、版本和决定校验都在宿主完成。
(function attach(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.OwnerShellDreaming=api;})(typeof globalThis==='undefined'?null:globalThis,()=>{
  const ids=value=>{try{const rows=JSON.parse(value);return Array.isArray(rows)?rows.filter(row=>typeof row==='string'):[];}catch{return[];}};
  const fieldsOf=node=>Object.fromEntries([...node.querySelectorAll('[data-experience-field]')].map(input=>[input.dataset.experienceField,input.value]));
  const el=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
  const request=async(action,context,values={})=>{const bridge=window.companion?.knowledge?.dreaming;if(!bridge)throw Error('整理接口未就绪，请重新打开应用');const result=await bridge({action,...context,...values});if(!result?.ok)throw Error(result?.reason||'整理操作未完成，输入保留');return result;};
  function renderForm(model,form,field){
    const values=model.editValues||{};
    if(model.editKind==='dreaming-activation'||model.editKind==='dreaming-rollback'){
      form.append(el('p','block-note',`项目：${model.rows.find(row=>row[0]==='项目')?.[1]||model.projectId}。本次操作只影响后续新提问。`));
      if(model.editKind==='dreaming-activation')for(const[key,title]of [['reviewedContent','已比较完整原文和拟启用正文'],['conditions','已核对适用条件、例外和未知'],['scope','已核对主项目及本次替代/共存范围']]){
        const row=el('label','review-field');row.append(el('span','review-field-label',title));const select=el('select','review-input');select.dataset.experienceField=key;
        for(const[value,label]of [['','尚未核对'],['yes','已核对']]){const option=el('option','',label);option.value=value;select.append(option);}select.value=values[key]||'';row.append(select);form.append(row);
      }
      field(model.editKind==='dreaming-activation'?'人工核对说明 · 为什么适合在本项目启用':'回退理由 · 为什么恢复切换前依据','reason',2000,4);return;
    }
    if(model.editKind==='dreaming'){
      if(model.dreaming?.warning){const warning=el('p','experience-error',model.dreaming.warning);warning.dataset.dreamingWarning='1';warning.setAttribute('role','alert');form.append(warning);}
      form.append(el('p','block-note','完整原文和证据在上方折叠卡中；先展开比较，再核对下方拟议结果。'));
      field('整理标题','title',160);field('拟议结果 · 尚未启用','proposal',4000,5);
      field('适用条件 · 每行一项','applicability',2400,3);field('例外 / 边界 · 每行一项','exceptions',2400,3);return;
    }
    for(const key of ['projectIds','sourceIds']){const input=el('input');input.type='hidden';input.dataset.experienceField=key;input.value=values[key]||'[]';form.append(input);}
    const projects=el('fieldset','dreaming-projects');projects.append(el('legend','','资料项目 · 当前项目始终保留'));
    for(const project of model.dreaming?.projects||[]){const label=el('label','dreaming-choice'),box=el('input');box.type='checkbox';box.dataset.dreamingProject=project.id;box.checked=ids(values.projectIds).includes(project.id);box.disabled=project.id===model.projectId;label.append(box,el('span','',`${project.name} [${project.id}]`));projects.append(label);}form.append(projects);
    const search=field('筛选知识 · 已选项不会因筛选丢失','search',200);const filter=el('button','review-action','筛选');filter.type='button';filter.dataset.dreamingFilter='1';search.append(filter);
    const count=el('p','block-note');count.dataset.dreamingCount='1';count.setAttribute('role','status');form.append(count);
    const list=el('div','dreaming-sources');list.dataset.dreamingSources='1';list.append(el('p','block-note','正在读取所选项目的知识…'));form.append(list);
    const more=el('button','review-action','加载更多知识');more.type='button';more.dataset.dreamingMore='1';form.append(more);
    const start=field('运行开始 · 留空表示立即（本机时区）','notBefore',40);start.querySelector('input').type='datetime-local';
    const minutes=field('允许开始的窗口长度（分钟，1–1440）','windowMinutes',4);minutes.querySelector('input').type='number';minutes.querySelector('input').min='1';minutes.querySelector('input').max='1440';
    const cap=field('本批最多建议条数（1–5）','maxCandidates',1);cap.querySelector('input').type='number';cap.querySelector('input').min='1';cap.querySelector('input').max='5';
    form.append(el('p','block-note','调用预算固定为本批一次模型生成；不自动重试。运行窗口结束前尚未发送则不再发送，整体超时两分钟。'));
  }
  function bindForm(node,context){
    const form=node.querySelector('.experience-form');if(!form?.querySelector('[data-dreaming-sources]'))return;
    const error=node.querySelector('[data-experience-error]'),projectField=form.querySelector('[data-experience-field=projectIds]'),sourceField=form.querySelector('[data-experience-field=sourceIds]');
    const list=form.querySelector('[data-dreaming-sources]'),more=form.querySelector('[data-dreaming-more]'),count=form.querySelector('[data-dreaming-count]');
    let version=0,page=null;
    const changed=input=>input.dispatchEvent(new Event('input',{bubbles:true}));
    const fail=message=>{error.textContent=message;error.hidden=false;};
    const sync=()=>{const chosen=new Set(ids(sourceField.value));count.textContent=`已选 ${chosen.size}/20 条；可能有已选项不在当前页，发送前会完整预览。${page?` 当前筛选共 ${page.total} 条。`:''}`;for(const box of form.querySelectorAll('[data-dreaming-source]')){box.checked=chosen.has(box.dataset.dreamingSource);box.disabled=!box.checked&&chosen.size>=20;}};
    const load=async(append=false)=>{
      const current=++version;more.disabled=true;
      if(!append)list.replaceChildren(el('p','block-note','正在读取所选范围…'));
      else for(const box of list.querySelectorAll('input'))box.disabled=true;
      const projectIds=ids(projectField.value);if(!projectIds.includes(context.projectId)){projectIds.push(context.projectId);projectField.value=JSON.stringify(projectIds);}
      for(const box of form.querySelectorAll('[data-dreaming-project]'))box.checked=projectIds.includes(box.dataset.dreamingProject);
      try{
        const result=await request('sources',context,{projectIds,search:fieldsOf(form).search||'',offset:append&&page?page.offset+page.items.length:0});
        if(current!==version||!form.isConnected)return;page=result.page;if(!append)list.replaceChildren();
        const present=new Set([...list.querySelectorAll('[data-dreaming-source]')].map(box=>box.dataset.dreamingSource));
        for(const row of page.items){if(present.has(row.id))continue;const label=el('label','dreaming-choice'),box=el('input');box.type='checkbox';box.dataset.dreamingSource=row.id;
          label.append(box,el('span','',`${row.title} · r${row.revision}\n${row.projectName} [${row.projectId}]`));list.append(label);}
        if(!list.children.length)list.append(el('p','block-note','没有匹配的项目知识；可调整筛选，或先用 /经验 审阅并沉淀知识。'));
        more.hidden=!page.hasMore;sync();
      }catch(problem){if(current===version&&form.isConnected)fail(problem.message);}finally{if(current===version)more.disabled=false;}
    };
    form.addEventListener('change',event=>{
      if(event.target.matches('[data-dreaming-project]')){
        projectField.value=JSON.stringify([...form.querySelectorAll('[data-dreaming-project]:checked')].map(box=>box.dataset.dreamingProject));sourceField.value='[]';changed(projectField);changed(sourceField);sync();void load();
      }else if(event.target.matches('[data-dreaming-source]')){const chosen=new Set(ids(sourceField.value));if(event.target.checked)chosen.add(event.target.dataset.dreamingSource);else chosen.delete(event.target.dataset.dreamingSource);sourceField.value=JSON.stringify([...chosen]);changed(sourceField);sync();}
    });
    form.querySelector('[data-dreaming-filter]').addEventListener('click',()=>void load());more.addEventListener('click',()=>void load(true));
    form.addEventListener('dreaming-restore',()=>{sync();void load();});sync();void load();
  }
  const monitors=new Map();
  function watch(node,context){
    if(!node.dataset.dreamingRunId)return;
    const runId=node.dataset.dreamingRunId,key=`${context.sessionId}:${context.projectId}:${runId}`;
    let group=monitors.get(key);if(group){group.nodes.add(node);return;}
    group={nodes:new Set([node])};monitors.set(key,group);
    const tick=async()=>{
      for(const target of group.nodes)if(!target.isConnected)group.nodes.delete(target);
      if(!group.nodes.size){monitors.delete(key);return;}
      let terminal=false;
      try{const result=await request('status',context,{runId});terminal=result.status.terminal;
        for(const target of group.nodes){const live=target.querySelector('[data-dreaming-live]');if(live)live.textContent=result.status.state;const button=target.querySelector('[data-receipt-action=dreaming-status]');if(button&&result.status.status==='succeeded')button.textContent='查看整理结果';}
      }catch(error){terminal=true;for(const target of group.nodes){const live=target.querySelector('[data-dreaming-live]');if(live)live.textContent=`状态未更新：${error.message}。可重新打开核对。`;}}
      if(terminal)monitors.delete(key);else setTimeout(tick,1000);
    };
    setTimeout(tick,100);
  }
  async function review({action,card,node,context}){
    if(card.projectId!==context.projectId)throw Error('先切回整理所属项目，当前输入保留');
    await node.experienceDraft?.flush?.();
    if(action==='dreaming-memory-later')return{label:'稍后核对',reply:{text:'人工说明已保留为本机草稿；没有启用或回退，可从原卡继续核对。',blocks:[]}};
    if(action==='dreaming-memory-activate'||action==='dreaming-memory-rollback'){
      const result=await request(action==='dreaming-memory-activate'?'memory-activate':'memory-rollback',context,{candidateId:card.proposalId,expectedHash:card.expectedHash,versionId:card.dreaming?.versionId,headRevision:card.dreaming?.headRevision,values:fieldsOf(node)});
      try{await node.experienceDraft?.clear?.();}catch{/* 已落盘回执不能被草稿清理故障伪装成失败。 */}
      return{label:action==='dreaming-memory-activate'?'已明确启用':'已明确回退',reply:result.reply};
    }
    if(action==='dreaming-later')return{label:'稍后处理',reply:{text:'已保留本机草稿；没有发送资料或保存接受/拒绝决定。可从 /整理记忆 继续。',blocks:[]}};
    if(action==='dreaming-preview'){
      const values=fieldsOf(node);if(values.notBefore){const date=new Date(values.notBefore);if(!Number.isFinite(date.getTime()))throw Error('运行开始时间无效');values.notBefore=date.toISOString();}
      const result=await request('preview',context,{values});return{label:'已预览，尚未发送',reply:result.reply};
    }
    if(action==='dreaming-confirm'||action==='dreaming-cancel-preview'){
      const result=await request(action==='dreaming-confirm'?'confirm':'cancel-preview',context,{token:card.dreaming?.token,confirmed:action==='dreaming-confirm'});
      return{label:action==='dreaming-confirm'?'已明确确认本批发送':'已取消发送',reply:result.reply};
    }
    if(action==='dreaming-accept'||action==='dreaming-reject'){
      const result=await request('decide',context,{candidateId:card.proposalId,decision:action==='dreaming-accept'?'accepted':'rejected',expectedHash:card.expectedHash,expectedRevision:card.expectedDecisionRevision,values:fieldsOf(node)});
      await node.experienceDraft?.clear?.();return{label:action==='dreaming-accept'?'已接受为待启用':'已拒绝整理建议',reply:result.reply};
    }
    throw Error('未知整理动作');
  }
  async function receipt({action,card,context}){
    const value=card.dreaming||{};let name='';const input={};
    if(action.startsWith('dreaming-memory-')){name=action.slice('dreaming-'.length);Object.assign(input,{candidateId:value.candidateId,versionId:value.versionId,headRevision:value.headRevision,offset:value.offset||0});}
    else if(action==='dreaming-setup')name='setup';else if(action==='dreaming-history'){name='overview';input.includeDecided=!value.includeDecided;}
    else if(action==='dreaming-compare'){name='compare';input.candidateId=value.candidateId;}
    else if(action==='dreaming-decisions'){name='decisions';input.candidateId=value.candidateId;input.offset=value.offset||0;}
    else if(['dreaming-status','dreaming-pause','dreaming-resume','dreaming-cancel-run'].includes(action)){name='run';input.runId=value.runId;input.operation=({'dreaming-pause':'pause','dreaming-resume':'resume','dreaming-cancel-run':'cancel'})[action]||'';}
    else throw Error('未知整理动作');
    return(await request(name,context,input)).reply;
  }
  return{renderForm,bindForm,watch,review,receipt,fieldsOf,ids};
});

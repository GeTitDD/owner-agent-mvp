// 外部来源留在原线程卡片里；选择会话头、确认正文和停止读取都是独立可见动作。
(function attach(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.OwnerThreadExternal=api;})(typeof globalThis==='undefined'?null:globalThis,()=>{
 const create=ctx=>{
  const bridge=window.companion?.developmentThreads,states=new Map();
  const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
  const time=value=>value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'时间未知';
  const mount=(node,{thread,items=[],available=true,onChanged,key})=>{
   const stateKey=key+':'+thread.id;let state=states.get(stateKey);
   if(!state){state={preview:null,error:'',notice:'',busy:false,version:0,open:{},originals:{},consent:false,ownershipConfirmed:false,ownershipReason:''};states.set(stateKey,state);}
   if(state.busy)state.notice='';state.version++;state.busy=false;const alive=version=>node.isConnected&&state.version===version;
   const button=(label,action,name)=>{const b=el('button','review-action',label);b.type='button';b.dataset.externalAction=name;b.disabled=state.busy;b.addEventListener('click',action);return b;};
   const message=(text,tone='status')=>{const p=el('p',tone==='alert'?'thread-error':'block-note',text);p.setAttribute('role',tone);return p;};
   const errorText=error=>window.OwnerDevelopmentThreads.errorText(error);
   const perform=async(action,success,{refreshOnError=false}={})=>{
    if(state.busy)return;const version=++state.version;state.busy=true;state.error='';state.notice='正在处理…';
    const status=node.querySelector('[data-external-status]');status.replaceChildren(message(state.notice));
    node.querySelectorAll('button').forEach(b=>{b.disabled=true;});
    try{
     const result=await action();
     if(!alive(version)){if(result?.token)void bridge.externalCancel({id:thread.id,token:result.token}).catch(()=>{});return;}
     state.busy=false;state.notice='';await success(result);
    }catch(error){
     if(!alive(version))return;state.busy=false;state.error=errorText(error);state.notice='';
     if(refreshOnError)await onChanged();else{draw();node.querySelector('[data-external-status]')?.scrollIntoView({block:'center'});}
    }
   };
   const choose=(sourceId='')=>{void perform(()=>bridge.externalPick({id:thread.id,sourceId}),result=>{
    if(result.canceled){state.notice='已取消选择；未读取消息正文，也未保存授权。';draw();return;}
    if(state.preview)void bridge.externalCancel({id:thread.id,token:state.preview.token}).catch(()=>{});
    state.preview=result;state.consent=false;state.ownershipConfirmed=false;state.ownershipReason='';draw();
    node.querySelector('[data-external-preview]')?.scrollIntoView({block:'start'});
   });};
   const drawPreview=()=>{
    const p=state.preview,box=el('section','external-preview');box.dataset.externalPreview='1';
    box.append(el('h5','','核对所选会话头'));
    const ownership=message(p.ownership==='matched'?'归属核对：工作目录与线程主项目匹配。'
     :p.ownership==='mismatch'?'会话工作目录属于其它项目，不能关联到本线程；尚未读取正文。'
      :'会话归属未知，需要额外人工指认与理由；尚未读取正文。',p.ownership==='mismatch'?'alert':'status');
    ownership.dataset.externalOwnershipStatus='1';box.append(ownership,message(p.scope));
    const details=el('dl','thread-notes');
    for(const [name,value]of [['文件（仅此一个）',p.file],['会话 ID',p.sessionId],['会话工作目录',p.cwd||'未提供'],['线程主项目',p.projectName],['会话时间',time(p.at)],['归属核对',p.ownership==='matched'?'工作目录与主项目匹配':p.ownership==='mismatch'?'不匹配：属于其它项目，不能确认':'未知：需要额外人工指认']])details.append(el('dt','',name),el('dd','',value));
    box.append(details);
    if(p.replaces)box.append(message('此次确认将建立新关联版本并停止旧关联；旧时间与引用指针保留。'));
    if(p.ownership==='unknown'){
     const label=el('label','external-check'),check=el('input','');check.type='checkbox';check.checked=state.ownershipConfirmed;check.dataset.externalOwnership='1';
     check.addEventListener('change',()=>{state.ownershipConfirmed=check.checked;syncConfirm();});
     label.append(check,document.createTextNode('我已核对会话 ID，人工确认它属于此线程主项目'));box.append(label);
     const reason=el('label','thread-field','人工指认理由'),input=el('textarea','');input.rows=2;input.maxLength=500;input.value=state.ownershipReason;input.dataset.externalReason='1';
     input.addEventListener('input',()=>{state.ownershipReason=input.value;syncConfirm();});reason.append(input);box.append(reason);
    }
    const consent=el('label','external-check'),check=el('input','');check.type='checkbox';check.dataset.externalConsent='1';check.checked=state.consent;
    check.addEventListener('change',()=>{state.consent=check.checked;syncConfirm();});
    consent.append(check,document.createTextNode('允许在打开或核对本线程时读取此文件的对话正文；不发给模型或外部服务'));box.append(consent);
    const actions=el('div','thread-list');
    const confirm=button(p.replaces?'确认读取并建立新关联版本':'确认读取正文并关联',()=>{
     void perform(()=>bridge.externalApprove({id:thread.id,token:p.token,expectedRevision:p.revision,consent:state.consent,ownershipConfirmed:state.ownershipConfirmed,ownershipReason:state.ownershipReason}),async()=>{
      state.preview=null;state.notice='已明确授权这一个文件；来源正文不会自动加入模型上下文。';await onChanged();
     });
    },'approve');
    const syncConfirm=()=>{confirm.disabled=state.busy||!state.consent||p.ownership==='mismatch'||(p.ownership==='unknown'&&(!state.ownershipConfirmed||!state.ownershipReason.trim()));};
    syncConfirm();actions.append(confirm,button('取消此次选择',()=>{void perform(()=>bridge.externalCancel({id:thread.id,token:p.token}),()=>{state.preview=null;state.notice='已取消；未读取消息正文或保存授权。';draw();});},'cancel'));
    box.append(actions);return box;
   };
   const drawSource=source=>{
    const box=el('section','external-source');box.dataset.externalId=source.id;
    const labels={waiting:'已授权，等待读取',ready:'本次读取成功',paused:'已停止读取',error:'本次读取失败','needs-confirmation':'文件变化，需重新确认',superseded:'已由新关联版本替代'};
    box.append(el('h5','',source.label),message(labels[source.state]||'来源状态未知'));
    const meta=el('details','external-file-details');meta.append(el('summary','','文件、会话与读取范围'));
    meta.append(message(source.file),message('Codex 会话 '+source.sessionId+' · '+(source.ownership==='matched'?'按工作目录核对':'人工指认：'+(source.ownershipReason||'理由未记录'))));
    if(source.cwd)meta.append(message('会话工作目录：'+source.cwd));
    meta.append(message(source.coverage?.note||'尚未形成成功窗口；不代表没有对话'));
    if(source.coverage?.clipped)meta.append(message('仅有最近窗口，更早资料不在此次覆盖内。'));
    if(source.coverage?.unfinishedBytes)meta.append(message('文件末尾有未完成行，本次未采用。'));
    box.append(meta,message('上次成功：'+(source.lastSuccessAt?time(source.lastSuccessAt):'尚无成功读取')+' · 保留 '+source.refs.length+' 条引用指针'));
    if(source.error)box.append(message(source.error,'alert'));
    if(!source.messages?.length)box.append(message(source.lastSuccessAt?'正文本次未展示；上次成功时间与引用指针仍保留，可核对状态后重试。':'尚无可展示原文；读取失败与没有对话是不同状态。'));
    for(const ref of source.messages||[]){
     const detail=el('details','thread-source external-original'),refKey=source.id+':'+ref.offset+':'+ref.hash;detail.dataset.externalRef=String(ref.offset);
     const summary=el('summary','',(ref.role==='user'?'用户原文':'助手原文')+' · '+time(ref.at)+' · 打开来源');
     summary.append(el('span','thread-source-preview',ref.excerpt.slice(0,110)+(ref.excerpt.length>110?'…':'')));detail.append(summary);
     const content=el('div','');detail.append(content);
     const showOriginal=text=>content.replaceChildren(message('这是当时对话的原文，不证明执行结果；未发送给模型。'),el('blockquote','',text));
     // 引用摘要和授权均由刚完成的简报核对；同版本原文只在本窗口保留，避免重画时展开区塌缩。
     if(state.open[refKey]&&state.originals[refKey])showOriginal(state.originals[refKey]);
     detail.addEventListener('toggle',()=>{
      state.open[refKey]=detail.open;if(!detail.open)return;
      if(!state.originals[refKey])content.replaceChildren(message('正在核对文件身份与原文摘要…'));
      else showOriginal(state.originals[refKey]);
      content.setAttribute('aria-busy','true');
      void bridge.externalSource({id:thread.id,sourceId:source.id,offset:ref.offset,hash:ref.hash}).then(original=>{
       if(!detail.isConnected||!detail.open)return;
       state.originals[refKey]=original.text;showOriginal(original.text);content.setAttribute('aria-busy','false');
      }).catch(error=>{if(detail.isConnected){delete state.originals[refKey];content.setAttribute('aria-busy','false');content.replaceChildren(message(errorText(error)+' 收起后可重新展开重试。','alert'));}});
     });
     if(state.open[refKey])detail.open=true;box.append(detail);
    }
    if(!source.superseded){
     const actions=el('div','thread-list');
     actions.append(button('核对最新文件',()=>{void perform(()=>Promise.resolve(),()=>onChanged());},'refresh'));
     actions.append(button(source.pauseNotPersisted?'重试保存停止':source.enabled?'停止读取此文件':'恢复读取同一文件',()=>{
      void perform(()=>bridge.externalConfigure({id:thread.id,sourceId:source.id,expectedRevision:thread.revision,enabled:source.pauseNotPersisted?false:!source.enabled}),()=>onChanged(),{refreshOnError:true});
     },'configure'));
     actions.append(button('重新选择并确认',()=>choose(source.id),'replace'));box.append(actions);
    }
    return box;
   };
   const draw=()=>{
    node.replaceChildren();node.className='thread-external';node.dataset.threadExternal=thread.id;
    node.append(el('h4','','外部会话来源'),message('只读取你选择并确认的单个 Codex .jsonl 文件，不扫描个人目录；正文读取与模型外发分别授权，本入口不外发。'));
    const status=el('div','');status.dataset.externalStatus='1';if(state.error)status.append(message(state.error,'alert'));else if(state.notice)status.append(message(state.notice));node.append(status);
    if(!available){node.append(message('外部文件服务未就绪；内部会话仍可使用，未读取外部正文。','alert'));return;}
    node.append(button('选择 Codex 文件（先只核对会话头）',()=>choose(),'pick'));
    if(state.preview)node.append(drawPreview());
    const current=items.filter(s=>!s.superseded),history=items.filter(s=>s.superseded);
    if(!current.length)node.append(message('尚未授权任何外部文件。选择文件、取消或查看会话头都不会读取消息正文。'));
    current.forEach(source=>node.append(drawSource(source)));
    if(history.length){const old=el('details','external-history');old.append(el('summary','','旧关联与保留引用（'+history.length+'）'));history.forEach(source=>old.append(drawSource(source)));node.append(old);}
   };
   draw();
  };
  return{mount};
 };
 return{create};
});

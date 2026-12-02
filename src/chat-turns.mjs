// 对话轮次统一管理执行顺序；桌面只传用户选择并展示结果，不拼记忆、历史或模型上下文。
import fs from 'node:fs';
import {ChatPermissions} from './chat-permissions.mjs';
import {randomUUID} from 'node:crypto';
import {recallExperience} from './knowledge/recall.mjs';
import {recallQueryOf} from './knowledge/recall-query.mjs';
import {chatReferenceTurnIsCurrent,recordCompletedChatReferences} from './knowledge/chat-references.mjs';

const failed=(category,answer)=>({ok:false,status:'error',category,answer});
const aborted=answer=>({ok:false,status:'aborted',answer:answer||''});

/**
 * Interface：send / cancel / steer / rewind；dispose 结束宿主生命周期。
 * send 的 sessionId 解析实际范围，sourceSeq 指向界面已保存的问题，重试不重复保存问题。
 * 显示文本仍由 ChatSessionStore 保存；本 Module 负责模型执行与知识引用，不制造跨库事务。
 * 同一会话只允许一个执行轮次；回调接收带 turnId 的事件，完成/关闭后不会再收到增量。
 * 模型准备异常按原调用契约拒绝 Promise，范围和记忆不可用返回可恢复的明确结果。
 */
export class ChatTurns {
  #owner;#personal;#chats;#getBackend;#getModel;#globalRoot;
  #active=new Map();
  #closed=false;
  #permissions=new ChatPermissions();

  // 本地存储使用实际 Module；只有模型创建随生产/测试变化，沿用现有可注入 Adapter。
  constructor({ownerStore,personalStore,chats,getBackend,getModel,globalRoot}={}) {
    this.#owner=ownerStore;this.#personal=personalStore;this.#chats=chats;
    this.#getBackend=getBackend;this.#getModel=getModel;this.#globalRoot=globalRoot;
  }

  #context(input) {
    const sessionId=String(input.sessionId??'').trim();
    const session=sessionId?this.#chats.getSession(sessionId,{limit:1}):null;
    if(sessionId&&(!session||session.deletedAt||session.deleted_at))throw Error('原会话不可用，请返回有效会话；未发送问题。');
    const projectId=String(input.projectId??session?.viewProjectId??session?.projectId??'').trim();
    if(session&&String(session.viewProjectId??session.projectId??'')!==projectId)throw Error('会话范围已改变，请回到原会话重新核对；未发送问题。');
    const row=projectId?this.#owner.getProject(projectId):null;
    if(projectId&&!row)return{sessionId,projectId,project:null};
    if(!row)fs.mkdirSync(this.#globalRoot,{recursive:true});
    return{sessionId,projectId,project:row?{id:row.id,root:row.root??'',domain:row.domain??''}:{id:'global',root:this.#globalRoot,domain:''}};
  }

  // 合并只属于当前轮次的增量；终态后忽略迟到事件，停止时仍允许刷出已产生的部分。
  #events(turnId,emit) {
    let pending='',timer=null,terminal=false;
    const send=payload=>{if(!this.#closed)try{emit({turnId,...payload});}catch{/* 窗口或订阅者关闭不改变模型结果，也不能阻断轮次清理。 */}};
    const flush=()=>{
      if(timer){clearTimeout(timer);timer=null;}
      if(pending){const text=pending;pending='';send({type:'delta',text});}
    };
    const event=payload=>{
      if(terminal||this.#closed)return;
      if(payload?.type==='delta'){
        pending+=String(payload.text??'');
        if(pending.length>=80)flush();else if(!timer)timer=setTimeout(flush,50);
        return;
      }
      flush();send(payload);
      if(['turn-done','turn-error','turn-aborted'].includes(payload?.type))terminal=true;
    };
    return{event,finish(){flush();terminal=true;}};
  }

  /** 同一 turnId/会话执行期不能重入；startCancelled 在任何模型准备之前生效。 */
  async send(input={},emit=()=>{}) {
    if(this.#closed)return failed('session-error','应用正在退出，本轮未发送。');
    const turnId=String(input.turnId??'').trim()||randomUUID();
    if(this.#active.has(turnId))return failed('busy','这一轮已经在执行，未重复发送。');
    let context;
    try{context=this.#context(input);}catch(error){return failed('session-error',error.message);}
    if(!context.project?.root)return failed('no-project','项目已不存在，请重新选择已登记项目。');
    const sameSession=[...this.#active.values()].some(entry=>entry.context.sessionId===context.sessionId&&entry.context.projectId===context.projectId);
    if(sameSession)return failed('busy','这一会话正在回答，请先完成或停止当前轮次。');
    const controller=new AbortController(),events=this.#events(turnId,emit);
    const entry={context,controller,events,backend:null,model:this.#getModel()||''};
    this.#active.set(turnId,entry);
    if(input.startCancelled===true)controller.abort();
    try{
      if(controller.signal.aborted)return aborted();
      entry.backend=await this.#getBackend();
      if(controller.signal.aborted||this.#closed)return aborted();
      let memory;
      try{
        memory=recallExperience({ownerStore:this.#owner,personalStore:this.#personal,projectId:context.projectId,
          query:recallQueryOf(String(input.question??'')),linkedProjects:input.linkedProjects});
      }catch(error){return failed('memory-unavailable',`本轮活跃记忆无法读取：${String(error?.message||'固定来源不可用').slice(0,600)}。尚未向模型发送本轮问题。请从 /整理记忆 核对当前版本或回退，处理后可重试原问题。`);}
      const history=context.sessionId?this.#chats.historyForPrompt(context.sessionId,{beforeSeq:Number(input.sourceSeq),fullLatestAssistant:/^\/skill:(?:[^\s]*[:/])?bro(?:\s|$)/u.test(String(input.question||'')),
        isReferenceCurrent:referencedTurn=>chatReferenceTurnIsCurrent({personalStore:this.#personal,memory,turnId:referencedTurn,sessionId:context.sessionId,projectId:context.projectId})}):[];
      if(controller.signal.aborted||this.#closed)return aborted();
      let result=await entry.backend.askStream({project:context.project,model:entry.model,sessionId:context.sessionId,
        question:String(input.question??''),memory,history,signal:controller.signal,onEvent:events.event,
        executionAccess:{authorize:args=>this.#permissions.authorize({...args,sessionId:context.sessionId,projectId:context.projectId,root:context.project.root,emit:events.event})}});
      if(controller.signal.aborted||this.#closed)result={...result,...aborted(result?.answer)};
      if(!this.#closed){
        const referenceTracking=recordCompletedChatReferences({personalStore:this.#personal,memory,result,turnId,sessionId:context.sessionId,projectId:context.projectId});
        if(result.memory)result.memory.referenceTracking=referenceTracking;
      }
      return result;
    }finally{
      events.finish();
      if(this.#active.get(turnId)===entry)this.#active.delete(turnId);
    }
  }

  permission(input={}){const entry=this.#active.get(String(input.turnId||''));if(!entry||entry.controller.signal.aborted)return{accepted:false};return this.#permissions.answer({...input,sessionId:entry.context.sessionId});}
  revoke(sessionId){this.#permissions.revoke(String(sessionId||''));return{revoked:true};}

  cancel(turnId) {
    const entry=this.#active.get(String(turnId??''));
    if(!entry)return{aborted:false};
    entry.controller.abort();return{aborted:true};
  }

  async steer(turnId,text) {
    const entry=this.#active.get(String(turnId??'')),question=String(text??'').trim();
    if(!entry?.backend||!question||entry.controller.signal.aborted)return{steered:false,reason:!question?'empty':entry&&!entry.controller.signal.aborted?'starting':'no-active-turn'};
    entry.events.event({type:'turn-reset'});
    return entry.backend.steer({project:entry.context.project,model:entry.model,sessionId:entry.context.sessionId,question});
  }

  async rewind(input={}) {
    if(this.#closed)return{rewound:false,text:'',pi:false,reason:'closed'};
    let context;
    try{context=this.#context(input);}catch{return{rewound:false,text:'',pi:false,reason:'no-session'};}
    if([...this.#active.values()].some(entry=>entry.context.sessionId===context.sessionId))return{rewound:false,text:'',pi:false,reason:'busy'};
    let fromPi={rewound:false,reason:''},local=null;
    try{const backend=await this.#getBackend();if(!this.#closed)fromPi=await backend.rewindLast({project:context.project,sessionId:context.sessionId,model:this.#getModel()||''});}
    catch{fromPi={rewound:false,reason:'error'};}
    if(this.#closed)return{rewound:false,text:'',pi:false,reason:'closed'};
    try{local=this.#chats.removeLastTurn({sessionId:context.sessionId});}catch{/* 模型缓存与会话库分别恢复，不冒充跨库事务。 */}
    return{rewound:Boolean(fromPi?.rewound||local),text:String(local?.text??fromPi?.text??''),pi:Boolean(fromPi?.rewound),reason:String(fromPi?.reason??'')};
  }

  dispose() {
    this.#closed=true;this.#permissions.close();
    for(const entry of this.#active.values()){entry.controller.abort();entry.events.finish();}
    this.#active.clear();
  }
}

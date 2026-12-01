// 连接测试只发送固定短句；不创建 AgentSession、不注册工具，也不读取项目、历史或记忆。
import {createPiModelRuntime} from './pi-model-catalog.mjs';
const messages={missing:'先选择一个模型。',unknown:'模型不在本地目录中，请刷新目录或核对自定义配置。',credentials:'未检测到该服务商的凭据，请按下方说明配置并重启应用。',confirmation:'请通过测试按钮明确确认发送固定短请求。',busy:'另一项连接测试正在进行，请先取消或等待结束。',cancelled:'已取消连接测试；配置和草稿未改变。',timeout:'测试超时，请核对网络、服务地址后重试。',auth:'服务商拒绝鉴权，请检查凭据与账户权限。',quota:'服务商限制请求或额度不足，请核对账户后重试。',network:'暂时无法连接，请检查网络与服务地址后重试。',response:'已连接到服务商，但未获得有效模型回复，请核对模型与协议。',config:'模型配置无法读取，请核对 models.json 后刷新目录。',error:'连接测试未完成，请核对模型、协议和服务地址后重试。'};
const result=(state,extra={})=>({state,message:messages[state]||'',...extra});
function errorState(error){
  const value=String(error?.message??error??'');
  if(/401|403|unauthorized|authentication|api.?key|forbidden/iu.test(value))return'auth';
  if(/429|quota|rate.?limit|额度|余额/iu.test(value))return'quota';
  if(/fetch|network|socket|connection|ENOTFOUND|ECONN|DNS/iu.test(value))return'network';
  return'error';
}
export class ModelConnection {
  #active=null;
  constructor({runtimeFactory=createPiModelRuntime,timeoutMs=15000,clock=()=>Date.now()}={}){this.runtimeFactory=runtimeFactory;this.timeoutMs=timeoutMs;this.clock=clock;}
  async test({requestId,model,confirmed=false}={}){
    const id=typeof model==='string'?model.trim():'';
    if(!id)return result('missing');
    if(id.length>200||!id.includes('/')||/[\x00-\x1f]/u.test(id))return result('unknown');
    if(confirmed!==true)return result('confirmation');
    if(typeof requestId!=='string'||!requestId||requestId.length>100)return result('error');
    if(this.#active)return result('busy');
    const controller=new AbortController(),began=this.clock();let timer;
    const entry={requestId,controller,timedOut:false};this.#active=entry;
    const cancelled=new Promise(resolve=>controller.signal.addEventListener('abort',()=>resolve(result(entry.timedOut?'timeout':'cancelled')),{once:true}));
    timer=setTimeout(()=>{entry.timedOut=true;controller.abort();},this.timeoutMs);
    const run=async()=>{
      try{
        const runtime=await this.runtimeFactory();if(controller.signal.aborted)return result('cancelled');
        if(runtime.getError?.())return result('config');
        const split=id.indexOf('/'),selected=runtime.getModel(id.slice(0,split),id.slice(split+1));
        if(!selected)return result('unknown');
        if(!runtime.hasConfiguredAuth(selected.provider))return result('credentials');
        const reply=await runtime.completeSimple(selected,{messages:[{role:'user',content:'Reply with OK only.',timestamp:this.clock()}]},
          {signal:controller.signal,maxTokens:32,reasoning:'off'});
        if(controller.signal.aborted)return result('cancelled');
        if(reply?.stopReason==='error'||reply?.errorMessage)return result(errorState(reply.errorMessage));
        if(reply?.stopReason==='aborted')return result('cancelled');
        if(!reply?.content?.some(part=>part.type==='text'&&part.text?.trim()))return result('response');
        return result('verified',{message:'已收到模型回复，连接测试成功。尚未保存的模型选择仍需点击保存；测试不代表回答质量或未来连接始终可用。',testedAt:this.clock(),durationMs:Math.max(0,this.clock()-began)});
      }catch(error){return result(controller.signal.aborted?'cancelled':errorState(error));}
    };
    try{return{...await Promise.race([run(),cancelled]),model:id,requestId};}
    finally{clearTimeout(timer);if(this.#active===entry)this.#active=null;}
  }
  cancel(requestId){
    if(this.#active?.requestId!==requestId)return{cancelled:false};
    this.#active.controller.abort();return{cancelled:true};
  }
  dispose(){this.#active?.controller.abort();}
}

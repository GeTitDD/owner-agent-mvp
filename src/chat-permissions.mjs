// 授权只由宿主确认结果建立，绑定会话、项目真实路径和具体操作；模型不能声明 granted。
import fs from 'node:fs';
import {redactExecutionText} from './chat-execution-tools.mjs';
import {createHash,randomUUID} from 'node:crypto';
const cancelled=()=>Object.assign(Error('授权等待已取消'),{name:'AbortError'});
export class ChatPermissions {
  #grants=new Map();#pending=new Map();#closed=false;
  async authorize({sessionId,projectId,root,kind,scope,title,detail,signal,emit,remember=true}={}){
    if(this.#closed||signal?.aborted)throw cancelled();
    const realRoot=fs.realpathSync(root);
    if(!sessionId||!projectId||projectId==='global')throw Error('执行能力需要先选择已登记项目与有效会话。');
    const identity=fs.statSync(realRoot);
    const key=createHash('sha256').update(JSON.stringify([sessionId,projectId,realRoot,identity.dev,identity.ino,kind,scope])).digest('hex');
    if(this.#grants.has(key))return{approved:true,remembered:true};
    const requestId=randomUUID();
    const result=await new Promise((resolve,reject)=>{
      const finish=(answer,error)=>{signal?.removeEventListener('abort',abort);this.#pending.delete(requestId);error?reject(error):resolve(answer);};
      const abort=()=>finish(null,cancelled());
      this.#pending.set(requestId,{sessionId,key,remember,finish});signal?.addEventListener('abort',abort,{once:true});
      emit?.({type:'permission',requestId,kind,title,detail:redactExecutionText(detail),projectId,root:realRoot,remember});
      if(signal?.aborted)abort();
    });
    if(this.#closed||signal?.aborted)throw cancelled();
    if(fs.realpathSync(root)!==realRoot||fs.statSync(realRoot).dev!==identity.dev||fs.statSync(realRoot).ino!==identity.ino)throw Error('项目路径已变化，本次授权无效，请重试。');
    if(!result.approved)throw Error('用户未授权此操作；没有执行，请说明未完成，不要换工具绕过。');
    if(result.remember===true&&remember)this.#grants.set(key,{sessionId,projectId,root:realRoot});
    return result;
  }
  answer({requestId,sessionId,approved,remember=false}={}){
    const request=this.#pending.get(requestId);if(!request||request.sessionId!==sessionId)return{accepted:false};
    request.finish({approved:approved===true,remember:remember===true});return{accepted:true};
  }
  revoke(sessionId){for(const request of [...this.#pending.values()])if(request.sessionId===sessionId)request.finish({approved:false});for(const [key,value] of this.#grants)if(value.sessionId===sessionId)this.#grants.delete(key);}
  close(){this.#closed=true;for(const value of [...this.#pending.values()])value.finish(null,cancelled());this.#grants.clear();}
}

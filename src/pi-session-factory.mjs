// PiSessionFactory contract + production adapter for the installed Pi SDK.
//
//   factory.create({cwd, model?}) -> session adapter:
//     { sessionId(): string, prompt(text): Promise<void>, abort(): void|Promise,
//       activeTools(): string[]|null, getLastText(): string, model: string, dispose(): void }
//
// Isolation policy (verified empirically against SDK 1.5.0):
// - The DEFAULT resource loader pulls in the user's global agent directory AND discovers
//   project-local `.pi/extensions` from cwd; on this machine the global dir alone loaded
//   21 extension tools into a noTools:true session. We therefore build every session with
//   an explicitly disabled loader (noExtensions/noSkills/noPromptTemplates/noThemes/
//   noContextFiles) AND a fresh empty per-attempt agentDir; measured active tool set is [].
// - activeTools() returns null when the SDK offers no way to enumerate tools; the worker
//   must treat null as "unknown" and fail closed.
// - Model credentials still resolve through the SDK default auth chain (env / global auth
//   store). They are required for billing/auth only and carry no behavioral configuration.
import path from 'node:path';
import os from 'node:os';
import { mkdtempSync,rmSync } from 'node:fs';
import { resolvePiModel } from './pi-model-catalog.mjs';

export const DefaultPiSessionFactory={
  async create({cwd,model,signal,singleCall=false}={}){
    const sdk=await import('@earendil-works/pi-coding-agent');
    // Per-attempt empty agentDir: no global extensions, skills, settings or MCP servers.
    const agentDir=mkdtempSync(path.join(os.tmpdir(),'owner-pi-agent-'));
    const created=(async()=>{
      // Explicitly disable ALL resource discovery (global + project-local):
      // extensions, skills, prompt templates, themes and context files (AGENTS.md etc.).
      const loader=new sdk.DefaultResourceLoader({
        cwd,agentDir,
        noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true
      });
      try{
        await loader.reload();
        // 单次授权不能被 SDK 的自动重试、压缩或缓存预热扩大；只改内存设置，不写用户配置。
        const settingsManager=singleCall?sdk.SettingsManager.inMemory({
          retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}},
          compaction:{enabled:false},cacheWarming:'off'
        }):null;
        const {session}=await sdk.createAgentSession({
          cwd,
          noTools:'all',
          tools:[],
          sessionManager:sdk.SessionManager.inMemory(),
          resourceLoader:loader,
          ...(settingsManager?{settingsManager}:{}),
          ...await resolvePiModel(model,{sdk})
        });
        if(singleCall&&(session.autoRetryEnabled!==false||session.autoCompactionEnabled!==false||settingsManager.getProviderRetrySettings().maxRetries!==0)){
          session.dispose?.();throw new Error('单次模型调用预算边界校验失败');
        }
        let requestCount=0,blockedRequests=0,promptCount=0;
        if(singleCall){
          // 即使模型幻觉出不存在的工具并诱发下一轮，第二次提供商生成也必须在发送前阻断。
          const stream=session.agent?.streamFunction;
          if(typeof stream!=='function'){session.dispose?.();throw new Error('无法核对单次模型请求边界');}
          session.agent.streamFunction=async(model,context,options)=>{
            if(requestCount>=1){blockedRequests++;throw new Error('本次模型调用预算已使用，不自动继续');}
            requestCount++;
            return stream(model,context,{...options,maxRetries:0});
          };
        }
        let disposed=false;
        return {
          sessionId:()=>String(session.sessionId??''),
          singleCall:Boolean(singleCall),
          singleCallUsage:()=>({requests:requestCount,blockedRequests}),
          prompt:async(text)=>{
            if(singleCall&&promptCount++>=1)throw new Error('本次模型调用预算已使用，不重复发送');
            await session.prompt(text);
            if(singleCall&&blockedRequests)throw new Error('模型试图继续调用，已按本次预算阻断；结果未接受');
          },
          abort:()=>session.abort?.(),
          // null = the SDK offers no tool enumeration: unknown, NOT empty (fail closed).
          activeTools:()=>typeof session.getActiveToolNames==='function'?[...session.getActiveToolNames()]:null,
          getLastText:()=>String(session.getLastAssistantText?.()??''),
          get model(){return session.model?`${session.model.provider}/${session.model.id}`:'unknown';},
          dispose(){if(disposed)return;disposed=true;try{session.dispose?.();}finally{try{rmSync(agentDir,{recursive:true,force:true});}catch{/* best effort cleanup */}}}
        };
      }catch(e){
        // Error path (loader.reload / createAgentSession rejects): the temp agentDir must
        // be cleaned up too, not only on the success path.
        try{rmSync(agentDir,{recursive:true,force:true});}catch{/* ignore */}
        throw e;
      }
    })();
    // Cancellable creation: when the caller aborts (e.g. a create-phase deadline), any
    // session that is eventually produced must be aborted+disposed and never prompted.
    if(signal){
      const disposeLate=()=>{created.then(a=>{try{a.abort?.();}catch{/* ignore */}a.dispose();}).catch(()=>{try{rmSync(agentDir,{recursive:true,force:true});}catch{/* ignore */}});};
      if(signal.aborted)disposeLate();
      else signal.addEventListener('abort',disposeLate,{once:true});
    }
    return created;
  }
};

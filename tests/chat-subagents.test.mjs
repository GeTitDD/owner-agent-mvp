// 子任务跨真实调用 Interface 验证生命周期；模型会话在该 Seam 用可控 Adapter 替代。
import test from 'node:test';import assert from 'node:assert/strict';
import {ReadonlySubagents,CHILD_TOOLS,createSubagentTool} from '../src/chat-subagents.mjs';
import {createRequire} from 'node:module';
const view=createRequire(import.meta.url)('../desktop/subagent-view.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(options={}){
 const calls=[],updates=[],sessions=[];let closed=false;
 const permission={check(){if(closed)throw Error('许可撤销');},records:()=>[{id:'pstack:how'}]};
 const createSession=async({signal})=>{
  const session={disposed:0,aborted:0,activeTools:()=>[...CHILD_TOOLS],beginTurn:p=>{assert.equal(p,permission);},endTurn(){},
   subscribe(){return()=>{};},async prompt(text){calls.push(text);await options.prompt?.({text,signal});},getLastText:()=>options.answer??'来自 README.md:1 的结论',lastMessage:()=>options.last||{},
   abort(){this.aborted++;},dispose(){this.disposed++;}};
  sessions.push(session);return session;
 };
 const runner=new ReadonlySubagents({permission,model:'fixture/check',timeoutMs:options.timeoutMs||1000,createSession:options.createSession||createSession});
 return{runner,calls,sessions,updates,permission,revoke:()=>{closed=true;},run:(input,signal)=>runner.run(input,{signal,onProgress:rows=>updates.push(rows)})};
}

test('单项任务继承父轮许可，独立创建释放会话，结果与进度可追溯',async()=>{
 const f=fixture();const records=await f.run({agent:'pstack-scout',task:'解释 README'});
 assert.equal(records[0].state,'done');assert.ok(records[0].result.includes('README.md:1'));
 assert.match(f.calls[0],/没有 subagent，不能递归/u);assert.match(f.calls[0],/父轮已提供的技能身份：pstack:how/u);
 assert.equal(f.sessions[0].disposed,1);assert.deepEqual(f.updates.map(rows=>rows[0].state),['queued','running','done']);
 const copy=f.runner.records();copy[0].state='error';assert.equal(f.runner.records()[0].state,'done');
 f.permission.check();f.runner.close();await assert.rejects(()=>f.runner.run({task:'下一轮'}));
});

test('拒绝任意目录、额外工具、模型覆盖及混合输入，验证失败不创建子会话',async()=>{
 const f=fixture();
 for(const input of [{task:'x',cwd:'/else'},{task:'x',tools:['bash']},{task:'x',model:'other/model'},{task:'x',tasks:[{task:'y'}]},
 {tasks:[{task:'x',cwd:'/else'}]},{tasks:[{task:'x',model:'other/model'}]},{tasks:Array.from({length:5},()=>({task:'x'}))},{tasks:[]}])await assert.rejects(f.run(input));
 assert.equal(f.sessions.length,0);
 const result=await f.run({task:'x',model:'inherit-parent'});assert.equal(result[0].state,'done');
});

test('并行批次最多两项同时执行，结果保持输入顺序，一项失败不丢其他结果',async()=>{
 let active=0,peak=0;const releases=[];
 const f=fixture({prompt:async({text})=>{active++;peak=Math.max(peak,active);try{await new Promise(resolve=>releases.push(resolve));if(text.endsWith('失败'))throw Error('PRIVATE-PROVIDER-ERROR');}finally{active--;}}});
 const pending=f.run({tasks:[{task:'一'},{task:'失败'},{task:'三'}]});await tick();assert.equal(active,2);
 releases.shift()();releases.shift()();await tick();releases.shift()();const rows=await pending;
 assert.equal(peak,2);assert.deepEqual(rows.map(row=>row.task),['一','失败','三']);assert.deepEqual(rows.map(row=>row.state),['done','error','done']);
 assert.ok(!JSON.stringify(rows).includes('PRIVATE-PROVIDER-ERROR'));assert.ok(f.sessions.every(s=>s.disposed===1));
});

test('串行链传递前项结果，前置失败时后续任务不启动',async()=>{
 const f=fixture();const rows=await f.run({chain:[{agent:'explorer',task:'先探查'},{agent:'explainer',task:'综合 {previous}'}]});
 assert.equal(rows[1].state,'done');assert.match(f.calls[1],/综合 来自 README.md:1 的结论/u);
 const bad=fixture({answer:''});const failed=await bad.run({chain:[{task:'空回复'},{task:'不得启动'}]});
 assert.deepEqual(failed.map(row=>row.state),['error','cancelled']);assert.equal(bad.calls.length,1);
});

test('准备期取消立即结束，迟到会话不得 prompt 且必须释放',async()=>{
 let resolve;const prepared=new Promise(r=>{resolve=r;});const f=fixture({createSession:()=>prepared});
 const controller=new AbortController();const pending=f.run({task:'准备期'},controller.signal);await tick();controller.abort();
 const rows=await pending;assert.equal(rows[0].state,'cancelled');let disposed=0,prompted=0;
 resolve({abort(){},dispose(){disposed++;},prompt(){prompted++;}});await tick();assert.equal(disposed,1);assert.equal(prompted,0);
});

test('停止取消所有运行和排队任务，忽略迟到结果，不再启动排队请求',async()=>{
 const releases=[];const f=fixture({prompt:()=>new Promise(resolve=>releases.push(resolve))});
 const pending=f.run({tasks:[{task:'一'},{task:'二'},{task:'排队'}]});await tick();f.runner.close();
 assert.deepEqual(f.runner.records().map(row=>row.state),['cancelled','cancelled','cancelled']);
 const rows=await pending;assert.ok(rows.every(row=>row.state==='cancelled'));assert.equal(f.calls.length,2);
 releases.forEach(resolve=>resolve());await tick();assert.ok(f.runner.records().every(row=>row.state==='cancelled'));
 assert.ok(f.sessions.every(s=>s.aborted>0&&s.disposed===1));
});

test('超时、凭据错误、工具越权与许可撤销都不能报成功',async()=>{
 const timeout=fixture({timeoutMs:10,prompt:()=>new Promise(()=>{})});assert.equal((await timeout.run({task:'慢任务'}))[0].state,'timeout');
 const auth=fixture({last:{stopReason:'error',errorMessage:'sk-PRIVATE'}});assert.equal((await auth.run({task:'失败'}))[0].state,'error');
 let prompted=false;const unsafe=fixture({createSession:async()=>({activeTools:()=>['read','subagent','bash'],prompt(){prompted=true;},dispose(){}})});
 assert.equal((await unsafe.run({task:'越权'}))[0].state,'error');assert.equal(prompted,false);
 const revoked=fixture({prompt:()=>{revoked.revoke();}});assert.equal((await revoked.run({task:'撤销'}))[0].state,'error');
});

test('工具输出和展示仅以宿主状态为准，失败保留结果与重试说明',async()=>{
 const f=fixture({answer:'可核对的只读结论'});const tool=createSubagentTool({getRunner:()=>f.runner});const updates=[];
 const result=await tool.execute('call',{task:'核对'},undefined,r=>updates.push(r));assert.equal(result.isError,false);assert.equal(result.details.subagents[0].state,'done');
 assert.ok(updates.some(r=>r.details.subagents[0].state==='running'));
 const block=view.resultBlocks({subagents:result.details.subagents})[0];assert.match(block.detailsLabel,/已完成/u);assert.equal(new Map(block.rows).get('结果'),'可核对的只读结论');
 const invalid=await tool.execute('bad',{task:'x',tools:['write']});assert.equal(invalid.isError,true);
 assert.ok(!view.resultBlocks({subagents:[{state:'error',result:'错误'}]})[0].detailsLabel.includes('已完成'));
});

test('同一父轮并发调用多个批次也共享两个执行槽，关闭会取消排队批次',async()=>{
 let active=0,peak=0;const releases=[];
 const f=fixture({prompt:async()=>{active++;peak=Math.max(peak,active);try{await new Promise(resolve=>releases.push(resolve));}finally{active--;}}});
 const first=f.run({tasks:[{task:'A'},{task:'B'}]}),second=f.run({tasks:[{task:'C'},{task:'D'}]});await tick();
 assert.equal(f.sessions.length,2);assert.equal(f.runner.records().filter(row=>row.state==='queued').length,2);
 releases.shift()();await tick();assert.equal(f.sessions.length,3);assert.equal(peak,2);
 f.runner.close();const rows=[...await first,...await second];assert.equal(rows.filter(row=>row.state==='done').length,1);assert.equal(rows.filter(row=>row.state==='cancelled').length,3);
 releases.forEach(resolve=>resolve());await tick();assert.equal(f.sessions.length,3);
});

test('排队反馈回调内取消时不得漏掉已经发生的 abort',async()=>{
 const f=fixture(),controller=new AbortController();
 const rows=await f.runner.run({task:'尚未开始'},{signal:controller.signal,onProgress:()=>controller.abort()});
 assert.equal(rows[0].state,'cancelled');assert.equal(f.sessions.length,0);
});

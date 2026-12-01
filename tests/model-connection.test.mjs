// 只替换模型运行时，固定请求、取消、超时和脱敏结果均跨生产相同 Interface 验证。
import test from 'node:test';
import assert from 'node:assert/strict';
import {ModelConnection} from '../src/model-connection.mjs';
import {modelSetupGuide} from '../src/model-setup-guide.mjs';
const good={content:[{type:'text',text:'OK'}],stopReason:'stop'};
function fixture(options={}){
 const calls=[];const runtime={getModel:(provider,id)=>provider==='demo'&&id==='test'?{provider,id}:null,hasConfiguredAuth:()=>true,
  completeSimple:async(...args)=>{calls.push(args);return good;},...options.runtime};
 return{runtime,calls,probe:new ModelConnection({runtimeFactory:()=>runtime,...options})};
}
const input={requestId:'one',model:'demo/test',confirmed:true};
test('明确点击后只发送固定短句，无工具、项目、历史、技能及调用方提示',async()=>{
 const {probe,calls}=fixture();const result=await probe.test({...input,question:'不可外发的项目正文'});
 assert.equal(result.state,'verified');assert.equal(calls.length,1);
 assert.deepEqual(calls[0][1].messages.map(({timestamp,...row})=>row),[{role:'user',content:'Reply with OK only.'}]);
 assert.equal(calls[0][2].maxTokens,32);assert.ok(calls[0][2].signal instanceof AbortSignal);
 assert.ok(!JSON.stringify(calls).includes('不可外发'));assert.ok(!JSON.stringify(result).includes('OK'));
});
test('空模型、未知模型、无确认和无凭据均不发送请求',async()=>{
 const {probe,calls,runtime}=fixture();assert.equal((await probe.test({...input,model:''})).state,'missing');
 assert.equal((await probe.test({...input,confirmed:false})).state,'confirmation');
 assert.equal((await probe.test({...input,model:'other/test'})).state,'unknown');
 runtime.hasConfiguredAuth=()=>false;assert.equal((await probe.test(input)).state,'credentials');assert.equal(calls.length,0);
});
test('原始鉴权错误及模型返回文本都不回显到结果',async()=>{
 const {probe,runtime}=fixture();runtime.completeSimple=async()=>{throw Error('401 API key private-secret-value');};
 const result=await probe.test(input);assert.equal(result.state,'auth');assert.ok(!JSON.stringify(result).includes('private-secret-value'));
 runtime.completeSimple=async()=>({stopReason:'error',errorMessage:'429 raw secret'});assert.equal((await probe.test(input)).state,'quota');
 runtime.completeSimple=async()=>({stopReason:'stop',content:[]});assert.equal((await probe.test(input)).state,'response');
});
test('准备期间取消不发送；并发和错误身份取消不会中断当前测试',async()=>{
 let resolve;const gate=new Promise(r=>{resolve=r;});const {runtime,calls}=fixture();const probe=new ModelConnection({runtimeFactory:()=>gate});
 const pending=probe.test(input);assert.equal((await probe.test({...input,requestId:'two'})).state,'busy');
 assert.equal(probe.cancel('wrong').cancelled,false);assert.equal(probe.cancel('one').cancelled,true);
 assert.equal((await pending).state,'cancelled');resolve(runtime);await new Promise(r=>setImmediate(r));assert.equal(calls.length,0);
});
test('超时返回明确状态，忽略迟到成功并允许下一次测试',async()=>{
 let resolve;const {probe,runtime}=fixture({timeoutMs:10});runtime.completeSimple=()=>new Promise(r=>{resolve=r;});
 assert.equal((await probe.test(input)).state,'timeout');resolve(good);runtime.completeSimple=async()=>good;
 assert.equal((await probe.test({...input,requestId:'two'})).state,'verified');
});
test('取消实际请求传递 abort signal，关闭后不保留活动测试',async()=>{
 const {probe,runtime}=fixture();let sent;const started=new Promise(resolve=>{runtime.completeSimple=(_m,_c,options)=>{sent=options.signal;resolve();return new Promise(()=>{});};});
 const pending=probe.test(input);await started;probe.dispose();assert.equal((await pending).state,'cancelled');assert.equal(sent.aborted,true);
});
test('配置说明只显示环境变量与模板，标准服务商无需重复编写 models.json',()=>{
 const guide=modelSetupGuide('deepseek/model','/local/models.json');assert.equal(guide.variable,'DEEPSEEK_API_KEY');
 assert.ok(guide.commands.includes('$env:DEEPSEEK_API_KEY'));assert.equal(JSON.parse(guide.template).providers['my-provider'].apiKey,'$MODEL_API_KEY');
 assert.equal(modelSetupGuide('unknown/model').variable,'MODEL_API_KEY');
});

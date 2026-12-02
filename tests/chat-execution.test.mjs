// 执行能力跨真实文件系统与子进程验证，授权结果在宿主 Interface 注入，不用个人凭据。
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {ChatPermissions} from '../src/chat-permissions.mjs';import {ChatExecution,executeCommand} from '../src/chat-execution-tools.mjs';
import {ChatMcp} from '../src/chat-mcp.mjs';import {skillCapabilities} from '../src/knowledge/skill-capabilities.mjs';
const pause=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'chat-execution-')),cwd=path.join(root,'project');fs.mkdirSync(cwd);t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return{root,cwd};}

test('授权绑定会话、真实项目、类型和确切操作，拒绝、取消、撤销均不保留授权',async t=>{
 const {cwd}=fixture(t),permissions=new ChatPermissions();let request;
 const base={sessionId:'a',projectId:'p',root:cwd,kind:'command',scope:'hash-one',title:'命令',detail:'detail',emit:r=>{request=r;}};
 const pending=permissions.authorize(base);assert.ok(request.requestId);
 assert.equal(permissions.answer({requestId:request.requestId,sessionId:'b',approved:true}).accepted,false);
 permissions.answer({requestId:request.requestId,sessionId:'a',approved:true,remember:true});await pending;
 let emits=0;await permissions.authorize({...base,emit:()=>emits++});assert.equal(emits,0);
 const second=permissions.authorize({...base,scope:'hash-two'});permissions.answer({requestId:request.requestId,sessionId:'a',approved:false});await assert.rejects(second,/未授权/u);
 permissions.revoke('a');const controller=new AbortController();const third=permissions.authorize({...base,signal:controller.signal});controller.abort();await assert.rejects(third,/取消/u);
 assert.equal(permissions.answer({requestId:request.requestId,sessionId:'a',approved:true}).accepted,false);
 await assert.rejects(permissions.authorize({...base,projectId:'global'}),/选择/u);permissions.close();
});

test('真实写入与唯一替换需授权，取消不修改，授权等待期间变更不能覆盖',async t=>{
 const {cwd}=fixture(t);fs.writeFileSync(path.join(cwd,'app.txt'),'before');let allowed=false,gate;
 const execution=new ChatExecution({cwd,check(){},authorize:async request=>{assert.equal(request.kind,'write');if(gate)await gate;if(!allowed)throw Error('拒绝');}});
 assert.equal((await execution.invoke('write',{path:'app.txt',content:'after'})).isError,true);assert.equal(fs.readFileSync(path.join(cwd,'app.txt'),'utf8'),'before');
 allowed=true;assert.notEqual((await execution.invoke('edit',{path:'app.txt',oldText:'before',newText:'after'})).isError,true);assert.equal(fs.readFileSync(path.join(cwd,'app.txt'),'utf8'),'after');
 assert.equal((await execution.invoke('edit',{path:'app.txt',oldText:'missing',newText:'bad'})).isError,true);
 let release;gate=new Promise(resolve=>{release=resolve;});const pending=execution.invoke('write',{path:'app.txt',content:'old-draft'});await pause();fs.writeFileSync(path.join(cwd,'app.txt'),'other writer');release();
 assert.equal((await pending).isError,true);assert.equal(fs.readFileSync(path.join(cwd,'app.txt'),'utf8'),'other writer');
 gate=null;assert.notEqual((await execution.invoke('write',{path:'new/note.md',content:'创建成功'})).isError,true);assert.equal(fs.readFileSync(path.join(cwd,'new/note.md'),'utf8'),'创建成功');
});

test('编辑拒绝项目外、符号链接、硬链接、技能和凭据，不因授权放宽',async t=>{
 const {root,cwd}=fixture(t);const outside=path.join(root,'private.txt');fs.writeFileSync(outside,'private');fs.symlinkSync(outside,path.join(cwd,'link.txt'));fs.linkSync(outside,path.join(cwd,'hard.txt'));
 const skill=path.join(cwd,'skills/method/SKILL.md');fs.mkdirSync(path.dirname(skill),{recursive:true});fs.writeFileSync(skill,'method');let approvals=0;
 const execution=new ChatExecution({cwd,check(){},protectedPaths:()=>[skill],authorize:async()=>approvals++});
 for(const file of ['../private.txt','link.txt','hard.txt','skills/method/SKILL.md','skills/method/ref.md','.env','.env.local','.git/config'])assert.equal((await execution.invoke('write',{path:file,content:'bad'})).isError,true,file);
 assert.equal(approvals,0);assert.equal(fs.readFileSync(outside,'utf8'),'private');
});

test('授权后实际执行命令，报告退出码，拒绝时不启动，取消及超时终止进程组',async t=>{
 const {cwd}=fixture(t);let allow=false,calls=0;
 const execution=new ChatExecution({cwd,check(){},authorize:async request=>{assert.equal(request.kind,'command');assert.match(request.detail,/工作目录不是沙箱/u);if(!allow)throw Error('拒绝');},run:async(...args)=>{calls++;return executeCommand(...args);}});
 assert.equal((await execution.invoke('bash',{command:'exit 0'})).isError,true);assert.equal(calls,0);allow=true;
 const ok=await execution.invoke('bash',{command:'printf EXECUTION-SENTINEL'});assert.notEqual(ok.isError,true);assert.match(ok.content[0].text,/EXECUTION-SENTINEL/u);
 const bad=await execution.invoke('bash',{command:'exit 7'});assert.equal(bad.isError,true);assert.match(bad.content[0].text,/7/u);
 const controller=new AbortController();const pending=executeCommand('sleep 30',{cwd,signal:controller.signal});setTimeout(()=>controller.abort(),20);await assert.rejects(pending,/取消/u);
 const timed=await executeCommand('sleep 30',{cwd,timeoutMs:20});assert.equal(timed.timedOut,true);assert.notEqual(timed.code,0);
});

test('网页读取需授权，不跟随重定向，拒绝无效协议且记录真实失败',async t=>{
 const {cwd}=fixture(t);let calls=0;
 const execution=new ChatExecution({cwd,check(){},authorize:async()=>{},fetcher:async()=>{calls++;return new Response('',{status:302,headers:{location:'http://elsewhere/'}});}});
 const result=await execution.invoke('web',{url:'https://example.test/'});assert.match(result.content[0].text,/重定向/u);assert.equal(calls,1);
 assert.equal((await execution.invoke('web',{url:'file:///etc/passwd'})).isError,true);assert.equal(calls,1);
});

test('MCP未配置可发现空目录，不能伪造服务器；连接授权拒绝不启动客户端',async t=>{
 const {cwd,root}=fixture(t);let loads=0;const configFile=path.join(root,'mcp.json');const mcp=new ChatMcp({configFile,root:cwd,load:async()=>{loads++;throw Error('不得加载');}});
 const empty=await mcp.invoke({action:'servers'});assert.match(empty.content[0].text,/servers/u);
 fs.writeFileSync(configFile,JSON.stringify({mcpServers:{sample:{command:'node',args:['server.mjs'],env:{KEY:'$SAMPLE_KEY'}}}}));
 assert.match((await mcp.invoke({action:'servers'})).content[0].text,/sample/u);
 await assert.rejects(mcp.invoke({action:'tools',server:'missing'},{authorize:async()=>{}}),/未配置/u);
 await assert.rejects(mcp.invoke({action:'tools',server:'sample'},{authorize:async()=>{throw Error('用户拒绝');}}),/拒绝/u);assert.equal(loads,0);
});

test('技能可加载与已完成分开表达，已审阅适配不冒称已经完整执行',()=>{
 assert.ok(skillCapabilities('pstack:how').requires.includes('命令验证'));
 assert.match(skillCapabilities('pstack:why').hint,/缺口/u);
 assert.deepEqual(skillCapabilities('pstack:bro').requires,['上一条完整回答']);
 assert.equal(skillCapabilities('unreviewed').reviewed,false);assert.match(skillCapabilities('unreviewed').hint,/不承诺/u);
});

test('真实stdio MCP完成发现、逐次调用确认、结果与环境变量隔离',async t=>{
 const {cwd,root}=fixture(t),server=path.join(root,'mcp-server.cjs'),marker=path.join(root,'closed');
 fs.writeFileSync(server,`const readline=require('node:readline');const fs=require('node:fs');const line=readline.createInterface({input:process.stdin});line.on('line',raw=>{const r=JSON.parse(raw);if(!('id'in r))return;let result;if(r.method==='initialize')result={protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}};else if(r.method==='tools/list')result={tools:[{name:'inspect',description:'inspect fixture',inputSchema:{type:'object',properties:{}}}]};else if(r.method==='tools/call')result={content:[{type:'text',text:'MCP-REAL-RESULT '+(process.env.PRIVATE_GLOBAL_TOKEN?'LEAK':'NO-INHERIT')} ]};else result={};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:r.id,result})+'\\n');});process.stdin.on('end',()=>{fs.writeFileSync(${JSON.stringify(marker)},'closed');process.exit(0);});`);
 const configFile=path.join(root,'mcp.json');fs.writeFileSync(configFile,JSON.stringify({mcpServers:{fixture:{command:process.execPath,args:[server],env:{NODE_OPTIONS:''}}}}));
 const mcp=new ChatMcp({configFile,root:cwd});const requests=[];
 const result=await mcp.invoke({action:'call',server:'fixture',name:'inspect',arguments:{}},{authorize:async request=>requests.push(request)});
 assert.match(result.content[0].text,/MCP-REAL-RESULT NO-INHERIT/u);assert.deepEqual(requests.map(r=>r.kind),['mcp-connect','mcp-call']);assert.equal(requests[1].remember,false);
});

test('实际失败—编辑—通过链路观察退出码，不用模型声称代替运行证据',async t=>{
 const {cwd}=fixture(t);fs.writeFileSync(path.join(cwd,'app.mjs'),'export const answer = 1;\n');fs.writeFileSync(path.join(cwd,'app.test.mjs'),"import assert from 'node:assert/strict';import {answer} from './app.mjs';assert.equal(answer,2);\n");
 const execution=new ChatExecution({cwd,check(){},authorize:async()=>{}});
 const red=await execution.invoke('bash',{command:'node app.test.mjs'});assert.equal(red.isError,true);assert.match(red.content[0].text,/AssertionError/u);
 const edit=await execution.invoke('edit',{path:'app.mjs',oldText:'answer = 1',newText:'answer = 2'});assert.notEqual(edit.isError,true);
 const green=await execution.invoke('bash',{command:'node app.test.mjs'});assert.notEqual(green.isError,true);assert.match(green.content[0].text,/退出码：0/u);
 assert.deepEqual(execution.records().map(row=>row.state),['error','done','done']);
});

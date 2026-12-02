// 只读取用户明确维护的全局配置，不扫描项目配置；连接与工具调用分别授权。
import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';import {createHash} from 'node:crypto';
import {redactExecutionText} from './chat-execution-tools.mjs';
const hash=value=>createHash('sha256').update(value).digest('hex');
const output=value=>({content:[{type:'text',text:redactExecutionText(typeof value==='string'?value:JSON.stringify(value)).slice(0,32000)}]});
const envRef=value=>typeof value==='string'&&/^\$[A-Z_][A-Z0-9_]*$/u.test(value)?process.env[value.slice(1)]||'':String(value);
export class ChatMcp {
 constructor({configFile,root,load=()=>import('@earendil-works/pi-mcp')}={}){this.configFile=configFile;this.root=root;this.load=load;}
 #servers(){
  if(!fs.existsSync(this.configFile))return{};
  if(fs.statSync(this.configFile).size>512*1024)throw Error('MCP 配置过大');
  let config;try{config=JSON.parse(fs.readFileSync(this.configFile,'utf8'));}catch{throw Error('MCP 配置 JSON 无法解析，请在本机修复，凭据不会回显。');}const servers=config.mcpServers??config.servers??{};
  if(!servers||typeof servers!=='object'||Array.isArray(servers))throw Error('MCP 配置应包含 mcpServers 对象');
  return servers;
 }
 async invoke(params,{signal,authorize}={}){
  const servers=this.#servers();
  if(params.action==='servers')return output({configPath:this.configFile,servers:Object.entries(servers).map(([name,value])=>({name,type:value.url?'http':'stdio',enabled:value.disabled!==true})),note:'未配置的来源无法查询；角色或技能不能自动创建连接。'});
  const server=servers[params.server];if(!server||server.disabled===true)throw Error('MCP 服务器未配置或已禁用，请先配置个人 mcp.json');
  const identity=hash(JSON.stringify(server));
  if(server.command&&server.url)throw Error('每个 MCP 连接只能使用 command 或 url 一种传输');
  const detail=server.url?`服务器：${params.server}\n地址：${new URL(server.url).origin}\n会向该服务发送项目来源范围。`:`服务器：${params.server}\n本机命令：${server.command} ${(server.args||[]).join(' ')}\n本机 MCP 服务拥有本机进程权限，cwd 不是沙箱；仅连接可信服务。环境变量仅来自此配置显式声明的项。`;
  await authorize({kind:'mcp-connect',scope:identity,title:'允许连接这个 MCP 服务？',detail,remember:true});
  if(signal?.aborted)throw Error('MCP 连接已取消');
  if(hash(JSON.stringify(this.#servers()[params.server]))!==identity)throw Error('MCP 配置在授权期间变化，请重试');
  const {McpClient,StdioTransport,StreamableHttpTransport}=await this.load();
  const client=new McpClient({name:'owner-companion',version:'1.0.0',requestTimeoutMs:20000,roots:[{uri:pathToFileURL(this.root+path.sep).href,name:'当前项目'}]});
  let transport;
  if(server.url){const url=new URL(server.url);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('MCP 地址无效');transport=new StreamableHttpTransport({url:url.href,headers:Object.fromEntries(Object.entries(server.headers||{}).map(([k,v])=>[k,envRef(v)]))});}
  else{if(typeof server.command!=='string'||!server.command||!Array.isArray(server.args||[]))throw Error('MCP command/args 配置无效');transport=new StdioTransport({command:server.command,args:server.args||[],cwd:this.root,env:{PATH:process.env.PATH,...Object.fromEntries(Object.entries(server.env||{}).map(([k,v])=>[k,envRef(v)]))},inheritEnv:false,stderr:'pipe'});}
  const abort=()=>{void client.close().catch(()=>{});};signal?.addEventListener('abort',abort,{once:true});
  try{
   await client.connect(transport);
   if(signal?.aborted)throw Error('MCP 已取消');
   const tools=await client.listTools({signal,timeoutMs:20000});
   if(params.action==='tools')return output({server:params.server,tools});
   if(params.action!=='call'||!params.name||!tools.some(tool=>tool.name===params.name))throw Error('MCP 工具不在当前服务目录中');
   const args=params.arguments||{};
   await authorize({kind:'mcp-call',scope:identity+':'+params.name,title:'允许调用这个 MCP 工具？',detail:`服务器：${params.server}\n工具：${params.name}\n参数：${redactExecutionText(JSON.stringify(args)).slice(0,6000)}\n调用可能发送参数或修改外部数据，需逐次确认。工具自报只读不代替授权。`,remember:false});
   if(signal?.aborted)throw Error('MCP 已取消');
   const result=await client.callTool(params.name,args,{signal,timeoutMs:60000});return{...output(result),isError:result.isError===true};
  }finally{signal?.removeEventListener('abort',abort);await client.close().catch(()=>{});}
 }
}

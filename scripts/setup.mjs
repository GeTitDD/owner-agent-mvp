// 无 node_modules 也能进入安装流程；所有运行依赖在环境检查后由 npm ci 准备。
import path from 'node:path';
import {setupOptions,setupEnvironment,setupRuntime} from './lib/setup-runtime.mjs';
const controller=new AbortController();
const cancel=()=>{process.stderr.write('\n正在停止安装…\n');controller.abort();};
process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
try{
  const options=setupOptions(process.argv.slice(2));
  const result=await setupRuntime({root:path.resolve(import.meta.dirname,'..'),options,environment:setupEnvironment(),signal:controller.signal});
  if(options.check&&!result.ready)process.exitCode=1;
}catch(error){process.stderr.write(`\n安装未完成：${error.message}\n`);process.exitCode=1;}
finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);}

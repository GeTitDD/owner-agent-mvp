// 凭据设置只展示变量名和模板；真实值始终由主进程/SDK 读取。
import {PROVIDER_ENV} from './model-catalog.mjs';
export function modelSetupGuide(model='',configPath=''){
  const provider=String(model).split('/')[0],variable=PROVIDER_ENV[provider]?.[0]||'MODEL_API_KEY';
  return{variable,configPath,commands:`macOS / Linux\nexport ${variable}='你的服务商密钥'\nnpm start\n\nWindows PowerShell\n$env:${variable}='你的服务商密钥'\nnpm start`,
    template:JSON.stringify({providers:{'my-provider':{baseUrl:'https://your-provider.example/v1',api:'openai-completions',apiKey:'$MODEL_API_KEY',models:[{id:'your-model-id',name:'My model',reasoning:false,input:['text'],contextWindow:32000,maxTokens:1024,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}}]}}},null,2)};
}

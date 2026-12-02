// 只呈现宿主返回的任务状态与结果；模型文字不决定成功、权限或任务身份。
(function attach(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.OwnerSubagentView=api;})(typeof globalThis==='undefined'?null:globalThis,()=>{
 const states={queued:'等待中',running:'进行中',done:'已完成',error:'失败',timeout:'超时',cancelled:'已取消'};
 const progressOf=task=>({id:String(task.id||''),state:states[task.state]?task.state:'error',
  label:states[task.state]||'状态未知',agent:String(task.agent||'子 Agent').slice(0,80),task:String(task.task||'').slice(0,180),activity:String(task.activity||'').slice(0,180)});
 const resultBlocks=result=>(result?.subagents||[]).map(task=>{
  const view=progressOf(task);
  return{type:'kv',title:'子 Agent',detailsLabel:`${view.label} · ${view.agent} · ${view.task}`,rows:[
   ['状态',view.label],['角色',view.agent],['任务',view.task],['结果',String(task.result||'未产出结果')],
   ['范围','继承主 Agent 项目、模型及父轮技能许可；命令、编辑、网页与 MCP 操作均须宿主授权，不能递归。']
  ],note:'记录实际子任务返回结果，成功结束不代表结论已通过运行验证。'};
 });
 return{progressOf,resultBlocks};
});

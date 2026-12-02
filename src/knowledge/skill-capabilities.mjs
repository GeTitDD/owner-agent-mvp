// 这是宿主的适配说明，不修改第三方技能，也不把“文件可读取”冒充“工作流已完成”。
const known={
 how:{requires:['项目读取','子 Agent','命令验证'],text:'支持探索与解释；命令验证需授权。未执行验证步骤时必须说明。'},
 why:{requires:['项目读取','子 Agent','Git/GitHub','MCP 取证'],text:'支持 Git/gh 与已配置 MCP 取证；缺少凭据或来源时记录缺口，不声称完成该来源调查。'},
 bro:{requires:['上一条完整回答'],text:'使用上一条完整回答重述，不要求命令或文件修改。'},
 tdd:{requires:['项目读取','文本编辑','测试命令'],text:'需授权修改项目文本和执行测试；必须实际观察失败与通过，不能只输出测试建议。'}
};
export function skillCapabilities(id,raw=''){
 const name=String(id).split(/[:/]/u).at(-1);const rule=known[name];
 const full=String(raw).replace(/^---[\s\S]*?---/u,'');
 const signals=[];
 if(/\b(?:bash|powershell|git blame|git log|gh pr|npm test|run tests|execute commands)\b/iu.test(full))signals.push('命令执行');
 if(/\b(?:MCP|mcp)\b/u.test(full))signals.push('MCP 来源');
 if(/\b(?:subagent|sub-agent|subagents)\b/iu.test(full))signals.push('子 Agent');
 return{reviewed:Boolean(rule),requires:rule?.requires||signals,label:rule?'按需授权执行':'执行条件待核对',
  hint:rule?.text||'工具按实际动作授权；本技能尚未逐步验收，不承诺所有依赖均已配置。',
  provenance:'宿主适配说明；不授予工具权限，不证明技能已完整执行。'};
}

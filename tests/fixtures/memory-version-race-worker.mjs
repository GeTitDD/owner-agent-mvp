// 独立进程只操作测试传入的隔离知识库；闸门同时释放以检验实际 SQLite 写锁。
import { PersonalKnowledgeStore } from '../../src/personal-store.mjs';
import { MemoryVersions } from '../../src/knowledge/memory-versions.mjs';
const personal=new PersonalKnowledgeStore(process.argv[2]);
const versions=new MemoryVersions({personalStore:personal,projectExists:id=>['a','b'].includes(id),clock:()=>new Date('2026-11-28T01:00:00Z')});
const {operation,crashAt,...request}=JSON.parse(process.argv[3]);
// 在外层启用事务尚未提交时硬退出，验证真实进程中断恢复；仅测试夹具启用此分支。
if(crashAt==='after-derived'){const create=personal.create.bind(personal);personal.create=(...args)=>{create(...args);process.exit(74);};}
process.once('message',()=>{
 let result;try{result={ok:true,receipt:versions[operation](request)};}catch(error){result={ok:false,error:error.message};}
 finally{personal.close();}
 process.send(result,()=>process.disconnect());
});
process.send({ready:true,pid:process.pid});

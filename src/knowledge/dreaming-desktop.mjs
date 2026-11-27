// 桌面整理边界：会话和登记项目先核对，渲染器不能借运行/候选 ID 跨项目读取或改写。
import { canonical, sha256, requireId } from '../utils.mjs';
import { DreamingStore } from './dreaming-store.mjs';
import { DreamingRunner } from './dreaming-runner.mjs';
import { MemoryDesktop } from './memory-desktop.mjs';
import { MemoryVersions } from './memory-versions.mjs';
import { createMemoryEvidenceResolver } from './memory-evidence.mjs';
import { readActiveMemory } from './active-memory.mjs';
import { assertDreamingSources } from './dreaming-contract.mjs';

const check = (value, reason) => { if (!value) throw Error(reason); };
const kinds = { duplicate: '重复建议', conflict: '同条件冲突', coexist: '不同条件可共存', reverify: '依据变化待复核', cross_project_guide: '跨项目指南候选' };
const states = { queued: '已排队，等待授权窗口', paused: '已暂停，尚未发送', running: '后台整理中，可继续对话', succeeded: '整理完成，等待人工比较', failed: '整理未完成', cancelled: '已停止，迟到结果不入库', interrupted: '上次运行中断，需要重新确认' };
const decisions = { pending: '待比较', accepted: '已接受为待启用', rejected: '已拒绝', deferred: '稍后处理' };
const verificationLabel = value => ({unverified:'待验证',verified:'已验证',needs_reverification:'待重新验证',disputed:'有争议'})[value] || '未知';
const parseIds = (value, label) => {
  let ids; try { ids = typeof value === 'string' ? JSON.parse(value) : value; } catch { throw Error(`${label}选择无效，请重新勾选`); }
  check(Array.isArray(ids) && ids.length <= 20 && ids.every(id => typeof id === 'string'), `${label}选择无效`); return ids;
};
const localTime = value => value ? new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false,timeZoneName:'short'}).format(new Date(value)) : '尚未开始';
const lines = value => String(value ?? '').split(/\r?\n/u).map(item => item.trim()).filter(Boolean);

export class DreamingDesktop {
  constructor({ ownerStore, personalStore, chats, cwd, getModel, clock = () => new Date(), factory, onError = () => {} } = {}) {
    this.owner = ownerStore; this.personal = personalStore; this.chats = chats; this.getModel = getModel; this.clock = clock; this.onError = onError;
    this.store = new DreamingStore({ personalStore, clock });
    this.versions=new MemoryVersions({personalStore,dreamingStore:this.store,projectExists:id=>Boolean(ownerStore.getProject(id)),resolveEvidence:createMemoryEvidenceResolver({ownerStore}),clock});
    this.memory=new MemoryDesktop({versions:this.versions,ownerStore});
    this.runner = new DreamingRunner({ store: this.store, cwd, getModel, clock, ...(factory ? { factory } : {}), validateRequest: request => {
      const home = request.contextKey?.split(':')[0];
      check(this.owner.getProject(home) && request.material.projectIds.every(id => this.owner.getProject(id)), '所选项目已移除，未继续整理；请重新选择范围');
    } });
  }
  start() { this.runner.start({ onError: this.onError }); }
  dispose() { this.runner.dispose(); }
  #context(input) {
    const sessionId = String(input?.sessionId ?? ''), projectId = String(input?.projectId ?? '');
    const session = this.chats.getSession(sessionId);
    check(session && !session.deletedAt && !session.deleted_at, '原会话不可用，请返回有效会话');
    check(projectId && String(session.viewProjectId ?? session.projectId ?? '') === projectId, '先切回整理所属项目，当前输入保留');
    check(this.owner.getProject(projectId), '先选择一个已登记项目');
    return { projectId, sessionId, contextKey: `${projectId}:${sessionId}` };
  }
  #projects(ids, context) {
    check(Array.isArray(ids) && ids.length >= 1 && ids.length <= 10 && new Set(ids).size === ids.length && ids.includes(context.projectId), '选择范围须包含当前项目，最多十个不同项目');
    for (const id of ids) { requireId(id, 'project id'); check(this.owner.getProject(id), '所选项目已不存在，请重新选择'); }
    return ids;
  }
  #run(id, context) {
    const prefix = `${context.projectId}:`;
    const row = this.personal.db.prepare(`SELECT id FROM knowledge_dreaming_runs WHERE id=?
      AND substr(json_extract(request_json,'$.contextKey'),1,?)=?`).get(String(id ?? ''), prefix.length, prefix);
    check(row, '整理运行不属于当前项目或不存在'); return this.store.getRun(row.id);
  }
  #candidate(id, context) {
    const prefix = `${context.projectId}:`;
    const row = this.personal.db.prepare(`SELECT c.candidate_id FROM knowledge_dreaming_run_candidates c
      JOIN knowledge_dreaming_runs r ON r.id=c.run_id WHERE c.candidate_id=?
      AND substr(json_extract(r.request_json,'$.contextKey'),1,?)=? LIMIT 1`).get(String(id ?? ''), prefix.length, prefix);
    check(row, '整理候选不属于当前项目或不存在'); return this.store.candidate(row.candidate_id);
  }
  #names(ids) { return ids.map(id => { const name=this.owner.getProject(id)?.name; return name && name!==id ? `${name} [${id}]` : id; }).join('、'); }
  #runView(run, context) {
    const state = `${states[run.status]}${['failed','interrupted'].includes(run.status)&&run.reason ? `：${run.reason}` : ''}`;
    return { runId: run.id, status: run.status, state, terminal: ['succeeded', 'failed', 'cancelled', 'interrupted'].includes(run.status),
      candidateCount: run.candidateIds.length, calls: run.promptCount,
      block: { type: 'kv', title: '后台整理', projectId: context.projectId,
        dreaming: { runId: run.id, state, status: run.status, homeProjectId: context.projectId },
        rows: [['资料项目', this.#names(run.request.material.projectIds)], ['来源', `${run.request.material.sources.length} 条固定版本知识`],
          ['模型 / 预算', `${run.request.model} · 本批最多一次生成 / ${run.request.maxCandidates} 条建议`],
          ['运行窗口', `${localTime(run.request.notBefore)} 至 ${localTime(run.request.expiresAt)}`]],
        actions: [{ id: 'dreaming-status', label: run.status === 'succeeded' ? '查看整理结果' : '更新状态 / 操作' }] } };
  }
  #setup(context) {
    const projects = this.owner.listProjects().map(row => ({ id: row.id, name: row.name || row.id }))
      .sort((a,b)=>Number(b.id===context.projectId)-Number(a.id===context.projectId)||a.name.localeCompare(b.name,'zh-CN'));
    const page = this.#sources(context, { projectIds: [context.projectId] });
    return { text: '勾选要整理的知识，预览前不会调用模型。默认仅当前项目；增加项目会扩大本次发送范围。', blocks: [{
      type: 'review', kind: 'dreaming', editKind: 'dreaming-setup', title: '选择整理材料', projectId: context.projectId, proposalId: context.projectId,
      expectedHash: sha256(canonical({ contextKey: context.contextKey, format: 'dreaming-setup/v1' })),
      dreaming: { projects, page, sessionId: context.sessionId, homeProjectId: context.projectId }, rows: [],
      editValues: { projectIds: JSON.stringify([context.projectId]), sourceIds: '[]', search: '', notBefore: '', windowMinutes: '10', maxCandidates: '5' },
      actions: [{ id: 'dreaming-preview', label: '预览发送范围' }, { id: 'dreaming-later', label: '暂不整理' }],
      note: '最多选择二十条知识。预览后还需明确确认发送；原记忆和验证状态保持不变。'
    }] };
  }
  #sources(context, input) {
    const projectIds = this.#projects(parseIds(input.projectIds ?? [context.projectId], '项目'), context);
    const search = input.search ?? ''; check(typeof search === 'string' && search.length <= 200, '搜索词最多二百字');
    const offset = input.offset ?? 0; check(Number.isSafeInteger(offset) && offset >= 0 && offset <= 1000000, '分页位置无效');
    const rows=readActiveMemory({personalStore:this.personal,projectIds,includeLessons:false}).records.map(({row})=>row)
      .filter(row=>row.kind!=='decision'&&`${row.title} ${row.content}`.toLowerCase().includes(search.toLowerCase()))
      .sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.id.localeCompare(b.id));
    const items=rows.slice(offset,offset+20).map(({id,revision,title,projectId})=>({id,revision,title,projectId,projectName:this.owner.getProject(projectId)?.name||projectId}));
    return{items,total:rows.length,offset,hasMore:offset+items.length<rows.length};
  }

  #compare(card, context) {
    let warning = '';
    try { assertDreamingSources(this.personal, card.material); } catch { warning = '来源已变化或不可用：旧建议不能接受。仍可比较历史原文、拒绝或稍后处理。'; }
    const draft = card.draft;
    return { text: '展开固定版本原文比较后再决定。接受仅保存待启用结果。', blocks: [
      ...card.material.sources.map(row => ({type:'kv',title:`固定原文 · ${row.title} · r${row.revision}`,detailsLabel:'展开完整原文、证据与版本',
        rows:[['项目',this.#names([row.projectId])],['原文',row.content],['引用',row.ref],['版本摘要',row.sourceHash],['验证状态',verificationLabel(row.verificationStatus)],['证据',row.evidenceRefs.join('\n')||'未提供独立依据']]})),
      {type:'kv',title:'整理决定历史',projectId:context.projectId,dreaming:{candidateId:card.id,offset:0},rows:[['记录',`${card.history.length} 次决定；原文版本保留`]],actions:[{id:'dreaming-decisions',label:'查看决定历史'}]}, {
      type: 'review', kind: 'dreaming', editKind: 'dreaming', title: draft.title, proposalId: card.id,
      projectId: context.projectId, expectedHash: card.expectedHash, expectedDecisionRevision: card.expectedRevision,
      dreaming: { warning },
      rows: [['类型', `${kinds[draft.kind]} · 模型建议，待人工核对`], ['理由', draft.reason], ['依据', draft.evidenceRefs.join('\n') || '没有独立依据'],
        ['未知', draft.unknowns.join('\n')], ['当前决定', decisions[card.decision]],
        ['决定历史', `${card.history.length} 次，使用上方入口逐页核对完整记录`]],
      editValues: { title: draft.title, proposal: draft.proposal, applicability: draft.applicability.join('\n'), exceptions: draft.exceptions.join('\n') },
      actions: [{ id: 'dreaming-accept', label: '接受为待启用' }, { id: 'dreaming-reject', label: '拒绝建议' }, { id: 'dreaming-later', label: '稍后处理' }],
      note: '接受不删除或覆盖原文，不升为已验证，也不切换活跃记忆。稍后处理会保留本机输入草稿。'
    }] };
  }
  #overview(context, includeDecided = false) {
    const prefix = `${context.projectId}:`;
    const runIds = this.personal.db.prepare(`SELECT id FROM knowledge_dreaming_runs WHERE substr(json_extract(request_json,'$.contextKey'),1,?)=? ORDER BY created_at DESC,id DESC LIMIT 3`).all(prefix.length, prefix);
    const condition = `EXISTS(SELECT 1 FROM knowledge_dreaming_run_candidates links JOIN knowledge_dreaming_runs runs ON runs.id=links.run_id
      WHERE links.candidate_id=c.id AND substr(json_extract(runs.request_json,'$.contextKey'),1,?)=?)
      ${includeDecided ? '' : `AND NOT EXISTS(SELECT 1 FROM knowledge_dreaming_decisions d WHERE d.candidate_id=c.id AND d.revision=(SELECT MAX(h.revision) FROM knowledge_dreaming_decisions h WHERE h.candidate_id=c.id)
        AND json_extract(d.payload_json,'$.decision') IN ('accepted','rejected'))`}`;
    const total = this.personal.db.prepare(`SELECT COUNT(*) n FROM knowledge_dreaming_candidates c WHERE ${condition}`).get(prefix.length, prefix).n;
    const ids = this.personal.db.prepare(`SELECT c.id FROM knowledge_dreaming_candidates c WHERE ${condition} ORDER BY c.created_at DESC,c.id LIMIT ?`).all(prefix.length, prefix, includeDecided ? 20 : 5);
    return { text: includeDecided ? '本机整理决定历史；接受与启用分别记录，请核对当前活跃版本。' : '整理只产生待人工比较的建议。默认最多显示五条，不需要每日清空；历史决定可随时核对。', blocks: [
      { type: 'kv', title: '整理记忆', projectId: context.projectId, rows: [['项目', this.#names([context.projectId])], ['建议', `${total} 条${includeDecided ? '（含已处理）' : '待比较'}；本次显示 ${ids.length} 条`]],
        actions: [{ id: 'dreaming-setup', label: '选择材料开始整理' }, { id: 'dreaming-history', label: includeDecided ? '查看待比较建议' : '查看决定历史' }], dreaming: { includeDecided } },
      this.memory.entry(context),
      ...runIds.map(row => this.#runView(this.store.getRun(row.id), context).block),
      ...ids.map(row => { const card = this.store.candidate(row.id); return { type: 'kv', title: card.draft.title, projectId: context.projectId,
        dreaming: { candidateId: card.id }, rows: [['类型', kinds[card.draft.kind]], ['决定', decisions[card.decision]], ['建议', card.draft.reason]],
        actions: [{ id: 'dreaming-compare', label: '比较原文 / 核对决定' },...(card.decision==='accepted'?[{id:'dreaming-memory-preview',label:'启用前检查'}]:[])] }; })
    ] };
  }
  async request(action, input = {}) {
    const context = this.#context(input);
    if(action.startsWith('memory-')){if(['memory-preview','memory-activate'].includes(action))this.#candidate(input.candidateId,context);return this.memory.request(action,input,context);}
    if (action === 'sources') return { page: this.#sources(context, input) };
    if (action === 'overview') return { reply: this.#overview(context, input.includeDecided === true) };
    if (action === 'setup') return { reply: this.#setup(context) };
    if (action === 'preview') {
      const values = input.values ?? {}, projectIds = this.#projects(parseIds(values.projectIds, '项目'), context), sourceIds = parseIds(values.sourceIds, '知识');
      check(/^[1-5]$/u.test(values.maxCandidates ?? ''), '建议条数应为一至五条');
      check(/^\d{1,4}$/u.test(values.windowMinutes ?? '') && Number(values.windowMinutes) >= 1 && Number(values.windowMinutes) <= 1440, '窗口长度应为一至一千四百四十分钟');
      const start = values.notBefore ? new Date(values.notBefore) : new Date(this.clock()); check(Number.isFinite(start.getTime()), '运行开始时间无效');
      const preview = this.runner.preview({ contextKey: context.contextKey, projectIds, sourceIds, maxCandidates: Number(values.maxCandidates),
        notBefore: start.toISOString(), expiresAt: new Date(start.getTime() + Number(values.windowMinutes) * 60000).toISOString() });
      return { reply: { text: '资料尚未发送。核对全部所选原文、项目、模型和窗口，确认后才会排队。', blocks: [
        ...preview.request.material.sources.map(row => ({ type: 'kv', title: `${row.title} · r${row.revision}`, detailsLabel: '展开本次将发送的完整原文与证据',
          rows: [['资料项目', this.#names([row.projectId])], ['原文', row.content], ['状态', verificationLabel(row.verificationStatus)], ['引用', row.ref], ['完整摘要', row.sourceHash], ['证据', row.evidenceRefs.join('\n') || '未提供独立依据']] })),
        { type: 'review', kind: 'dreaming', title: '发送整理资料前确认', projectId: context.projectId, dreaming: { token: preview.token },
          rows: [['资料项目', this.#names(projectIds)], ['模型', preview.request.model], ['范围', `${sourceIds.length} 条明确所选知识的完整原文、版本、状态及已记录证据；不读仓库，不抓链接。`],
            ['预算', `本批最多一次生成，最多 ${preview.request.maxCandidates} 条建议；不自动重试。`],
            ['运行窗口', `${localTime(preview.request.notBefore)} 至 ${localTime(preview.request.expiresAt)}`], ['确认有效期', localTime(preview.confirmBy)]],
          actions: [{ id: 'dreaming-confirm', label: '确认发送并排队' }, { id: 'dreaming-cancel-preview', label: '取消发送' }], note: '不会自动覆盖原记忆、提升验证状态或启用整理结果。' }
      ] } };
    }
    if (action === 'cancel-preview') { this.runner.cancelPreview({ token: input.token, contextKey: context.contextKey }); return { reply: { text: '已取消发送；没有模型调用或整理运行。原材料与选择草稿保留。', blocks: [] } }; }
    if (action === 'confirm') {
      const run = this.runner.confirm({ token: input.token, contextKey: context.contextKey, confirmed: input.confirmed === true });
      void this.runner.pump().catch(this.onError);
      return { reply: { text: '已保存本次单次许可并排队。可以继续对话；后台结果不会自动写入当前知识。', blocks: [this.#runView(run, context).block] } };
    }
    if (action === 'status') return { status: this.#runView(this.#run(input.runId, context), context) };
    if (action === 'run') {
      let run = this.#run(input.runId, context);
      if (input.operation) {
        check(['pause', 'resume', 'cancel'].includes(input.operation), '运行操作无效'); run = this.runner[input.operation](run.id);
        if (input.operation === 'resume') void this.runner.pump().catch(this.onError);
      }
      const actions = run.status === 'queued' ? [{ id: 'dreaming-pause', label: '暂停未发送任务' }, { id: 'dreaming-cancel-run', label: '停止本次' }]
        : run.status === 'paused' ? [{ id: 'dreaming-resume', label: '在原窗口内恢复' }, { id: 'dreaming-cancel-run', label: '停止本次' }]
        : run.status === 'running' ? [{ id: 'dreaming-cancel-run', label: '停止并拒绝迟到结果' }] : [];
      const reply = { text: `${this.#runView(run,context).state}。已开始生成 ${run.promptCount}/1 次。`,
        blocks: [{ type: 'kv', title: '本次整理状态', projectId: context.projectId, dreaming: { runId: run.id, status:run.status, state:this.#runView(run,context).state },
          rows: [['调用',`${run.promptCount}/1 次已开始`], ['资料项目', this.#names(run.request.material.projectIds)]], actions },
          ...run.candidateIds.map(id => { const card = this.store.candidate(id); return { type: 'kv', title: card.draft.title, projectId: context.projectId, dreaming: { candidateId: id },
            rows: [['类型', kinds[card.draft.kind]], ['决定', decisions[card.decision]], ['理由', card.draft.reason]], actions: [{ id: 'dreaming-compare', label: '比较原文与建议' }] }; })] };
      if (run.status === 'succeeded' && !run.candidateIds.length) reply.text += ' 本次没有足够依据提出建议；这不证明没有遗漏。';
      return { reply };
    }
    if (action === 'compare') return { reply: this.#compare(this.#candidate(input.candidateId, context), context) };
    if (action === 'decisions') {
      const card=this.#candidate(input.candidateId,context),offset=input.offset??0;
      check(Number.isSafeInteger(offset)&&offset>=0&&offset<=1000000,'历史分页位置无效');
      const items=card.history.slice(offset,offset+10);
      return {reply:{text:`共 ${card.history.length} 次整理决定，本页 ${items.length} 次；均未自动启用。`,blocks:[
        ...items.map(row=>({type:'kv',title:`整理决定 r${row.revision} · ${decisions[row.decision]}`,detailsLabel:'展开本次完整决定',rows:[['时间',localTime(row.at)],['拟议正文',row.draft.proposal],['适用条件',row.draft.applicability.join('\n')],['例外',row.draft.exceptions.join('\n')],['启用',row.activation]]})),
        ...(offset+items.length<card.history.length?[{type:'kv',title:'更多历史',rows:[['进度',`${offset+items.length}/${card.history.length}`]],projectId:context.projectId,dreaming:{candidateId:card.id,offset:offset+items.length},actions:[{id:'dreaming-decisions',label:'下一页决定'}]}]:[])
      ]}};
    }
    if (action === 'decide') {
      const card = this.#candidate(input.candidateId, context), values = input.values ?? {};
      check(['accepted', 'rejected'].includes(input.decision), '请明确选择接受或拒绝；稍后处理不保存决定');
      const edits = input.decision === 'accepted' ? { title: values.title, proposal: values.proposal, applicability: lines(values.applicability), exceptions: lines(values.exceptions) } : null;
      const saved = this.store.decide({ id: card.id, decision: input.decision, expectedHash: input.expectedHash, expectedRevision: input.expectedRevision, edits, actor: 'local-user' });
      return { reply: { text: input.decision === 'accepted' ? '已接受为待启用整理结果；当前知识、原始版本和验证状态未改变。' : '已拒绝本次建议；原记忆和历史版本保留。', blocks: [{ type: 'kv', title: saved.draft.title,
        projectId: context.projectId, dreaming: { candidateId: saved.id }, rows: [['决定', decisions[saved.decision]], ['决定版本', `r${saved.expectedRevision}`], ['启用', '尚未启用'], ['拟议正文', saved.draft.proposal]],
        actions: [{ id: 'dreaming-compare', label: '核对历史 / 更正决定' },...(saved.decision==='accepted'?[{id:'dreaming-memory-preview',label:'启用前检查'}]:[])] }] } };
    }
    throw Error('未知整理操作');
  }
}

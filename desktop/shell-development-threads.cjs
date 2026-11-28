// 线程卡片只存来源指针；表单草稿和阅读状态随原会话保留在本窗口，异步结果不跨卡片落点。
(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.OwnerDevelopmentThreads = api;
})(typeof globalThis === 'undefined' ? null : globalThis, () => {
  const FIELD_DEFS = [['title','线程名称',80],['goal','目标',1200],['branch','关联分支（可选，填写准确分支名）',240],
    ['choice','上次选择（人工记录）',1200],['reason','选择理由（人工记录）',1600],['pending','待判断事项',1600]];
  const errorText = (error) => {
    const message = String(error?.message ?? error ?? '').replace(/^Error invoking remote method ['"][^'"]+['"]:\s*/u, '')
      .replace(/^(?:(?:DevelopmentThreadError|Error):\s*)+/u, '');
    return /[\u4e00-\u9fff]/u.test(message) ? message : '操作未完成，存储或连接暂时不可用。输入已保留，请重试。';
  };
  const create = (ctx) => {
    const bridge = window.companion?.developmentThreads;
    const states = new Map();
    const el = (tag, className, text) => {
      const node = document.createElement(tag); if (className) node.className = className;
      if (text !== undefined) node.textContent = text; return node;
    };
    const time = (value) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '时间未知';

    const mount = (node, { projectId, key }) => {
      let state = states.get(key);
      if (!state) { state = { items: [], selected: '', brief: null, drafts: {}, sources: {}, error: '', loaded: false, busy: false, version: 0 }; states.set(key, state); }
      // 重画后旧节点不再接收响应，新节点可重试；原表单字段由 input 事件立即保留。
      const interrupted = state.busy;
      state.version++;
      state.busy = false;
      if (interrupted) { state.loaded = false; state.notice = ''; }
      const alive = () => node.isConnected;
      const button = (label, action, attr = '') => {
        const control = el('button', 'review-action', label); control.type = 'button'; control.disabled = state.busy;
        if (attr) control.dataset.threadAction = attr;
        control.addEventListener('click', action); return control;
      };
      const status = () => {
        const message = el('p', state.error ? 'thread-error' : 'block-note', state.error || state.notice || '');
        message.setAttribute('role', state.error ? 'alert' : 'status'); return message;
      };

      const refresh = async ({ selected = state.selected, notice = '' } = {}) => {
        const version = ++state.version; state.busy = true; state.error = ''; state.notice = '正在读取线程…'; draw();
        try {
          if (!bridge) throw Error('线程接口未就绪，请重新打开应用后重试。');
          const [list, brief] = await Promise.all([bridge.list({ projectId }), selected ? bridge.brief({ id: selected }) : null]);
          if (!alive() || state.version !== version) return;
          state.items = list.items; state.hasMore = list.hasMore; state.brief = brief; state.selected = selected;
          state.loaded = true; state.notice = notice;
        } catch (error) { if (alive() && state.version === version) { state.error = errorText(error); state.notice = ''; } }
        finally { if (alive() && state.version === version) { state.busy = false; draw(); } }
      };

      const run = async (action, after) => {
        if (state.busy) return;
        state.busy = true; state.error = ''; state.notice = '正在保存…';
        node.querySelector('[data-thread-status]').hidden = false;
        node.querySelector('[data-thread-status]')?.replaceChildren(status());
        const localTarget = node.querySelector('form:focus-within')
          || document.activeElement?.closest('.thread-session, .thread-link') || node.querySelector('.thread-brief') || node;
        localTarget.querySelector('.thread-inline-status')?.remove();
        const localStatus = el('p', 'block-note thread-inline-status', '正在保存…');
        localStatus.setAttribute('role', 'status'); localTarget.append(localStatus);
        // 不替换表单节点，失败时输入与焦点都留在原处。
        node.querySelectorAll('button').forEach((control) => { control.disabled = true; });
        try {
          const result = await action();
          if (!alive()) return;
          state.busy = false; await after(result);
        } catch (error) {
          if (alive()) {
            state.busy = false; state.error = errorText(error); state.notice = '';
            const message = node.querySelector('[data-thread-status]'); message.replaceChildren(status());
            localStatus.className = 'thread-error thread-inline-status'; localStatus.setAttribute('role', 'alert');
            localStatus.textContent = state.error; localStatus.scrollIntoView({ block: 'center' });
            node.querySelectorAll('button').forEach((control) => { control.disabled = false; });
          }
        }
      };

      const recordForm = (record = null) => {
        const formKey = record?.id || 'new';
        let draft = state.drafts[formKey];
        if (!draft || (record && !draft.dirty && draft.revision !== record.revision)) {
          draft = { values: Object.fromEntries(FIELD_DEFS.map(([field]) => [field, record?.[field] ?? ''])), revision: record?.revision, open: !state.items.length };
          state.drafts[formKey] = draft;
        }
        const details = el('details', 'thread-form-section'); details.dataset.threadEditor = formKey; details.open = draft.open;
        details.append(el('summary', '', record ? '编辑线程记录' : '新建研发线程'));
        details.addEventListener('toggle', () => { draft.open = details.open; });
        const form = el('form', 'thread-form'); form.dataset.threadForm = formKey;
        const advanced = el('details', 'thread-advanced'); advanced.dataset.threadAdvanced = formKey;
        advanced.open = Boolean(draft.advanced); advanced.append(el('summary', '', '补充分支与选择理由（可选）'));
        advanced.addEventListener('toggle', () => { draft.advanced = advanced.open; });
        for (const [field, label, max] of FIELD_DEFS) {
          const wrapper = el('label', 'thread-field', label);
          const input = el(field === 'title' || field === 'branch' ? 'input' : 'textarea', '');
          input.name = field; input.maxLength = max; input.value = draft.values[field]; input.required = field === 'title' || field === 'goal';
          if (input.tagName === 'TEXTAREA') input.rows = field === 'goal' ? 2 : 1;
          input.addEventListener('input', () => { draft.values[field] = input.value; draft.dirty = true; });
          wrapper.append(input);
          if (!record && field !== 'title' && field !== 'goal') advanced.append(wrapper);
          else form.append(wrapper);
        }
        if (!record) form.append(advanced);
        form.append(el('p', 'block-note', record ? `主项目：${record.projectName} · 表单基于修订 ${draft.revision}，最新修订 ${record.revision}` : '主项目为当前项目；保存时建立独立会话，不共用其它线程的对话。'));
        if (record && draft.revision !== record.revision) {
          form.append(el('p', 'thread-error', '最新记录已变化；下面保留你的输入。先对照上方最新记录，再决定是否按它继续编辑。'));
          form.append(button('已对照，按最新修订继续编辑', () => { draft.revision = record.revision; draw(); }, 'rebase'));
        }
        const save = el('button', 'review-action', record ? '保存线程记录' : '创建线程与独立会话'); save.type = 'submit'; save.disabled = state.busy;
        form.append(save, button('取消编辑', () => { delete state.drafts[formKey]; if (record) state.drafts[formKey] = { values: Object.fromEntries(FIELD_DEFS.map(([field]) => [field, record[field]])), revision: record.revision, open: false }; else state.drafts.new = { values: Object.fromEntries(FIELD_DEFS.map(([field]) => [field, ''])), open: false }; draw(); }, 'cancel'));
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          void run(() => record ? bridge.update({ id: record.id, expectedRevision: draft.revision, ...draft.values })
            : bridge.create({ projectId, ...draft.values }), async (saved) => {
            state.drafts[formKey] = record
              ? { values: Object.fromEntries(FIELD_DEFS.map(([field]) => [field, saved[field]])), revision: saved.revision, open: false }
              : { values: Object.fromEntries(FIELD_DEFS.map(([field]) => [field, ''])), open: false };
            state.sources = {};
            await refresh({ selected: saved.id, notice: record ? '线程记录已保存；会话正文与草稿未改动。' : '线程已创建；独立会话已准备好，可以在简报下继续。' });
          });
        });
        details.append(form); return details;
      };

      const drawBrief = (data) => {
        const { thread, sources, git } = data;
        const section = el('section', 'thread-brief'); section.dataset.threadId = thread.id;
        const heading = el('h4', '', thread.title); heading.tabIndex = -1; section.append(heading);
        section.append(el('p', 'block-note', `主项目：${thread.projectName} · 人工记录修订 ${thread.revision} · ${time(thread.updatedAt)}`));
        const notes = el('dl', 'thread-notes');
        for (const [label, content] of [['目标', thread.goal], ['上次选择（人工记录）', thread.choice || '尚未记录'], ['选择理由', thread.reason || '未知：尚未记录'], ['待判断事项', thread.pending || '未知：尚未记录']]) notes.append(el('dt', '', label), el('dd', '', content));
        section.append(notes, el('h5', '', '最近来源线索'));
        if (!sources.length) section.append(el('p', 'block-note', '没有可展示的近期对话原文；目标与进展不能从会话标题推断。'));
        for (const source of sources) {
          const sourceKey = `${thread.id}:${source.sessionId}:${source.seq}`;
          const detail = el('details', 'thread-source'); detail.dataset.threadSource = String(source.seq);
          const summary = el('summary', '', `${source.sessionTitle} · ${source.role === 'user' ? '用户原文' : '助手原文'} · ${time(source.at)} · 打开来源`);
          summary.append(el('span', 'thread-source-preview', `${source.excerpt.slice(0, 110)}${source.excerpt.length > 110 ? '…' : ''}`));
          detail.append(summary);
          const content = el('div', 'thread-source-content');
          content.append(el('p', 'block-note', '以下是当时所说的内容，不证明工作已执行或测试通过。'));
          content.append(el('blockquote', '', `${source.excerpt}${source.truncated ? '…（展开读取完整这条消息）' : ''}`));
          detail.append(content);
          detail.addEventListener('toggle', () => {
            if (!detail.open) { if (state.sources[sourceKey]) state.sources[sourceKey].open = false; return; }
            const saved = state.sources[sourceKey];
            if (saved?.text) { saved.open = true; content.querySelector('blockquote').textContent = saved.text; return; }
            const message = el('p', 'block-note', '正在读取来源…'); content.append(message);
            void bridge.source({ id: thread.id, sessionId: source.sessionId, seq: source.seq }).then((original) => {
              if (!detail.isConnected) return;
              state.sources[sourceKey] = { text: original.text, open: true };
              content.querySelector('blockquote').textContent = original.text; message.remove();
            }).catch((error) => { if (detail.isConnected) { message.textContent = `读取失败：${errorText(error)}。收起后重新展开可重试。`; message.setAttribute('role','alert'); } });
          });
          const cached = state.sources[sourceKey];
          if (cached?.open) {
            // 上层随后恢复滚动：先同步还原已读原文，不能等 toggle 后再撑高卡片。
            if (cached.text) content.querySelector('blockquote').textContent = cached.text;
            detail.open = true;
          }
          section.append(detail);
        }
        if (git) {
          const detail = el('details', 'thread-source'); detail.append(el('summary', '', `Git 来源 · ${git.branch} · ${time(git.at)} · ${git.state === 'ready' ? '最近成功快照' : '旧快照 / 当前未正常观察'}`));
          for (const commit of git.commits) detail.append(el('p', 'thread-original', `${commit.subject}\n${commit.sha}\n提交时间：${time(commit.at)}`));
          detail.append(el('p', 'block-note', git.note)); section.append(detail);
        }
        const unknowns = el('details', 'thread-unknowns'); unknowns.append(el('summary', '', '未知与覆盖边界'));
        for (const warning of [...data.warnings, ...data.unknowns, data.coverage]) unknowns.append(el('p', 'block-note', warning));
        section.append(unknowns);
        const external = el('section', 'thread-external'); section.append(external);
        ctx.ui.threadExternal.mount(external, { thread, items: data.external ?? [], available: data.externalAvailable !== false,
          key, onChanged: () => refresh({ selected: thread.id }) });
        section.append(recordForm(thread), el('h5', '', '关联会话'));
        for (const session of thread.sessions) {
          const row = el('div', 'thread-session'); row.append(el('span', '', `${session.title}${session.deletedAt ? '（已归档）' : ''}`));
          if (!session.deletedAt) row.append(button(`继续会话 · ${thread.projectName}`, () => {
            void run(async () => { await ctx.ui.compose.flushDraft(); return bridge.resume({ id: thread.id, sessionId: session.id }); }, async (result) => {
              await ctx.ui.header.loadSessions();
              if (!alive()) return;
              await ctx.ui.header.selectSession(result.sessionId); ctx.ui.compose.focus();
            });
          }, 'resume'));
          const unlink = button('解除关联', () => { unlink.hidden = true; confirm.hidden = false; }, 'unlink');
          const confirm = button('确认解除（保留会话）', () => { void run(() => bridge.link({ id: thread.id, sessionId: session.id, expectedRevision: thread.revision, unlink: true }), () => refresh({ notice: '已解除关联；会话、草稿与记忆均保留。' })); }, 'confirm-unlink');
          confirm.hidden = true; row.append(unlink, confirm); section.append(row);
        }
        section.append(button('为此线程新建独立会话', () => {
          void run(() => bridge.newSession({ id: thread.id, expectedRevision: thread.revision }), () => refresh({ notice: '独立会话已建立；原会话、关联和草稿均保留。' }));
        }, 'new-session'));
        const chooser = el('div', 'thread-link');
        const label = el('label', '', '关联已有会话 '), select = el('select', ''); select.setAttribute('aria-label', '选择同主项目的独立会话');
        const placeholder = el('option', '', '先读取可关联会话'); placeholder.value = ''; select.append(placeholder); label.append(select); chooser.append(label);
        chooser.append(button('读取可关联会话', async () => {
          try {
            const eligible = await bridge.eligible({ projectId: thread.projectId }); if (!chooser.isConnected) return;
            select.replaceChildren(); const empty = el('option', '', eligible.length ? '请选择会话' : '没有未关联的同项目会话'); empty.value = ''; select.append(empty);
            for (const session of eligible) { const option = el('option', '', session.title); option.value = session.id; select.append(option); }
            select.focus();
          } catch (error) { if (chooser.isConnected) ctx.notify(errorText(error), 'warn'); }
        }, 'eligible'));
        chooser.append(button('确认关联', () => {
          if (!select.value) { select.focus(); return; }
          void run(() => bridge.link({ id: thread.id, sessionId: select.value, expectedRevision: thread.revision }), () => refresh({ notice: '已建立来源关联；没有复制或改写会话正文。' }));
        }, 'link'));
        section.append(chooser); return section;
      };

      const draw = () => {
        node.replaceChildren(); node.className = 'block development-threads'; node.dataset.block = 'development-threads';
        const heading = el('div', 'thread-heading'); heading.append(el('h3', '', '研发线程'), button('核对最新', () => { void refresh(); }, 'refresh')); node.append(heading);
        node.append(el('p', 'block-note', '按目标恢复工作线。人工记录、对话原文和 Git 快照分别展示；不推算完成率。'));
        const message = el('div', ''); message.dataset.threadStatus = '1'; message.append(status());
        message.hidden = !state.error && !state.notice; node.append(message);
        if (!state.items.length && state.loaded) node.append(el('p', 'thread-empty', '还没有研发线程。可先为一个具体目标建立独立会话。'));
        const list = el('div', 'thread-list');
        for (const thread of state.items) {
          const control = button(`${thread.title} · ${thread.projectName}`, () => { state.selected = thread.id; state.brief = null; void refresh({ selected: thread.id }); }, 'select');
          control.dataset.threadSelect = thread.id; control.setAttribute('aria-pressed', String(state.selected === thread.id)); list.append(control);
        }
        node.append(list);
        if (state.hasMore) node.append(el('p','block-note','仅显示最近 100 条，请进入具体项目缩小范围。'));
        if (state.brief) node.append(drawBrief(state.brief));
        if (projectId) node.append(recordForm());
        else node.append(el('p', 'block-note', '新建线程请先在顶栏选择主项目；这里可恢复已有线程。'));
      };
      draw();
      if (!state.loaded) void refresh();
    };
    return { mount };
  };
  return { create, errorText };
});

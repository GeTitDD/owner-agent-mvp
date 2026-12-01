// #121 卡片壳的顶栏：会话胶囊与列表、项目胶囊与切换确认、写范围状态位、定位屏。
//
// 边界：这一块只画顶栏与挂在顶栏胶囊上的浮层 / 确认弹窗；对话流在 shell-stream.cjs，
// 输入区在 shell-compose.cjs。跨块刷新通过 ctx.ui 调它们的 render / sync，不在这里重写。
// 会话、项目、定位屏数据仍全部走主进程那几张表；本文件不自己存一份。
// 双份导出：浏览器当普通脚本加载（挂到 window.OwnerShellHeader），Node 测试用 require 读纯函数。
(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.OwnerShellHeader = api;
})(typeof globalThis === 'undefined' ? null : globalThis, () => {
  /**
   * 已经登记的项目才算有效范围；指向已删除项目的旧视图退回全局。
   * 纯状态迁移：项目表还没读到时（空数组）不否认证，保持原值。
   */
  const knownScope = (projects, id) => {
    const key = String(id ?? '').trim();
    if (!key) return '';
    const list = Array.isArray(projects) ? projects : [];
    if (!list.length) return key;
    return list.some((project) => project.id === key) ? key : '';
  };

  const navigation = typeof module === 'object' && module.exports
    ? require('../src/project-navigation.cjs') : globalThis.OwnerProjectNavigation;
  const { resumeSessionOf } = navigation;

  /** 建立顶栏这一块：查 DOM、绑事件，返回给装配层用的入口。 */
  const create = (ctx) => {
    const listApi = ctx.listApi;
    const projectsApi = ctx.projectsApi;
    const store = ctx.store;
    // #107：项目列表是只读通道；拿不到就当没有登记项目（顶栏只剩「全局」）。
    const projectStore = window.companion?.cardProjects ?? null;
    // #139：定位屏只读取数；切换项目仍走会话的 view 通道，不经过这里。
    const locateStore = window.companion?.locate ?? null;
    const observationApi = window.companion?.observation ?? null;
    let observationData = null;
    const observationBusy = new Set();
    let observationLoading = false;
    const observationErrors = new Map();
    // 写范围判定来自 card-scope-host.mjs（模块脚本晚于本脚本），挂载前用静态兜底文案。
    let scopeApi = window.OwnerCardScope ?? null;

    const $ = (id) => document.getElementById(id);
    const capsule = $('sessionToggle');
    const capsuleLabel = $('sessionLabel');
    const sessionCross = $('sessionCross');
    const popover = $('sessionPopover');
    const searchInput = $('sessionSearch');
    const newButton = $('sessionNew');
    const listNode = $('sessionList');
    const hintNode = $('sessionListHint');
    const errorNode = $('sessionError');
    const archiveButton = $('sessionArchive');
    const projectToggle = $('projectToggle');
    const projectLabel = $('projectLabel');
    const projectPopover = $('projectPopover');
    const projectList = $('projectList');
    const projectHint = $('projectHint');
    const projectAdd = $('projectAdd');
    const projectAddStatus = $('projectAddStatus');
    const firstProject = $('firstProject');
    const firstProjectAdd = $('firstProjectAdd');
    const firstProjectError = $('firstProjectError');
    let addingProject = false;
    let projectOpening = false;
    const writeScopeNode = $('writeScope');
    const locateView = $('locateView');
    const locateTitle = $('locateTitle');
    const locateHint = $('locateHint');
    const locateStatus = $('locateStatus');
    const locateList = $('locateList');
    const locateEmpty = $('locateEmpty');
    const locateRefresh = $('locateRefresh');
    const confirmBackdrop = $('projectConfirm');
    const confirmTarget = $('confirmTarget');
    const confirmItems = $('confirmItems');
    const confirmInSession = $('confirmInSession');
    const confirmNewSession = $('confirmNewSession');
    const confirmCancel = $('confirmCancel');
    // #131 同步这一行：三态（已同步 / 未同步 / 从未成功同步）+ 补同步入口。
    const syncRow = $('syncRow');
    const syncEntry = $('syncEntry');
    const syncStateNode = $('syncState');
    const syncDetailNode = $('syncDetail');
    const syncRetry = $('syncRetry');

    // 会话（已排序）、归档（已删除）、项目列表、当前选择；query / 归档视图 / 待确认删除都是纯界面状态。
    let sessions = [];
    let archived = [];
    let projects = [];
    let currentId = '';
    let query = '';
    let showArchive = false;
    let pendingDelete = '';
    let renamingId = '';
    // #107：正在看的项目（空串 = 全局）。它跟着当前会话的 view_project_id 走，
    // 与 session.projectId（历史归属）分开；两者不一致就是跨项目会话。
    let viewProjectId = '';
    // #139 定位屏：进入全局（不选项目）时读一次，点「刷新」再读；不参与轮询，也不推进水位。
    let locateData = null;
    let locateBusy = false;
    let locateOpening = false;
    // #140 标记已读的回执：留在状态行里说明「这次做了什么」，刷新或换范围时清掉。
    let locateReceipt = '';
    // 切项目确认弹窗：null = 关着；'' 是合法目标（切回全局），所以不能用假值判断。
    let pendingTarget = null;
    // #131 同步状态：null = 还没读到（按「从未成功同步」显示）；busy 只挡重复点击。
    let syncStatus = null;
    let syncBusy = false;
    let syncReading = true;
    let syncReadError = '';

    const el = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    };

    const setError = (message) => {
      errorNode.textContent = String(message ?? '');
      errorNode.hidden = !errorNode.textContent;
    };

    const report = async (label, action) => {
      try {
        setError('');
        await action();
      } catch (error) {
        // 不往控制台丢错误：界面上一行字就够说明这次动作没成。
        setError(`${label}失败：${error?.message ?? error}`);
      }
    };

    const currentSession = () => sessions.find((item) => item.id === currentId) ?? null;

    const renderCapsule = () => {
      capsuleLabel.textContent = listApi.sessionLabel(currentSession());
      // #107：绑定与正在看的项目不一致 → 会话胶囊打「跨项目」标。
      // 用归一化后的视图范围参与判定：指向已删除项目的旧范围按全局显示，标也要跟着一致。
      const session = currentSession();
      const cross = session
        ? projectsApi.isCrossProject({ projectId: session.projectId, viewProjectId })
        : false;
      sessionCross.hidden = !cross;
      capsule.dataset.cross = cross ? 'true' : 'false';
      capsule.title = cross
        ? '跨项目会话：历史归属与正在看的项目不一致'
        : '会话';
    };

    // ── 项目与全局模式（#107） ────────────────────────────────────────

    /** 视图范围跟着当前会话走；没有会话就是全局。 */
    const applySessionScope = () => {
      viewProjectId = knownScope(projects, projectsApi.viewProjectIdOf(currentSession()));
    };

    const renderProject = () => {
      projectLabel.textContent = projectOpening ? '正在打开…' : projectsApi.scopeLabel(projects, viewProjectId);
      projectToggle.disabled = projectOpening;
      projectToggle.setAttribute('aria-busy', String(projectOpening));
      projectToggle.dataset.scope = viewProjectId || 'global';
      projectToggle.title = viewProjectId
        ? `项目：${projectsApi.scopeLabel(projects, viewProjectId)}（点击切换）`
        : '项目：全局（只读跨项目记忆，点击选择项目）';
      const options = projectsApi.projectOptions(projects, viewProjectId);
      projectList.replaceChildren(...options.map((option) => {
        const row = el('li', 'project-row');
        row.dataset.project = option.id;
        row.dataset.current = option.current ? 'true' : 'false';
        if (option.current) row.setAttribute('aria-current', 'true');
        const button = el('button', 'project-name');
        button.type = 'button';
        button.dataset.project = option.id;
        button.disabled = projectOpening;
        button.title = `打开${option.label}的独立会话，恢复历史与草稿`;
        button.append(el('span', 'project-title', option.label));
        if (option.current) button.append(el('span', 'pin-mark', '当前'));
        const plan = navigation.projectNavigationPlan({ sessions, projectId: option.id, currentSession: currentSession() });
        const recent = sessions.find((session) => session.id === plan.sessionId);
        const hint = plan.kind === 'stay' ? '正在此会话中' : plan.kind === 'resume'
          ? `继续：${listApi.titleOf(recent)}` : option.id ? '开始这个项目的会话' : '返回定位屏，保留项目上下文';
        const sub = el('div', 'project-subrow');
        const meta = el('span', 'project-meta', hint);
        meta.title = hint;
        sub.append(meta);
        if (currentId && option.id !== viewProjectId) {
          const cross = el('button', 'project-cross-action', '在本会话查看');
          cross.type = 'button';
          cross.dataset.project = option.id;
          cross.dataset.projectIntent = 'in-session';
          cross.disabled = projectOpening;
          cross.setAttribute('aria-label', `在当前会话查看${option.label}（先确认）`);
          sub.append(cross);
        }
        row.append(button, sub);
        const project=projects.find(item=>item.id===option.id);
        if(project?.root){const location=el('span','project-location',project.root);location.title=project.root;row.append(location);}
        if(project?.github){
          const github=el('button','project-github-source',`GitHub · ${project.github.nameWithOwner}`);github.type='button';
          github.title=`打开 ${project.github.url}`;github.addEventListener('click',event=>{event.stopPropagation();void window.companion.openExternal(project.github.url).catch(()=>ctx.notify?.('暂时无法打开仓库链接','error'));});row.append(github);
        }
        return row;
      }));
    };

    /** 写范围这一格：全局是独立形态（只读），项目下沿用 ADR-0012 的两句话。 */
    const renderWriteScope = () => {
      const payload = scopeApi
        ? scopeApi.writeScopeText({ viewProjectId })
        : {
          label: viewProjectId ? '写·自有' : '只读·全局',
          scope: viewProjectId ? 'own' : 'global',
          hint: viewProjectId ? '' : '全局模式只读项目记忆；要写项目目录先选项目。'
        };
      writeScopeNode.textContent = payload.label;
      writeScopeNode.dataset.scope = payload.scope;
      writeScopeNode.closest('.slot')?.setAttribute('title', payload.hint ?? '');
    };

    /**
     * 同步这一行（#131）：标签、语气、说明全部来自 src/memory/sync-status.mjs 的 syncBadge，
     * 这里只负责改 DOM。判定模块是晚加载的 module 脚本，读不到时先写静态的「未同步」——
     * 宁可说少了，也不能在没同步时写成「已同步」。
     * 最后成功时间与失败原因直接写在说明里（不靠悬停），离线也能一眼看到「上次存好是几点」。
     */
    const renderSync = () => {
      const api = window.OwnerSyncStatus ?? null;
      const badge = syncReading ? {
        state: 'loading', tone: 'unknown', label: '读取中', detail: '', hint: '正在读取本机同步状态。', retry: false
      } : syncReadError ? {
        state: 'unknown', tone: 'unknown', label: '状态未知', detail: '暂时无法读取同步状态',
        hint: syncReadError, retry: true, retryLabel: '重试读取'
      } : api?.syncBadge
        ? api.syncBadge(syncStatus)
        : {
          state: 'unknown',
          tone: 'unknown',
          label: '未同步',
          detail: '从未成功同步过',
          hint: '同步状态还没读出来。',
          retry: true
        };
      syncStateNode.textContent = badge.label;
      syncStateNode.dataset.tone = badge.tone;
      syncStateNode.dataset.state = badge.state;
      syncEntry.dataset.state = badge.state;
      syncDetailNode.textContent = badge.detail || '';
      syncRow.setAttribute('title', badge.hint ?? '');
      syncEntry.setAttribute('title', badge.hint ?? '');
      syncRetry.hidden = !badge.retry;
      syncRetry.disabled = syncBusy;
      syncRetry.textContent = syncBusy ? '同步中…' : (badge.retryLabel ?? '补同步');
    };

    /** 读一次同步状态；没有主进程接口时保持「未同步 / 未知」，不写默认已同步。 */
    const loadSyncStatus = async () => {
      const syncStore = window.companion?.syncStatus ?? null;
      syncReading = true;
      syncReadError = '';
      renderSync();
      if (!syncStore?.get) {
        syncReading = false;
        syncReadError = '同步状态接口不可用，请重新启动应用。';
        renderSync();
        return;
      }
      try {
        syncStatus = await syncStore.get();
      } catch (error) {
        syncReadError = String(error?.message ?? error);
      }
      syncReading = false;
      renderSync();
    };

    /**
     * 手动补同步：触发后按执行器返回的结果更新状态，并把结果说出来（成功给时间、失败给原因）。
     * 本地读写不经过这里，所以断网时点它只会更新标记，不会挡住任何本地动作。
     */
    const attemptSync = async () => {
      if (syncBusy || syncReading) return;
      if (syncReadError) {
        await loadSyncStatus();
        return;
      }
      if (window.OwnerSyncStatus?.syncBadge(syncStatus)?.action === 'info') {
        ctx.ui.config.openSection('sync');
        return;
      }
      const syncStore = window.companion?.syncStatus ?? null;
      if (!syncStore?.attempt) {
        ctx.notify?.('补同步不可用：这个窗口没有拿到主进程接口。', 'error');
        return;
      }
      syncBusy = true;
      renderSync();
      try {
        const outcome = await syncStore.attempt();
        syncStatus = outcome?.status ?? syncStatus;
        const ok = outcome?.result?.status === 'ok';
        const text = window.OwnerSyncStatus?.syncAttemptText
          ? window.OwnerSyncStatus.syncAttemptText(outcome)
          : (ok ? '同步完成。' : '补同步未完成。');
        ctx.notify?.(text, ok ? 'ok' : 'error');
      } catch (error) {
        ctx.notify?.(`补同步失败：${error?.message ?? error}`, 'error');
        // 连结果都拿不到：重新读盘，别把界面留在「同步中」。
        await loadSyncStatus();
      } finally {
        syncBusy = false;
        renderSync();
      }
    };

    /**
     * 定位屏的一行：项目名、待确认、三类未读、上次看过、最近决策。
     * 排序、档位与文案全部来自 src/memory/locate-screen.mjs，这里只把字段写成 DOM。
     * 读不到的未读带 `data-known="false"`：样式上按「未知」处理，不混成 0。
     */
    const renderLocateRow = (row) => {
      const item = el('li', 'locate-row');
      item.dataset.project = row.projectId;
      item.dataset.tier = row.tier;

      const head = el('div', 'locate-row-head');
      const name = el('button', 'locate-row-name', row.name);
      name.type = 'button';
      name.dataset.project = row.projectId;
      name.title = `切到「${row.name}」`;
      name.dataset.locateIntent = 'project';
      name.disabled = locateOpening;
      head.append(name);
      if (row.tierLabel) {
        const tag = el('span', 'locate-tier', row.tierLabel);
        tag.dataset.tier = row.tier;
        head.append(tag);
      }
      // #140 行内「标记已读」：只清这一行的未读。已知没有未读时置灰，
      // 免得点了没有反应；真正的空操作回执由主进程给。
      const mark = el('button', 'locate-mark-read', '标记已读');
      mark.type = 'button';
      mark.dataset.markRead = row.projectId;
      const alreadyRead = row.unread.known === true && row.unread.total === 0;
      mark.disabled = locateBusy || alreadyRead;
      mark.setAttribute('aria-label', `标记「${row.name}」为已读`);
      mark.title = alreadyRead
        ? '这个项目没有未读变化'
        : `把「${row.name}」的未读清零（不打开 /变化，也不影响其他项目）`;
      head.append(mark);

      const counts = el('p', 'locate-counts');
      const pending = el('button', 'locate-pending locate-link', row.pendingLabel);
      pending.type = 'button';
      pending.dataset.project = row.projectId;
      pending.dataset.locateIntent = 'pending';
      pending.disabled = locateOpening || row.pending.total <= 0;
      pending.title = `查看「${row.name}」已有的待确认内容，不扫描新会话`;
      pending.dataset.known = row.pending.total > 0 ? 'true' : 'false';
      const unread = el('button', 'locate-unread locate-link', row.unreadLabel);
      unread.type = 'button';
      unread.dataset.project = row.projectId;
      unread.dataset.locateIntent = 'since';
      unread.disabled = locateOpening;
      unread.dataset.known = row.unread.known ? 'true' : 'false';
      unread.title = `查看具体提交、文件和事件；查看后推进本项目已读水位。${row.unread.known ? '' : (row.unread.unknownText ?? '')}`;
      counts.append(pending, unread);

      const meta = el('p', 'locate-meta', row.lastReadLabel);
      const decision = el('p', 'locate-decision', row.decisionLabel);
      if (row.latestDecision?.reason) decision.append(el('span', 'locate-decision-reason', `理由：${row.latestDecision.reason}`));
      const observation = el('div', 'project-observation');
      observation.dataset.observationProject = row.projectId;
      item.append(head, counts, meta, decision, observation);
      return item;
    };

    // 按下到点击完成之间保留定位屏节点，避免异步刷新移除目标而吞掉用户动作。
    let locateGesture = false, locateRenderPending = false, locateReleaseTimer = null;
    const beginLocateGesture = event => {
      if (!event.target.closest?.('button,summary,a,input')) return;
      if (locateReleaseTimer) clearTimeout(locateReleaseTimer);
      locateReleaseTimer = null; locateGesture = true;
    };
    const endLocateGesture = () => {
      if (!locateGesture) return;
      if (locateReleaseTimer) clearTimeout(locateReleaseTimer);
      // click 在 pointerup / keyup 之后派发；下一任务再重画，不能在松开事件里先移除按钮。
      locateReleaseTimer = setTimeout(() => {
        locateReleaseTimer = null; locateGesture = false;
        if (locateRenderPending) { locateRenderPending = false; renderLocate(); }
      }, 0);
    };
    locateList.addEventListener('pointerdown', beginLocateGesture, true);
    document.addEventListener('pointerup', endLocateGesture, true);
    document.addEventListener('pointercancel', endLocateGesture, true);
    locateList.addEventListener('keydown', event => { if (!event.isComposing && ['Enter',' '].includes(event.key)) beginLocateGesture(event); }, true);
    document.addEventListener('keyup', event => { if (['Enter',' '].includes(event.key)) endLocateGesture(); }, true);
    window.addEventListener('blur', endLocateGesture);

    const observationTime = (at) => at ? new Date(at).toLocaleString('zh-CN', { hour12: false }) : '尚未成功采集';
    const renderObservation = () => {
      if (locateGesture) { locateRenderPending = true; return; }
      if (!observationApi || !observationData) return;
      const states = { off: '自动观察未开启', paused: '已暂停观察', waiting: '等待首次采集', running: '正在只读采集…',
        ready: '自动观察中', error: '本次采集失败', unavailable: '观察位置不可用', stale: '资料已过期，等待更新',
        suspended: '系统休眠，观察暂缓', resuming: '正在恢复观察，等待旧检查退出', queued: '等待空闲采集通道' };
      for (const node of locateList.querySelectorAll('[data-observation-project]')) {
        const row = observationData.projects?.find((p) => p.projectId === node.dataset.observationProject);
        const localError = observationErrors.get(node.dataset.observationProject) || '';
        const key = JSON.stringify([row, observationBusy.has(node.dataset.observationProject), localError]);
        if (node.__observationKey === key) continue;
        node.__observationKey = key;
        const opened = node.querySelector('details')?.open;
        const focused = node.contains(document.activeElement) ? document.activeElement.dataset.observeAction : '';
        const focusedSession = node.contains(document.activeElement) ? document.activeElement.dataset.observeSession : '';
        const summaryFocused = document.activeElement === node.querySelector('summary');
        node.replaceChildren();
        if (!row) { node.append(el('p', 'observation-status', '自动观察不可用，请重启应用后重试。')); continue; }
        node.dataset.state = row.state;
        const bar = el('div', 'observation-bar');
        const status = el('span', 'observation-status', states[row.state] || '观察状态未知');
        status.setAttribute('role', 'status');
        const action = el('button', 'observation-action', row.pauseNotPersisted ? '重试保存暂停' : row.enabled ? '暂停' : row.state === 'paused' ? '恢复观察' : '开启自动观察');
        action.type = 'button'; action.dataset.observeAction = row.enabled || row.pauseNotPersisted ? 'pause' : 'enable';
        action.disabled = !row.enabled && observationBusy.has(row.projectId);
        action.setAttribute('aria-label', `${action.textContent}：${locateData?.projects?.find((p) => p.projectId === row.projectId)?.name ?? row.projectId}`);
        bar.append(status, action);
        if (row.enabled && !['unavailable', 'suspended', 'resuming'].includes(row.state)) {
          const retry = el('button', 'observation-action', row.state === 'error' ? '重试采集' : '立即检查');
          retry.type = 'button'; retry.dataset.observeAction = 'retry';
          retry.disabled = observationBusy.has(row.projectId) || ['running', 'queued'].includes(row.state);
          bar.append(retry);
        }
        node.append(bar);
        if (!row.enabled) node.append(el('p', 'observation-scope', '开启后每分钟读取本地 Git 分支、提交标题、工作区状态与文件计数。不读源码与会话正文、不联网；退出应用即停止。'));
        if (row.error || localError) {
          const error = el('p', 'observation-error', row.pauseNotPersisted ? row.error : localError || row.error);
          error.setAttribute('role', 'alert'); node.append(error);
        }
        if (row.lastSuccessAt) node.append(el('p', 'observation-freshness', `上次成功：${observationTime(row.lastSuccessAt)}${row.state === 'error' || row.state === 'paused' || row.state === 'stale' ? ' · 以下是当时的资料' : ''}`));
        if (row.snapshot) {
          const working = row.snapshot.dirty === null ? '工作区状态未知（自定义过滤器未执行）' : row.snapshot.dirty ? '有未提交改动' : '工作区干净';
          const facts = el('p', 'observation-facts', `分支 ${row.snapshot.branch || '未知'} · ${working}`);
          const last = row.snapshot.commits[0];
          if (last) facts.append(el('span', 'observation-quote', `最近提交原文：${last.subject}（${last.sha.slice(0, 8)}）`));
          else facts.append(el('span', 'observation-quote', 'Git 中尚无提交。'));
          node.append(facts);
          if (row.coverageNotice) {
            const coverage = el('div', 'observation-coverage'); coverage.setAttribute('role', 'status');
            coverage.append(el('p', '', `${row.coverageNotice.label}（发现于 ${observationTime(row.coverageNotice.at)}）`));
            const ack = el('button', 'observation-action', '已核对覆盖变化');
            ack.type = 'button'; ack.dataset.observeAction = 'acknowledge'; ack.disabled = observationBusy.has(row.projectId);
            ack.title = '只收起这条提醒，不清除未读，也不宣告缺失的历史已补齐'; coverage.append(ack);
            node.append(coverage);
          }
        }
        const details = el('details', 'observation-details'); details.open = Boolean(opened);
        const summary = el('summary', '', '恢复线索与读取范围');
        details.append(summary);
        if (row.sessions?.length) {
          details.append(el('p', 'observation-scope', '最近本应用会话（标题是线索，不代表工作已完成）：'));
          for (const session of row.sessions) {
            const button = el('button', 'observation-session', session.title || '未命名会话');
            button.type = 'button'; button.dataset.observeSession = session.id;
            button.title = `恢复这个项目的会话 · ${observationTime(session.updatedAt)}`;
            details.append(button);
          }
        } else details.append(el('p', 'observation-scope', '这个项目尚无本应用会话；可以从项目名进入。'));
        details.append(el('p', 'observation-scope', row.coverage), el('p', 'observation-scope', row.unknowns),
          el('p', 'observation-scope', '首次采集建立基线；分钟采样不保证捕获瞬时变化。持续未提交状态的内部编辑不逐条计数。'));
        if (row.coverageLabel) details.append(el('p', 'observation-scope', row.coverageLabel));
        if (row.statistics?.checks) {
          const stats = row.statistics;
          details.append(el('p', 'observation-history-heading', `最近检查 · 累计 ${stats.checks} 次，成功 ${stats.successes}、失败 ${stats.errors}、取消 ${stats.discarded}`));
          const history = el('ul', 'observation-history');
          for (const run of row.history ?? []) {
            const label = { success: '成功', error: '失败', discarded: '已取消' }[run.outcome] || '未知';
            const trigger = { manual: '手动', scheduled: '定时', startup: '启动补查', resume: '唤醒补查', consent: '开启观察' }[run.trigger] || '检查';
            const item = el('li', '', `${observationTime(run.at)} · ${trigger} · ${label} · ${(run.durationMs / 1000).toFixed(1)} 秒`);
            if (run.reason) item.append(el('span', 'observation-history-reason', run.reason));
            history.append(item);
          }
          details.append(history);
        }
        node.append(details);
        if (summaryFocused) summary.focus({ preventScroll: true });
        else if (focused) (node.querySelector(`[data-observe-action="${focused}"]`)
          || node.querySelector('[data-observe-action="enable"], [data-observe-action="pause"]'))?.focus({ preventScroll: true });
        else if (focusedSession) node.querySelector(`[data-observe-session="${focusedSession}"]`)?.focus({ preventScroll: true });
      }
    };

    const loadObservation = async ({ force = false } = {}) => {
      if (!observationApi || observationLoading || viewProjectId || (!force && document.hidden)) return;
      observationLoading = true;
      try {
        observationData = await observationApi.status();
        if (!viewProjectId && locateData && !locateBusy && !locateOpening) {
          const view = await locateStore.attention({ cachedOnly: true });
          if (!viewProjectId && JSON.stringify(view?.projects) !== JSON.stringify(locateData.projects)) {
            locateData = view; renderLocate();
          }
        }
        renderObservation();
      }
      catch (error) {
        for (const node of locateList.querySelectorAll('[data-observation-project]')) {
          node.__observationKey = ''; node.dataset.state = 'error';
          node.replaceChildren(el('p', 'observation-error', `无法读取观察状态：${error?.message ?? error}。点定位屏刷新重试。`));
        }
      } finally { observationLoading = false; }
    };

    const changeObservation = async (projectId, action) => {
      if (!observationApi || (observationBusy.has(projectId) && action !== 'pause')) return;
      observationBusy.add(projectId); observationErrors.delete(projectId); renderObservation();
      try {
        const noticeId = observationData?.projects?.find((row) => row.projectId === projectId)?.coverageNotice?.id;
        observationData = await (action === 'acknowledge' ? observationApi.acknowledge({ projectId, noticeId })
          : action === 'retry' ? observationApi.retry({ projectId })
          : observationApi.configure({ projectId, enabled: action === 'enable' }));
      } catch (error) { observationErrors.set(projectId, String(error?.message ?? error)); }
      finally { observationBusy.delete(projectId); renderObservation(); }
    };

    /**
     * 定位屏：只在没有选项目时出现。它替换了原来的全局聚合数字（ADR-0014），
     * 数据由主进程算好（src/memory/locate-screen.mjs），这里不自己拼计数、不排序。
     */
    const renderLocate = () => {
      if (locateGesture) { locateRenderPending = true; return; }
      const global = !viewProjectId;
      locateView.hidden = !global;
      if (!global) return;
      const first = Boolean(locateData && !(locateData.projects ?? []).length);
      if (firstProject) firstProject.hidden = !first;
      locateHint.hidden = first;
      locateRefresh.hidden = first;
      locateTitle.textContent = first ? '欢迎使用 Owner Companion' : (locateData?.title ?? '先看哪个');
      locateHint.textContent = locateData?.hint
        ?? '排序：待确认候选 > 有未读变化 > 超过 7 天未看 > 其余。切换项目不会清零未读。';
      locateStatus.textContent = locateBusy
        ? '正在读取各项目的关注顺序…'
        : (locateReceipt || (locateData ? '' : '还没有读到定位屏数据，点「刷新」重试。'));
      if (!locateData) {
        locateList.replaceChildren();
        locateEmpty.hidden = true;
        return;
      }
      const opened = new Set([...locateList.querySelectorAll('.project-observation details[open]')]
        .map((node) => node.closest('[data-observation-project]').dataset.observationProject));
      const focused = document.activeElement;
      const focusedProject = focused?.closest?.('[data-project]')?.dataset.project
        || focused?.closest?.('[data-observation-project]')?.dataset.observationProject;
      const focusKey = focused?.dataset?.observeAction ? `[data-observe-action="${focused.dataset.observeAction}"]`
        : focused?.dataset?.observeSession ? `[data-observe-session="${focused.dataset.observeSession}"]`
          : focused?.dataset?.locateIntent ? `[data-locate-intent="${focused.dataset.locateIntent}"]`
            : focused?.dataset?.markRead ? '[data-mark-read]' : focused?.tagName === 'SUMMARY' ? 'summary' : null;
      locateList.replaceChildren(...(locateData.projects ?? []).map(renderLocateRow));
      renderObservation();
      for (const node of locateList.querySelectorAll('[data-observation-project]')) {
        if (opened.has(node.dataset.observationProject) && node.querySelector('details')) node.querySelector('details').open = true;
      }
      if (focusedProject && focusKey) {
        const row = locateList.querySelector(`.locate-row[data-project="${focusedProject}"]`);
        (row?.querySelector(focusKey) || (focused?.dataset?.observeAction
          ? row?.querySelector('[data-observe-action="enable"], [data-observe-action="pause"]') : null))?.focus({ preventScroll: true });
      }
      const empty = locateData.empty;
      locateEmpty.hidden = !empty || first;
      locateEmpty.textContent = empty ? `${empty.title}：${empty.detail}` : '';
    };

    /**
     * 读一次定位屏。只在进入全局模式或点「刷新」时调用，不轮询。
     * 这条通道是只读的：不推进水位、不扫描，所以在这里来回切换项目不会清零任何未读。
     */
    const loadLocate = async () => {
      if (locateBusy) return;
      if (!locateStore?.attention) {
        locateStatus.textContent = '定位屏不可用：这个窗口没有拿到主进程接口。';
        return;
      }
      locateBusy = true;
      locateReceipt = '';
      renderLocate();
      try {
        locateData = await locateStore.attention() ?? null;
      } catch (error) {
        setError(`读取定位屏失败：${error?.message ?? error}`);
      } finally {
        locateBusy = false;
      }
      renderLocate();
      await loadObservation({ force: true });
    };

    /**
     * #140 行内「标记已读」：唯一的定位屏写动作，只清被点的那一个项目。
     * 主进程推进水位后返回刷新好的定位屏；这里只替换数据、显示回执，不自己算未读。
     * 不打开 `/变化`：切换项目与刷新仍走只读通道。
     */
    const markLocateRead = async (projectId) => {
      const id = String(projectId ?? '').trim();
      if (!id || locateBusy) return;
      if (!locateStore?.markRead) {
        locateStatus.textContent = '标记已读不可用：这个窗口没有拿到主进程接口。';
        return;
      }
      locateBusy = true;
      locateReceipt = '';
      renderLocate();
      try {
        setError('');
        const result = await locateStore.markRead({ projectId: id }) ?? null;
        if (result?.view) locateData = result.view;
        const message = String(result?.mark?.message ?? '已标记已读。');
        // 回执留在状态行：读屏与「点完就消失的 toast」各有各的用处。
        locateReceipt = message;
        ctx.notify?.(message, 'ok');
      } catch (error) {
        setError(`标记已读失败：${error?.message ?? error}`);
      } finally {
        locateBusy = false;
      }
      renderLocate();
    };

    /** 顶栏与定位屏一起重画：凡是改「正在看的项目」的地方都只调这一个。 */
    const renderScope = () => {
      renderProject();
      renderCapsule();
      renderWriteScope();
      renderLocate();
      ctx.ui.compose.sync();
    };

    /** 范围变了：回到全局要读定位屏，项目下直接收起定位屏。 */
    const applyScopeChange = async () => {
      applySessionScope();
      // 上一行的标记回执不该跟着换项目继续挂着。
      locateReceipt = '';
      renderScope();
      if (!viewProjectId) {
        // 定位屏在流的最上面：进全局先把它露出来，而不是停在最后一条消息上。
        ctx.ui.stream.resetScroll();
        await loadLocate();
      }
    };

    const renderRenameRow = (row, session) => {
      const renameInput = el('input', 'session-rename');
      renameInput.type = 'text';
      renameInput.value = listApi.titleOf(session);
      renameInput.setAttribute('aria-label', '重命名会话');
      const commit = () => {
        if (renamingId !== session.id) return;
        const value = renameInput.value;
        renamingId = '';
        void renameSession(session.id, value);
      };
      renameInput.addEventListener('keydown', (event) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          renamingId = '';
          renderSessions();
        }
      });
      // 失焦保存；空标题由 renameSession 判为取消。
      renameInput.addEventListener('blur', commit);
      row.append(renameInput);
      // 画完再聚焦，避免 append 前拿不到焦点。
      queueMicrotask(() => {
        renameInput.focus();
        renameInput.select();
      });
      return row;
    };

    const renderConfirmRow = (row, session) => {
      row.classList.add('is-confirming');
      row.append(
        el('span', 'session-name', `删除「${listApi.titleOf(session)}」？`),
        el('span', 'session-meta', '删除后可从「已删除」找回')
      );
      const actions = el('span', 'session-actions');
      const confirm = el('button', 'session-action danger', '删除');
      confirm.type = 'button';
      confirm.dataset.act = 'confirm-delete';
      const cancel = el('button', 'session-action', '取消');
      cancel.type = 'button';
      cancel.dataset.act = 'cancel-delete';
      actions.append(confirm, cancel);
      row.append(actions);
      return row;
    };

    const renderSessionRow = (session) => {
      const row = el('li', 'session-row');
      row.dataset.id = session.id;
      row.dataset.pinned = session.pinned ? 'true' : 'false';
      row.dataset.current = session.id === currentId ? 'true' : 'false';
      if (session.id === currentId) row.setAttribute('aria-current', 'true');
      if (renamingId === session.id) return renderRenameRow(row, session);
      if (pendingDelete === session.id) return renderConfirmRow(row, session);

      const name = el('button', 'session-name');
      name.type = 'button';
      name.dataset.act = 'switch';
      name.title = '切到这个会话';
      name.append(el('span', 'session-title', listApi.titleOf(session)));
      if (session.pinned) name.append(el('span', 'pin-mark', '置顶'));

      row.append(name, el('span', 'session-meta', `${Number(session.turnCount) || 0} 轮`));

      const actions = el('span', 'session-actions');
      const pin = el('button', 'session-action', session.pinned ? '取消置顶' : '置顶');
      pin.type = 'button';
      pin.dataset.act = 'pin';
      const rename = el('button', 'session-action', '重命名');
      rename.type = 'button';
      rename.dataset.act = 'rename';
      const remove = el('button', 'session-action danger', '删除');
      remove.type = 'button';
      remove.dataset.act = 'delete';
      actions.append(pin, rename, remove);
      row.append(actions);
      return row;
    };

    const renderArchiveRow = (session) => {
      const row = el('li', 'session-row is-archived');
      row.dataset.id = session.id;
      row.append(
        el('span', 'session-name', listApi.titleOf(session)),
        el('span', 'session-meta', `${Number(session.turnCount) || 0} 轮 · 已删除`)
      );
      const actions = el('span', 'session-actions');
      const restore = el('button', 'session-action', '找回');
      restore.type = 'button';
      restore.dataset.act = 'restore';
      actions.append(restore);
      row.append(actions);
      return row;
    };

    const renderSessions = () => {
      const visible = showArchive ? archived : sessions;
      const rows = showArchive ? visible : listApi.filterSessions(visible, query);
      listNode.replaceChildren(...rows.map(showArchive ? renderArchiveRow : renderSessionRow));

      const hint = showArchive
        ? (archived.length ? '' : '没有已删除的会话。')
        : listApi.listHint(sessions, query);
      hintNode.textContent = hint;
      hintNode.hidden = !hint;
      hintNode.dataset.kind = !sessions.length
        ? 'no-session'
        : (query.trim() ? 'no-match' : 'empty');

      archiveButton.textContent = listApi.archiveLabel(archived.length);
      archiveButton.setAttribute('aria-pressed', showArchive ? 'true' : 'false');
      renderCapsule();
    };

    // ── 数据：全部经主进程那两张表，界面不自己存一份 ──────────────────

    const loadSessions = async () => {
      const [visible, withDeleted] = await Promise.all([
        store.list({}),
        store.list({ includeDeleted: true })
      ]);
      sessions = listApi.sortSessions(visible?.items);
      archived = listApi.sortSessions((withDeleted?.items ?? []).filter((item) => item.deletedAt));
      // 当前会话被别处删掉时不假装还在：退回第一条。
      if (currentId && !sessions.some((item) => item.id === currentId)) {
        currentId = sessions[0]?.id ?? '';
      }
    };

    /**
     * 切换当前会话：记住它（last_opened_at），再把这一条的消息读回来。
     * boot 时不写 last_opened_at——启动只是「回到上次那条」，不是一次新的选择。
     * #107：正在看的项目跟着会话走，所以切换会话也要重画范围与全局区。
     */
    let selecting = Promise.resolve();
    const selectSession = (id, { remember = true } = {}) => {
      selecting = selecting.catch(() => {}).then(async () => {
        capsule.setAttribute('aria-busy', 'true');
        try {
          await ctx.ui.compose?.flushDraft?.();
          const next = String(id ?? '');
          currentId = sessions.some((item) => item.id === next) ? next : '';
          const projectId = knownScope(projects, projectsApi.viewProjectIdOf(currentSession()));
          await ctx.ui.compose?.restoreDraft?.({ id: currentId, projectId });
          if (currentId && remember) {
            try {
              await store.touch({ id: currentId });
            } catch {
              // 记不住「上次选的哪条」不该挡住切换本身。
            }
          }
          await ctx.ui.stream.load();
          ctx.ui.stream.render();
          renderSessions();
          await applyScopeChange();
          ctx.ui.stream.restoreReadingAfterScope?.();
        } finally { capsule.setAttribute('aria-busy', 'false'); }
      });
      return selecting;
    };

    // ── 动作：新建 / 切换 / 重命名 / 置顶 / 删除 / 找回 ──────────────

    const createSession = () => report('新建会话', async () => {
      const created = await store.create({ title: '', projectId: viewProjectId });
      query = '';
      searchInput.value = '';
      showArchive = false;
      pendingDelete = '';
      renamingId = '';
      await loadSessions();
      await selectSession(created.id);
      searchInput.focus();
    });

    const renameSession = (id, value) => report('重命名', async () => {
      const name = listApi.normalizeRename(value);
      // 空标题视为取消：不改库、不报错，列表照旧。
      if (!name) {
        renderSessions();
        return;
      }
      await store.rename({ id, title: name });
      await loadSessions();
      renderSessions();
    });

    const togglePin = (id) => report('置顶', async () => {
      const session = sessions.find((item) => item.id === id);
      if (!session) return;
      await store.pin({ id, pinned: !session.pinned });
      await loadSessions();
      renderSessions();
    });

    const confirmDelete = (id) => report('删除会话', async () => {
      await ctx.ui.compose?.flushDraft?.();
      const before = sessions;
      const wasCurrent = id === currentId;
      pendingDelete = '';
      // 落点规则在纯函数里：删的是当前就落到第一条，一条不剩就是空态。
      const landed = wasCurrent ? listApi.landingAfterDelete(before, id, id) : currentId;
      await store.remove({ id });
      await loadSessions();
      await selectSession(landed);
    });

    const restoreSession = (id) => report('找回会话', async () => {
      await store.restore({ id });
      await loadSessions();
      renderSessions();
    });

    // ── 项目与全局模式的动作：切范围先确认，两个出口各走各的 ─────────

    const loadProjects = async () => {
      if (!projectStore?.list) {
        projects = [];
        return;
      }
      const result = await projectStore.list({});
      projects = (Array.isArray(result?.items) ? result.items : [])
        .map((project) => ({
          id: String(project?.id ?? ''),
          name: String(project?.name ?? ''),
          // #124：关联项目的 prompt 段要写「项目名（来源 · 路径）」，路径随项目一起读。
          root: String(project?.root ?? ''),
          github: project?.github ? {nameWithOwner:String(project.github.nameWithOwner??''),url:String(project.github.url??'')} : null
        }))
        .filter((project) => project.id);
    };

    const setProjectPopover = (open) => {
      projectPopover.hidden = !open;
      projectToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) {
        // 列表每次打开都重画：别处登记/删了项目时不会展示过期项。
        renderProject();
        void report('读取项目', async () => {
          await loadProjects();
          renderProject();
        });
        projectHint.textContent = currentId
          ? '点项目继续上次会话，历史和草稿各自保留。跨项目查看请选「在本会话查看」。'
          : projectsApi.NO_SESSION_HINT;
      }
    };

    /** 切项目确认弹窗：四条后果固定顺序，目标项目点名，取消什么都不改。 */
    const openConfirm = (targetId) => {
      const session = currentSession();
      if (!session) return;
      const plan = projectsApi.switchConsequences({ session, projects, targetId });
      pendingTarget = String(targetId ?? '');
      confirmTarget.textContent = `从「${plan.from.label}」切到「${plan.target.label}」。四条后果：`;
      confirmItems.replaceChildren(...plan.items.map((item) => {
        const row = el('li', 'confirm-item');
        row.dataset.key = item.key;
        row.append(
          el('span', 'confirm-key', item.label),
          el('span', 'confirm-text', item.text)
        );
        return row;
      }));
      confirmBackdrop.hidden = false;
      confirmCancel.focus();
    };

    const closeConfirm = () => {
      confirmBackdrop.hidden = true;
      pendingTarget = null;
    };

    /**
     * 两个出口：
     * - 在本会话切换：只改视图范围（写入落点跟着走），绑定不动，流里追加一条说明，会打跨项目标；
     * - 新开会话并切换：新会话绑定目标项目，视图也跟着它，所以没有跨项目标。
     * 取消（pendingTarget 被清成 null）不改任何状态。
     */
    const runSwitch = (exit) => report('切换项目', async () => {
      if (pendingTarget === null) return;
      const target = pendingTarget;
      const session = currentSession();
      const plan = projectsApi.exitPlan({ session, targetId: target, exit });
      if (!plan || !session) return;
      closeConfirm();
      if (plan.kind === projectsApi.EXITS.newSession) {
        const created = await store.create({ title: '', projectId: plan.projectId });
        await loadSessions();
        await selectSession(created.id);
        return;
      }
      await store.view({ id: session.id, projectId: plan.viewProjectId });
      // 说明按普通消息落库：切走、重启后还在，不靠内存里的临时提示。
      await store.append({
        id: session.id,
        role: 'assistant',
        text: projectsApi.switchNote({ session, projects, targetId: plan.viewProjectId }),
        blocks: [projectsApi.switchNoteBlock({ session, projects, targetId: plan.viewProjectId })]
      });
      await loadSessions();
      await selectSession(session.id);
    });

    /** 默认导航恢复项目上下文；只有明确的跨项目动作才改本会话视图。 */
    const chooseScope = async (targetId, intent = 'project') => {
      if (projectOpening || locateOpening) return;
      const target = String(targetId ?? '').trim();
      setProjectPopover(false);
      if (intent === 'in-session' && currentSession()) {
        if (target !== viewProjectId) openConfirm(target);
        return;
      }
      const origin = currentId;
      let destinationId = '';
      let selectionStarted = false;
      projectOpening = true;
      projectAddStatus.hidden = true;
      renderProject();
      try {
        await ctx.ui.compose?.flushDraft?.();
        await loadProjects();
        await loadSessions();
        if (currentId !== origin) return;
        if (target && !projects.some((project) => project.id === target)) throw new Error('项目已不存在');
        const plan = navigation.projectNavigationPlan({ sessions, projectId: target,
          currentSession: currentSession(), hasDraft: ctx.ui.compose?.hasDraft?.() });
        if (plan.kind === 'stay') { ctx.ui.compose.focus(); return; }
        const next = plan.kind === 'resume' ? { id: plan.sessionId }
          : await store.create({ title: '', projectId: target, reuseEmptyGlobalId: plan.reuseEmptyGlobalId });
        destinationId = next.id;
        await loadSessions();
        if (currentId !== origin) return;
        selectionStarted = true;
        await selectSession(next.id);
        ctx.ui.compose.focus();
      } catch (error) {
        // 目标历史读取失败时，把已切到一半的输入范围与会话一起退回，避免顶栏和正文分属两边。
        let restored = true;
        if (selectionStarted && currentId === destinationId) {
          try { await selectSession(origin, { remember: false }); }
          catch { restored = false; }
        }
        setProjectPopover(true);
        projectAddStatus.textContent = restored
          ? '暂时无法打开项目，原会话和草稿已保留。请重新选择项目重试。'
          : '暂时无法读取会话，草稿已保存在本机。请重新选择会话后重试。';
        projectAddStatus.title = String(error?.message ?? error);
        projectAddStatus.hidden = false;
      } finally {
        projectOpening = false;
        renderProject();
      }
    };

    /** 明确的定位动作恢复独立项目会话；只是进入项目时绝不触发已读或扫描。 */
    const openLocate = async (projectId, intent) => {
      if (locateOpening || projectOpening) return;
      locateOpening = true;
      renderLocate();
      try {
        await report('打开项目内容', async () => {
          await loadProjects();
          if (!projects.some((project) => project.id === projectId)) throw new Error('项目已不存在，请刷新定位屏。');
          await loadSessions();
          const existing = resumeSessionOf(sessions, projectId);
          const target = existing ?? await store.create({ title: '', projectId });
          if (!existing) await loadSessions();
          await selectSession(target.id);
          if (intent !== 'project') await ctx.ui.compose.openFromLocate(intent);
          ctx.ui.compose.focus();
        });
      } finally {
        locateOpening = false;
        renderLocate();
      }
    };

    // 目录选择沿用主进程原生对话框；成功后直接进入新项目，取消保留会话与草稿。
    const addProject = async () => {
      if (addingProject) return;
      addingProject = true;
      const buttons = [projectAdd, firstProjectAdd].filter(Boolean);
      for (const button of buttons) {
        button.disabled = true;
        button.dataset.label = button.textContent;
        button.textContent = '正在选择项目…';
      }
      const status = (text) => {
        projectAddStatus.textContent = text;
        projectAddStatus.hidden = !text;
        firstProjectError.textContent = text;
        firstProjectError.hidden = !text;
      };
      status('');
      try {
        await ctx.ui.compose?.flushDraft?.();
        const bridge = window.companion?.settings;
        if (!bridge?.addProject) throw new Error('项目选择不可用，请重新启动应用');
        const project = await bridge.addProject();
        if (!project) return;
        await loadProjects();
        const reusable = !viewProjectId && !currentSession()?.messageCount && !ctx.ui.compose?.hasDraft?.();
        const created = await store.create({ projectId: project.id, title: '', reuseEmptyGlobalId: reusable ? currentId : '' });
        await loadSessions();
        await selectSession(created.id);
        setProjectPopover(false);
        ctx.notify?.('项目已打开，项目文件保持不变');
        ctx.ui.compose.focus();
      } catch (error) {
        const detail = String(error?.message ?? error);
        const message = /must already exist|ENOENT/u.test(detail)
          ? '项目目录已移动或不存在，请重新选择。'
          : /readable directory|EACCES|EPERM/u.test(detail)
            ? '无法读取这个文件夹，请检查目录权限后重试。'
            : '暂时无法添加项目，当前草稿已保留，请重试。';
        status(message);
        ctx.notify?.(message, 'error');
      } finally {
        addingProject = false;
        for (const button of buttons) {
          button.disabled = false;
          button.textContent = button.dataset.label;
        }
      }
    };

    // ── 会话浮层 ──────────────────────────────────────────────────────

    const setPopover = (open) => {
      popover.hidden = !open;
      capsule.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) {
        // 每次打开都重新读一遍库：别处删过会话时不会展示过期列表。
        void report('读取会话', async () => {
          await loadSessions();
          renderSessions();
        });
        searchInput.focus();
      } else {
        pendingDelete = '';
        renamingId = '';
      }
    };

    const closePopoverIfOpen = () => {
      if (!popover.hidden) setPopover(false);
    };

    /**
     * Esc 的顶栏一层：确认弹窗 > 项目浮层 > 会话浮层。关掉哪层就返回 true，
     * 由装配层决定还要不要往输入区的 `/` 面板走。
     */
    const dismissOverlay = () => {
      if (!confirmBackdrop.hidden) {
        closeConfirm();
        return true;
      }
      if (!projectPopover.hidden) {
        setProjectPopover(false);
        return true;
      }
      if (!popover.hidden) {
        setPopover(false);
        return true;
      }
      return false;
    };

    // ── 事件 ──────────────────────────────────────────────────────────

    // 窗口的唯一出口：收起，不退出。退出留在托盘菜单，避免误点带走后台的心跳与同步。
    $('windowHide')?.addEventListener('click', () => window.companion?.hidePanel?.());

    capsule.addEventListener('click', () => setPopover(popover.hidden));

    // 项目主入口恢复独立会话；跨项目查看由行内的明确动作进入确认。
    projectToggle.addEventListener('click', () => setProjectPopover(projectPopover.hidden));
    projectAdd?.addEventListener('click', () => void addProject());
    firstProjectAdd?.addEventListener('click', () => void addProject());
    $('firstModelConnect')?.addEventListener('click',()=>ctx.ui.config?.openSection('model'));

    projectList.addEventListener('click', (event) => {
      const button = event.target.closest?.('button[data-project]');
      if (!button) return;
      void chooseScope(button.dataset.project ?? '', button.dataset.projectIntent || 'project');
    });

    // 定位屏恢复项目独立会话；只有明确点击变化或标记已读才推进水位。
    locateList.addEventListener('click', (event) => {
      const observe = event.target.closest?.('[data-observe-action]');
      if (observe) {
        void changeObservation(observe.closest('[data-observation-project]').dataset.observationProject, observe.dataset.observeAction);
        return;
      }
      const session = event.target.closest?.('[data-observe-session]');
      if (session) { void report('恢复会话', () => selectSession(session.dataset.observeSession)); return; }
      const mark = event.target.closest?.('button[data-mark-read]');
      if (mark) {
        void markLocateRead(mark.dataset.markRead ?? '');
        return;
      }
      const button = event.target.closest?.('button[data-project]');
      if (!button) return;
      void openLocate(button.dataset.project ?? '', button.dataset.locateIntent || 'project');
    });

    confirmInSession.addEventListener('click', () => void runSwitch(projectsApi.EXITS.inSession));
    confirmNewSession.addEventListener('click', () => void runSwitch(projectsApi.EXITS.newSession));
    confirmCancel.addEventListener('click', closeConfirm);
    // 点背板等于取消：取消不改变任何状态。
    confirmBackdrop.addEventListener('click', (event) => {
      if (event.target === confirmBackdrop) closeConfirm();
    });

    locateRefresh.addEventListener('click', () => {
      locateData = null;
      locateReceipt = '';
      void loadLocate();
    });
    // 仅轮询已保存的观察状态；这里不会触发 Git、提炼或已读推进。
    const observationTimer = setInterval(() => void loadObservation(), 5000);
    window.addEventListener('beforeunload', () => clearInterval(observationTimer), { once: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void loadObservation(); });

    // 判定模块晚于本脚本：挂载后补画写范围这一格（与旧面板读 write-gate 同一套时序，钩子仍叫 card-scope）。
    window.addEventListener('owner-card-scope-ready', () => {
      scopeApi = window.OwnerCardScope ?? scopeApi;
      renderWriteScope();
    });

    // #131：同步状态判定模块同样是晚加载的 module 脚本；挂载后补画这一格。
    // 「补同步」是显式动作：只有人点了才尝试，轮询与启动都不会自己推。
    window.addEventListener('owner-sync-status-ready', renderSync);
    syncRetry.addEventListener('click', () => void attemptSync());

    searchInput.addEventListener('input', () => {
      query = searchInput.value;
      renderSessions();
    });

    newButton.addEventListener('click', createSession);

    archiveButton.addEventListener('click', () => {
      showArchive = !showArchive;
      pendingDelete = '';
      renamingId = '';
      renderSessions();
    });

    listNode.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-act]');
      if (!button) return;
      const row = button.closest('.session-row');
      const id = row?.dataset.id ?? '';
      if (!id) return;
      if (button.dataset.act === 'switch') {
        setPopover(false);
        void report('切换会话', () => selectSession(id));
      } else if (button.dataset.act === 'pin') {
        void togglePin(id);
      } else if (button.dataset.act === 'rename') {
        renamingId = id;
        pendingDelete = '';
        renderSessions();
      } else if (button.dataset.act === 'delete') {
        pendingDelete = id;
        renamingId = '';
        renderSessions();
      } else if (button.dataset.act === 'cancel-delete') {
        pendingDelete = '';
        renderSessions();
      } else if (button.dataset.act === 'confirm-delete') {
        void confirmDelete(id);
      } else if (button.dataset.act === 'restore') {
        void restoreSession(id);
      }
    });

    // 点浮层外面就收起：顶栏只有一个入口，不能有「打开了收不回去」的状态。
    document.addEventListener('mousedown', (event) => {
      if (!projectPopover.hidden
        && !projectPopover.contains(event.target)
        && !projectToggle.contains(event.target)) {
        setProjectPopover(false);
      }
      if (popover.hidden) return;
      if (popover.contains(event.target) || capsule.contains(event.target)) return;
      setPopover(false);
    });

    // 启动就读一次同步状态：默认是「从未成功同步过」，读到成功记录也不会先亮成已同步。
    void loadSyncStatus();

    return {
      report,
      setError,
      currentId: () => currentId,
      currentSession,
      viewProjectId: () => viewProjectId,
      projects: () => projects,
      sessions: () => sessions,
      render: renderSessions,
      renderScope,
      loadProjects,
      loadSessions,
      selectSession,
      loadLocate,
      loadSyncStatus,
      attemptSync,
      syncStatus: () => syncStatus,
      closePopoverIfOpen,
      dismissOverlay,
      openProject: projectId => openLocate(projectId,'project')
    };
  };

  return { knownScope, resumeSessionOf, create };
});

// 线程只保存人工记录与来源指针；简报按需读取原来源，不把对话复制成另一份事实。
import { randomUUID } from 'node:crypto';

export class DevelopmentThreadError extends Error {
  constructor(message, status = 400) { super(message); this.name = 'DevelopmentThreadError'; this.status = status; }
}
const fail = (message, status) => { throw new DevelopmentThreadError(message, status); };
const text = (value, label, max, required = false) => {
  if (typeof value !== 'string' || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(value)) fail(`${label}格式不正确或超过 ${max} 字`);
  const result = value.trim();
  if (required && !result) fail(`请填写${label}`);
  return result;
};
const fields = (input) => Object.fromEntries([
  ['title', '线程名称', 80, true], ['goal', '目标', 1200, true],
  ['choice', '上次选择', 1200], ['reason', '选择理由', 1600],
  ['pending', '待判断事项', 1600], ['branch', '关联分支', 240]
].map(([key, label, max, required]) => [key, text(input[key] ?? '', label, max, required)]));
const fromRow = (row) => row ? {
  id: row.id, projectId: row.project_id, title: row.title, goal: row.goal,
  choice: row.choice, reason: row.reason, pending: row.pending, branch: row.branch,
  revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at
} : null;

export class DevelopmentThreadStore {
  constructor({ db, chats, now = () => new Date().toISOString(), observation = () => null }) {
    this.db = db; this.chats = chats; this.now = now; this.observation = observation;
    db.exec(`CREATE TABLE IF NOT EXISTS owner_development_threads(
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES owner_projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL, goal TEXT NOT NULL, choice TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
      pending TEXT NOT NULL DEFAULT '', branch TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS owner_thread_sessions(
        session_id TEXT PRIMARY KEY REFERENCES owner_chat_sessions(id) ON DELETE CASCADE,
        thread_id TEXT NOT NULL REFERENCES owner_development_threads(id) ON DELETE CASCADE,
        linked_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS owner_thread_sessions_by_thread ON owner_thread_sessions(thread_id);
      CREATE TABLE IF NOT EXISTS owner_thread_revisions(
        thread_id TEXT NOT NULL REFERENCES owner_development_threads(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL, record_json TEXT NOT NULL, at TEXT NOT NULL,
        PRIMARY KEY(thread_id,revision));`);
  }

  transaction(action) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = action(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  project(projectId) {
    const project = this.db.prepare('SELECT id,name,root FROM owner_projects WHERE id=?').get(String(projectId ?? ''));
    if (!project) fail('主项目不存在；请先选择一个已登记项目', 404);
    return project;
  }

  get(id) {
    const thread = fromRow(this.db.prepare('SELECT * FROM owner_development_threads WHERE id=?').get(String(id ?? '')));
    if (!thread) fail('研发线程不存在', 404);
    const project = this.project(thread.projectId);
    return { ...thread, projectName: project.name, sessions: this.db.prepare(`
      SELECT s.id,s.title,s.deleted_at AS deletedAt,s.updated_at AS updatedAt,l.linked_at AS linkedAt
      FROM owner_thread_sessions l JOIN owner_chat_sessions s ON s.id=l.session_id
      WHERE l.thread_id=? ORDER BY l.linked_at DESC,s.id`).all(thread.id) };
  }

  list({ projectId = '' } = {}) {
    if (projectId) this.project(projectId);
    const rows = this.db.prepare(`SELECT t.*,p.name AS project_name,
      (SELECT COUNT(*) FROM owner_thread_sessions l WHERE l.thread_id=t.id) AS session_count
      FROM owner_development_threads t JOIN owner_projects p ON p.id=t.project_id
      ${projectId ? 'WHERE t.project_id=?' : ''} ORDER BY t.updated_at DESC,t.id LIMIT 101`)
      .all(...(projectId ? [projectId] : []));
    return { items: rows.slice(0, 100).map((row) => ({ ...fromRow(row), projectName: row.project_name, sessionCount: row.session_count })), hasMore: rows.length > 100 };
  }

  assertRevision(thread, expectedRevision) {
    if (!Number.isSafeInteger(expectedRevision) || thread.revision !== expectedRevision) fail('记录已被另一处更新。输入已保留，请核对最新记录后再保存。', 409);
  }

  audit(id) {
    const record = this.get(id);
    this.db.prepare('INSERT INTO owner_thread_revisions(thread_id,revision,record_json,at) VALUES(?,?,?,?)')
      .run(id, record.revision, JSON.stringify(record), record.updatedAt);
    return record;
  }

  create(input = {}) {
    const project = this.project(input.projectId), record = fields(input), at = this.now();
    return this.transaction(() => {
      const id = `thread_${randomUUID()}`;
      this.db.prepare(`INSERT INTO owner_development_threads(id,project_id,title,goal,choice,reason,pending,branch,revision,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,1,?,?)`).run(id, project.id, ...['title','goal','choice','reason','pending','branch'].map((key) => record[key]), at, at);
      // 没有选既有会话时创建独立会话，避免两条线程默认共用当前对话。
      const sessionId = input.sessionId || this.chats.createSession({ projectId: project.id, title: record.title }).id;
      this.linkUnchecked(id, project.id, sessionId);
      return this.audit(id);
    });
  }

  update(input = {}) {
    const record = fields(input);
    return this.transaction(() => {
      const current = this.get(input.id); this.assertRevision(current, input.expectedRevision);
      this.db.prepare(`UPDATE owner_development_threads SET title=?,goal=?,choice=?,reason=?,pending=?,branch=?,revision=revision+1,updated_at=? WHERE id=?`)
        .run(...['title','goal','choice','reason','pending','branch'].map((key) => record[key]), this.now(), current.id);
      return this.audit(current.id);
    });
  }

  linkUnchecked(id, projectId, sessionId) {
    const session = this.chats.getSession(String(sessionId), { limit: 1 });
    if (session.deletedAt) fail('已归档会话需先找回，未建立关联');
    if (session.projectId !== projectId || session.viewProjectId !== projectId) fail('只能关联历史归属和当前查看范围均为主项目的会话');
    if (this.db.prepare('SELECT 1 FROM owner_thread_sessions WHERE session_id=?').get(session.id)) fail('这个会话已关联研发线程，请先核对并解除原关联', 409);
    if (this.db.prepare('SELECT COUNT(*) AS n FROM owner_thread_sessions WHERE thread_id=?').get(id).n >= 30) fail('每条线程最多关联 30 个会话');
    this.db.prepare('INSERT INTO owner_thread_sessions(session_id,thread_id,linked_at) VALUES(?,?,?)').run(session.id, id, this.now());
  }

  link({ id, sessionId, expectedRevision, unlink = false } = {}) {
    return this.transaction(() => {
      const current = this.get(id); this.assertRevision(current, expectedRevision);
      if (unlink) {
        if (!this.db.prepare('DELETE FROM owner_thread_sessions WHERE thread_id=? AND session_id=?').run(current.id, String(sessionId)).changes) fail('这个会话没有关联当前线程', 404);
      } else this.linkUnchecked(current.id, current.projectId, sessionId);
      this.db.prepare('UPDATE owner_development_threads SET revision=revision+1,updated_at=? WHERE id=?').run(this.now(), current.id);
      return this.audit(current.id);
    });
  }

  eligible(projectId) {
    this.project(projectId);
    return this.db.prepare(`SELECT s.id,s.title,s.updated_at AS updatedAt FROM owner_chat_sessions s
      WHERE s.project_id=? AND s.view_project_id=? AND s.deleted_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM owner_thread_sessions l WHERE l.session_id=s.id)
      ORDER BY s.updated_at DESC,s.id LIMIT 100`).all(projectId, projectId);
  }

  newSession({ id, expectedRevision } = {}) {
    return this.transaction(() => {
      const current = this.get(id); this.assertRevision(current, expectedRevision);
      const session = this.chats.createSession({ projectId: current.projectId, title: current.title });
      this.linkUnchecked(current.id, current.projectId, session.id);
      this.db.prepare('UPDATE owner_development_threads SET revision=revision+1,updated_at=? WHERE id=?').run(this.now(), current.id);
      return this.audit(current.id);
    });
  }

  source({ id, sessionId, seq }) {
    const thread = this.get(id);
    if (!thread.sessions.some((session) => session.id === sessionId)) fail('来源未关联当前线程', 403);
    const session = this.chats.getSession(sessionId, { limit: 1 });
    if (session.projectId !== thread.projectId) fail('来源归属已经改变，未读取正文', 409);
    if (session.deletedAt) fail('来源会话已归档；请先从会话列表找回', 409);
    const message = this.chats.getMessage(sessionId, seq);
    if (!message) fail('来源消息已不可用，未替换成其它消息', 404);
    return { sessionId, sessionTitle: session.title, projectId: thread.projectId, ...message };
  }

  resume({ id, sessionId }) {
    const thread = this.get(id);
    if (!thread.sessions.some((session) => session.id === sessionId)) fail('会话未关联当前线程', 403);
    const session = this.chats.getSession(sessionId, { limit: 1 });
    if (session.deletedAt || session.projectId !== thread.projectId) fail('会话已归档或归属改变，请先核对来源', 409);
    // 按钮明确显示主项目；只恢复查看范围，不改写历史归属或草稿。
    this.chats.setViewProject(sessionId, thread.projectId);
    return { sessionId, projectId: thread.projectId };
  }

  brief(id) {
    const thread = this.get(id), sources = [], warnings = [];
    // 少量最近原文只是线索，不读取完整历史，不把标题或对话里的测试声明升级为事实。
    for (const linked of thread.sessions.slice(0, 5)) {
      if (linked.deletedAt) { warnings.push(`会话「${linked.title}」已归档，正文未读取`); continue; }
      try {
        const session = this.chats.getSession(linked.id, { limit: 12 });
        if (session.projectId !== thread.projectId) { warnings.push(`会话「${linked.title}」归属不符，正文未使用`); continue; }
        let conversational = false;
        const usable = session.messages.filter((message) => {
          if (message.role === 'user') conversational = Boolean(message.text) && !message.text.trim().startsWith('/');
          return conversational && ['user', 'assistant'].includes(message.role) && message.text
            && !message.blocks?.some((block) => block.type === 'development-threads');
        });
        for (const message of usable.slice(-2)) sources.push({ sessionId: linked.id, sessionTitle: linked.title,
          seq: message.seq, role: message.role, at: message.createdAt, excerpt: message.text.slice(0, 280), truncated: message.text.length > 280 });
        if (session.page.hasMore) warnings.push(`「${linked.title}」仅检查最近 12 条消息，更早内容需打开原会话`);
      } catch { warnings.push(`会话「${linked.title}」读取失败，未使用其它来源替代`); }
    }
    if (thread.sessions.length > 5) warnings.push('仅检查最近关联的 5 个会话，其余会话可逐个继续查看');
    const observed = this.observation(thread.projectId);
    const snapshot = observed?.snapshot;
    let git = null;
    if (!thread.branch) warnings.push('未绑定分支，项目 Git 变化不归入此线程');
    else if (!snapshot) warnings.push('尚无观察快照；可在全局定位屏显式开启观察');
    else if (snapshot.branch !== thread.branch) warnings.push(`观察快照属于「${snapshot.branch || '未知'}」，不是绑定分支「${thread.branch}」`);
    else git = { branch: snapshot.branch, at: observed.lastSuccessAt, state: observed.state,
      commits: (snapshot.commits ?? []).slice(0, 3).map(({ sha, subject, at }) => ({ sha, subject, at })),
      note: '这是绑定分支的项目观察快照；提交不证明线程目标完成，未提交改动未自动归属此线程。' };
    return { thread, sources, git, warnings, generatedAt: this.now(),
      unknowns: ['完成度及执行结果未由本简报验证', ...(!thread.reason ? ['选择理由尚未记录'] : []), ...(!thread.pending ? ['待判断事项尚未记录，不等于没有阻塞'] : [])],
      coverage: '仅本应用显式关联会话的有界原文与现有 Git 缓存；不读取外部会话、不运行 Git、不调用模型。' };
  }
}

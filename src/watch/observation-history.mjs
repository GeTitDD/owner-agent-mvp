// 检查的开始与结束分别追加；快照失败时，审计不能先宣告成功。
import { randomUUID } from 'node:crypto';
const EVENTS = new Set(['started', 'finished', 'consent', 'suspend', 'resume', 'coverage-ack']);
const OUTCOMES = new Set(['running', 'success', 'error', 'discarded', 'enabled', 'paused', 'suspended', 'resumed', 'acknowledged']);
const clean = (v, max = 500) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/gu, ' ').slice(0, max);
const rowOf = (row) => row ? ({ id: row.seq, runId: row.run_id, projectId: row.project_id, event: row.event,
  outcome: row.outcome, at: row.at, startedAt: row.started_at, durationMs: row.duration_ms,
  trigger: row.trigger, changes: row.change_count, coverage: row.coverage, reason: row.reason }) : null;

export class ObservationHistory {
  constructor(db) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS watch_observation_history (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, project_id TEXT NOT NULL,
      event TEXT NOT NULL, outcome TEXT NOT NULL, at TEXT NOT NULL, started_at TEXT NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0, trigger TEXT NOT NULL DEFAULT '',
      change_count INTEGER NOT NULL DEFAULT 0, coverage TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
      UNIQUE(run_id,event)
    ); CREATE INDEX IF NOT EXISTS watch_observation_history_project ON watch_observation_history(project_id,seq);`);
  }

  append({ runId = randomUUID(), projectId = '', event, outcome, at = new Date(), startedAt = at,
    trigger = '', changes = 0, coverage = '', reason = '' }) {
    if (!EVENTS.has(event) || !OUTCOMES.has(outcome)) throw new Error('观察审计事件不合法');
    const stamp = new Date(at).toISOString(), start = new Date(startedAt).toISOString();
    this.db.prepare(`INSERT OR IGNORE INTO watch_observation_history
      (run_id,project_id,event,outcome,at,started_at,duration_ms,trigger,change_count,coverage,reason)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(clean(runId, 160), clean(projectId, 90), event, outcome, stamp, start,
      Math.max(0, Date.parse(stamp) - Date.parse(start)), clean(trigger, 40),
      Number.isSafeInteger(changes) && changes > 0 ? changes : 0, clean(coverage, 40), clean(reason));
  }

  recent(projectId, { limit = 5 } = {}) {
    return this.db.prepare(`SELECT * FROM watch_observation_history WHERE project_id=? AND event='finished'
      ORDER BY seq DESC LIMIT ?`).all(projectId, Math.max(1, Math.min(100, limit))).map(rowOf);
  }

  summary(projectId) {
    const row = this.db.prepare(`SELECT COUNT(*) AS checks,
      SUM(CASE WHEN outcome='success' THEN 1 ELSE 0 END) AS successes,
      SUM(CASE WHEN outcome='error' THEN 1 ELSE 0 END) AS errors,
      SUM(CASE WHEN outcome='discarded' THEN 1 ELSE 0 END) AS discarded,
      MAX(duration_ms) AS max_duration, MIN(started_at) AS since, MAX(at) AS until_at
      FROM watch_observation_history WHERE project_id=? AND event='finished'`).get(projectId);
    return { checks: Number(row.checks), successes: Number(row.successes || 0), errors: Number(row.errors || 0),
      discarded: Number(row.discarded || 0), maxDurationMs: Number(row.max_duration || 0),
      since: row.since || '', until: row.until_at || '' };
  }
}

export function observationCoverage(previous, snapshot) {
  if (!previous) return 'baseline';
  if (previous.branch !== snapshot.branch) return 'branch-change';
  const head = previous.commits[0]?.sha;
  if (head && !snapshot.commits.some((row) => row.sha === head)) return 'window-shift';
  if (!head && snapshot.commits.length >= 50) return 'window-shift';
  return 'continuous';
}

export const COVERAGE_LABELS = Object.freeze({
  baseline: '首次采集已建立基线；此前的变化不保证完整覆盖。',
  continuous: '最近窗口包含上次观察位置；只对这两次检查之间的提交连续性作判断。',
  'branch-change': '分支已变化；两个分支的提交不应合并解释为同一条研发进度。',
  'window-shift': '最近 50 条中未找到上次观察位置，或首次新增已达到窗口上限；可能超出窗口或历史被改写，增量覆盖不确定。'
});

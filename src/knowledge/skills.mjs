// 知识模式：技能目录（只读）。
//
// 技能目录保留来源身份，读取已知载体：
//   1. 域包：domains/<id>/<version>/manifest.json 的 skillDirs（与 src/loader.mjs 同一条规则）；
//   2. pstack：外部 skills 目录里的 <id>/SKILL.md（与 playbook 共用 resolvePstackSkillsDir）；
//   3. 插件：plugins/<name>/ghost.json 的 skill.items。
//   4. matt：分类目录下的 SKILL.md；5. 本机：仅显式指定的扩展目录。
// 这里合并列表并标注来源，只读——不运行技能脚本、不提供编辑入口。
//
// 容错是硬要求：目录不存在、manifest 异常、ghost.json 异常、SKILL.md 缺失都只会让
// 单条（或单个来源）标成「缺失」，不能让整个列表挂掉。

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// 来源顺序即界面上的分组顺序；key 用于视图模型，label 用于展示。
export const SKILL_SOURCES = Object.freeze([
  { key: 'domain', label: '域包' },
  { key: 'pstack', label: 'pstack' },
  { key: 'matt', label: 'Matt Pocock' },
  { key: 'plugin', label: '插件' },
  { key: 'local', label: '本机' }
]);

// 一次扫描结果默认缓存一分钟：切换模式/重复渲染复用，显式刷新才重扫。
export const SKILL_CACHE_TTL_MS = 60_000;
const DEFAULT_GROUP_LIMIT = 12;

const sourceLabel = (key) => SKILL_SOURCES.find((item) => item.key === key)?.label ?? key;

/** 目录/文件是否存在；权限错误等一律当作不存在，扫描不因此中断。 */
const exists = (target) => {
  if (!target) return false;
  try { return fs.existsSync(target); } catch { return false; }
};

/** 读并解析 JSON；失败返回 { ok:false, error }，由调用方降级成「缺失」条目。 */
const readJsonSafe = (file) => {
  try {
    return { ok: true, value: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
};

/** 读一个目录下的子目录名；读不到就返回空数组（目录不存在不算错误）。 */
const listDirs = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
};

/**
 * 解析 SKILL.md 顶部 front-matter 的 name/description。
 * 只认最简单的 `key: value` 行；格式不对就当作没有元数据，不抛错。
 */
export function parseSkillFrontMatter(text) {
  const raw = String(text ?? '').replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');
  if (!raw.startsWith('---\n')) return {};
  const end = raw.indexOf('\n---', 4);
  if (end < 0) return {};
  const meta = {};
  for (const line of raw.slice(4, end).split('\n')) {
    const match = /^([A-Za-z0-9_-]{1,40}):\s*(.*)$/u.exec(line.trim());
    if (!match) continue;
    const value = match[2].trim().replace(/^["']|["']$/gu, '').trim();
    if (value) meta[match[1]] = value;
  }
  return meta;
}

/** front-matter 没写 description 时，退到正文第一段可读文字。 */
function bodySummary(text) {
  const raw = String(text ?? '').replace(/\r\n/gu, '\n');
  const withoutMeta = raw.startsWith('---\n') ? raw.replace(/^---\n[\s\S]*?\n---\n?/u, '') : raw;
  for (const line of withoutMeta.split('\n')) {
    const value = line.trim();
    if (!value || value.startsWith('#') || value.startsWith('```') || value.startsWith('|')) continue;
    return value.length > 160 ? `${value.slice(0, 160)}…` : value;
  }
  return '';
}

/** 读某个技能的 SKILL.md；缺文件/读失败返回 ok:false 与原因。 */
function readSkillFile(file, fallbackName = '') {
  if (!file) {
    return { ok: false, name: fallbackName, description: '', reason: '没有可用的技能目录' };
  }
  if (!exists(file)) {
    return { ok: false, name: fallbackName, description: '', reason: 'SKILL.md 缺失' };
  }
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const meta = parseSkillFrontMatter(raw);
    return {
      ok: true,
      name: meta.name || fallbackName,
      description: meta.description || bodySummary(raw),
      reason: ''
    };
  } catch (error) {
    return {
      ok: false,
      name: fallbackName,
      description: '',
      reason: `SKILL.md 读取失败：${String(error?.message ?? error)}`
    };
  }
}

const makeEntry = ({
  key, id, name, skillPath, description, missing, reason, origin, playbookOnly = false
}) => ({
  id,
  source: key,
  sourceLabel: sourceLabel(key),
  name: name || '未命名技能',
  path: skillPath || '',
  description: description || '',
  // playbook 类条目本来就没有 SKILL.md：不标 missing，避免被当成缺失技能报警。
  missing: Boolean(missing) && !playbookOnly,
  playbookOnly: Boolean(playbookOnly),
  reason: missing && !playbookOnly ? String(reason || '缺失') : '',
  origin: origin || ''
});

/** 个人目录仅显式开启时读取；默认由应用自带包提供方法，不依赖个人安装。 */
export function localSkillRoots({ env = process.env } = {}) {
  return String(env.OWNER_AGENT_LOCAL_SKILLS_DIR || '').split(path.delimiter).filter(Boolean)
    .map(dir => ({path:dir,label:'指定扩展目录'}));
}

/** 本机技能是只读方法正文；软链接按真实文件去重，不安装扩展或执行脚本。 */
export function scanLocalSkills({ roots = [] } = {}) {
  const items = []; const seen = new Set();
  for (const root of roots) {
    const dir = typeof root === 'string' ? root : root.path;
    if (!dir) continue;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name)); } catch { continue; }
    let realRoot;
    try { realRoot = fs.realpathSync(dir); } catch { continue; }
    const rootId = createHash('sha256').update(realRoot).digest('hex').slice(0,12);
    for (const entry of entries) {
      if (entry.name.startsWith('.') || (!entry.isDirectory() && !entry.isSymbolicLink())) continue;
      const file = path.join(dir,entry.name,'SKILL.md');
      let realFile;
      try { realFile = fs.realpathSync(file); if (!fs.statSync(realFile).isFile()) continue; } catch { continue; }
      if (seen.has(realFile)) continue;
      seen.add(realFile);
      const meta = readSkillFile(file,entry.name);
      items.push(makeEntry({key:'local',id:`local:${rootId}:${entry.name}`,name:meta.name,skillPath:file,
        description:meta.description,missing:!meta.ok,reason:meta.reason,origin:root.label || path.basename(dir)}));
    }
  }
  return items;
}

/**
 * 域包技能：遍历 domains/<id>/<version>/manifest.json 的 skillDirs。
 * manifest 读不到/格式不对时产出一条「缺失」条目，而不是跳过整个域包。
 */
export function scanDomainSkills({ domainRoot } = {}) {
  const items = [];
  if (!exists(domainRoot)) return items;
  for (const domainId of listDirs(domainRoot)) {
    const versionRoot = path.join(domainRoot, domainId);
    for (const version of listDirs(versionRoot)) {
      const base = path.join(versionRoot, version);
      const origin = `${domainId}@${version}`;
      const manifestPath = path.join(base, 'manifest.json');
      if (!exists(manifestPath)) {
        items.push(makeEntry({
          key: 'domain', id: `domain:${origin}:manifest`, name: origin, skillPath: manifestPath,
          missing: true, reason: 'manifest.json 缺失', origin
        }));
        continue;
      }
      const manifest = readJsonSafe(manifestPath);
      if (!manifest.ok) {
        items.push(makeEntry({
          key: 'domain', id: `domain:${origin}:manifest`, name: origin, skillPath: manifestPath,
          missing: true, reason: `manifest 解析失败：${manifest.error}`, origin
        }));
        continue;
      }
      const dirs = manifest.value?.skillDirs;
      // skillDirs 缺省表示这个域包没有技能；只有类型不对才算 manifest 异常。
      if (dirs === undefined) continue;
      if (!Array.isArray(dirs)) {
        items.push(makeEntry({
          key: 'domain', id: `domain:${origin}:manifest`, name: origin, skillPath: manifestPath,
          missing: true, reason: 'manifest.skillDirs 格式异常', origin
        }));
        continue;
      }
      for (const relative of dirs) {
        if (typeof relative !== 'string' || !relative.trim()) {
          items.push(makeEntry({
            key: 'domain', id: `domain:${origin}:invalid`, name: origin, skillPath: manifestPath,
            missing: true, reason: 'skillDirs 里有非字符串条目', origin
          }));
          continue;
        }
        const dir = path.join(base, relative);
        const skillPath = path.join(dir, 'SKILL.md');
        const meta = readSkillFile(skillPath, path.basename(dir));
        items.push(makeEntry({
          key: 'domain',
          id: `domain:${origin}:${relative}`,
          name: meta.name,
          skillPath,
          description: meta.description,
          missing: !meta.ok,
          reason: meta.reason,
          origin
        }));
      }
    }
  }
  return items;
}

/**
 * pstack 技能：扫描外部 skills 目录里的子目录。
 * expectedIds 可以是 id 字符串，也可以是 { id, playbookLabel, noSkillDir }：
 * 图谱 playbook 由面板按钮直接生成，本来就没有 skill 目录，标成「playbook · 无 skill 目录」，
 * 而不是当成缺失技能报警。目录解析不到时，真正的 skill 仍逐个标「缺失」。
 */
export function scanPstackSkills({ skillsDir, expectedIds = [] } = {}) {
  const items = [];
  const refs = [...new Map(expectedIds
    .map((entry) => (typeof entry === 'string' ? { id: entry } : entry))
    .filter((entry) => typeof entry?.id === 'string' && entry.id)
    .map((entry) => [entry.id, entry])).values()];
  const refOf = new Map(refs.map((ref) => [ref.id, ref]));

  /** 没有 skill 目录的 playbook：如实标注，不计入缺失。 */
  const playbookEntry = (ref) => makeEntry({
    key: 'pstack',
    id: `pstack:${ref.id}`,
    name: ref.playbookLabel ? `${ref.playbookLabel}（playbook）` : ref.id,
    skillPath: '',
    description: '由面板按钮直接生成，不读 SKILL.md。',
    playbookOnly: true,
    origin: 'playbook'
  });
  /** 声明了 skill 但磁盘上没有：保持「缺失」提醒。 */
  const missingEntry = (id, reason, skillPath = '') => makeEntry({
    key: 'pstack',
    id: `pstack:${id}`,
    name: id,
    skillPath,
    missing: true,
    reason,
    origin: 'pstack'
  });

  if (!exists(skillsDir)) {
    for (const ref of refs) {
      items.push(ref.noSkillDir
        ? playbookEntry(ref)
        : missingEntry(ref.id, '未找到 pstack skills 目录；设置 PSTACK_DIR 后刷新'));
    }
    return items;
  }
  const found = new Set();
  for (const name of listDirs(skillsDir)) {
    found.add(name);
    const skillPath = path.join(skillsDir, name, 'SKILL.md');
    const meta = readSkillFile(skillPath, name);
    items.push(makeEntry({
      key: 'pstack', id: `pstack:${name}`, name: meta.name, skillPath,
      description: meta.description, missing: !meta.ok, reason: meta.reason, origin: 'pstack'
    }));
  }
  // 面板按钮认识、磁盘上没有的 skill 也要列出来，否则用户看不出哪一颗缺了。
  for (const ref of refs) {
    if (found.has(ref.id)) continue;
    items.push(ref.noSkillDir
      ? playbookEntry(ref)
      : missingEntry(ref.id, 'SKILL.md 缺失', path.join(skillsDir, ref.id, 'SKILL.md')));
  }
  return items;
}

/**
 * matt 的技能：matt 仓库是两级结构 `<分类>/<技能>/SKILL.md`，pstack 是一级。
 *
 * 不拍平：分类本身是有用的信息（engineering / productivity / misc / in-progress），
 * 拍平之后同名技能会互相覆盖，而且丢掉「这套技能是干什么用的」这层语义。
 * `deprecated` 目录整组跳过——它们已被上游标记为废弃，列出来只会误导。
 */
export function scanMattSkills({ skillsRoot } = {}) {
  const items = [];
  if (!exists(skillsRoot)) return items;
  for (const category of listDirs(skillsRoot)) {
    if (category === 'deprecated') continue;
    for (const name of listDirs(path.join(skillsRoot, category))) {
      const skillPath = path.join(skillsRoot, category, name, 'SKILL.md');
      const meta = readSkillFile(skillPath, name);
      items.push(makeEntry({
        key: 'matt',
        id: `matt:${category}/${name}`,
        name: meta.name,
        skillPath,
        description: meta.description,
        missing: !meta.ok,
        reason: meta.reason,
        origin: category
      }));
    }
  }
  return items;
}

/**
 * 插件技能：读 plugins/<name>/ghost.json 的 skill.items，按 dir 找 SKILL.md。
 * 没有 ghost.json 的目录不是技能载体，直接忽略；ghost.json 坏掉才算「缺失」。
 */
export function scanPluginSkills({ pluginsDir } = {}) {
  const items = [];
  if (!exists(pluginsDir)) return items;
  for (const pluginId of listDirs(pluginsDir)) {
    const pluginDir = path.join(pluginsDir, pluginId);
    const ghostPath = path.join(pluginDir, 'ghost.json');
    if (!exists(ghostPath)) continue;
    const ghost = readJsonSafe(ghostPath);
    if (!ghost.ok) {
      items.push(makeEntry({
        key: 'plugin', id: `plugin:${pluginId}:ghost`, name: pluginId, skillPath: ghostPath,
        missing: true, reason: `ghost.json 解析失败：${ghost.error}`, origin: pluginId
      }));
      continue;
    }
    const declared = ghost.value?.skill?.items;
    if (declared === undefined) continue;
    if (!Array.isArray(declared)) {
      items.push(makeEntry({
        key: 'plugin', id: `plugin:${pluginId}:items`, name: pluginId, skillPath: ghostPath,
        missing: true, reason: 'skill.items 格式异常', origin: pluginId
      }));
      continue;
    }
    for (const [index, item] of declared.entries()) {
      const relative = typeof item?.dir === 'string' ? item.dir.trim() : '';
      const declaredName = typeof item?.name === 'string' ? item.name.trim() : '';
      const fallback = declaredName || (relative ? path.basename(relative) : pluginId);
      const skillPath = relative ? path.join(pluginDir, relative, 'SKILL.md') : '';
      const meta = readSkillFile(skillPath, fallback);
      const declaredDescription = typeof item?.description === 'string' ? item.description.trim() : '';
      items.push(makeEntry({
        key: 'plugin',
        id: `plugin:${pluginId}:${relative || index}`,
        name: meta.name || fallback,
        skillPath,
        description: declaredDescription || meta.description,
        // 没有 dir 就找不到 SKILL.md，同样按缺失处理，并说明是声明本身缺字段。
        missing: !meta.ok,
        reason: relative ? meta.reason : 'skill.items 条目缺少 dir',
        origin: pluginId
      }));
    }
  }
  return items;
}

/**
 * 组装技能目录视图模型（纯函数）。
 *
 * 每组内「缺失」排在最前，这样即便条目被截断，缺失也不会被藏起来。
 */
export function skillCatalogView({ items = [], scannedAt = null, limit = DEFAULT_GROUP_LIMIT } = {}) {
  const cap = Math.max(1, Number.isSafeInteger(limit) ? limit : DEFAULT_GROUP_LIMIT);
  const groups = SKILL_SOURCES.map(({ key, label }) => {
    const all = items.filter((item) => item.source === key);
    const ordered = [...all].sort((a, b) =>
      Number(b.missing) - Number(a.missing) || String(a.name).localeCompare(String(b.name)));
    const shown = ordered.slice(0, cap);
    return {
      key,
      label,
      count: all.length,
      missing: all.filter((item) => item.missing).length,
      shown: shown.length,
      truncated: all.length > shown.length,
      items: shown
    };
  });
  const missing = items.filter((item) => item.missing).length;
  const playbookOnly = items.filter((item) => item.playbookOnly).length;
  const totals = {
    all: items.length,
    missing,
    playbookOnly,
    present: items.length - missing,
    domain: groups.find((group) => group.key === 'domain')?.count ?? 0,
    pstack: groups.find((group) => group.key === 'pstack')?.count ?? 0,
    matt: groups.find((group) => group.key === 'matt')?.count ?? 0,
    plugin: groups.find((group) => group.key === 'plugin')?.count ?? 0,
    local: groups.find((group) => group.key === 'local')?.count ?? 0
  };
  // 全空时说明「为什么空」，而不是留一片空白。
  const empty = items.length
    ? null
    : {
        kind: 'no-skills',
        title: '没有找到技能',
        detail: '检查应用内置的 pstack / Matt Pocock 资源、域包 manifest.json 与插件 ghost.json；指定了外部扩展时再检查对应目录，然后点刷新。'
      };
  return { scannedAt, totals, groups, empty };
}

/**
 * 扫一遍四处来源并返回扁平的技能条目。
 *
 * 单独导出是因为界面有两种读者：分组视图只要每组前 12 条（面板），
 * 而 #108 的 `/` 面板要「全部技能」——不能因为分组截断就少显示技能。
 */
export function collectSkillItems({
  domainRoot = '',
  pluginsDir = '',
  pstackSkillsDir = '',
  pstackSkillIds = [],
  mattSkillsDir = '',
  localRoots = []
} = {}) {
  return [
    ...scanDomainSkills({ domainRoot }),
    ...scanPstackSkills({ skillsDir: pstackSkillsDir, expectedIds: pstackSkillIds }),
    ...scanMattSkills({ skillsRoot: mattSkillsDir }),
    ...scanPluginSkills({ pluginsDir }),
    ...scanLocalSkills({ roots: localRoots })
  ];
}

/**
 * 扫一遍三处来源并组装视图模型。
 *
 * 路径由调用方注入（Electron 主进程知道应用根目录与 PSTACK_DIR），
 * 这样纯函数部分可以在 node --test 里用临时目录覆盖。
 * withItems 为 true 时额外带回未截断的扁平条目，供 `/` 技能面板使用。
 */
export function skillCatalogFor({
  domainRoot = '',
  pluginsDir = '',
  pstackSkillsDir = '',
  pstackSkillIds = [],
  mattSkillsDir = '',
  localRoots = [],
  limit = DEFAULT_GROUP_LIMIT,
  scannedAt = new Date().toISOString(),
  withItems = false
} = {}) {
  const items = collectSkillItems({
    domainRoot, pluginsDir, pstackSkillsDir, pstackSkillIds, mattSkillsDir, localRoots
  });
  const view = { ...skillCatalogView({ items, scannedAt, limit }), scannedAt };
  return withItems ? { ...view, items } : view;
}

/**
 * 扫描结果缓存：TTL 内复用，refresh:true 强制重扫。
 * 只扫三个已知根目录，不做全盘遍历；面板重复渲染不会重复读盘。
 */
export function createSkillCatalogCache({ scan, ttlMs = SKILL_CACHE_TTL_MS, now = () => Date.now() } = {}) {
  if (typeof scan !== 'function') throw new Error('skill catalog cache needs a scan function');
  let cached = null;
  return {
    read({ refresh = false } = {}) {
      const at = now();
      if (!refresh && cached && at - cached.at < ttlMs) {
        return { ...cached.value, cached: true, ttlMs };
      }
      const value = scan();
      cached = { at, value };
      return { ...value, cached: false, ttlMs };
    },
    clear() { cached = null; }
  };
}

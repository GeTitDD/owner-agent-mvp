// 模型只能读取明确项目内的普通文件；受管技能及其资料只能经本轮 skill 许可提供。
// 这是宿主工具边界，不是对恶意本机进程的操作系统沙箱。
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { Type } from 'typebox';
import ignore from 'ignore';

const within = (root, file) => { const rel = path.relative(root, file); return !rel || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel)); };
const skip = new Set(['.git', 'node_modules', '.next', 'dist', 'dist-companion', '.verify']);
const MAX_FILE = 2 * 1024 * 1024;
const MAX_SEARCH = 4 * 1024 * 1024;
const textResult = (text, details = {}) => ({ content: [{ type: 'text', text }], details });
const bounded = (n, fallback, max) => Number.isFinite(n) ? Math.max(1, Math.min(Math.floor(n), max)) : fallback;

/** 所有正文读取经同一个文件句柄检查；递归不跟随符号链接，也不进入技能目录。 */
export function createProjectScope(cwd, { protectedPaths = () => [], check = () => {} } = {}) {
  const lexicalRoot = path.resolve(cwd);
  const root = fs.realpathSync(lexicalRoot);
  const protection = () => {
    const dirs = []; const identities = new Set();
    for (const value of protectedPaths()) {
      dirs.push(path.resolve(path.dirname(value)));
      try { const real = fs.realpathSync(value); dirs.push(path.dirname(real)); const info = fs.statSync(real); identities.add(`${info.dev}:${info.ino}`); } catch { /* 失效来源仍保留声明路径屏蔽 */ }
    }
    return { dirs, identities };
  };
  let blocked = protection();
  const resolve = (value = '.') => {
    check();
    const input = String(value || '.');
    if (/^[~]|^[\\/]{2}|\0/u.test(input)) throw new Error('只允许当前项目路径');
    let file = path.resolve(lexicalRoot, input);
    if (within(lexicalRoot, file)) file = path.resolve(root, path.relative(lexicalRoot, file));
    // macOS 系统固定别名不需要探测用户给出的项目外路径。
    if (process.platform === 'darwin' && /^\/(?:var|tmp)(?:\/|$)/u.test(file)) file = `/private${file}`;
    if (!within(root, file)) throw new Error('路径超出当前项目');
    if (blocked.dirs.some(dir => within(dir, file))) throw new Error('技能资料只能通过本轮 skill 许可读取');
    let cursor = root;
    for (const part of path.relative(root, file).split(path.sep).filter(Boolean)) {
      cursor = path.join(cursor, part);
      if (part.toLowerCase() === 'skill.md' || skip.has(part)) throw new Error('受限资料不能通过项目文件工具读取');
      if (fs.lstatSync(cursor).isSymbolicLink()) throw new Error('项目读取不跟随符号链接');
    }
    const real = fs.realpathSync(file);
    if (!within(root, real) || blocked.dirs.some(dir => within(dir, real))) throw new Error('路径或技能边界发生变化');
    const info = fs.lstatSync(real);
    if (blocked.identities.has(`${info.dev}:${info.ino}`)) throw new Error('技能别名不能绕过本轮许可');
    if (!info.isFile() && !info.isDirectory()) throw new Error('只允许普通文件或目录');
    return { file: real, info };
  };
  const read = value => {
    const { file, info } = resolve(value);
    if (!info.isFile() || info.size > MAX_FILE) throw new Error('只读取 2 MiB 以内的普通文件');
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const current = fs.fstatSync(fd); resolve(file);
      if (!current.isFile() || current.dev !== info.dev || current.ino !== info.ino || current.size > MAX_FILE) throw new Error('文件身份已变化，请重试');
      const buffer = Buffer.alloc(Math.min(current.size + 1, MAX_FILE + 1));
      const size = fs.readSync(fd, buffer, 0, buffer.length, 0);
      if (size > MAX_FILE) throw new Error('文件超过读取上限');
      check(); return buffer.subarray(0, size);
    } finally { fs.closeSync(fd); }
  };
  const list = (value, budget = 8000) => {
    const { file, info } = resolve(value);
    if (!info.isDirectory()) throw new Error('请选择目录');
    // 使用迭代器限定枚举数量，不一次性把巨型目录加载进内存。
    const handle = fs.opendirSync(file); const entries = []; let count = 0;
    try { let item; while ((item = handle.readSync())) { if (++count > budget) break; try { entries.push(resolve(path.join(file, item.name))); } catch { /* 不显示受限/失效入口 */ } } }
    finally { handle.closeSync(); }
    return { entries: entries.sort((a, b) => a.file.localeCompare(b.file)), scanned: Math.min(count, budget), truncated: count > budget };
  };
  const rulesIn = dir => {
    const rules = [];
    for (const name of ['.gitignore', '.ignore']) {
      try { rules.push({ base: dir, matcher: ignore().add(read(path.join(dir, name)).toString('utf8')) }); }
      catch (error) { if (error.code !== 'ENOENT') throw new Error('忽略规则无法安全读取，请先修复后重试搜索'); }
    }
    return rules;
  };
  const walk = value => {
    const start = resolve(value); const ancestors = [];
    for (let dir = path.dirname(start.file); within(root, dir); dir = path.dirname(dir)) { ancestors.unshift(dir); if (dir === root) break; }
    const inherited = ancestors.flatMap(rulesIn);
    const files = []; const pending = [{ ...start, rules: inherited }]; let count = 1; let truncated = false;
    while (pending.length) {
      check(); const next = pending.pop();
      if (next.info.isFile()) files.push(next.file);
      else {
        if (count >= 8000) { truncated = true; continue; }
        const rules = [...next.rules]; let ignoreFailed = false;
        // 忽略规则只来自项目内普通文件；不加载个人全局配置或跟随指向外部的规则文件。
        try { rules.push(...rulesIn(next.file)); } catch { truncated = true; ignoreFailed = true; }
        if (ignoreFailed) continue;
        const result = list(next.file, 8000 - count); count += result.scanned;
        truncated ||= result.truncated;
        for (const entry of result.entries) {
          let ignored = false;
          for (const rule of rules) {
            const relative = path.relative(rule.base, entry.file).split(path.sep).join('/') + (entry.info.isDirectory() ? '/' : '');
            const match = rule.matcher.test(relative);
            if (match.ignored) ignored = true; else if (match.unignored) ignored = false;
          }
          if (!ignored) pending.push({ ...entry, rules });
        }
      }
    }
    return { files, truncated: truncated || pending.length > 0 };
  };
  return { root, resolve, read, list, walk, refresh: () => { blocked = protection(); } };
}

// 正则只在没有文件/工具能力的独立线程中匹配；超时终止，避免恶意表达式阻塞桌面主进程。
const matchSource = `const {parentPort,workerData:d}=require('node:worker_threads');
try {const re=d.literal?null:new RegExp(d.pattern,d.ignoreCase?'iu':'u');const out=[];
for(const f of d.files){const lines=f.text.split(/\\r?\\n/u);for(let i=0;i<lines.length;i++){
const hit=d.literal?(d.ignoreCase?lines[i].toLowerCase().includes(d.pattern.toLowerCase()):lines[i].includes(d.pattern)):re.test(lines[i]);
if(hit){for(let j=Math.max(0,i-d.context);j<=Math.min(lines.length-1,i+d.context);j++)out.push(f.path+':'+(j+1)+': '+lines[j].slice(0,500));if(out.length>=d.limit)break;}}
if(out.length>=d.limit)break;}parentPort.postMessage({text:out.slice(0,d.limit).join('\\n'),limited:out.length>=d.limit});}
catch{parentPort.postMessage({error:'搜索表达式无效'});}`;
const searchText = (data, signal) => new Promise((resolve, reject) => {
  const worker = new Worker(matchSource, { eval: true, workerData: data });
  let timer;
  const finish = (error, value) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); void worker.terminate(); error ? reject(error) : resolve(value); };
  const abort = () => finish(new Error('搜索已取消'));
  worker.once('message', result => finish(result.error ? new Error(result.error) : null, result));
  worker.once('error', error => finish(error));
  timer = setTimeout(() => finish(new Error('搜索表达式超时，请简化或使用 literal')), 1500);
  signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
});

export function createChatProjectTools({ cwd, protectedPaths, check, sdk } = {}) {
  const scope = createProjectScope(cwd, { protectedPaths, check });
  const limit = Type.Optional(Type.Number()); const optionalPath = Type.Optional(Type.String());
  const tool = (name, description, parameters, run) => ({ name, label: name, description,
    parameters: Type.Object(parameters), async execute(_id, params, signal) {
      try { check?.(); if (signal?.aborted) throw new Error('读取已取消'); scope.refresh(); const result = await run(params || {}, signal); check?.(); return result; }
      catch (error) { return { isError: true, content: [{ type: 'text', text: String(error.message) }] }; }
    } });
  const relative = file => path.relative(scope.root, file).split(path.sep).join('/');
  const tools = [
    tool('read', '读取当前项目普通文本（≤2 MiB）；不跟随符号链接，不读取技能资料。支持 offset/limit 分页。',
      { path: Type.String(), offset: Type.Optional(Type.Number()), limit }, ({ path: file, offset, limit }) => {
        const raw = scope.read(file); if (raw.includes(0)) throw new Error('此工具只提供文本文件');
        const lines = raw.toString('utf8').split(/\r?\n/u); const start = bounded(offset, 1, 1000000) - 1; const end = start + bounded(limit, 200, 2000);
        const output = lines.slice(start, end).map((line, i) => `${start + i + 1}: ${line.slice(0, 4000)}`).join('\n');
        return textResult(output.slice(0, 24000) + ((end < lines.length || output.length > 24000) ? '\n[输出已截断，请用 offset/limit 继续读取]' : ''));
      }),
    tool('ls', '列出当前项目目录；省略技能资料、符号链接、.git、依赖与构建目录。', { path: optionalPath, limit }, params => {
      const result = scope.list(params.path); const max = bounded(params.limit, 200, 1000);
      return textResult(result.entries.slice(0, max).map(item => path.basename(item.file) + (item.info.isDirectory() ? '/' : '')).join('\n') + ((result.truncated || result.entries.length > max) ? '\n[目录已截断]' : ''));
    }),
    tool('find', '按 glob 查找当前项目文件；最多遍历 8000 个入口，省略技能、链接、依赖和构建目录。', { pattern: Type.String(), path: optionalPath, limit }, params => {
      const result = scope.walk(params.path); const max = bounded(params.limit, 100, 1000);
      const files = result.files.map(relative).filter(file => path.matchesGlob(file, params.pattern) || path.matchesGlob(path.basename(file), params.pattern));
      return textResult(files.slice(0, max).join('\n') + ((result.truncated || files.length > max) ? '\n[查找已截断，请缩小目录]' : ''));
    }),
    tool('grep', '在当前项目文本内搜索 regex 或 literal；最多 4 MiB 输入，明确提示截断，不读取技能或链接。',
      { pattern: Type.String(), path: optionalPath, glob: optionalPath, ignoreCase: Type.Optional(Type.Boolean()), literal: Type.Optional(Type.Boolean()), context: Type.Optional(Type.Number()), limit }, async (params, signal) => {
        if (!params.pattern || params.pattern.length > 500) throw new Error('搜索表达式须为 1–500 字');
        const result = scope.walk(params.path); const files = []; let bytes = 0; let truncated = result.truncated;
        for (const file of result.files) {
          const rel = relative(file);
          if (params.glob && !path.matchesGlob(rel, params.glob) && !path.matchesGlob(path.basename(file), params.glob)) continue;
          let raw; try { raw = scope.read(file); } catch { truncated = true; continue; }
          if (raw.includes(0)) continue;
          if (bytes + raw.length > MAX_SEARCH) { truncated = true; break; }
          bytes += raw.length; files.push({ path: rel, text: raw.toString('utf8') });
        }
        const found = await searchText({ files, pattern: params.pattern, literal: params.literal, ignoreCase: params.ignoreCase,
          context: Math.max(0, Math.min(Number(params.context) || 0, 3)), limit: bounded(params.limit, 100, 200) }, signal);
        return textResult((found.text || '未找到匹配') + ((truncated || found.limited) ? '\n[搜索已截断，请缩小目录或条件]' : ''), { truncated: truncated || found.limited });
      })
  ];
  if (sdk?.createReadToolDefinition) {
    // 保留 SDK 的图片识别与文本分页，同时让所有实际读取经过同一项目边界。
    const base = sdk.createReadToolDefinition(scope.root, { operations: {
      access: async file => { scope.resolve(file); },
      readFile: async file => scope.read(file),
      detectImageMimeType: async file => {
        const data = scope.read(file);
        if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
        if (data[0] === 255 && data[1] === 216 && data[2] === 255) return 'image/jpeg';
        if (/^GIF8[79]a/u.test(data.subarray(0, 6).toString('ascii'))) return 'image/gif';
        if (data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
        if (data.subarray(0, 2).toString('ascii') === 'BM') return 'image/bmp';
        return null;
      }
    } });
    tools[0] = { ...base, description: `${base.description} Only ordinary files ≤2 MiB within this project; no symlinks or managed skill materials.`,
      async execute(id, params, signal, onUpdate, context) {
        try {
          check?.(); scope.refresh(); if (signal?.aborted) throw new Error('读取已取消');
          // 先限制路径，再交 SDK 做路径格式处理，避免 SDK 先探测任意项目外路径。
          const file = scope.resolve(params.path).file;
          const result = await base.execute(id, { ...params, path: file }, signal, onUpdate, { ...context, cwd: scope.root });
          check?.(); return result;
        } catch (error) { return { isError: true, content: [{ type: 'text', text: String(error.message) }] }; }
      } };
  }
  return tools;
}

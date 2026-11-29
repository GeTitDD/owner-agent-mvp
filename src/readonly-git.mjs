// 固定查询仍会加载 Git 配置；统一禁用其中可执行的扩展，且不改写来源配置。
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const exec = promisify(execFile);
const FILTER_QUERY = ['config', '--null', '--name-only', '--get-regexp', '^filter\..*\.(clean|smudge|process|required)$'];
const BASE = ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.pager=false',
  '-c', 'log.showSignature=false', '-c', 'log.mailmap=false'];
const FLAGS = {
  'rev-parse': /^(?:--is-inside-work-tree|--is-bare-repository|--verify|--quiet|--show-toplevel|--git-dir|--git-common-dir)$/u,
  'rev-list': /^--count$/u,
  'symbolic-ref': /^(?:-q|--short)$/u,
  log: /^(?:-\d+|--max-count=\d+|--format=[^\0]+)$/u,
  status: /^(?:--porcelain=v1|-z|--untracked-files=all|--ignore-submodules=all)$/u
};

function queryOf(args) {
  if (!Array.isArray(args) || !FLAGS[args[0]] || args.length < 2) throw new Error('只读 Git 仅接受已登记查询');
  const [command, ...rest] = args;
  const refs = [];
  for (const arg of rest) {
    if (typeof arg !== 'string' || arg.length > 4096 || arg.includes('\0')) throw new Error('只读 Git 查询参数不合法');
    if (arg.startsWith('-')) {
      if (!FLAGS[command].test(arg)) throw new Error('只读 Git 不接受写入或扩展执行参数');
    } else refs.push(arg);
  }
  // symbolic-ref 带两个引用就是写操作；引用只允许单个位置参数。
  if (refs.length > (command === 'status' ? 0 : 1)) throw new Error('只读 Git 不接受多个引用或路径参数');
  return args;
}

// 不继承外层进程的 GIT_DIR/INDEX_FILE/CONFIG_PARAMETERS 等来源与执行覆盖。
export function readOnlyGitEnv(env = process.env) {
  return { ...Object.fromEntries(Object.entries(env).filter(([key]) => !key.toUpperCase().startsWith('GIT_'))),
    GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' };
}

function filterConfig(output) {
  const keys = [...new Set(String(output ?? '').split('\0').filter(Boolean))];
  if (keys.length > 1024) throw new Error('仓库过滤器配置过多，无法完成只读检查');
  const overrides = keys.flatMap((key) => {
    if (key.length > 1024 || /[\u0000-\u001f\u007f]/u.test(key)
      || !/^filter\..+\.(?:clean|smudge|process|required)$/iu.test(key)) throw new Error('仓库过滤器配置无法安全识别');
    return ['-c', `${key}=${/\.required$/iu.test(key) ? 'false' : ''}`];
  });
  return { overrides, drivers: new Set(keys.filter((key) => /\.(?:clean|process)$/iu.test(key))
    .map((key) => key.slice('filter.'.length, key.lastIndexOf('.')))) };
}

const usedFilter = (output, drivers) => {
  const values = String(output).split('\0');
  for (let i = 2; i < values.length; i += 3) if (drivers.has(values[i]) || !['', 'unspecified', 'unset'].includes(values[i])) return true;
  return false;
};

// 过滤器被禁用后不能把 LFS 等工作区误判为脏；只查索引路径和属性，不读取正文。
function limitedSync(gitBin, root, config, options) {
  const paths = execFileSync(gitBin, argv(root, ['ls-files', '-z', '--cached'], config.overrides), options);
  if (!paths) return false;
  const attrs = execFileSync(gitBin, argv(root, ['check-attr', '--stdin', '-z', 'filter'], config.overrides),
    { ...options, stdio: ['pipe', 'pipe', 'pipe'], input: paths });
  return usedFilter(attrs, config.drivers);
}

async function limited(gitBin, root, config, options) {
  const paths = (await exec(gitBin, argv(root, ['ls-files', '-z', '--cached'], config.overrides), options)).stdout;
  if (!paths) return false;
  const attrs = await new Promise((resolve, reject) => {
    const child = execFile(gitBin, argv(root, ['check-attr', '--stdin', '-z', 'filter'], config.overrides),
      { ...options, stdio: ['pipe', 'pipe', 'pipe'] }, (error, stdout) => error ? reject(error) : resolve(stdout));
    // 子进程提前失败会使 stdin EPIPE；真实执行结果由回调统一报告。
    child.stdin?.on('error', () => {}); child.stdin?.end(paths);
  });
  return usedFilter(attrs, config.drivers);
}

const needsFilters = (args) => args[0] === 'status';
const argv = (root, args, overrides = []) => [...BASE, ...overrides, '-C', root, ...args];
const optionsOf = ({ timeout = 15_000, maxBuffer = 1024 * 1024, signal, env } = {}) => ({
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout, maxBuffer, windowsHide: true,
  ...(signal ? { signal } : {}), env: readOnlyGitEnv(env)
});

// status 会执行 clean/process；逐项禁用配置存在检查与执行间的竞态。
// 使用私有 Git 目录、索引副本和最高优先级属性，来源配置后续变化也不能启动程序。
const STATUS_PATHS = ['rev-parse', '--path-format=absolute', '--git-path', 'index',
  '--git-path', 'objects', '--git-path', 'info/exclude', '--git-path', 'info/sparse-checkout', '--show-object-format'];
const STATUS_CONFIG = /^(?:core\.(?:filemode|ignorecase|symlinks|autocrlf|eol|safecrlf|ignorestat|trustctime|checkstat|precomposeunicode|quotepath|excludesfile|sparsecheckout|sparsecheckoutcone)|index\.sparse)$/iu;
function statusView(root, pathsOutput, head, configOutput, options) {
  const paths = String(pathsOutput).trimEnd().split('\n');
  if (paths.length !== 5 || !paths.slice(0, 4).every(p => path.isAbsolute(p))
    || !['sha1', 'sha256'].includes(paths[4])) throw new Error('无法建立只读 Git 状态视图');
  const [index, objects, exclude, sparse, format] = paths;
  if (head.trim() && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(head.trim())) throw new Error('Git HEAD 不是有效提交标识');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-readonly-git-'));
  try {
    fs.mkdirSync(path.join(dir, 'info'));
    fs.mkdirSync(path.join(dir, 'refs'));
    // Git for Windows 不接受 Node 的 \\.\\nul 路径，使用实际空文件隔离外部配置。
    const emptyConfig = path.join(dir, 'empty-config'); fs.writeFileSync(emptyConfig, '');
    fs.writeFileSync(path.join(dir, 'HEAD'), head.trim() ? head.trim() + '\n' : 'ref: refs/heads/unborn\n');
    fs.writeFileSync(path.join(dir, 'config'), `[core]\nrepositoryformatversion = ${format === 'sha256' ? 1 : 0}\nbare = false\n`
      + (format === 'sha256' ? '[extensions]\nobjectformat = sha256\n' : ''));
    // info/attributes 优先于来源各级 .gitattributes；只禁用可执行过滤器，保留行尾等内建转换。
    fs.writeFileSync(path.join(dir, 'info', 'attributes'), '* -filter\n');
    const copy = (source, target) => { try { fs.copyFileSync(source, target); } catch (error) { if (error.code !== 'ENOENT') throw error; } };
    copy(index, path.join(dir, 'index'));
    copy(exclude, path.join(dir, 'info', 'exclude'));
    copy(sparse, path.join(dir, 'info', 'sparse-checkout'));
    // split-index 的共享部分也是索引元数据，必须与副本一起读取。
    if (fs.existsSync(index)) {
      const shared = fs.readdirSync(path.dirname(index)).filter(name => /^sharedindex\.[a-f0-9]+$/u.test(name));
      if (shared.length > 1024) throw new Error('共享索引过多，无法完成只读检查');
      for (const name of shared) copy(path.join(path.dirname(index), name), path.join(dir, name));
    }
    const overrides = [];
    for (const row of String(configOutput).split('\0')) {
      const split = row.indexOf('\n');
      if (split > 0 && STATUS_CONFIG.test(row.slice(0, split))) overrides.push('-c', row.slice(0, split) + '=' + row.slice(split + 1));
    }
    return { dir, overrides, options: { ...options, env: { ...options.env,
      GIT_DIR: dir, GIT_COMMON_DIR: dir, GIT_WORK_TREE: path.resolve(root),
      GIT_INDEX_FILE: path.join(dir, 'index'), GIT_OBJECT_DIRECTORY: objects,
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_SYSTEM: emptyConfig, GIT_CONFIG_GLOBAL: emptyConfig,
      GIT_ATTR_NOSYSTEM: '1' } } };
  } catch (error) { fs.rmSync(dir, { recursive: true, force: true }); throw error; }
}
function statusViewSync(gitBin, root, options) {
  const paths = execFileSync(gitBin, argv(root, STATUS_PATHS), options);
  let head = '';
  try { head = execFileSync(gitBin, argv(root, ['rev-parse', '--verify', '--quiet', 'HEAD']), options); }
  catch (error) { if (error.status !== 1) throw error; }
  const config = execFileSync(gitBin, argv(root, ['config', '--null', '--list']), options);
  return statusView(root, paths, head, config, options);
}
async function statusViewAsync(gitBin, root, options) {
  const paths = (await exec(gitBin, argv(root, STATUS_PATHS), options)).stdout;
  let head = '';
  try { head = (await exec(gitBin, argv(root, ['rev-parse', '--verify', '--quiet', 'HEAD']), options)).stdout; }
  catch (error) { if (error.code !== 1) throw error; }
  const config = (await exec(gitBin, argv(root, ['config', '--null', '--list']), options)).stdout;
  return statusView(root, paths, head, config, options);
}

export function runReadOnlyGitSync({ root, args, gitBin = 'git', onPolicy = () => {}, ...input }) {
  queryOf(args); const options = optionsOf(input); let config = { overrides: [], drivers: new Set() };
  if (needsFilters(args)) {
    try { config = filterConfig(execFileSync(gitBin, argv(root, FILTER_QUERY), options)); }
    catch (error) { if (error.status !== 1) throw error; }
  }
  if (!needsFilters(args)) return execFileSync(gitBin, argv(root, args), options);
  const view = statusViewSync(gitBin, root, options);
  try {
    onPolicy({ workingTreeLimited: limitedSync(gitBin, root, config, options) });
    return execFileSync(gitBin, argv(root, [...args, '--ignore-submodules=all'], view.overrides), view.options);
  } finally { fs.rmSync(view.dir, { recursive: true, force: true }); }
}

export async function runReadOnlyGit({ root, args, gitBin = 'git', onPolicy = () => {}, ...input }) {
  queryOf(args); const options = optionsOf(input); let config = { overrides: [], drivers: new Set() };
  if (needsFilters(args)) {
    try { config = filterConfig((await exec(gitBin, argv(root, FILTER_QUERY), options)).stdout); }
    catch (error) { if (error.code !== 1) throw error; }
  }
  if (!needsFilters(args)) return (await exec(gitBin, argv(root, args), options)).stdout;
  const view = await statusViewAsync(gitBin, root, options);
  try {
    onPolicy({ workingTreeLimited: await limited(gitBin, root, config, options) });
    return (await exec(gitBin, argv(root, [...args, '--ignore-submodules=all'], view.overrides), view.options)).stdout;
  } finally { fs.rmSync(view.dir, { recursive: true, force: true }); }
}

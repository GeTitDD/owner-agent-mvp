// 固定查询仍会加载 Git 配置；统一禁用其中可执行的扩展，且不改写来源配置。
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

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
  for (let i = 2; i < values.length; i += 3) if (drivers.has(values[i])) return true;
  return false;
};

// 过滤器被禁用后不能把 LFS 等工作区误判为脏；只查索引路径和属性，不读取正文。
function limitedSync(gitBin, root, config, options) {
  if (!config.drivers.size) return false;
  const paths = execFileSync(gitBin, argv(root, ['ls-files', '-z', '--cached'], config.overrides), options);
  if (!paths) return false;
  const attrs = execFileSync(gitBin, argv(root, ['check-attr', '--stdin', '-z', 'filter'], config.overrides),
    { ...options, stdio: ['pipe', 'pipe', 'pipe'], input: paths });
  return usedFilter(attrs, config.drivers);
}

async function limited(gitBin, root, config, options) {
  if (!config.drivers.size) return false;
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

export function runReadOnlyGitSync({ root, args, gitBin = 'git', onPolicy = () => {}, ...input }) {
  queryOf(args); const options = optionsOf(input); let config = { overrides: [], drivers: new Set() };
  if (needsFilters(args)) {
    try { config = filterConfig(execFileSync(gitBin, argv(root, FILTER_QUERY), options)); }
    catch (error) { if (error.status !== 1) throw error; }
  }
  if (needsFilters(args)) onPolicy({ workingTreeLimited: limitedSync(gitBin, root, config, options) });
  return execFileSync(gitBin, argv(root, args, config.overrides), options);
}

export async function runReadOnlyGit({ root, args, gitBin = 'git', onPolicy = () => {}, ...input }) {
  queryOf(args); const options = optionsOf(input); let config = { overrides: [], drivers: new Set() };
  if (needsFilters(args)) {
    try { config = filterConfig((await exec(gitBin, argv(root, FILTER_QUERY), options)).stdout); }
    catch (error) { if (error.code !== 1) throw error; }
  }
  if (needsFilters(args)) onPolicy({ workingTreeLimited: await limited(gitBin, root, config, options) });
  return (await exec(gitBin, argv(root, args, config.overrides), options)).stdout;
}

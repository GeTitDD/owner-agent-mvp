// 公开目录检查只读 Git 和文件，避免把本机证据、凭据及授权不明的资源重新加入分发。
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export function isPrivatePath(file) {
  const value = file.replaceAll('\\', '/');
  return /(^|\/)(node_modules|\.verify|dist|dist-companion|coverage|playwright-report|test-results)(\/|$)/u.test(value)
    || /(^|\/)(\.env(?:\..*)?|auth\.json|companion\.json)$/u.test(value) && !value.endsWith('/.env.example') && value !== '.env.example'
    || /\.(?:sqlite(?:-.*)?|db(?:-journal)?|log)$/u.test(value)
    || /^(?:docs\/(?:reviews|acceptance|prototypes|agents|release-notes|adr|reference|releases)\/|specs\/|\.cursor\/)/u.test(value)
    || /^desktop\/assets\/mascots\/(?:petdex-|.*\.(?:png|svg|webp|gif)$)/u.test(value);
}

// 只核对真实的相对文件链接，不将代码示例、URL 或页内锚点当作路径。
export function localLinkTargets(markdown) {
  const withoutCode = markdown.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gmu, '');
  return [...withoutCode.matchAll(/!?\[[^\]\n]*\]\(<?([^\s)>]+)>?(?:\s+"[^"]*")?\)/gu)]
    .map(match => match[1]).filter(target => !/^(?:[a-z][a-z\d+.-]*:|#|\/)/iu.test(target))
    .map(target => decodeURIComponent(target.split(/[?#]/u)[0])).filter(Boolean);
}

export function checkRepository({root, files}) {
  const errors = [];
  const publicFiles = new Set(files);
  const published = file => publicFiles.has(file) || files.some(name => name.startsWith(file.replace(/\/$/u, '') + '/'));
  const exists = file => fs.existsSync(path.join(root, file));
  for (const file of ['README.md','README.en.md','.github/CONTRIBUTING.md','.github/SECURITY.md','.github/CODE_OF_CONDUCT.md','LICENSE','NOTICE','CHANGELOG.md','docs/usage.md','docs/architecture.md','resources/licenses/THIRD_PARTY_NOTICES.md','resources/licenses/Cindy-APACHE-2.0.txt']) {
    if (!exists(file) || !publicFiles.has(file)) errors.push(`缺少拟发布的必要文件（核对大小写和忽略规则）：${file}`);
  }
  for (const file of files) if (isPrivatePath(file)) errors.push(`不应公开跟踪：${file}`);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (pkg.license !== 'MIT') errors.push('主包许可必须与 MIT LICENSE 一致');
  for (const notice of ['LICENSE','NOTICE','resources/licenses/THIRD_PARTY_NOTICES.md']) {
    if (!pkg.build.files.includes(notice)) errors.push(`打包遗漏声明：${notice}`);
  }
  for (const [name, command] of Object.entries(pkg.scripts)) {
    for (const match of command.matchAll(/(?:^|\s)([^\s"']+\.(?:mjs|cjs|js|py))(?:\s|$)/gu)) {
      if (!match[1].includes('*') && !exists(match[1])) errors.push(`命令 ${name} 目标不存在：${match[1]}`);
    }
  }
  // 插件合并语言说明后，清单中的每个路径仍必须真实存在于可打包目录。
  for (const dir of ['plugins/owner-companion','plugins/cindy-relay']) {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, dir, 'ghost.json'), 'utf8'));
    for (const target of Object.values(manifest.readme ?? {})) {
      if (!exists(path.join(dir, target))) errors.push(`插件说明不存在：${dir}/${target}`);
    }
  }
  const syntaxFiles = JSON.parse(fs.readFileSync(path.join(root, 'scripts/check-files.json'), 'utf8'));
  for (const file of syntaxFiles) if (!exists(file)) errors.push(`语法清单目标不存在：${file}`);
  if (new Set(syntaxFiles).size !== syntaxFiles.length) errors.push('语法清单存在重复条目');
  for (const file of files) {
    if (!file.endsWith('.md') || file.startsWith('resources/skills/') || !exists(file)) continue;
    for (const target of localLinkTargets(fs.readFileSync(path.join(root, file), 'utf8'))) {
      const destination = path.relative(root, path.resolve(root, path.dirname(file), target)).replaceAll('\\', '/');
      if (!published(destination)) errors.push(`未发布或大小写不符的文档链接：${file} → ${target}`);
    }
  }
  for (const dir of ['integrations/openclaw-plugin','integrations/openclaw-owner-mcp']) {
    if (JSON.parse(fs.readFileSync(path.join(root, dir, 'package.json'), 'utf8')).license !== 'MIT') errors.push(`自有集成许可未对齐：${dir}`);
  }
  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(import.meta.dirname, '..');
  // 尚未暂存的删除不属于拟发布文件；已跟踪的忽略文件仍检查，不能靠 .gitignore 隐藏。
  const files = [...new Set(execFileSync('git', ['ls-files','--cached','--others','--exclude-standard','-z'], {cwd:root, encoding:'utf8'}).split('\0').filter(Boolean))].filter(file => fs.existsSync(path.join(root,file)));
  const errors = checkRepository({root, files});
  for (const error of errors) console.error(error);
  if (errors.length) process.exitCode = 1;
  else console.log(`仓库检查通过：${files.length} 个现存公开文件；许可、命令、语法清单与文档链接有效`);
}

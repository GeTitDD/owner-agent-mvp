// 防止把被忽略但仍受 Git 跟踪的私有材料误当作安全；链接检查不依赖个人归档。
import test from 'node:test';
import assert from 'node:assert/strict';
import {isPrivatePath,localLinkTargets} from '../scripts/check-repository.mjs';

test('公开目录拒绝本机材料、秘密、产物和授权未明的资源', () => {
  for (const file of ['.verify','docs/reviews/report.md','docs/adr/0001.md','docs/reference/old.md','specs/plan.md','node_modules/a/index.js','.env','.env.production','data/auth.json','companion.json','owner.sqlite-wal','integrations/a/dist/index.js','desktop/assets/mascots/petdex-01-boba/pet.json']) assert.equal(isPrivatePath(file),true,file);
  for (const file of ['.env.example','docs/architecture.md','resources/skills/manifest.json','desktop/assets/branding/app-icon.png','package-lock.json','tests/fixtures/sample.json']) assert.equal(isPrivatePath(file),false,file);
});

test('相对链接保留目标，排除 URL、锚点与代码块', () => {
  assert.deepEqual(localLinkTargets('[指南](docs/usage.md#intro) ![图](assets/image.png) [网站](https://example.org) [锚](#x) [打开](cindy://session/id)\n```md\n[示例](not-real.md)\n```\n[空格](<a%20b.md>)'),['docs/usage.md','assets/image.png','a b.md']);
});

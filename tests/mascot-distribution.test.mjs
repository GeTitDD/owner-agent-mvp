// 公开包不预装任何桌宠资源；私人动画仍可从用户目录加载，不能依赖维护者素材。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {MASCOT_SKINS,listMascots,resolveMascot} from '../src/mascots.mjs';
const builtinDir=path.resolve(import.meta.dirname,'../desktop/assets/mascots');

test('不分发预装美术，旧模板失效时返回明确空结果',()=>{
 assert.deepEqual(listMascots({builtinDir}).skins.map(item=>item.id),[...MASCOT_SKINS]);
 assert.equal((fs.existsSync(builtinDir)?fs.readdirSync(builtinDir):[]).some(name=>name.startsWith('petdex-')),false);
 assert.equal((fs.existsSync(builtinDir)?fs.readdirSync(builtinDir):[]).some(name=>/\.(png|svg|webp|gif)$/u.test(name)),false);
 const missing=resolveMascot({builtinDir,skin:'petdex-01-boba'});
 assert.equal(missing.skin,'');assert.equal(missing.fallback,true);
});

test('既有动画选择通过本机目录保留，公开默认不覆盖用户选择',t=>{
 const userDir=fs.mkdtempSync(path.join(os.tmpdir(),'mascot-distribution-'));t.after(()=>fs.rmSync(userDir,{recursive:true,force:true}));
 const dir=path.join(userDir,'petdex-01-boba');fs.mkdirSync(dir);
 fs.writeFileSync(path.join(dir,'sheet.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="8" height="9"><path fill="blue" d="M0 0h8v9H0z"/></svg>');
 fs.writeFileSync(path.join(dir,'pet.json'),JSON.stringify({id:'petdex-01-boba',spritesheetPath:'sheet.svg',frameWidth:1,frameHeight:1}));
 const current=resolveMascot({builtinDir,userDir,skin:'petdex-01-boba'});
 assert.equal(current.skin,'petdex-01-boba');assert.equal(current.kind,'sprite');assert.equal(current.builtin,false);assert.equal(current.fallback,false);
 assert.equal(resolveMascot({builtinDir,userDir}).skin,'petdex-01-boba');
});

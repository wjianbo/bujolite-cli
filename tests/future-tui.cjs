const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
test('Future Log commands preserve months, duplicates, years and reject malformed entries', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'bujo-future-cmd-'));
  const bin = process.env.BUJO_BIN || path.join('target','debug',process.platform==='win32'?'bujo.exe':'bujo');
  const run = (...args) => spawnSync(bin,args,{env:{...process.env,BUJOLITE_DIR:root},encoding:'utf8'});
  const ok = (...args) => {const r=run(...args);assert.equal(r.status,0,r.error?.message||r.stderr);return r.stdout;};
  const add = (year,month,text) => ok('future','add','--year',year,'--month',month,'--',text);
  const list = year => JSON.parse(ok('future','list','--year',year,'--json'));
  try {
    assert.deepEqual(list('2027'),[]);
    add('2027','01','. 中文 日本語');
    add('2027','12','- December');
    add('2027','01','. 中文 日本語');
    add('2028','01','o New year');
    assert.deepEqual(list('2027'),['01 . 中文 日本語','12 - December','01 . 中文 日本語']);
    assert.deepEqual(list('2028'),['01 o New year']);
    for(const [y,m,t] of [['2027','00','. bad'],['2027','13','. bad'],['0000','01','. bad'],['2027','01','.'],['2027','01','. a\nb']]) {
      assert.notEqual(run('future','add','--year',y,'--month',m,'--',t).status,0);
    }
    assert.equal(list('2027').length,3);
    assert.equal(fs.readFileSync(path.join(root,'2028','future.txt'),'utf8'),'01 o New year\n');
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

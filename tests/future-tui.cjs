const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
test('legacy future commands edit canonical months, preserving date summaries, archives and duplicate Unicode', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'bujo-future-cmd-'));
  const bin = process.env.BUJO_BIN || path.join('target','debug',process.platform==='win32'?'bujo.exe':'bujo');
  const run = (...args) => spawnSync(bin,args,{env:{...process.env,BUJOLITE_DIR:root},encoding:'utf8'});
  const ok = (...args) => {const r=run(...args);assert.equal(r.status,0,r.error?.message||r.stderr);return r.stdout;};
  const add = (year,month,text) => ok('future','add','--year',year,'--month',month,'--',text);
  const list = year => JSON.parse(ok('future','list','--year',year,'--json'));
  try {
    const archivePath = path.join(root, '2027', 'future.txt');
    const january = path.join(root, '2027', '01', 'monthly.txt');
    const flatJanuary = path.join(root, '2027-01.txt');
    const archive = '01 . unimported legacy\r\n';
    const calendar = '01 o Existing summary\r\n\r\n';
    fs.mkdirSync(path.dirname(archivePath), { recursive: true });
    fs.writeFileSync(archivePath, archive);
    fs.writeFileSync(flatJanuary, calendar);
    assert.deepEqual(list('2027'), []);
    assert.equal(fs.existsSync(flatJanuary), false);
    assert.equal(fs.readFileSync(january, 'utf8'), calendar);
    add('2027', '01', 'x * 中文 日本語');
    add('2027', '12', '- December');
    add('2027', '01', 'x * 中文 日本語');
    add('2028', '01', 'o New year');
    assert.deepEqual(list('2027'), ['01 x * 中文 日本語', '01 x * 中文 日本語', '12 - December']);
    assert.deepEqual(list('2028'), ['01 o New year']);
    for (const [year, month, text] of [
      ['2027', '00', '. bad'],
      ['2027', '13', '. bad'],
      ['0000', '01', '. bad'],
      ['2027', '01', '.'],
      ['2027', '01', '. *'],
      ['2027', '01', '. a\nb'],
    ]) {
      assert.notEqual(run('future', 'add', '--year', year, '--month', month, '--', text).status, 0);
    }
    assert.equal(list('2027').length, 3);
    assert.equal(fs.readFileSync(january, 'utf8'), calendar + '-- x * 中文 日本語\n-- x * 中文 日本語\n');
    assert.equal(fs.readFileSync(archivePath, 'utf8'), archive);
    assert.equal(fs.readFileSync(path.join(root, '2028', '01', 'monthly.txt'), 'utf8'), '-- o New year\n');
    assert.equal(fs.existsSync(path.join(root, '2028', 'future.txt')), false);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

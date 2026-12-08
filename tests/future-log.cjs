const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createJournalStore} = require('../src/github-sync-store');
const {isFuture,nestedPath} = require('../src/github-sync');
test('legacy Future Log archives retain their shared nested path and duplicate Unicode bytes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'bujo-future-'));
  try {
    const store = await createJournalStore(root);
    const name = '2027-future.txt';
    const text = '01 . 中文 日本語\n01 . 中文 日本語\n12 - note\n';
    assert.equal(isFuture(name),true);
    assert.equal(isFuture('../future.txt'),false);
    assert.equal(nestedPath(name),'2027/future.txt');
    assert.equal(await store.read(name),null);
    await store.write(name,text);
    assert.equal(await fs.readFile(path.join(root,'2027','future.txt'),'utf8'),text);
    assert.deepEqual(await store.list(),[name]);
    assert.equal(await store.read(name),text);
  } finally {await fs.rm(root,{recursive:true,force:true});}
});

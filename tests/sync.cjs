const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {mkdtemp, readFile, writeFile, mkdir, rm} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {syncJournal} = require('../src/github-sync');
const {createJournalStore} = require('../src/github-sync-store');
const mobile = require('./fixtures/mobile-github-sync.cjs');
const name = '2026-12-04.txt';
const base = '. base\n';
const hash = text => createHash('sha256').update(text).digest('hex');
const physical = name => name.startsWith('collections/') ? name : 'journal/' + name.slice(0,-4).replaceAll('-', '/') .replace(/^(\d{4}\/\d{2})$/, '$1/monthly') + '.txt';
function server(initial = {}) {
  let files = new Map(Object.entries(initial).map(([n,t]) => [physical(n),t])), head = 0;
  const blobs = new Map(), trees = new Map(), calls = [];
  const api = {calls, files, fail: null, public: false, truncated: false};
  api.fetch = async (url, options) => {
    const route = url.replace('https://api.github.com/repos/test/disposable', '');
    const body = options.body && JSON.parse(options.body);
    calls.push({route, ...options, body});
    if (api.fail === route) throw Error('synthetic network interruption');
    let result;
    if (!route) result = {id:7, visibility:api.public?'public':'private', default_branch:'main'};
    else if (route === '/git/ref/heads/main') result = {object:{sha:String(head)}};
    else if (route.startsWith('/git/commits/')) result = {tree:{sha:'tree'}};
    else if (route === '/git/trees/tree?recursive=1') result = {truncated:api.truncated, tree:[...files].map(([p,t]) => {blobs.set(hash(t),t); return {path:p, sha:hash(t), mode:'100644', type:'blob'};})};
    else if (route.startsWith('/git/blobs/')) return {ok:true,text:async()=>blobs.get(route.slice(11))};
    else if (route === '/git/trees') {trees.set('pending', body.tree); result={sha:'pending'};}
    else if (route === '/git/commits') result = {sha:String(head+1)};
    else if (route === '/git/refs/heads/main') {
      if (api.reject) return {ok:false,status:api.reject};
      assert.equal(body.force,false);
      for (const item of trees.get('pending')) {if(item.sha===null)files.delete(item.path);else files.set(item.path,item.content);}
      head++; result={};
    } else throw Error('Unexpected route '+route);
    return {ok:true,json:async()=>result};
  };
  return api;
}
async function fixture(t, initial = {}, metadata) {
  const root = await mkdtemp(path.join(tmpdir(),'bujo-regression-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const store = await createJournalStore(root,metadata);
  for(const [name,text] of Object.entries(initial)) await store.write(name,text);
  return {root,store,run: (api, engine=syncJournal)=>engine(store,'test/disposable','synthetic-token',api.fetch)};
}

test('R05 R06 R07 R08: first sync, offline edits, separate dates, append and retry idempotence', async t=>{
  const a=await fixture(t,{[name]:base}), b=await fixture(t), api=server();
  assert.equal((await a.run(api)).uploaded,1);
  assert.equal((await b.run(api)).downloaded,1);
  await a.store.write(name,base+'- CLI 中文\n');
  await b.store.write(name,base+'o mobile 日本語\n');
  await a.store.write('2026-12-05.txt','. tomorrow\n');
  await b.store.write('2026-12-06.txt','. later\n');
  await a.run(api); await b.run(api); await a.run(api);
  assert.equal(await a.store.read(name),base+'- CLI 中文\no mobile 日本語\n');
  assert.equal(await b.store.read('2026-12-05.txt'),'. tomorrow\n');
  assert.equal(await a.store.read('2026-12-06.txt'),'. later\n');
  assert.equal((await b.run(api)).uploaded,0);
  assert.equal((await a.run(api)).uploaded,0);
});

test('R09 R10: concurrent edits and delete/edit preserve both versions',async t=>{
  for(const local of ['. changed locally\n','']) {
    const a=await fixture(t,{[name]:base}), b=await fixture(t), api=server();
    await a.run(api); await b.run(api);
    await a.store.write(name,local); await b.store.write(name,'. changed remotely\n'); await b.run(api);
    assert.deepEqual((await a.run(api)).conflicts,[name]);
    assert.equal(await a.store.read(name),local);
    assert.equal(api.files.get(physical(name)),'. changed remotely\n');
  }
});

test('R10: missing daily file is downloaded; missing remote daily is a conflict',async t=>{
  const a=await fixture(t,{[name]:base}), api=server(); await a.run(api);
  await a.store.remove(name); await a.run(api); assert.equal(await a.store.read(name),base);
  api.files.delete(physical(name)); assert.deepEqual((await a.run(api)).conflicts,[name]);
});

test('R11 R12: network interruption and 409/422 rejection keep baseline; retries succeed',async t=>{
  for(const failure of ['network',409,422]) {
    const a=await fixture(t,{[name]:base}), api=server(); await a.run(api);
    const state=await a.store.readState(); await a.store.write(name,'. offline\n');
    if(failure==='network')api.fail='/git/refs/heads/main';else api.reject=failure;
    await assert.rejects(a.run(api),/interruption|rejected/);
    assert.deepEqual(await a.store.readState(),state);assert.equal(await a.store.read(name),'. offline\n');
    api.fail=null;api.reject=null;assert.equal((await a.run(api)).uploaded,1);
    assert.equal((await a.run(api)).uploaded,0);
  }
});

test('R03: flat daily/monthly migration is repeatable and never overwrites conflicting data',async t=>{
  const a=await fixture(t);
  await writeFile(path.join(a.root,name),base);
  await writeFile(path.join(a.root,'2026-12.txt'),'-- . monthly\n');
  const store=await createJournalStore(a.root); assert.equal(await store.read(name),base);
  assert.equal(await store.read('2026-12.txt'),'-- . monthly\n');
  await createJournalStore(a.root);
  await writeFile(path.join(a.root,name),'. other\n');
  await assert.rejects(createJournalStore(a.root),/Conflicting legacy/);
  assert.equal(await readFile(path.join(a.root,name),'utf8'),'. other\n');
  assert.equal(await store.read(name),base);
});

test('R04 R14: frozen mobile main engine and CLI filesystem interoperate in both directions',async t=>{
  const texts={
    [name]:'. 中文 日本語 English & <> " \\ 🙂\r\nx done\r\no event\r\n- note\r\n* important\r\n> migrated\r\n< scheduled\r\n',
    '2026-12.txt':'04 o Appointment\n-- . Read a book\n',
    'collections/Books.txt':'- 本 & books\n',
  };
  const cli=await fixture(t,texts), phone=await fixture(t), api=server();
  await cli.run(api);await phone.run(api,mobile.syncJournal);
  for(const [name,text] of Object.entries(texts))assert.equal(await phone.store.read(name),text.replaceAll('\r\n','\n'));
  await phone.store.write(name,'. mobile edit\n');await phone.run(api,mobile.syncJournal);await cli.run(api);
  assert.equal(await cli.store.read(name),'. mobile edit\n');
  assert.equal(api.files.get('journal/2026/12/monthly.txt'),texts['2026-12.txt']);
  assert.equal(api.files.get('collections/Books.txt'),texts['collections/Books.txt']);
  const patch=api.calls.find(c=>c.method==='PATCH');assert.equal(patch.headers.Authorization,'Bearer synthetic-token');
});

test('R10 R14: collection tombstone deletes unchanged remote; delete/edit conflicts',async t=>{
  const n='collections/Books.txt';
  for(const change of [false,true]) {
    const a=await fixture(t,{[n]:base}), b=await fixture(t), api=server();await a.run(api);await b.run(api);
    await a.store.remove(n);await writeFile(path.join(a.root,n+'.deleted'),base);
    if(change) {await b.store.write(n,'. remote edit\n');await b.run(api);}
    const result=await a.run(api);
    if(change) {assert.deepEqual(result.conflicts,[n]);assert.equal(api.files.get(n),'. remote edit\n');}
    else {assert.equal(api.files.has(n),false);await b.run(api);assert.equal(await b.store.read(n),null);}
  }
});

test('R15: shared directory preserves unrelated Toolkit files and metadata',async t=>{
  const a=await fixture(t,{[name]:base});await writeFile(path.join(a.root,'typewriter.log'),'separate\n');
  await a.run(server());assert.equal(await readFile(path.join(a.root,'typewriter.log'),'utf8'),'separate\n');
  assert.deepEqual(await a.store.list(),[name]);
  const state=await a.store.readState();assert.equal(state.key,'7:main');
  assert.throws(()=>a.store.write('../escape.txt','bad'),/Invalid/);
});

test('public, truncated, legacy, wrong pairing and invalid inputs refuse writes',async t=>{
  for(const kind of ['public','truncated','legacy','pairing']) {
    const a=await fixture(t,{[name]:base}), api=server();
    if(kind==='public')api.public=true;
    if(kind==='truncated')api.truncated=true;
    if(kind==='legacy')api.files.set('journal/'+name,base);
    if(kind==='pairing')await a.store.writeState({key:'other:main',days:{}});
    await assert.rejects(a.run(api));assert.equal(api.calls.some(c=>c.method==='PATCH'),false);
  }
  await assert.rejects(syncJournal({},'../x','secret'),/Enter/);
});

test('T14 switching Token/SSH in either direction refuses files and tombstones in the same root',async t=>{
  for(const [first,second] of [['.github-sync-state.json','.github-ssh-sync-state.json'],['.github-ssh-sync-state.json','.github-sync-state.json']]) {
    const a=await fixture(t,{'collections/Books.txt':base},first),api=server();await a.run(api);
    await writeFile(path.join(a.root,'collections/Books.txt.deleted'),base);
    const before=await a.store.readState(),other=await createJournalStore(a.root,second),start=api.calls.length;
    await assert.rejects(syncJournal(other,'test/disposable','synthetic-token',api.fetch),/another sync transport/);
    assert.deepEqual(await a.store.readState(),before);
    assert.equal(await readFile(path.join(a.root,'collections/Books.txt.deleted'),'utf8'),base);
    assert.equal(api.calls.slice(start).some(c=>c.method!=='GET'),false);
  }
});
test('T14 first upload response loss persists pairing; state failure prevents remote writes',async t=>{
  const a=await fixture(t,{[name]:base}),api=server();api.fail='/git/refs/heads/main';
  await assert.rejects(a.run(api),/interruption/);assert.equal((await a.store.readState()).key,'7:main');
  const b=await fixture(t,{[name]:base}),other=server();
  b.store.writeState=async()=>{throw Error('synthetic state failure');};
  await assert.rejects(b.run(other),/state failure/);
  assert.equal(other.calls.some(c=>c.method!=='GET'),false);
});
test('collection deletion uses synced baseline when deleted draft differs; remote edit still conflicts',async t=>{
  const n='collections/Books.txt',a=await fixture(t,{[n]:base}),api=server();await a.run(api);
  await a.store.remove(n);await writeFile(path.join(a.root,n+'.deleted'),'- offline draft\n');
  assert.equal((await a.run(api)).uploaded,1);assert.equal(api.files.has(n),false);
  assert.equal(await a.store.deletion(n),null);assert.equal((await a.store.readState()).days[n],undefined);
});

async function renameFixture(a,from,to) {
  const text=await a.store.read(from);await a.store.write(to,text);
  await writeFile(path.join(a.root,from+'.renamed'),to);
  await writeFile(path.join(a.root,from+'.deleted'),text);await a.store.remove(from);
}
async function deleteFixture(a,name) {
  await writeFile(path.join(a.root,name+'.deleted'),await a.store.read(name));await a.store.remove(name);
}
for(const published of [false,true])for(const count of [1,3])
  test(`BUG-03 CLI persisted rename chain ${count} then delete, published=${published}`,async t=>{
    const names=Array.from({length:count+1},(_,i)=>'collections/New collection'+(i||'')+'.txt');
    const a=await fixture(t,{[names[0]]:base}),api=server();if(published){await a.run(api);await a.run(api);}
    for(let i=1;i<names.length;i++)await renameFixture(a,names[i-1],names[i]);await deleteFixture(a,names.at(-1));
    const store=await createJournalStore(a.root),start=api.calls.length;
    const result=await syncJournal(store,'test/disposable','synthetic-token',api.fetch);
    assert.deepEqual(result.conflicts,[]);assert.equal(result.uploaded,published?1:0);assert.equal(api.files.size,0);
    if(!published)assert.equal(api.calls.slice(start).some(c=>c.method!=='GET'),false);
    for(const n of names){assert.equal(await store.read(n),null);assert.equal(await store.deletion(n),null);assert.equal(await store.renameTarget(n),null);assert.equal((await store.readState()).days[n],undefined);}
    assert.equal((await syncJournal(await createJournalStore(a.root),'test/disposable','synthetic-token',api.fetch)).uploaded,0);
  });
for(const recreated of ['collections/New collection.txt','collections/New collection1.txt'])
  test('BUG-03 CLI recreate deleted offline rename: '+recreated,async t=>{
    const a=await fixture(t,{'collections/New collection.txt':base}),api=server();
    await renameFixture(a,'collections/New collection.txt','collections/New collection1.txt');await deleteFixture(a,'collections/New collection1.txt');await a.store.write(recreated,'- recreated\n');
    const result=await syncJournal(await createJournalStore(a.root),'test/disposable','synthetic-token',api.fetch);
    assert.deepEqual(result.conflicts,[]);assert.deepEqual([...api.files],[[recreated,'- recreated\n']]);
  });
for(const changed of ['Books','Reading','Final'])
  test('BUG-03 CLI rename/delete retains remote edits and occupied names: '+changed,async t=>{
    const a=await fixture(t,{'collections/Books.txt':base}),api=server();await a.run(api);await a.run(api);
    await renameFixture(a,'collections/Books.txt','collections/Reading.txt');await renameFixture(a,'collections/Reading.txt','collections/Final.txt');await deleteFixture(a,'collections/Final.txt');
    api.files.set('collections/'+changed+'.txt','- concurrent\n');const before=new Map(api.files),start=api.calls.length;
    const result=await a.run(api);assert.ok(result.conflicts.includes('collections/'+changed+'.txt'));assert.deepEqual(api.files,before);assert.equal(api.calls.slice(start).some(c=>c.method!=='GET'),false);
    assert.equal(await a.store.deletion('collections/Books.txt'),base);
  });
for(const published of [false,true])test('BUG-03 CLI rename back then delete, published='+published,async t=>{
  const n='collections/Books.txt',a=await fixture(t,{[n]:base}),api=server();if(published){await a.run(api);await a.run(api);}
  await renameFixture(a,n,'collections/Reading.txt');await renameFixture(a,'collections/Reading.txt',n);await deleteFixture(a,n);
  const start=api.calls.length;assert.deepEqual((await a.run(api)).conflicts,[]);assert.equal(api.files.size,0);if(!published)assert.equal(api.calls.slice(start).some(c=>c.method!=='GET'),false);
});
test('BUG-03 CLI source conflict preserves deleted chain until explicit resolution',async t=>{
  const n='collections/Books.txt',a=await fixture(t,{[n]:base}),api=server();await a.run(api);await a.run(api);
  await renameFixture(a,n,'collections/Reading.txt');await renameFixture(a,'collections/Reading.txt','collections/Final.txt');await deleteFixture(a,'collections/Final.txt');api.files.set(n,'- remote edit\n');
  const first=await a.run(api),store=await createJournalStore(a.root),again=await syncJournal(store,'test/disposable','synthetic-token',api.fetch);assert.deepEqual(again.conflicts,first.conflicts);assert.deepEqual(again.conflicts,[n]);
  assert.equal(await store.deletion('collections/Final.txt'),base);
  await syncJournal(store,'test/disposable','synthetic-token',api.fetch,{...again.details[0],text:null});assert.equal(api.files.size,0);
});
test('BUG-03 CLI target disappearing during validation cannot authorize remote source deletion',async t=>{
  const n='collections/Books.txt',dest='collections/Reading.txt',a=await fixture(t,{[n]:base}),api=server();await a.run(api);await a.run(api);await renameFixture(a,n,dest);
  const read=a.store.read;let removed=false;a.store.read=async name=>{const text=await read(name);if(name===dest&&!removed){removed=true;await a.store.remove(dest);}return text;};
  const start=api.calls.length;await assert.rejects(a.run(api),/Local file changed/);assert.equal(api.files.get(n),base);assert.equal(api.calls.slice(start).some(c=>c.method==='PATCH'),false);
});
test('BUG-03 CLI captures a referenced target appearing after directory enumeration',async t=>{
  const n='collections/Books.txt',dest='collections/Reading.txt',a=await fixture(t,{[n]:base}),api=server();await a.run(api);await a.run(api);await renameFixture(a,n,dest);await a.store.remove(dest);
  const list=a.store.list;a.store.list=async()=>{const names=await list();await a.store.write(dest,base);return names;};
  const result=await a.run(api);assert.deepEqual(result.conflicts,[]);assert.deepEqual([...api.files],[[dest,base]]);
});

test('legacy annual import preserves archive, duplicate lines and dates and fences older clients', async t => {
  const legacy = '2026-future.txt';
  const month = '2026-12.txt';
  const content = '12 x * 日本語\n12 x * 日本語\n01 - 中文\n';
  const calendar = '01 o Appointment\r\n-- x * 日本語\r\n';
  const api = server({[legacy]: content, [month]: calendar});
  const cli = await fixture(t);
  assert.deepEqual((await cli.run(api)).conflicts, []);
  assert.equal(await cli.store.read(legacy), content);
  assert.equal(api.files.get(physical(legacy)), content);
  assert.equal(api.files.get(physical(month)), calendar + '-- x * 日本語\n-- x * 日本語\n');
  assert.ok(api.files.has('journal/0000-00.txt'));
  const upgraded = await fixture(t, {}, '.github-ssh-sync-state.json');
  await upgraded.run(api);
  assert.equal(await upgraded.store.read(month), calendar.replaceAll('\r\n', '\n') + '-- x * 日本語\n-- x * 日本語\n');
  await upgraded.store.write(month, '01 o Appointment\n-- - * CLI edit\n');
  await upgraded.run(api);
  await cli.run(api);
  assert.equal(await cli.store.read(month), '01 o Appointment\n-- - * CLI edit\n');
  assert.equal(await cli.store.read('2026-01.txt'), '-- - 中文\n');

  const older = await fixture(t, {[name]: '. pending older client note\n'});
  const snapshot = new Map(api.files);
  await assert.rejects(older.run(api, mobile.syncJournal), /legacy paths/);
  assert.equal(await older.store.read(name), '. pending older client note\n');
  assert.deepEqual(api.files, snapshot);
});

test('mobile indentation, stars and monthly prefixes survive CLI/mobile sync byte-for-byte', async t => {
  const month = '2026-12.txt';
  const initial = {
    [name]: '. Parent\n  . * 中文\n    o 予定\n . Literal\n',
    [month]: '04 o Appointment\n--   . * 中文\n--     o 日本語\n',
  };
  const api = server(initial);
  const cli = await fixture(t), phone = await fixture(t);
  assert.equal((await cli.run(api)).downloaded, 2);
  assert.equal((await phone.run(api, mobile.syncJournal)).downloaded, 2);
  for (const [file, text] of Object.entries(initial)) {
    assert.equal(await cli.store.read(file), text);
    assert.equal(await phone.store.read(file), text);
  }
  const modified = initial[month].replace('  . * 中文', '  x * 中文');
  await cli.store.write(month, modified);
  assert.equal((await cli.run(api)).uploaded, 1);
  assert.equal((await phone.run(api, mobile.syncJournal)).downloaded, 1);
  assert.equal(await phone.store.read(month), modified);
  assert.equal(api.files.get(physical(month)), modified);
});

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {execFileSync}=require('node:child_process');
const {syncOverSsh}=require('../src/github-sync-ssh');
const {createJournalStore}=require('../src/github-sync-store');

test('R13: SSH transport with real Git, disposable bare remote, rejection and auth failure',async t=>{
  if(process.platform==='win32')return t.skip('POSIX fake SSH transport');
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'bujo-ssh-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const saved={...process.env};t.after(()=>{process.env=saved;});
  Object.assign(process.env,{
    GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:path.join(root,'gitconfig'),
    GIT_AUTHOR_NAME:'Synthetic test',GIT_AUTHOR_EMAIL:'test@example.invalid',
    GIT_COMMITTER_NAME:'Synthetic test',GIT_COMMITTER_EMAIL:'test@example.invalid',
    BUJOLITE_TEST_REMOTE:path.join(root,'remote.git'),
  });
  await fs.writeFile(process.env.GIT_CONFIG_GLOBAL,'');
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  git('init','--bare','--initial-branch=main',process.env.BUJOLITE_TEST_REMOTE);
  git('init','--initial-branch=main','seed');
  git('-C','seed','commit','--allow-empty','-m','Initialize test repository');
  git('-C','seed','push',process.env.BUJOLITE_TEST_REMOTE,'main');
  // Substitute only the SSH executable. Git clone/object creation/push remain real.
  const bin=path.join(root,'bin');await fs.mkdir(bin);
  await fs.writeFile(path.join(bin,'ssh'),`#!/bin/sh
case "$*" in
  *git-upload-pack*) exec git-upload-pack "$BUJOLITE_TEST_REMOTE" ;;
  *git-receive-pack*) exec git-receive-pack "$BUJOLITE_TEST_REMOTE" ;;
  *) exit 1 ;;
esac
`,{mode:0o700});
  process.env.PATH=bin+path.delimiter+saved.PATH;
  const cli=path.resolve(process.env.BUJO_BIN || 'target/release/bujo');
  const a=await createJournalStore(path.join(root,'a'),'.github-ssh-sync-state.json');
  const b=await createJournalStore(path.join(root,'b'),'.github-ssh-sync-state.json');
  const remote='git@github.com:test/disposable.git', name='2026-12-04.txt';
  await a.write(name,'. SSH 中文\n');await a.write('2026-12.txt','-- . monthly\n');await a.write('collections/Books.txt','- book\n');
  assert.equal((await syncOverSsh(a,remote)).uploaded,3);
  assert.equal((await syncOverSsh(b,remote)).downloaded,3);
  assert.equal(await b.read(name),'. SSH 中文\n');
  const cliRoot=path.join(root,'cli');
  const output=execFileSync(cli,['sync'],{encoding:'utf8',env:{...process.env,BUJOLITE_DIR:cliRoot,BUJOLITE_GITHUB_SSH:remote}});
  assert.match(output,/downloaded 3/);
  assert.equal(await fs.readFile(path.join(cliRoot,'2026/12/04.txt'),'utf8'),'. SSH 中文\n');
  await a.write(name,'. SSH 中文\n- independent A\n');
  await b.write(name,'. SSH 中文\n- independent B\n');
  await syncOverSsh(a,remote);
  await syncOverSsh(b,remote); // One transaction uploads and downloads merged text.
  assert.equal(await b.read(name),'. SSH 中文\n- independent A\n- independent B\n');
  await syncOverSsh(a,remote);
  // Race a real non-force Git push, then fetch a fresh tree before re-planning.
  const shared=await b.read(name), originalRead=b.read;let uploadRace=false;
  await b.write(name,shared+'- B retry append\n');
  b.read=async file=>{
    const text=await originalRead(file);
    if(!uploadRace&&file===name){
      uploadRace=true;await a.write(name,shared+'- A racing append\n');await syncOverSsh(a,remote);
    }
    return text;
  };
  const retried=await syncOverSsh(b,remote);b.read=originalRead;
  assert.equal(retried.diagnostics[0].category,'ssh-rejected');
  assert.equal(retried.diagnostics[0].retry,true);
  assert.equal(await b.read(name),shared+'- A racing append\n- B retry append\n');
  assert.equal((await syncOverSsh(b,remote)).uploaded,0);await syncOverSsh(a,remote);
  await a.remove('collections/Books.txt');
  await fs.writeFile(path.join(root,'a/collections/Books.txt.deleted'),'- book\n');
  await syncOverSsh(a,remote);
  // The remote can advance after B clones a deletion but before B removes its
  // unchanged copy. A clone-local HEAD must not masquerade as revalidation.
  const readB=b.read; let raced=false;
  b.read=async name=>{
    const text=await readB(name);
    if(!raced&&name==='collections/Books.txt'){
      raced=true;
      await a.write(name,'- remote revived during B sync\n');
      await syncOverSsh(a,remote);
    }
    return text;
  };
  const downloadRetry=await syncOverSsh(b,remote);
  assert.equal(downloadRetry.diagnostics[0].stage,'verify-head');
  assert.equal(await readB('collections/Books.txt'),'- remote revived during B sync\n');
  b.read=readB;await syncOverSsh(b,remote);
  assert.equal(await b.read('collections/Books.txt'),'- remote revived during B sync\n');
  await a.remove('collections/Books.txt');
  await fs.writeFile(path.join(root,'a/collections/Books.txt.deleted'),'- remote revived during B sync\n');
  await syncOverSsh(a,remote);await syncOverSsh(b,remote);assert.equal(await b.read('collections/Books.txt'),null);
  // Offline collection lifecycle must also be a true no-op through real Git.
  for (const published of [false, true]) {
    const names=['collections/Offline.txt','collections/Offline1.txt','collections/Offline2.txt'];
    await a.write(names[0],'- synthetic\n');
    if(published)await syncOverSsh(a,remote);
    for(let i=1;i<names.length;i++){
      const text=await a.read(names[i-1]);await a.write(names[i],text);
      await fs.writeFile(path.join(root,'a',names[i-1]+'.renamed'),names[i]);
      await fs.writeFile(path.join(root,'a',names[i-1]+'.deleted'),text);await a.remove(names[i-1]);
    }
    await fs.writeFile(path.join(root,'a',names.at(-1)+'.deleted'),await a.read(names.at(-1)));await a.remove(names.at(-1));
    const beforeHead=git('--git-dir',process.env.BUJOLITE_TEST_REMOTE,'rev-parse','HEAD');
    const restarted=await createJournalStore(path.join(root,'a'),'.github-ssh-sync-state.json');
    const result=await syncOverSsh(restarted,remote);assert.deepEqual(result.conflicts,[]);assert.equal(result.uploaded,published?1:0);
    if(!published)assert.equal(git('--git-dir',process.env.BUJOLITE_TEST_REMOTE,'rev-parse','HEAD'),beforeHead);
    for(const n of names){assert.equal(await restarted.deletion(n),null);assert.equal(await restarted.renameTarget(n),null);}
  }
  await a.write(name,'. offline edit\n');const state=await a.readState();
  await fs.writeFile(path.join(process.env.BUJOLITE_TEST_REMOTE,'hooks/pre-receive'),'#!/bin/sh\necho synthetic-rejection >&2\nexit 1\n',{mode:0o700});
  await assert.rejects(syncOverSsh(a,remote),/push rejected at update-ref/);
  assert.deepEqual(await a.readState(),state);assert.equal(await a.read(name),'. offline edit\n');
  await fs.rm(path.join(process.env.BUJOLITE_TEST_REMOTE,'hooks/pre-receive'));
  assert.equal((await syncOverSsh(a,remote)).uploaded,1);
  await fs.writeFile(path.join(bin,'ssh'),'#!/bin/sh\necho "Permission denied (publickey)." >&2\nexit 255\n',{mode:0o700});
  const after=await a.readState();await assert.rejects(syncOverSsh(a,remote),/Permission denied/);assert.deepEqual(await a.readState(),after);
  await assert.rejects(syncOverSsh(a,'file:///not-allowed'),/Use git@github/);
});

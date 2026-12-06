const {test,beforeEach} = require('node:test');
const realTimeout=setTimeout;
beforeEach(t=>t.mock.method(global,'setTimeout',(fn,ms,...args)=>realTimeout(fn,Math.min(ms,1),...args)));
const assert = require('node:assert/strict');
const {repository} = require('./fixtures/github-api.cjs');
const {syncJournal,retryDelay} = require('../src/github-sync');
const name='collections/Books.txt', base='- base\n', secret='PRIVATE-NOTE-TOKEN-DO-NOT-LOG';
function fixture(remote=repository({[name]:base})) {
  const files=new Map([[name,base]]); let state=null;
  const store={list:async()=>[...files.keys()],read:async n=>files.get(n)??null,
    write:async(n,t)=>files.set(n,t),remove:async n=>files.delete(n),
    readState:async()=>state,writeState:async s=>{state=s;}};
  let fetcher=remote.fetcher;
  return {remote,files,store,state:()=>state,setFetch:f=>{fetcher=f;},
    run:resolution=>syncJournal(store,'test/disposable',secret,(...a)=>fetcher(...a),resolution)};
}
for(const status of [409,422]) test('concurrent HTTP '+status+' re-plans append merge exactly once',async()=>{
  const f=fixture();await f.run();f.files.set(name,base+'- local\n');let raced=false;
  f.remote.hook=(phase,c)=>{if(!raced&&phase==='before'&&c.method==='PATCH') {raced=true;f.remote.edit(name,base+'- remote\n');}};
  f.setFetch(async(...args)=>{const response=await f.remote.fetcher(...args);return response.ok?response:{...response,status,headers:{get:()=> 'ABCD:0123'},json:async()=>({message:secret,errors:[{value:secret}]})};});
  const result=await f.run();assert.deepEqual(result.conflicts,[]);
  assert.equal(result.diagnostics[0].stage,'update-ref');assert.equal(result.diagnostics[0].status,status);assert.equal(result.diagnostics[0].headChanged,true);assert.equal(result.diagnostics[0].retry,true);assert.ok(result.diagnostics[0].delayMs>=250);
  assert.equal(f.files.get(name),base+'- remote\n- local\n');assert.equal(f.remote.files.get(name),f.files.get(name));
  assert.equal((await f.run()).uploaded,0);assert.equal((await f.run()).downloaded,0);
});
for(const status of [409,422,403]) for(const stage of ['read-head','create-tree','create-commit','update-ref'])
  test('HTTP '+status+' '+stage+' without concurrent HEAD is not retried and is redacted',async t=>{
    const log=t.mock.method(console,'warn',()=>{}), f=fixture();await f.run();f.files.set(name,base+secret+'\n');const previous=structuredClone(f.state());let failures=0;
    const route={'read-head':'/git/ref/heads/main','create-tree':'/git/trees','create-commit':'/git/commits','update-ref':'/git/refs/heads/main'}[stage];
    f.setFetch(async(url,options)=>url.endsWith(route)?(failures++,{ok:false,status,headers:{get:()=>secret},json:async()=>({message:secret})}):f.remote.fetcher(url,options));
    await assert.rejects(f.run(),error=>{assert.match(error.message,new RegExp('HTTP '+status+' at '+stage));assert.equal(JSON.stringify(error).includes(secret),false);assert.equal(error.message.includes(secret),false);return true;});
    assert.equal(failures,1);assert.deepEqual(f.state(),previous);assert.equal(f.remote.files.get(name),base);
    assert.equal(JSON.stringify(log.mock.calls).includes(secret),false);
  });
test('continual HEAD races stop after five attempts without losing local or remote entries',async()=>{
  const f=fixture();await f.run();f.files.set(name,base+'- local\n');const previous=structuredClone(f.state());let races=0;
  f.remote.hook=(phase,c)=>{if(phase==='before'&&c.method==='PATCH')f.remote.edit('collections/Other.txt','- remote '+ ++races+'\n');};
  await assert.rejects(f.run(),e=>{assert.match(e.message,/5 attempts/);assert.equal(e.diagnostics.length,5);assert.equal(e.diagnostics[4].retry,false);return true;});
  assert.equal(races,5);assert.equal(f.files.get(name),base+'- local\n');assert.equal(f.remote.files.get(name),base);assert.deepEqual(f.state(),previous);
  f.remote.hook=null;await f.run();assert.equal(f.remote.files.get(name),base+'- local\n');
});
for(const when of ['head-check','backoff']) test('local mutation during '+when+' aborts retry',async()=>{
  const f=fixture();await f.run();f.files.set(name,base+'- local\n');let raced=false,patches=0;
  f.remote.hook=(phase,c)=>{if(phase==='before'&&c.method==='PATCH'){patches++;if(!raced){raced=true;f.remote.edit('collections/Other.txt','- remote\n');if(when==='backoff')setTimeout(()=>f.files.set(name,'- changed locally\n'),20);}}
    else if(raced&&when==='head-check'&&phase==='before'&&c.route==='/git/ref/heads/main')f.files.set(name,'- changed locally\n');};
  await assert.rejects(f.run(),/Local file changed/);assert.equal(patches,1);assert.equal(f.files.get(name),'- changed locally\n');assert.equal(f.remote.files.get(name),base);
});
test('stale explicit conflict resolution is never automatically replayed',async()=>{
  const f=fixture();await f.run();f.files.set(name,'- local edit\n');f.remote.edit(name,'- remote edit\n');
  const conflict=(await f.run()).details[0];let patches=0;
  f.remote.hook=(phase,c)=>{if(phase==='before'&&c.method==='PATCH'){patches++;f.remote.edit(name,'- newer remote edit\n');}};
  await assert.rejects(f.run({...conflict,text:'- resolved\n'}),/HTTP 422/);assert.equal(patches,1);
  assert.equal(f.remote.files.get(name),'- newer remote edit\n');assert.equal(f.files.get(name),'- local edit\n');
});
test('successful upload followed by remote movement retries automatically without duplicating the upload',async()=>{
  const f=fixture();await f.run();f.files.set(name,base+'- local\n');f.remote.edit(name,base+'- remote\n');let raced=false;
  f.remote.hook=(phase,c)=>{if(!raced&&phase==='after'&&c.method==='PATCH'){raced=true;f.remote.edit('collections/Other.txt','- later remote\n');}};
  const result=await f.run();assert.equal(result.diagnostics[0].stage,'verify-head');assert.equal(result.uploaded,1);
  f.remote.hook=null;assert.equal(f.files.get(name),base+'- remote\n- local\n');assert.equal((await f.run()).uploaded,0);
});

test('exponential equal jitter grows and is capped',()=>{
  for(const [attempt,min,max] of [[1,250,500],[2,500,1000],[3,1000,2000],[4,2000,4000],[9,2000,4000]]){
    assert.equal(retryDelay(attempt,()=>0),min);assert.ok(retryDelay(attempt,()=>0.999999)<max);
    assert.equal(retryDelay(attempt,()=>0.5),min+(max-min)/2);
  }
});
test('two rejected pushes then two post-upload HEAD changes re-read and merge on all five attempts',async()=>{
  const f=fixture();await f.run();f.files.set(name,base+'- local\n');let attempt=0,refs=0,peers=0;
  f.remote.hook=(phase,c)=>{
    if(phase!=='before')return;
    if(c.route===''){attempt++;refs=0;}
    if(c.method==='PATCH'&&attempt<=2 || c.route==='/git/ref/heads/main'&&++refs===2&&attempt>=3&&attempt<=4){
      f.remote.edit(name,f.remote.files.get(name)+'- peer '+ ++peers+'\n');
    }
  };
  const start=f.remote.calls.length,result=await f.run();assert.equal(attempt,5);assert.equal(result.uploaded,1);
  assert.deepEqual(result.diagnostics.map(d=>d.stage),['update-ref','update-ref','verify-head','verify-head']);
  const text=f.remote.files.get(name);assert.equal(text,f.files.get(name));
  for(const line of ['- local',...Array.from({length:4},(_,i)=>'- peer '+(i+1))])assert.equal(text.split('\n').filter(x=>x===line).length,1);
  const calls=f.remote.calls.slice(start);assert.equal(calls.filter(c=>c.route.startsWith('/git/commits/')).length,5);
  assert.equal(calls.filter(c=>c.route.startsWith('/git/trees/')).length,5);
  assert.equal((await f.run()).uploaded,0);
});
test('five verify-head races after an accepted upload preserve bytes; new sync does not append again',async()=>{
  const f=fixture();await f.run();f.files.set(name,base+'- local\n');f.remote.edit(name,base+'- initial peer\n');const before=structuredClone(f.state());let refs=0,peer=0;
  f.remote.hook=(phase,c)=>{if(phase!=='before')return;if(c.route==='')refs=0;if(c.route==='/git/ref/heads/main'&&++refs===2)f.remote.edit(name,f.remote.files.get(name)+'- later peer '+ ++peer+'\n');};
  const start=f.remote.calls.length;await assert.rejects(f.run(),/5 attempts/);assert.equal(peer,5);
  assert.equal(f.files.get(name),base+'- local\n');assert.deepEqual(f.state(),before);
  f.remote.hook=null;await f.run();assert.equal(f.files.get(name),f.remote.files.get(name));
  assert.equal(f.files.get(name).split('\n').filter(l=>l==='- local').length,1);
  assert.equal(f.remote.calls.slice(start).filter(c=>c.method==='PATCH').length,1);
});
test('lost upload response followed by peer additions is idempotent on a new sync',async()=>{
  const f=fixture();await f.run();f.files.set(name,base+'- local\n');f.remote.edit(name,base+'- peer before\n');let raced=false;
  f.remote.hook=(phase,c)=>{if(!raced&&phase==='after'&&c.method==='PATCH'){raced=true;f.remote.edit(name,f.remote.files.get(name)+'- peer after\n');throw Error('synthetic response loss');}};
  await assert.rejects(f.run(),/response loss/);f.remote.hook=null;await f.run();
  assert.equal(f.files.get(name),base+'- peer before\n- local\n- peer after\n');assert.equal((await f.run()).uploaded,0);
});
test('remote deletion after confirmed upload remains a conflict instead of resurrecting the file',async()=>{
  const f=fixture();await f.run();f.files.set(name,base+'- local\n');f.remote.edit(name,base+'- peer\n');let raced=false;
  f.remote.hook=(phase,c)=>{if(!raced&&phase==='after'&&c.method==='PATCH'){raced=true;f.remote.edit(name,null);}};
  const result=await f.run();assert.deepEqual(result.conflicts,[name]);assert.equal(f.remote.files.has(name),false);
  assert.equal(f.files.get(name),base+'- local\n');assert.equal(result.details[0].local,f.files.get(name));
});
test('local changes during post-upload retry are preserved and abort the projected merge',async()=>{
  const f=fixture();await f.run();f.files.set(name,base+'- local\n');f.remote.edit(name,base+'- peer\n');const old=structuredClone(f.state());let raced=false;
  f.remote.hook=(phase,c)=>{if(!raced&&phase==='after'&&c.method==='PATCH'){raced=true;f.remote.edit('collections/Other.txt','- peer moved HEAD\n');setTimeout(()=>f.files.set(name,'- newer local edit\n'),20);}};
  await assert.rejects(f.run(),/Local file changed/);assert.equal(f.files.get(name),'- newer local edit\n');assert.deepEqual(f.state(),old);
  assert.equal(f.remote.files.get(name),base+'- peer\n- local\n');
  f.remote.hook=null;assert.deepEqual((await f.run()).conflicts,[name]);assert.equal(f.files.get(name),'- newer local edit\n');
});
test('append deduplication requires a complete block at a line boundary',async()=>{
  const f=fixture();await f.run();f.files.set(name,base+'- local\n');f.remote.edit(name,base+'prefix - local\n');
  await f.run();assert.equal(f.files.get(name),base+'prefix - local\n- local\n');
});

test('mutable repository and HEAD reads bypass a stale client cache on every retry',async()=>{
  const f=fixture();await f.run();f.files.set(name,base+'- local\n');let stale,changed=false,headReads=0;
  f.remote.hook=(phase,c)=>{if(!changed&&phase==='before'&&c.method==='PATCH'){changed=true;f.remote.edit(name,base+'- peer\n');}};
  f.setFetch(async(url,options)=>{
    const response=await f.remote.fetcher(url,options);
    if(url.endsWith('/test/disposable')||url.endsWith('/git/ref/heads/main')){
      assert.equal(options.headers['Cache-Control'],'no-cache, no-store, max-age=0');assert.equal(options.headers.Pragma,'no-cache');
    }
    if(url.endsWith('/git/ref/heads/main')){
      headReads++;const data=await response.json();stale??=data;
      return {ok:true,json:async()=>options.headers['Cache-Control']?data:stale};
    }
    return response;
  });
  await f.run();assert.ok(headReads>=3);assert.equal(f.files.get(name),base+'- peer\n- local\n');
});

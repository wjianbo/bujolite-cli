const {test} = require('node:test');
const assert = require('node:assert/strict');
const {repository} = require('./fixtures/github-api.cjs');
const {syncJournal} = require('../src/github-sync');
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
  assert.deepEqual(result.diagnostics,[{stage:'update-ref',status,category:status===409?'conflict':'validation',requestId:'ABCD:0123',headChanged:true,attempt:1,retry:true}]);
  assert.equal(f.files.get(name),base+'- remote\n- local\n');assert.equal(f.remote.files.get(name),f.files.get(name));
  assert.equal((await f.run()).uploaded,0);assert.equal((await f.run()).downloaded,0);
});
for(const status of [409,422,403]) for(const stage of ['read-head','create-tree','create-commit','update-ref'])
  test('HTTP '+status+' '+stage+' without concurrent HEAD is not retried and is redacted',async t=>{
    const log=t.mock.method(console,'warn',()=>{}), f=fixture();await f.run();f.files.set(name,base+secret+'\n');const previous=structuredClone(f.state());let failures=0;
    const route={'read-head':'/git/ref/heads/main','create-tree':'/git/trees','create-commit':'/git/commits','update-ref':'/git/refs/heads/main'}[stage];
    f.setFetch(async(url,options)=>url.endsWith(route)?(failures++,{ok:false,status,headers:{get:()=>secret},json:async()=>({message:secret})}):f.remote.fetcher(url,options));
    await assert.rejects(f.run(),error=>{assert.match(error.message,new RegExp('HTTP '+status+' at '+stage));assert.equal(JSON.stringify(error).includes(secret),false);return true;});
    assert.equal(failures,1);assert.deepEqual(f.state(),previous);assert.equal(f.remote.files.get(name),base);
    assert.equal(JSON.stringify(log.mock.calls).includes(secret),false);
  });
test('continual HEAD races stop after three attempts without losing local or remote entries',async()=>{
  const f=fixture();await f.run();f.files.set(name,base+'- local\n');const previous=structuredClone(f.state());let races=0;
  f.remote.hook=(phase,c)=>{if(phase==='before'&&c.method==='PATCH')f.remote.edit('collections/Other.txt','- remote '+ ++races+'\n');};
  await assert.rejects(f.run(),e=>{assert.match(e.message,/3 attempts/);assert.equal(e.diagnostics.length,3);assert.equal(e.diagnostics[2].retry,false);return true;});
  assert.equal(races,3);assert.equal(f.files.get(name),base+'- local\n');assert.equal(f.remote.files.get(name),base);assert.deepEqual(f.state(),previous);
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
test('successful upload followed by remote movement stops before downloads; manual retry is idempotent',async()=>{
  const f=fixture();await f.run();f.files.set(name,base+'- local\n');f.remote.edit(name,base+'- remote\n');let raced=false;
  f.remote.hook=(phase,c)=>{if(!raced&&phase==='after'&&c.method==='PATCH'){raced=true;f.remote.edit('collections/Other.txt','- later remote\n');}};
  await assert.rejects(f.run(),/Remote changed/);assert.equal(f.files.get(name),base+'- local\n');
  f.remote.hook=null;await f.run();assert.equal(f.files.get(name),base+'- remote\n- local\n');assert.equal((await f.run()).uploaded,0);
});

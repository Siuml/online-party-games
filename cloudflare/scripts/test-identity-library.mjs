import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';

const url='http://127.0.0.1:8797/api/identity/library';
const key=()=>randomBytes(32).toString('hex');
const a=key(), b=key();
async function call(token,action,data,status=200){
  const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    body:JSON.stringify({action,...data}),signal:AbortSignal.timeout(10000)});
  const x=await res.json();
  assert.equal(res.status,status,JSON.stringify(x).slice(0,160));
  assert(!('owner' in x));
  return x;
}
const words=Array.from({length:500},(_,i)=>'词条'+i);
const draft={requestId:randomUUID(),title:'验证'+randomUUID().slice(0,8),author:'甲',words:['苹果'],published:false};
const saved=await call(a,'save',draft);
const {id,revision}=saved;
assert.equal((await call(a,'save',draft)).id,id);
await call(b,'read',{id},404);
await call('', 'read',{id},404);
const full={...draft,id,revision,words,published:true};
await call('', 'save',full,401);
await call(b,'save',full,409);
await call(b,'delete',{id,revision},409);
for(const bad of [words.slice(0,7),[...words,'超限'],[...words.slice(0,8),'词条1'],[...words.slice(0,8),'长'.repeat(17)]]){
  await call(a,'save',{...full,words:bad},400);
}
const pub=await call(a,'save',full);
await call(a,'save',full,409);
const list=await call('','list',{q:draft.title,page:0});
assert.equal(list.items.length,1);
assert(!('words' in list.items[0]||'owner' in list.items[0]));
assert.deepEqual((await call('','read',{id})).words,words);
const hidden=await call(a,'save',{...full,revision:pub.revision,published:false});
await call(b,'read',{id},404);
assert.equal((await call(a,'read',{id})).mine,1);
await call(a,'delete',{id,revision:hidden.revision});
await call(a,'read',{id},404);
console.log('library: permissions, drafts, duplicate submits, bounds, revisions, discovery, withdrawal, deletion PASS');

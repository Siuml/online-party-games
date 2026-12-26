import assert from 'node:assert/strict';

const base=process.argv[2]||'http://127.0.0.1:8795';
async function request(action, player={}, args={}){
  const {code,token,rev}=player;
  const res=await fetch(base+'/api/identity',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({code,token,rev,action,...args}),signal:AbortSignal.timeout(18000)});
  assert.equal(res.status,200);
  return res.json();
}
function ok(s){
  assert(!s.error,s.error);
  return s;
}
async function test(n){
  const host=ok(await request('create',{}, {name:'P0'}));
  const users=[host];
  let current=host;
  const act=async(i,action,args)=>{
    current=ok(await request(action,{...users[i],rev:current.rev},args));
    return current;
  };
  const deny=async(i,action,args)=>{
    const r=await request(action,{...users[i],rev:current.rev},args);
    assert(r.error,action+' should be rejected');
  };
  const batch=async fn=>Promise.all(users.map(fn));
  try{
    await deny(0,'start');
    await deny(0,'join',{name:'P0'});
    const joined=await Promise.all(Array.from({length:n-1},(_,i)=>request('join',{code:host.code},{name:'P'+(i+1)})));
    users.push(...joined.filter(s=>!s.error));
    joined.forEach(ok);
    current=ok(await request('sync',host));
    assert.equal(current.players.length,n);
    if(n===8)await deny(0,'join',{name:'P8'});
    await deny(1,'start');
    await act(0,'start');
    await deny(0,'start');
    await deny(0,'join',{name:'late'});
    const views=await batch(u=>request('sync',u));
    const cards=users.map((u,i)=>views[(i+1)%n].players.find(x=>x.id===u.id).card);
    assert.equal(new Set(cards).size,n);
    for(const v of views){
      assert.equal(v.phase,'play');
      assert.equal(v.players.length,n);
      for(const p of v.players){
        assert(!('token' in p));
        if(p.id===v.id)assert(!('card' in p));
        else{
          assert(Number.isInteger(p.card)&&p.card>=0&&p.card<24);
          assert.equal(p.card,cards[users.findIndex(u=>u.id===p.id)]);
        }
      }
    }
    await act(0,'guess',{card:(cards[0]+1)%24});
    await deny(0,'guess',{card:cards[0]});
    await act(0,'ask',{q:'会飞吗？'});
    const oldQuestion=current.rev;
    await deny(0,'answer',{id:host.id,a:'是'});
    await deny(0,'ask',{q:'有尾巴吗？'});
    await act(1,'answer',{id:host.id,a:'不确定'});
    await deny(0,'guess',{card:cards[0]});
    const questions=await batch((u,i)=>request('ask',{...u,rev:current.rev},{q:'问题'+i}));
    questions.forEach(ok);
    current=ok(await request('sync',host));
    assert(current.players.every(x=>x.question));
    await deny(1,'guess',{card:cards[1]});
    assert((await request('answer',{...users[1],rev:oldQuestion},{id:host.id,a:'是'})).error);
    const answered=await batch((u,i)=>request('answer',{...u,rev:current.rev},{id:users[(i+1)%n].id,a:i%2?'否':'是'}));
    answered.forEach(ok);
    current=ok(await request('sync',host));
    assert(current.players.every(x=>!x.lock&&!x.question));
    const guesses=await batch((u,i)=>request('guess',{...u,rev:current.rev},{card:cards[i]}));
    guesses.forEach(ok);
    current=ok(await request('sync',host));
    assert.equal(current.phase,'over');
    assert.deepEqual(current.players.map(x=>x.rank).sort(),Array.from({length:n},(_,i)=>i+1));
    for(const p of current.players)assert.equal(p.score,n+1-p.rank);
    const before=current.players[0].score;
    const deck=Array.from({length:8},(_,i)=>({name:'牌'+i,img:''}));
    await deny(1,'deck',{deck});
    await deny(0,'deck',{deck:deck.slice(1)});
    await deny(0,'deck',{deck:[...deck,deck[0]]});
    await act(0,'deck',{deck});
    assert.deepEqual((await request('sync',users[1])).deck,deck);
    await act(0,'start');
    await deny(0,'deck',{deck:null});
    assert.equal(current.round,2);
    assert((await request('guess',{...host,rev:views[0].rev},{card:cards[0]})).error);
    assert.equal(current.log.length,0);
    await deny(1,'guess',{card:8});
    const answer=ok(await request('sync',users[1])).players[0].card;
    assert(answer>=0&&answer<8);
    await act(0,'guess',{card:answer});
    assert.equal(current.phase,'play');
    assert.equal(current.players[0].score,before+n);
    await deny(0,'guess',{card:answer});
    await deny(0,'ask',{q:'test'});
    await act(1,'ask',{q:'test'});
    await act(0,'answer',{id:users[1].id,a:'是'});
    await deny(1,'end');
    await act(0,'end');
    assert.equal(current.phase,'over');
    assert.equal(current.players[1].points,0);
    await act(0,'deck',{deck:null});
    await act(0,'start');
    assert.equal(current.deck,undefined);
    assert.equal(current.players[0].score,before+n);
    await act(0,'leave');
    users.shift();
    assert.equal(current.phase,n===2?'lobby':'play');
    assert.equal(current.players.length,n-1);
    console.log(n+' players PASS');
  }finally{
    const out=await batch(u=>request('leave',u));
    out.forEach(ok);
  }
}
for(let n=2;n<=8;n++)await test(n);

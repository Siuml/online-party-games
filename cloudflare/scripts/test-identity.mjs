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
    assert.equal(current.limit,3);
    assert.deepEqual([...current.order].sort(),users.map(u=>u.id).sort());
    const index=id=>users.findIndex(u=>u.id===id);
    const turn=()=>index(current.turn);
    const first=turn(), second=index(current.order[1]);
    const wrong=i=>(cards[i]+1)%24;
    await deny(second,'guess',{card:cards[second]});
    await deny(first,'guess',{card:24});
    await deny(0,'limit',{limit:0});
    await act(first,'ask',{q:'会飞吗？'});
    await deny(first,'guess',{card:cards[first]});
    await deny(first,'answer',{id:users[first].id,a:'是'});
    const sameAnswer=()=>request('answer',{...users[second],rev:current.rev},{id:users[first].id,a:'不确定'});
    const replies=await Promise.all([sameAnswer(),sameAnswer()]);
    assert.equal(replies.filter(r=>!r.error).length,1);
    current=ok(await request('sync',host));
    assert.equal(current.log[0].asker,users[first].id);
    assert.equal(current.log[0].responder,users[second].id);
    assert.equal(turn(),second);
    const stale=current.rev;
    for(let i=1;i<n;i++){
      const actor=turn();
      await act(actor,'guess',{card:wrong(actor)});
      assert.deepEqual(current.players.find(x=>x.id===users[actor].id).wrong,[wrong(actor)]);
      assert(current.players.filter(x=>x.id!==current.id).every(x=>!x.wrong));
    }
    assert.equal(turn(),first);
    assert.equal(current.cycle,2);
    await act(first,'guess',{card:cards[first]});
    assert((await request('guess',{...users[second],rev:stale},{card:cards[second]})).error);
    const rejoin=ok(await request('sync',users[second]));
    assert.equal(rejoin.turn,current.turn);
    assert.equal(rejoin.deadline,current.deadline);
    for(let i=1;i<n;i++){
      const actor=turn();
      await act(actor,'guess',{card:cards[actor]});
    }
    assert.equal(current.phase,'over');
    assert.deepEqual(current.players.map(x=>x.rank).sort(),Array.from({length:n},(_,i)=>i+1));
    for(const p of current.players)assert.equal(p.score,n+1-p.rank);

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
    await deny(turn(),'guess',{card:8});
    const winner=turn();
    const answer=ok(await request('sync',users[(winner+1)%n])).players.find(x=>x.id===users[winner].id).card;
    await act(winner,'guess',{card:answer});
    assert.equal(current.phase,'play');
    const asker=turn();
    await act(asker,'ask',{q:'test'});
    await act(winner,'answer',{id:users[asker].id,a:'是'});
    await deny(1,'end');
    await act(0,'end');
    assert.equal(current.phase,'over');
    assert.equal(current.players.find(p=>p.id===users[asker].id).points,0);
    if(n===2){
      await act(0,'start');
      assert.equal(current.limit,3);
      const loser=turn(),helper=1-loser;
      const seat=id=>current.players.find(x=>x.id===users[id].id);
      const hidden=ok(await request('sync',users[helper])).players.find(x=>x.id===users[loser].id).card;
      for(let i=0;i<3;i++){
        await act(loser,'guess',{card:(hidden+i+1)%8});
        assert.equal(seat(loser).out,i===2);
        await act(helper,'ask',{q:'有耳朵吗？'});
        await act(loser,'answer',{id:users[helper].id,a:'是'});
      }
      assert.equal(turn(),helper);
      await deny(loser,'guess',{card:hidden});
      const actual=seat(helper).card;
      await act(helper,'guess',{card:actual});
      assert.equal(current.phase,'over');
      assert.equal(seat(loser).points,0);
      assert.equal(seat(helper).points,2);
    }
    const carry=current.players[0].score;
    await act(0,'deck',{deck:null});
    await deny(1,'limit',{limit:5});
    await deny(0,'limit',{limit:4});
    for(const limit of [5,0,2]){
      await act(0,'limit',{limit});
      assert.equal(current.limit,limit);
      if(n!==2&&limit!==2)continue;
      await act(0,'start');
      const [a,b]=await batch(u=>request('sync',u));
      const attempts=limit||6;
      for(let j=0;j<attempts*n;j++){
        const i=turn();
        const actual=(i===0?b:a).players.find(x=>x.id===users[i].id).card;
        await act(i,'guess',{card:(actual+1)%24});
      }
      if(limit){
        assert.equal(current.phase,'over');
        assert(current.players.every(x=>x.out&&x.points===0));
      }else{
        assert.equal(current.phase,'play');
        assert(current.players.every(x=>!x.out&&x.misses===6));
        break;
      }
    }
    if(n!==2)await act(0,'start');
    assert.equal(current.deck,undefined);
    assert.equal(current.players[0].score,carry);
    const leaving=turn();
    const next=current.order[(current.order.indexOf(current.turn)+1)%n];
    await act(leaving,'leave');
    users.splice(leaving,1);
    if(n>2)assert.equal(current.turn,next);
    assert.equal(current.phase,n===2?'lobby':'play');
    assert.equal(current.players.length,n-1);
    console.log(n+' players PASS');
  }finally{
    const out=await batch(u=>request('leave',u));
    out.forEach(ok);
  }
}
const {expireTurns}=await import('../src/routes/identity.js');
const timed={phase:'play',turn:'a',cycle:1,order:['a','b','c'],deadline:1000,log:[],
  players:[{id:'a',name:'甲',question:'会飞吗？'},{id:'b',out:true},{id:'c',name:'丙'}]};
assert(!expireTurns(timed,999));
assert(expireTurns(timed,1000));
assert.equal(timed.log[0].a,'回答超时');
assert.equal(timed.turn,'c');
assert.equal(timed.deadline,46000);
assert(expireTurns(timed,46000));
assert.equal(timed.cycle,2);
assert.equal(timed.turn,'a');
assert(!expireTurns(timed,46000));
console.log('timeouts PASS');
for(let n=2;n<=8;n++)await test(n);

import assert from 'node:assert/strict';
import { ITO_ALL_THEMES } from '../src/lib/ito-rules.js';
import { materials, scoreSolo } from '../src/lib/ito-solo.js';
for (const t of ITO_ALL_THEMES.filter(t=>t.pack!=='anime')) {
  const rows=materials(t.pack,t.id);
  assert(new Set(rows.map(x=>x.name)).size>=24,t.id);
  assert.equal(new Set(rows.map(x=>x.id)).size,rows.length);
}
const cards=[3,1,2].map(id=>({id,player_name:String(id),card_number:100-id*10}));
const result=scoreSolo(cards,{base:[2,3,1],entries:{1:{ids:[1,2,3]},2:{ids:[3,2,1]}}});
assert.deepEqual(result.results.map(r=>r.points),[0,3,1]);
const bets=cards.map(c=>({...c,guess_target:c.id===1?'perfect':'pos:2'}));
const orders={base:[1,2,3],entries:{2:{ids:[2,1,3]}}};
assert.deepEqual(scoreSolo(bets,orders,true).results.map(r=>r.guess.bonus),[0,2,2]);
assert.ok(scoreSolo(bets,orders,false).results.every(r=>!r.guess));
console.log('materials and exact positions OK');

// Optional integration test: dedicated local Wrangler only.
if (process.argv[2]==='--local') {
  const base='http://127.0.0.1:8798/api/ito/rooms';
  const request=async(path,body,status=200)=>{
    const res=await fetch(base+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    const j=await res.json();
    assert.equal(res.status,status,path+': '+j.message);
    return j;
  };
  for (const mode of ['coop','pair','solo','solo']) {
    const {room:{code}}=await request('',{hostName:'A',mode,themePack:'party',actionDuration:15});
    const act=(op,args={},status)=>request('/'+code+'/'+op,{name:'A',...args},status);
    const read=name=>request('/'+code+'/state?name='+name);
    for(const name of ['B','C'])await act('join',{name});
    const start=await act('start');
    assert.equal(start.room.use_guess_bonus,mode!=='pair');
    const bank=materials('party',start.room.theme.id);
    const submit=(i,animeCharId,extra={},status)=>act('submit',{name:start.cards[i].player_name,cardId:start.cards[i].id,animeCharId,...extra},status);
    await submit(0,1,{},400);
    await submit(0,bank[0].id,{clueText:'text'},400);
    await Promise.all(start.cards.map((_,i)=>submit(i,bank[i].id)));
    const {room}=await read('A');
    assert.equal(room.phase,mode==='pair'?'pairing':'ordering');
    if(mode==='coop') await act('guess',{target:'perfect'});
    if(mode==='pair') await act('guess',{target:'perfect'},400);
    if(mode!=='solo'){await act('advance');assert.equal((await read('B')).room.last_summary.mode,mode);continue}
    const baseIds=room.order_ids, reversed=[...baseIds].reverse();
    const sort=(name,orderIds,lock=false,expectedOrder=baseIds,status)=>act('order',{name,orderIds,lock,expectedOrder},status);
    await act('guess',{target:'pos:1'},400);
    await act('guess',{target:'pos:2'});
    await act('guess',{name:'B',target:'pos:2'});
    assert.ok(!(await read('C')).cards.some(c=>c.guess_target));
    await sort('A',reversed);
    assert.deepEqual((await read('B')).room.order_ids,baseIds);
    assert.deepEqual((await read('A')).room.order_ids,reversed);
    await act('advance',{},409);
    await sort('A',reversed,true,reversed);
    await act('guess',{target:'perfect'},409);
    await sort('A',baseIds,false,reversed,409);
    if (!globalThis.testedLock) {
      await Promise.all(['B','C'].map(n=>sort(n,baseIds,true)));
      globalThis.testedLock=true;
    } else await new Promise(resolve=>setTimeout(resolve,15400));
    await Promise.all(['A','B','C'].map(read));
    const end=await read('A');
    assert.equal(end.room.phase,'reveal');
    assert.equal(end.history.length,1);
    for(const p of end.players){
      const order=p.name==='A'?reversed:baseIds;
      const correct=[...end.cards].sort((a,b)=>b.card_number-a.card_number);
      const numbers=order.map(id=>end.cards.find(c=>c.id===id).card_number);
      const bonus=p.name!=='C' && numbers[1]>numbers[0]?2:0;
      assert.equal(p.guess_bonus_score,bonus);
      assert.equal(p.score,bonus+order.filter((id,i)=>id===correct[i].id).length);
    }
    console.log('solo reveal OK',end.room.locked_count);
  }
}
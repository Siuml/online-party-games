import assert from 'node:assert/strict';
import { ITO_ALL_THEMES } from '../src/lib/ito-rules.js';
import { materials, scoreSolo } from '../src/lib/ito-solo.js';
for (const t of ITO_ALL_THEMES.filter(t=>t.pack!=='anime')) {
  const rows=materials(t.pack,t.id);
  assert(new Set(rows.map(x=>x.name)).size>=24,t.id);
  assert.equal(new Set(rows.map(x=>x.id)).size,rows.length);
}
const cards=[3,1,2].map(id=>({id,player_name:String(id),card_number:id*10}));
const result=scoreSolo(cards,{base:[2,3,1],entries:{1:{ids:[1,2,3]},2:{ids:[3,2,1]}}});
assert.deepEqual(result.results.map(r=>r.points),[0,3,1]);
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
    const bank=materials('party',start.room.theme.id);
    const submit=(i,animeCharId,extra={},status)=>act('submit',{name:start.cards[i].player_name,cardId:start.cards[i].id,animeCharId,...extra},status);
    await submit(0,1,{},400);
    await submit(0,bank[0].id,{clueText:'text'},400);
    await Promise.all(start.cards.map((_,i)=>submit(i,bank[i].id)));
    const {room}=await read('A');
    assert.equal(room.phase,mode==='pair'?'pairing':'ordering');
    if(mode!=='solo'){await act('advance');assert.equal((await read('B')).room.last_summary.mode,mode);continue}
    const baseIds=room.order_ids, reversed=[...baseIds].reverse();
    const sort=(name,orderIds,lock=false,expectedOrder=baseIds,status)=>act('order',{name,orderIds,lock,expectedOrder},status);
    await sort('A',reversed);
    assert.deepEqual((await read('B')).room.order_ids,baseIds);
    assert.deepEqual((await read('A')).room.order_ids,reversed);
    await act('advance',{},409);
    await sort('A',reversed,true,reversed);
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
      const correct=[...end.cards].sort((a,b)=>a.card_number-b.card_number);
      assert.equal(p.score,order.filter((id,i)=>id===correct[i].id).length);
    }
    console.log('solo reveal OK',end.room.locked_count);
  }
}
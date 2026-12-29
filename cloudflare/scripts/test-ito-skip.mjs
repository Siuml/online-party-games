import assert from "node:assert/strict";
import {normalizeRoleName} from "../src/lib/ito-rules.js";
for(const text of ["我选小明","我的数字是八","１００","一百","<b>","Jack!",""]) assert.equal(normalizeRoleName(text),"");
for(const text of ["李逍遥","夏洛克·福尔摩斯","Alex Smith","三毛"]) assert.equal(normalizeRoleName(text),text);

if(process.argv[2]==="--local"){
  const base="http://127.0.0.1:8798/api/ito/rooms";
  async function call(path,body,status=200){
    const r=await fetch(base+path,body?{method:"POST",body:JSON.stringify(body),headers:{"Content-Type":"application/json"}}:{});
    const data=await r.json();
    assert.equal(r.status,status,path+" "+data.message);
    return data;
  }
  for(const [i,themePack] of ["anime","game","campus","party","literature"].entries()){
    const mode=["coop","pair","solo"][i%3];
    const {room:{code}}=await call("",{mode,themePack,hostName:"A"});
    const act=(op,name,body={},status)=>call("/"+code+"/"+op,{name,...body},status);
    const read=name=>call("/"+code+"/state?name="+name);
    for(const name of "BCD") await act("join",name);
    const start=await act("start","A");
    const id=(s,name)=>s.cards.find(c=>c.player_name===name).id;
    const vote=(name,status)=>act("skip-vote",name,{cardId:id(start,name)},status);
    const submit=(s,name,roleName,status)=>act("submit",name,{cardId:id(s,name),roleName},status);
    await submit(start,"A","我是一个人",400);
    await submit(start,"A","李逍遥");
    await act("skip-vote","E",{cardId:id(start,"A")},403);
    await Promise.all([vote("A"),vote("A"),vote("B")]);
    const half=await read("A");
    assert.equal(half.room.skip_count,2);
    assert.equal(half.room.skip_voted,true);
    assert.equal(half.room.submitted_count,1);
    assert.equal(half.room.skip_required,3);
    await vote("C");
    await vote("D",409);
    await submit(start,"B","小明",409);
    const next=await read("B");
    assert.notEqual(next.room.theme.id,start.room.theme.id);
    assert.equal(next.room.theme_pack,themePack);
    assert.equal(next.room.round_num,1);
    assert.equal(next.room.skip_count,0);
    assert.equal(next.room.submitted_count,0);
    assert(next.cards.every(c=>!c.anime_char_name && c.id!==id(start,c.player_name)));
    const nums=await Promise.all([..."ABCD"].map(async name=>(await read(name)).cards.find(c=>c.player_name===name).card_number));
    assert.equal(new Set(nums).size,4);
    for(const name of "ABCD") await submit(next,name,"小明");
    assert.equal((await read("A")).room.phase,mode==="pair"?"pairing":"ordering");
    await vote("C",409);
    console.log(themePack,mode,"OK");
  }
}

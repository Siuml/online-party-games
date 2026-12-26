const random = n => Math.floor(crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296 * n);
const clean = (s,n) => typeof s==='string' ? s.trim().slice(0,n) : '';
function play(room, me, b, nextRev) {
  const {players:p}=room;
  const log = msg => room.log=[msg,...room.log].slice(0,40);
  if(b.action==='leave'){
    p.splice(p.indexOf(me),1);
    log(me.name+' 离开了');
    if(room.phase==='play' && p.every(x=>x.rank)) room.phase='over';
    else if(p.length<2) room.phase='lobby';
    return;
  }
  if(b.action==='deck' && me===p[0] && room.phase!=='play'){
    if(b.deck!==null){
      if(!Array.isArray(b.deck)||b.deck.length<8||b.deck.length>24) return '需要 8～24 张牌';
      const names=new Set(), items=[];
      for(const card of b.deck){
        const name=clean(card?.name,17), img=card?.img??'';
        if(!name||name.length>16||names.has(name.toLowerCase()))return '牌名不能为空、重复或超过 16 个字符';
        if(typeof img!=='string'||img.length>12000||(img&&!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(img)))return '图片格式或大小不合适';
        names.add(name.toLowerCase());
        items.push({name,img});
      }
      room.deck=items;
    }else delete room.deck;
    room.deckId=crypto.randomUUID();
    room.phase='lobby';
    return;
  }
  const size=room.deck?.length??24;
  if(b.action==='start' && me===p[0] && room.phase!=='play' && p.length>=2){
    const deck=Array.from({length:size},(_,i)=>i);
    room.phase='play';
    room.round++;
    delete room.winner;
    room.seats=p.length;
    room.finished=0;
    room.log=[];
    for(const x of p){
      x.rank=x.points=0;
      x.lastMove=nextRev;
      x.card=deck.splice(random(deck.length),1)[0];
      x.question='';
      x.lock=false;
    }
    return;
  }
  if(room.phase!=='play') return '请等待房主开局';
  if(b.action==='end' && me===p[0] && room.finished){
    room.phase='over';
    return;
  }
  if(me.rank && b.action!=='answer') return '你已经猜对，可以继续回答朋友的问题';
  if(b.action==='ask' && !me.question && clean(b.q,60)){
    me.lastMove=nextRev;
    me.question=clean(b.q,60);
    return;
  }
  if(b.action==='answer'){
    const x=p.find(x=>x.id===b.id);
    if(x && x!==me && x.question && b.rev>=(x.lastMove??nextRev-1) && ['是','否','不确定'].includes(b.a)){
      log(x.name+'：'+x.question+' · '+me.name+' 答：'+b.a);
      if(b.a!=='不确定') x.lock=false;
      x.question='';
      x.lastMove=nextRev;
      return;
    }
  }
  if(b.action==='guess' && !me.lock && !me.question && Number.isInteger(b.card) && b.card>=0 && b.card<size){
    if(b.card===me.card){
      room.seats??=p.length;
      room.finished??=0;
      me.rank=++room.finished;
      me.points=room.seats-me.rank+1;
      me.score+=me.points;
      me.lastMove=nextRev;
      log(me.name+' 第 '+me.rank+' 个猜对，+'+me.points+' 分');
      if(p.every(x=>x.rank)) room.phase='over';
    }else{
      me.lastMove=nextRev;
      me.lock=true;
      log(me.name+' 猜错了，需要再问一个问题');
    }
    return;
  }
  return '当前无法操作，请刷新后重试';
}

export function registerIdentity(app){
  app.post('/api/identity',async c=>{
    c.header('Cache-Control','no-store');
    const db=c.env.DB;
    const b=await c.req.json().catch(()=>null);
    const fail=error=>c.json({error});
    if(!b || typeof b.action!=='string') return fail('请求无效');
    const create=b.action==='create', join=b.action==='join';
    const code=create?String(100000+random(900000)):clean(b.code,7);
    if(!/^\d{6}$/.test(code)) return fail('请输入六位房间号');
    const now=Date.now();
    // Re-read on a concurrent write. Independent moves can coexist; actions
    // tied to an old question, round or guess must never be replayed.
    for(let attempt=0;attempt<10;attempt++){
      const row=create?null:await db.prepare('SELECT rev,state FROM identity_rooms WHERE code=? AND expires>?').bind(code,now).first();
      if(!create&&!row) return fail('房间不存在或已过期');
      const room=create?{players:[],phase:'lobby',round:0,log:[]}:JSON.parse(row.state);
      const p=room.players;
      let me=p.find(x=>x.token===b.token);
      if(create||join){
        const name=clean(b.name,10);
        if(!name || p.some(x=>x.name===name)) return fail('请换一个昵称');
        if(room.phase==='play'||p.length>=8) return fail('游戏已开始或房间已满');
        me={name,id:crypto.randomUUID(),token:crypto.randomUUID(),score:0};
        p.push(me);
      }else{
        if(!me) return fail('已离开房间');
        if(b.action!=='sync'){
          const minRev=['start','deck','end'].includes(b.action)?row.rev:
            ['leave','answer'].includes(b.action)?0:(me.lastMove??row.rev);
          if(!Number.isInteger(b.rev)||b.rev<minRev||b.rev>row.rev)
            return fail('房间有新动态，请再试一次');
          const error=play(room,me,b,row.rev+1);
          if(error) return fail(error);
        }
      }
      let rev=row?.rev??0;
      if(b.action!=='sync'){
        const state=JSON.stringify(room),expiry=p.length?now+21600000:0;
        const result=create?
          await db.prepare('INSERT OR IGNORE INTO identity_rooms VALUES(?,1,?,?)').bind(code,state,expiry).run():
          await db.prepare('UPDATE identity_rooms SET state=?,rev=rev+1,expires=? WHERE code=? AND rev=?').bind(state,expiry,code,rev).run();
        if(!result.meta.changes){
          if(create) return fail('房间号已占用，请重新创建');
          continue;
        }
        rev++;
        if(create) c.executionCtx.waitUntil(db.prepare('DELETE FROM identity_rooms WHERE expires<=?').bind(now).run());
      }
      // Cache card images on the client for the lifetime of this deck.
      if(room.deckId && b.deckId===room.deckId) delete room.deck;
      return c.json({...room,code,rev,id:me.id,token:me.token,players:p.map(({token,...x})=>{
        if(room.phase==='lobby'||(x.id===me.id && !x.rank && room.phase!=='over')) delete x.card;
        return x;
      })});
    }
    return fail("房间有新动态，请再试一次");
  });
}

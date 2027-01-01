import { validWords } from './identity-library.js';
function dealLibrary(room){
  const pool=room.library.words.slice();
  if(pool.length>24){
    for(let i=0;i<24;i++){
      const j=i+random(pool.length-i);
      [pool[i],pool[j]]=[pool[j],pool[i]];
    }
  }
  room.deck=pool.slice(0,24).map(name=>({name,img:''}));
  room.deckId=crypto.randomUUID();
}
function setLibrary(room,source){
  if(!source||typeof source.title!=='string'||!source.title.trim()||source.title.length>30||!validWords(source.words,8))return '题库需要 8～500 张不重复的牌';
  room.library={title:source.title.trim(),words:source.words};
  room.phase='lobby';
  dealLibrary(room);
}
const random = n => Math.floor(crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296 * n);
const clean = (s,n) => typeof s==='string' ? s.trim().slice(0,n) : '';
const ACTION_MS=45000, ANSWER_MS=20000;
const eligible=x=>!x.rank&&!x.out;
function log(room,item){
  room.log.unshift(item);
  if(room.log.length>160)room.log.length=160;
}
function finish(room,phase='over'){
  room.phase=phase;
  for(const x of room.players)x.question='';
  delete room.turn;
  delete room.deadline;
}
function begin(room,now){
  const ids=room.players.map(x=>x.id);
  room.order=[];
  while(ids.length)room.order.push(ids.splice(random(ids.length),1)[0]);
  room.turn=room.order[0];
  room.cycle=1;
  room.deadline=now+ACTION_MS;
  room.limit??=3;
  for(const x of room.players){
    x.question='';
    x.misses=0;
    x.wrong=[];
    x.out=false;
    delete x.lock;
  }
}
// Keep the starting order intact even when a seat leaves mid-turn.
function advance(room,now){
  const start=room.order.indexOf(room.turn);
  for(let step=1;step<=room.order.length;step++){
    const pos=(start+step)%room.order.length;
    const next=room.players.find(x=>x.id===room.order[pos]);
    if(next&&eligible(next)){
      if(pos<=start)room.cycle++;
      room.turn=next.id;
      room.deadline=now+ACTION_MS;
      return;
    }
  }
  finish(room);
}
function recordAnswer(room,x,by,answer){
  log(room,{cycle:room.cycle,asker:x.id,name:x.name,q:x.question,
    responder:by?.id,by:by?.name,a:answer});
  x.question='';
}
// Polls and moves share the same clock. Advance from the previous deadline,
// so a delayed poll never grants extra time or accepts an expired move.
export function expireTurns(room,now){
  if(room.phase!=='play')return false;
  if(!room.turn){
    begin(room,now);
    if(!room.players.some(eligible))finish(room);
    else if(!eligible(room.players.find(x=>x.id===room.turn)))advance(room,now);
    return true;
  }
  if(room.deadline>now)return false;
  while(room.phase==='play' && room.deadline<=now){
    const x=room.players.find(p=>p.id===room.turn);
    if(x.question)recordAnswer(room,x,null,'回答超时');
    else log(room,x.name+' 行动超时，跳过本回合');
    advance(room,room.deadline);
  }
  return true;
}
function play(room, me, b, now) {
  const {players:p}=room;
  if(b.action==='leave'){
    p.splice(p.indexOf(me),1);
    log(room,me.name+' 离开了');
    if(p.length<2)finish(room,'lobby');
    else if(room.phase==='play' && room.turn===me.id)advance(room,now);
    return;
  }
  if(b.action==='limit'){
    if(me!==p[0]||room.phase==='play')return '只能由房主在开局前设置';
    if(![0,2,3,5].includes(b.limit))return '猜错上限无效';
    room.limit=b.limit;
    return;
  }
  if(b.action==='deck' && me===p[0] && room.phase!=='play'){
    if(b.library)return setLibrary(room,b.library);
    delete room.library;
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
    if(room.library)dealLibrary(room);
    const deck=Array.from({length:size},(_,i)=>i);
    room.phase='play';
    room.round++;
    delete room.winner;
    room.seats=p.length;
    room.finished=0;
    room.log=[];
    for(const x of p){
      x.rank=x.points=0;
      x.card=deck.splice(random(deck.length),1)[0];
    }
    begin(room,now);
    return;
  }
  if(room.phase!=='play') return '请等待房主开局';
  if(b.action==='end' && me===p[0] && room.finished){
    finish(room);
    return;
  }
  const active=p.find(x=>x.id===room.turn);
  if(b.action==='answer'){
    if(active===me||active.id!==b.id||!active.question||!['是','否','不确定'].includes(b.a))
      return '这道题已结束或无法回答';
    recordAnswer(room,active,me,b.a);
    advance(room,now);
    return;
  }
  if(active!==me)return '还没轮到你';
  if(active.question)return '已选择提问，请等待回答';
  if(b.action==='ask'){
    const q=clean(b.q,61);
    if(!q||q.length>60)return '问题限 1～60 个字符';
    me.question=q;
    room.deadline=now+ANSWER_MS;
    return;
  }
  if(b.action==='guess' && Number.isInteger(b.card) && b.card>=0 && b.card<size){
    if(b.card===me.card){
      me.rank=++room.finished;
      me.points=room.seats-me.rank+1;
      me.score+=me.points;
      log(room,me.name+' 第 '+me.rank+' 个猜对，+'+me.points+' 分');
    }else{
      if(!me.wrong.includes(b.card))me.wrong.push(b.card);
      me.misses++;
      me.out=room.limit>0 && me.misses>=room.limit;
      log(room,me.name+(me.out?' 猜错次数用完，本局 0 分':' 猜错了'));
    }
    advance(room,now);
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

    // Re-read on a concurrent write. Independent moves can coexist; actions
    // tied to an old question, round or guess must never be replayed.
    for(let attempt=0;attempt<10;attempt++){
      const now=Date.now();
      const row=create?null:await db.prepare('SELECT rev,state FROM identity_rooms WHERE code=? AND expires>?').bind(code,now).first();
      if(!create&&!row) return fail('房间不存在或已过期');
      const room=create?{players:[],phase:'lobby',round:0,limit:3,log:[]}:JSON.parse(row.state);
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
      }
      if(create && b.library){
        const error=setLibrary(room,b.library);
        if(error)return fail(error);
      }
      room.limit??=3;
      const changed=expireTurns(room,now);
      const move=!create&&!join&&b.action!=='sync';
      // A timeout wins over a simultaneous action. Persist it via the same CAS.
      const late=changed&&move&&b.action!=='leave';
      if(move&&!late){
        if(b.action!=='leave' && b.rev!==row.rev)return fail('回合已更新，请刷新后重试');
        const error=play(room,me,b,now);
        if(error)return fail(error);
      }
      let rev=row?.rev??0;
      if(changed||b.action!=='sync'){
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
      if(late)return fail('本回合已结束，请等待同步');
      // Cache card images on the client for the lifetime of this deck.
      if(room.deckId && b.deckId===room.deckId) delete room.deck;
      const {library,...view}=room;
      return c.json({...view,libraryTitle:library?.title,librarySize:library?.words.length,code,rev,serverTime:Date.now(),id:me.id,token:me.token,players:p.map(({token,...x})=>{
        if(x.id!==me.id)delete x.wrong;
        if(room.phase==='lobby'||(x.id===me.id && !x.rank && room.phase!=='over')) delete x.card;
        return x;
      })});
    }
    return fail("房间有新动态，请再试一次");
  });
}

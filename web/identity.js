const $=id=>document.getElementById(id);
const presets=identityPacks, animals=presets[0].cards;
const groups=[...new Set(presets.map(p=>p.group))];
const symbols=new Map(presets.flatMap(p=>p.cards.map(c=>[c.name,c.icon])));
const animalArt=new Map(animals.map((c,i)=>[c.name,stickers.animals[i]]));
function packOptions(){
  return groups.map(group=>'<optgroup label="'+group+'">'+presets.map((p,i)=>
    p.group===group?'<option value="'+i+'" '+(p===preset?'selected':'')+'>'+p.title+'</option>':''
  ).join('')+'</optgroup>').join('');
}
// Match the entire ordered list for the title; individual cards keep their own art.
function matchPreset(items){
  if(!items)return presets[0];
  return presets.find(p=>p.cards.length===items.length &&
    items.every((c,i)=>!c.img && c.name===p.cards[i].name));
}
let preset=presets[0],cards=animals;
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
let state, busy=false, choosing=false, timer, down=new Set();
const room=new URLSearchParams(location.search).get('room')||'';
$('nick').value=localStorage.identityName||'';
$('code').value=room;
if(room){$('create').hidden=true;document.querySelector('.split').textContent='加入朋友的房间';}
$('help').onclick=()=>$('rules').showModal();
function toast(s){
  $('toast').textContent=s;
  $('toast').hidden=false;
  clearTimeout(timer);
  timer=setTimeout(()=>$('toast').hidden=true,3200);
}
function exit(){
  sessionStorage.removeItem('identity:'+state.code);
  location.replace(location.pathname);
}
let syncing, lastOK=0;
function statusText(text,mode='ok'){
  const btn=$('connection');
  btn.hidden=!text;
  btn.dataset.mode=mode;
  btn.textContent=text;
}
function refreshRoom(){
  if(!state||document.hidden||busy)return;
  syncing?.abort();
  send('sync',{},true);
}
$('connection').onclick=refreshRoom;
window.addEventListener('online',refreshRoom);
window.addEventListener('offline',()=>{
  if(state)statusText('已离线','error');
});
document.addEventListener('visibilitychange',refreshRoom);
$('closeHistory').onclick=()=>$('historyBox').close();
let clockOffset=0;
function historyRows(items){
  return items.map(item=>{
    if(typeof item==='string')return '<div class="event">'+esc(item)+'</div>';
    return `<div class="entry"><div>第 ${item.cycle} 圈 · ${esc(item.name)}：${esc(item.q)}</div>
      <span>${item.by?esc(item.by)+' 回答':''}</span> <strong data-answer="${item.a}">${item.a}</strong></div>`;
  }).join('')||'<p>还没有符合条件的记录。</p>';
}
function showLog(){
  const filter=$('logFilter').value;
  const items=state.log.filter(item=>!filter||item[filter]===state.id);
  $('fullLog').innerHTML=historyRows(items);
}
$('logFilter').onchange=showLog;
function seconds(){
  return Math.max(0,Math.ceil((state.deadline-Date.now()-clockOffset)/1000));
}
function tick(){
  if(state?.phase!=='play'||!$('seconds'))return;
  const left=seconds();
  $('seconds').textContent=left+' 秒';
  $('seconds').classList.toggle('urgent',left<=8);
  if(!left){
    document.querySelectorAll('#guess,#ask button,[data-person]').forEach(b=>b.disabled=true);
    if(choosing){choosing=false;deck()}
    if(!document.hidden&&!busy&&!syncing && tick.rev!==state.rev){
      tick.rev=state.rev;
      send('sync');
    }
  }
}
setInterval(tick,250);
async function send(action,extra={},manual=false){
  const sync=action==='sync';
  if(busy){if(!sync)toast('正在提交，请稍候');return}
  if(sync&&syncing&&!syncing.signal.aborted)return;
  const controller=new AbortController();
  if(sync){
    syncing=controller;
    if(manual||!lastOK||Date.now()-lastOK>5000)statusText(navigator.onLine?'同步中…':'已离线','wait');
  }else{
    busy=true;
    syncing?.abort();
    statusText('提交中…','wait');
  }
  const slow=setTimeout(()=>{
    if(!controller.signal.aborted)statusText(navigator.onLine?'网络较慢…':'已离线','wait');
  },1600);
  const timeout=setTimeout(()=>controller.abort('timeout'),9000);
  try{
    const res=await fetch('/api/identity',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action,code:state?.code,token:state?.token,rev:state?.rev,deckId:state?.deckId,...extra}),signal:controller.signal});
    const data=await res.json();
    if(controller.signal.aborted || (sync && (busy || !state || data.rev<state.rev)))return;
    lastOK=Date.now();
    statusText(data.error?(state?'刷新重试':''):'已同步',data.error?'error':'ok');
    if(data.error){
      if(action==='deck' && $('editor').open){$('hint').textContent=data.error;return;}
      if(action==='sync' && /已离开|不存在/.test(data.error)){
        sessionStorage.removeItem('identity:'+state.code);
        document.body.classList.remove('playing','inRoom');
        state=null;
        $('historyBox').close();
        statusText('');
        $('home').hidden=false;
        $('game').hidden=true;
      }
      return toast(data.error);
    }
    if(action==='leave') return exit();
    clockOffset=data.serverTime-Date.now();
    if(data.rev===state?.rev)return;
    if(data.deadline!==state?.deadline||data.turn!==state?.turn)choosing=false;
    if(data.round!==state?.round){
      choosing=false;
      down=new Set(JSON.parse(sessionStorage.getItem(data.id+':'+data.round)||'[]'));
    }
    if(data.deckId && data.deckId===state?.deckId)data.deck=state.deck;
    preset=data.libraryTitle?null:matchPreset(data.deck);
    cards=preset?.cards||data.deck;
    if(action==='deck'||data.phase==='play')$('editor').close();
    if(action==='deck' && data.deck && !preset && !data.libraryTitle){
      try{localStorage.lastIdentityDeck=JSON.stringify(data.deck)}
      catch{toast('已应用，浏览器空间不足，无法保存到本机')}
    }
    const me=data.players.find(x=>x.id===data.id);
    if(data.phase==='play')for(const wrong of me.wrong)down.add(wrong);
    state=data;
    sessionStorage.setItem('identity:'+data.code,data.token);
    history.replaceState(null,'','?room='+data.code);
    if(action==='guess'||action==='deck'||action==='ask'||state.phase!=='play') choosing=false;
    render(action==='ask');
    return true;
  }catch(e){
    if(controller.signal.aborted && controller.signal.reason!=='timeout')return;
    statusText(state?(navigator.onLine?'同步失败 · 重试':'已离线'):'','error');
    if(!sync)toast('提交结果未确认，请检查网络后重试');
  }finally{
    clearTimeout(slow);
    clearTimeout(timeout);
    if(sync){if(syncing===controller)syncing=null}
    else busy=false;
  }
}
$('entry').onsubmit=e=>{
  e.preventDefault();
  const name=$('nick').value.trim(),code=$('code').value.trim();
  localStorage.identityName=name;
  send(room||e.submitter===$('join')||(!e.submitter&&code)?'join':'create',{name,code});
};
if(room && sessionStorage.getItem('identity:'+room)){
  state={code:room,token:sessionStorage.getItem('identity:'+room)};
  send('sync');
}
setInterval(()=>{if(state&&!document.hidden)send('sync')},1800);


function seat(x,i,me,live){
  const mine=x===me;
  const badge=mine?'我':i===0?'房主':'';
  return `<article class="${(mine?'mine ':'')+(live&&x.id===state.turn?'activeSeat':'')}">
    <span class="portrait">${live?art(x.card):stickers.bread}</span>
    <div class="person"><span>${esc(x.name)}${badge?`<small>${badge}</small>`:''}</span>
    <b>${live?esc(cards[x.card]?.name||'我的身份'):i===0?'房主':'已入座'}</b></div>
    <span class="score">${live&&x.out?'出局 · ':x.rank&&live?'第 '+x.rank+' 名 · ':''}${x.score} 分</span>
  </article>`;
}
function results(standings,round){
  return `<div class="results"><h2>${stickers.prize} 第 ${round} 局结算</h2>
    ${standings.map(x=>`<div class="rankline" data-rank="${x.rank||0}">
      <strong>${x.rank?'#'+x.rank:'—'}</strong>
      <div>${art(x.card)}<span>${esc(x.name)}<b>${esc(cards[x.card]?.name||'')}</b></span></div>
      <em>${x.rank?'+'+x.points:x.out?'次数用完 · 0 分':'未猜对'}</em><span>总计 ${x.score} 分</span>
    </div>`).join('')}</div>`;
}
function waiting(players,host,me,standings,title){
  const over=state.phase==='over';
  const empty=Array.from({length:8-players.length},()=>'<div class="vacant" aria-hidden="true">＋</div>').join('');
  return `<div class="waiting">
    <div class="sheet lineup">${over?results(standings,state.round):`
      <div class="tools"><h2>玩家席</h2><b>${players.length} / 8 人</b></div>
      <div class="players">${players.map((x,i)=>seat(x,i,me,false)).join('')}${empty}</div>`}</div>
    <div class="sheet setup">
      <div class="fan" aria-hidden="true">${[2,0,4].map(i=>'<div>'+art(i)+'</div>').join('')}</div>
      ${host?`<div class="picker">
        <div class="options"><label for="pack">牌组选择</label><button id="edit">编辑当前牌组</button></div>
        <select id="pack">
          ${!preset?'<option value="" disabled selected>'+title+'</option>':''}
          ${packOptions()}
        </select>
        <button id="libRoom">题库广场 · 选择社区题库</button>
        <label class="limitRow" for="limit">每人每局可猜错
          <select id="limit">${[2,3,5,0].map(n=>'<option value="'+n+'" '+(state.limit===n?'selected':'')+'>'+(n?n+' 次':'不限')+'</option>').join('')}</select>
        </label>
      </div>
      <p>${players.length<2?'再邀请 1 位朋友就可以开始啦':players.length+' 人已到齐，随时可以发牌'}</p>
      <button class="primary" id="start" ${players.length<2?'disabled':''}>${state.round?'再来一局':'开始游戏'}</button>`:'<h2>'+title+'</h2><p>每人可猜错 '+(state.limit?state.limit+' 次':'不限')+' · 等待房主发牌…</p>'}
      ${over?'<button id="historyBtn">本局问答记录</button>':''}
    </div></div>`;
}
function playTable(me,host,players,round,log){
  const ordered=state.order.map(id=>players.find(x=>x.id===id)).filter(Boolean);
  const active=ordered.find(x=>x.id===state.turn);
  const index=ordered.indexOf(active);
  const next=ordered.slice(index+1).concat(ordered.slice(0,index+1)).find(x=>!x.rank&&!x.out);
  const canMove=active===me&&!active.question;
  const label=x=>x===me?'你':esc(x.name);
  const pending=active!==me&&active.question?[active]:[];
  const left=state.limit?Math.max(0,state.limit-me.misses)+' 次':'不限';
  return `<div class="turnBar" role="status">
      <b>第 ${state.cycle} 圈 · ${active.question?'等待回答':canMove?'轮到你了':label(active)+' 行动'}</b>
      <span>下一位：${label(next)}</span>
      <strong id="seconds">${seconds()} 秒</strong>
    </div>
    <div class="players" style="--seats:${players.length}">${ordered.map(x=>seat(x,players.indexOf(x),me,true)).join('')}</div>
    <div class="board">
    <div class="sheet box">${me.out?'<div class="solved"><h2>猜错次数已用完 · 0 分</h2><p>你还可以继续回答朋友的问题。</p></div>':me.rank?`<div class="solved">${stickers.prize}<h2>第 ${me.rank} 名 · +${me.points} 分</h2><p>猜对啦！你还可以继续回答朋友的问题。</p></div>`:`
      <div class="tools"><b id="left"></b><button id="reset">重置</button>
      <span class="chances">可猜错 ${left}</span><button id="guess" class="primary" ${canMove?'':'disabled'}>猜身份</button></div>
      <div class="deck" id="deck"></div>`}</div>
    <aside class="sheet"><div class="tools"><b>是非问答</b><button id="historyBtn">问答记录 (${log.length}) ↗</button></div>
    ${me.question?`<p class="notice">等待回答：${esc(me.question)}</p>`:canMove?`<form class="row" id="ask"><input id="question" aria-label="输入是非题" placeholder="提问或猜身份，二选一" required maxlength="60"><button>提问</button></form>`:''}
    <div class="pending">${pending.map(x=>`<div class="reply"><b>${esc(x.name)} · ${esc(cards[x.card].name)}</b><p>${esc(x.question)}</p>
    <div class="row">${['是','否','不确定'].map(a=>`<button data-person="${x.id}">${a}</button>`).join('')}</div></div>`).join('')}</div>
    <div id="recentLog">${log.length?historyRows(log):`<div class="quiet">${stickers.mystery}<strong>还没有问答</strong>试着从外形、习惯或用途问起</div>`}</div>
    </aside></div>
    <div class="tools progress">已猜对 ${state.finished||0} 人 · 首名 ${state.seats||players.length} 分，每名递减 1 分
    ${host&&state.finished?'<button id="end">提前结算</button>':''}</div>`;
}

function render(clear=false){
  const {players,phase,id,code,round,log}=state;
  const me=players.find(x=>x.id===id),host=players[0]===me,live=phase==='play';
  const standings=players.filter(x=>x.rank||Number.isInteger(x.card)).sort((a,b)=>(a.rank||99)-(b.rank||99));
  const title=esc(state.libraryTitle||preset?.title||'自定义')+' · '+(state.librarySize>24?state.librarySize+' 张中抽 24 张':cards.length+' 张');
  document.body.classList.add('inRoom');
  document.body.classList.toggle('playing',live);
  const prevLog=$('recentLog')?.scrollTop||0;
  const oldRound=$('historyTitle').dataset.round;
  if(live)$('library').close();
  if(phase==='lobby'||oldRound!==String(round))$('historyBox').close();
  $('historyTitle').dataset.round=round;
  $('historyTitle').textContent='第 '+round+' 局 · 问答记录';
  showLog();
  const draft=clear?'':$('question')?.value||'';
  const typing=$('question')===document.activeElement;
  $('home').hidden=true;
  $('game').hidden=false;
  $('game').innerHTML=`
    <div class="roomStrip">
      <div class="brand">${stickers.bread}<strong>贴贴猜猜</strong></div>
      <b class="round">${live?'第 '+round+' 局':phase==='over'?'本局结束':'等待入座'}</b>
      <span class="code">房间 <b>${code}</b></span>
      <button id="invite">邀请好友</button><button id="leave">离开</button>
    </div>
    ${live?playTable(me,host,players,round,log):waiting(players,host,me,standings,title)}`;
  $('invite').onclick=async()=>{
    try{await navigator.clipboard.writeText(location.href);toast('已复制，发给朋友就能加入')}
    catch{prompt('复制邀请链接',location.href)}
  };
  $('leave').onclick=()=>{if(confirm('离开后将失去当前积分，确定离开？'))send('leave')};
  if($('start'))$('start').onclick=()=>send('start');
  if($('limit'))$('limit').onchange=async e=>{
    const select=e.target;
    select.disabled=true;
    await send('limit',{limit:Number(select.value)});
    if(select.isConnected){select.value=String(state.limit);select.disabled=false}
  };
  if($('edit'))$('edit').onclick=openEditor;
  if($('pack'))$('pack').onchange=async e=>{
    const select=e.target, next=presets[select.value];
    select.disabled=true;
    $('edit').disabled=true;
    $('start').disabled=true;
    await send('deck',{deck:next.cards===animals?null:next.cards.map(({name})=>({name}))});
    if(select.isConnected){
      select.value=preset?String(presets.indexOf(preset)):'';
      select.disabled=false;
      $('edit').disabled=false;
      $('start').disabled=state.players.length<2;
    }
  };
  if($('end'))$('end').onclick=()=>{if(confirm('提前结束本局？未猜对的玩家本局得 0 分。'))send('end')};
  if($('historyBtn'))$('historyBtn').onclick=()=>$('historyBox').showModal();
  if(!live)return;
  $('recentLog').scrollTop=prevLog;
  if($('ask')){
    $('question').value=draft;
    if(typing)$('question').focus({preventScroll:true});
    $('ask').onsubmit=e=>{e.preventDefault();send('ask',{q:$('question').value})};
  }
  document.querySelectorAll('[data-person]').forEach(btn=>btn.onclick=()=>send('answer',{id:btn.dataset.person,a:btn.textContent}));
  tick();
  if(me.rank||me.out)return;
  $('guess').onclick=()=>{choosing=!choosing;deck()};
  $('reset').onclick=()=>{down=new Set(me.wrong);deck()};
  deck();
}
function deck(){
  $('left').innerHTML=choosing?'选择你的身份':'剩 '+(cards.length-down.size)+' 张<span>点牌排除</span>';
  $('guess').textContent=choosing?'取消':'猜身份';
  $('deck').classList.toggle('choosing',choosing);
  $('deck').innerHTML=cards.map((s,i)=>{
    const off=down.has(i);
    return `<button class="${off?'down':''}" aria-pressed="${off}" ${off&&choosing?'disabled':''}>${off?'<i>×</i>'+esc(s.name):face(i)}</button>`;
  }).join('');
  [...$('deck').children].forEach((el,card)=>el.onclick=()=>{
    if(choosing){
      if(!seconds())return refreshRoom();
      if(confirm('确认你是「'+cards[card].name+'」？'))send('guess',{card});
    }else{
      if(down.has(card))down.delete(card);else down.add(card);
      deck();
    }
  });
  sessionStorage.setItem(state.id+':'+state.round,JSON.stringify([...down]));
}
function art(i){
  const s=cards[i];
  if(!s)return stickers.mystery;
  if(s.img)return '<img src="'+s.img+'" alt="">';
  if(animalArt.has(s.name))return animalArt.get(s.name);
  return '<i class="symbol" aria-hidden="true">'+(symbols.get(s.name)||'✦')+'</i>';
}
function face(i){return art(i)+esc(cards[i].name)}
const pics=new Map();
let selected;
function names(){return $('names').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)}
function preview(){
  const list=names();
  $('count').textContent=list.length+' / 24 张';
  $('hint').textContent=list.length<8||list.length>24?'请填写 8～24 张牌':new Set(list.map(x=>x.toLowerCase())).size!==list.length?'牌名不能重复':list.some(x=>x.length>16)?'牌名最多 16 个字符':'';
  $('apply').disabled=!!$('hint').textContent;
  $('previews').replaceChildren();
  for(const name of list.slice(0,24)){
    const wrap=document.createElement('div'),btn=document.createElement('button');
    if(pics.has(name)){
      const img=new Image();
      img.src=pics.get(name);
      btn.append(img);
    }else if(animalArt.has(name)){
      btn.innerHTML=animalArt.get(name);
    }else btn.append((symbols.get(name)||'＋')+' ');
    btn.append(name);
    btn.onclick=()=>{selected=name;$('photo').click()};
    wrap.append(btn);
    if(pics.has(name)){
      const remove=document.createElement('button');
      remove.textContent='移除图片';
      remove.className='remove';
      remove.onclick=()=>{pics.delete(name);preview()};
      wrap.append(remove);
    }
    $('previews').append(wrap);
  }
}
function fillEditor(items){
  pics.clear();
  $('names').value=items.map(x=>x.name).join('\n');
  for(const x of items)if(x.img)pics.set(x.name,x.img);
  preview();
}
function openEditor(){
  $('editTitle').textContent=preset?.title||'自定义牌组';
  fillEditor(cards);
  $('editor').showModal();
  $('editor').scrollTop=0;
}
$('restorePack').onclick=()=>fillEditor(cards);
$('blankPack').onclick=()=>{fillEditor([]);$('names').focus()};
$('names').oninput=preview;
$('cancel').onclick=()=>$('editor').close();
$('load').onclick=()=>{
  try{fillEditor(JSON.parse(localStorage.lastIdentityDeck))}
  catch{$('hint').textContent='本机还没有保存过牌组'}
};
$('photo').onchange=async e=>{
  const file=e.target.files[0],name=selected;
  if(!file)return;
  e.target.value='';
  try{
    if(file.size>15000000||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error();
    const img=await createImageBitmap(file);
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=128;
    const ctx=canvas.getContext('2d'),k=128/Math.max(img.width,img.height);
    ctx.fillStyle='#fffaf0';
    ctx.fillRect(0,0,128,128);
    ctx.drawImage(img,(128-img.width*k)/2,(128-img.height*k)/2,img.width*k,img.height*k);
    img.close();
    for(const q of [.82,.62,.42,.22]){
      const url=canvas.toDataURL('image/jpeg',q);
      if(url.length<=12000){pics.set(name,url);preview();return}
    }
    throw Error();
  }catch{$('hint').textContent='请换一张 15 MB 以内的 JPG、PNG 或 WebP 图片'}
};
$('apply').onclick=()=>send('deck',{deck:names().map(name=>({name,img:pics.get(name)||''}))});

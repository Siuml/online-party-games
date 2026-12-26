const $=id=>document.getElementById(id);
const animals='🐱猫 🐶狗 🐰兔子 🦊狐狸 🐼熊猫 🦁狮子 🐯老虎 🐵猴子 🐘大象 🦒长颈鹿 🦓斑马 🦔刺猬 🐧企鹅 🦉猫头鹰 🐤小鸡 🦆鸭子 🐸青蛙 🐢乌龟 🐍蛇 🦋蝴蝶 🐝蜜蜂 🐙章鱼 🐬海豚 🦈鲨鱼'.split(' ').map(s=>({name:s.slice(2),icon:s.slice(0,2)}));
let cards=animals;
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
function historyRows(items){
  return items.map(item=>{
    const answer=item.match(/ 答：(是|否|不确定)$/);
    if(!answer)return '<div class="event">'+esc(item)+'</div>';
    const body=item.slice(0,answer.index),split=body.lastIndexOf(' · ');
    if(split<0)return '<div>'+esc(item)+'</div>';
    const who=body.slice(split+3),q=body.slice(0,split);
    return `<div class="entry"><div>${esc(q)}</div><span>${esc(who)} 回答</span> <strong data-answer="${answer[1]}">${answer[1]}</strong></div>`;
  }).join('')||'<p>还没有记录，试试问「我会飞吗？」</p>';
}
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
        document.body.classList.remove('playing');
        state=null;
        $('historyBox').close();
        statusText('');
        $('home').hidden=false;
        $('game').hidden=true;
      }
      return toast(data.error);
    }
    if(action==='leave') return exit();
    if(data.rev===state?.rev) return;
    if(data.round!==state?.round){
      choosing=false;
      down=new Set(JSON.parse(sessionStorage.getItem(data.id+':'+data.round)||'[]'));
    }
    if(data.deckId && data.deckId===state?.deckId)data.deck=state.deck;
    cards=data.deck||animals;
    if(action==='deck'||data.phase==='play')$('editor').close();
    if(action==='deck' && data.deck){
      try{localStorage.lastIdentityDeck=JSON.stringify(data.deck)}
      catch{toast('已应用，浏览器空间不足，无法保存到本机')}
    }
    state=data;
    sessionStorage.setItem('identity:'+data.code,data.token);
    history.replaceState(null,'','?room='+data.code);
    if(action==='guess'||action==='deck'||action==='ask'||state.phase!=='play') choosing=false;
    render(action==='ask');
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


function render(clear=false){
  const {players,phase,id,code,round,log}=state;
  const me=players.find(x=>x.id===id),host=players[0]===me,live=phase==='play';
  const standings=players.filter(x=>x.rank||Number.isInteger(x.card)).sort((a,b)=>(a.rank||99)-(b.rank||99));
  const title=state.deck?'自定义 · '+cards.length+' 张':'动物派对 · 24 张';
  document.body.classList.toggle('playing',live);
  const prevLog=$('recentLog')?.scrollTop||0;
  const oldRound=$('historyTitle').dataset.round;
  if(!live||oldRound!==String(round))$('historyBox').close();
  $('historyTitle').dataset.round=round;
  $('historyTitle').textContent='第 '+round+' 轮 · 问答记录';
  $('fullLog').innerHTML=historyRows(log);
  const draft=clear?'':$('question')?.value||'';
  const typing=$('question')===document.activeElement;
  $('home').hidden=true;
  $('game').hidden=false;
  $('game').innerHTML=`
    <div class="tools"><b>房间 ${code} · ${players.length}/8</b><button id="invite">邀请链接</button><button id="leave">离开</button></div>
    <div class="players" style="--seats:${players.length}">${players.map((x,i)=>`<article class="${x===me?'mine':''}">
      <span>${i===0?'♛ ':''}${esc(x.name)}${x===me?' (我)':''}</span>
      <b>${phase==='lobby'?'已入座':face(x.card)}</b>${phase!=='lobby'&&x.rank?`<em>第 ${x.rank} 名 · +${x.points}</em>`:''}<span class="score">总分 ${x.score}</span></article>`).join('')}</div>
    ${live?'':`<div class="panel"><h2>${phase==='over'?'第 '+round+' 轮结算':'等朋友来入座'}</h2>
    ${phase==='over'?standings.map(x=>`<div class="rankline"><span>${x.rank?'第 '+x.rank+' 名':'未猜对'}　${esc(x.name)}</span><strong>+${x.points||0}　累计 ${x.score} 分</strong></div>`).join(''):''}
    <p>${title}</p>
    ${host?`<div class="options"><button id="edit">自定义牌组</button>${state.deck?'<button id="animals">换回动物牌</button>':''}</div>`:''}
    <p>${host?'把链接发给朋友，至少两人即可开始。':'等待房主发牌…'}</p>
    ${host?`<button class="primary" id="start" ${players.length<2?'disabled':''}>${round?'再来一轮':'开始游戏'}</button>`:''}</div>`}
    ${!live?'':`<div class="tools progress"><p>已猜对 ${state.finished||0} 人 · 首名 ${state.seats||players.length} 分，每名递减 1 分</p>
    ${host&&state.finished?'<button id="end">提前结算</button>':''}</div>
    <div class="board"><div class="box">${me.rank?`<h2>第 ${me.rank} 名 · +${me.points} 分</h2><p>你已经猜对啦！还可以继续帮朋友回答问题。</p>`:''}<div ${me.rank?'hidden':''}><div class="tools"><b id="left"></b><button id="reset">重置</button>
    <button id="guess" class="primary" style="width:auto" ${me.lock||me.question?'disabled':''}>猜身份</button></div>
    <div class="deck" id="deck"></div></div></div>
    <aside><div class="tools"><b>第 ${round} 轮 · 是非问答</b><button id="historyBtn">问答记录 (${log.length}) ↗</button></div>
    ${me.lock?'<p>猜错啦！再获得一次明确回答才能猜。</p>':''}
    ${me.rank?'':me.question?`<p>等待回答：${esc(me.question)}</p>`:`<form class="row" id="ask"><input id="question" placeholder="我会飞吗？" required maxlength="60"><button>提问</button></form>`}
    <div class="pending">${players.filter(x=>x!==me&&x.question).map(x=>`<p>${esc(x.name)}（${esc(cards[x.card].name)}）：${esc(x.question)}</p>
    <div class="row">${['是','否','不确定'].map(a=>`<button data-person="${x.id}">${a}</button>`).join('')}</div>`).join('')}
    </div><div id="recentLog">${historyRows(log)}</div>
    </aside></div>`}`;
  $('invite').onclick=async()=>{
    try{await navigator.clipboard.writeText(location.href);toast('已复制，发给朋友就能加入')}
    catch{prompt('复制邀请链接',location.href)}
  };
  $('leave').onclick=()=>{if(confirm('离开后将失去当前积分，确定离开？'))send('leave')};
  if($('start'))$('start').onclick=()=>send('start');
  if($('edit'))$('edit').onclick=openEditor;
  if($('animals'))$('animals').onclick=()=>send('deck',{deck:null});
  if($('end'))$('end').onclick=()=>{if(confirm('提前结束本轮？未猜对的玩家本轮得 0 分。'))send('end')};
  if(!live)return;
  $('historyBtn').onclick=()=>$('historyBox').showModal();
  $('recentLog').scrollTop=prevLog;
  if($('ask')){
    $('question').value=draft;
    if(typing)$('question').focus({preventScroll:true});
    $('ask').onsubmit=e=>{e.preventDefault();send('ask',{q:$('question').value})};
  }
  document.querySelectorAll('[data-person]').forEach(btn=>btn.onclick=()=>send('answer',{id:btn.dataset.person,a:btn.textContent}));
  if(me.rank)return;
  $('guess').onclick=()=>{choosing=!choosing;deck()};
  $('reset').onclick=()=>{down.clear();deck()};
  deck();
}
function deck(){
  $('left').textContent=choosing?'选择你的身份':'剩 '+(cards.length-down.size)+' 张 · 点牌排除';
  $('guess').textContent=choosing?'取消':'猜身份';
  $('deck').classList.toggle('choosing',choosing);
  $('deck').innerHTML=cards.map((s,i)=>{
    const off=down.has(i);
    return `<button class="${off?'down':''}" aria-pressed="${off}" ${off&&choosing?'disabled':''}>${off?'<i>×</i>'+esc(s.name):face(i)}</button>`;
  }).join('');
  [...$('deck').children].forEach((el,card)=>el.onclick=()=>{
    if(choosing){
      if(confirm('确认你是「'+cards[card].name+'」？'))send('guess',{card});
    }else{
      if(down.has(card))down.delete(card);else down.add(card);
      deck();
    }
  });
  sessionStorage.setItem(state.id+':'+state.round,JSON.stringify([...down]));
}
function face(i){
  const s=cards[i];
  if(!s)return '？我的身份';
  return (s.img?'<img src="'+s.img+'" alt="">':'<i>'+(s.icon||'✦')+'</i>')+esc(s.name);
}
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
    }else btn.append('＋ ');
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
  fillEditor(state.deck||[]);
  $('editor').showModal();
}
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

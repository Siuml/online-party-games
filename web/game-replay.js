function setupReplay(frames,folder){
  const get=id=>document.getElementById(id);
  const dialog=get('rules') || get('rules-modal'), still=get('still'), scrub=get('scrub');
  const play=get('playFrame'), notice=get('loadNotice');
  let index=0, running=false, timer, ready=false;
  scrub.max=frames.length;

  function playback(on){
    clearTimeout(timer);
    running=on && index<frames.length-1;
    play.textContent=index===frames.length-1?'重播':running?'暂停':'自动翻页';
    if(running && ready){
      const delay=Math.max(4000,frames[index][2].length*145);
      timer=setTimeout(()=>show(index+1,true),delay);
    }
  }
  function zoom(on){
    still.setAttribute('aria-pressed',String(on));
    still.setAttribute('aria-label',on?'缩小画面':'放大画面');
    still.style.touchAction=on?'auto':'pan-y pinch-zoom';
    still.scrollTo(0,0);
  }
  function show(n,auto){
    index=Math.max(0,Math.min(n,frames.length-1));
    const [name,title,line]=frames[index];
    zoom(false);
    ready=false;
    scrub.value=index+1;
    get('guideTitle').textContent='四人定格演示';
    get('counter').textContent=(index+1)+' / '+frames.length;
    get('viewpoint').textContent=name+' 视角 · '+title;
    get('narration').textContent=line;
    get('prevFrame').disabled=index===0;
    get('nextFrame').disabled=index===frames.length-1;
    notice.textContent='载入画面…';
    playback(auto);
    const image=new Image();
    image.id='frame';
    image.alt=title;
    get('frame').replaceWith(image);
    image.onload=()=>{
      if(!image.isConnected)return;
      ready=true;
      notice.textContent='';
      playback(running);
    };
    image.onerror=()=>{
      if(!image.isConnected)return;
      playback(false);
      notice.textContent='加载失败，点此重试';
    };
    image.src='assets/'+folder+'/'+index+'.png';
  }
  let wheelUntil=0;
  function mode(demo,start=0){
    wheelUntil=0;
    dialog.classList.toggle('showing',demo);
    get('instructions').hidden=demo;
    get('replay').hidden=!demo;
    (dialog.querySelector('.modal-card') || dialog).scrollTop=0;
    if(demo){
      show(start,false);
      get('nextFrame').focus({preventScroll:true});
    }else{
      playback(false);
      get('guideTitle').textContent='玩法说明';
      if(dialog.open)get('watch').focus({preventScroll:true});
    }
  }
  get('watch').onclick=()=>mode(true);
  get('backRules').onclick=()=>mode(false);
  get('prevFrame').onclick=()=>show(index-1,false);
  get('nextFrame').onclick=()=>show(index+1,false);
  scrub.oninput=()=>show(Number(scrub.value)-1,false);
  play.onclick=()=>{
    if(index===frames.length-1)return show(0,true);
    if(!ready&&!running)return show(index,true);
    zoom(false);
    playback(!running);
  };
  still.onclick=()=>{
    if(!ready)return show(index,false);
    playback(false);
    zoom(still.getAttribute('aria-pressed')!=='true');
  };
  dialog.addEventListener('close',()=>mode(false));
  function step(direction){
    const next=index+direction;
    if(next>=0 && next<frames.length)show(next,false);
  }
  // Leave vertical scrolling, pinch zoom and enlarged-image panning to the browser.
  let swipe=null;
  still.addEventListener('touchstart',e=>{
    swipe=e.touches.length===1 && still.getAttribute('aria-pressed')!=='true'
      ? e.touches[0] : null;
  },{passive:true});
  still.addEventListener('touchcancel',()=>{swipe=null});
  still.addEventListener('touchend',e=>{
    const start=swipe;
    swipe=null;
    if(!start || e.touches.length)return;
    const end=e.changedTouches[0];
    const dx=end.clientX-start.clientX;
    const dy=end.clientY-start.clientY;
    if(Math.abs(dx)<40 || Math.abs(dx)<1.5*Math.abs(dy))return;
    if(e.cancelable)e.preventDefault();
    step(dx<0?1:-1);
  },{passive:false});
  if(matchMedia('(pointer: coarse)').matches){
    get('replayHint').textContent='左滑下一帧 · 右滑上一帧 · 轻点画面放大';
  }
  dialog.addEventListener('keydown',e=>{
    if(get('replay').hidden || e.ctrlKey || e.altKey || e.metaKey || e.isComposing)return;
    const space=e.code==='Space' || e.key===' ';
    if(!space && !['ArrowRight','ArrowLeft'].includes(e.key))return;
    e.preventDefault();
    if(!e.repeat)step(e.key==='ArrowLeft'?-1:1);
  });
  dialog.addEventListener('wheel',e=>{
    if(get('replay').hidden || e.ctrlKey || !e.deltaY || Math.abs(e.deltaX)>Math.abs(e.deltaY))return;
    // Keep the enlarged image scrollable, and group trackpad inertia into one turn.
    if(still.getAttribute('aria-pressed')==='true' && still.contains(e.target))return;
    e.preventDefault();
    const now=performance.now();
    const first=now>=wheelUntil;
    wheelUntil=now+180;
    if(first)step(Math.sign(e.deltaY));
  },{passive:false});
  dialog.querySelectorAll('.demo-choice button[data-start]').forEach(button=>{
    button.addEventListener('click',()=>mode(true,Number(button.dataset.start)));
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)playback(false)});
}

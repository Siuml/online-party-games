(()=>{
  const box=$('library'), msg=$('libMsg');
  let mine=false,page=0,current,requestId,loading=false,dirty=false;
  function credential(create){
    let token=localStorage.identityLibraryKey;
    if(!token && create){
      token=(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-','');
      localStorage.identityLibraryKey=token;
    }
    return token;
  }
  async function api(action,data={}){
    const key=credential(action==='save');
    const headers={'Content-Type':'application/json'};
    if(key)headers.Authorization='Bearer '+key;
    const res=await fetch('/api/identity/library',{method:'POST',headers,
      body:JSON.stringify({action,...data}),signal:AbortSignal.timeout(12000)});
    const result=await res.json();
    if(!res.ok||result.error)throw Error(result.error||'题库访问失败');
    return result;
  }
  async function run(fn){
    if(loading)return;
    loading=true;
    box.setAttribute('aria-busy','true');
    for(const section of box.querySelectorAll('section'))section.inert=true;
    msg.textContent='处理中…';
    try{await fn();msg.textContent=''}
    catch(e){msg.textContent=e.name==='Error'?e.message:'操作未确认，请检查浏览器存储或网络后重试';msg.scrollIntoView({block:'nearest'})}
    finally{loading=false;box.removeAttribute('aria-busy');for(const section of box.querySelectorAll('section'))section.inert=false}
  }
  function screen(id,title){
    for(const name of ['libBrowse','libDetail','libForm'])$(name).hidden=name!==id;
    $('libTitle').textContent=title;
    box.scrollTop=0;
    dirty=false;
  }
  async function list(own=mine,index=0){
    const q=$('libQuery').value.trim();
    const {items,more}=own&&!credential(false)?{items:[],more:false}:await api('list',{mine:own,page:index,q});
    mine=own;page=index;
    screen('libBrowse','题库广场');
    $('libMine').setAttribute('aria-pressed',String(mine));
    $('libPublic').setAttribute('aria-pressed',String(!mine));
    $('libPrev').disabled=!page;
    $('libNext').disabled=!more;
    $('libPages').hidden=!page&&!more;
    $('libPage').textContent='第 '+(page+1)+' 页';
    const grid=$('libGrid');
    grid.replaceChildren();
    if(!items.length)grid.textContent=q?'没有匹配的题库，换个关键词试试。':mine?'还没有作品，点「＋ 新建」保存第一套牌吧。':'还没有公开题库，来发布第一套吧！';
    for(const item of items){
      const btn=document.createElement('button');
      btn.className='libCard';
      btn.innerHTML='<span>'+(item.published?'公开':'私有')+' · '+item.size+' 张</span><b>'+esc(item.title)+'</b><small>'+esc(item.author)+' · 预览 ›</small>';
      btn.onclick=()=>run(async()=>detail(await api('read',{id:item.id})));
      grid.append(btn);
    }
  }
  function detail(item){
    current=item;
    screen('libDetail','题库预览');
    $('libName').textContent=item.title;
    $('libInfo').textContent=item.author+' · '+item.size+' 张 · '+(item.published?'公开':'私有');
    $('libChips').replaceChildren(...item.words.map(w=>{
      const chip=document.createElement('span');chip.textContent=w;return chip;
    }));
    $('libEdit').hidden=!item.mine;
    $('libNickRow').hidden=!!state||item.size<8;
    $('libNick').value=$('nick').value;
    $('libUse').disabled=item.size<8;
    $('libUse').textContent=state?'应用到房间':'用这套开房';
    $('libRule').textContent=item.size<8?'再添 '+(8-item.size)+' 张就能玩了。':item.size>24?'每局随机抽 24 张，下一局重新抽取。':'每局使用全部牌。';
  }
  const words=()=>$('libWords').value.split(/\r?\n/).map(w=>w.trim()).filter(Boolean);
  function count(){
    const arr=words(),unique=new Set(arr.map(x=>x.toLowerCase()));
    const error=arr.length>500?'最多 500 张':arr.some(w=>w.length>16)?'牌名超过 16 字':arr.length!==unique.size?'有重复牌名':'';
    $('libCount').textContent=arr.length+' / 500 张 '+error;
    $('libUnique').hidden=arr.length===unique.size;
    $('libSave').disabled=!!error||!arr.length;
    $('libPublish').disabled=!!error||arr.length<8;
  }
  function edit(item,copy=false){
    current=copy?null:item;
    requestId=crypto.randomUUID();
    msg.textContent='';
    screen('libForm',current?'编辑题库':'新建题库');
    $('libHeading').value=item?.title||'';
    $('libAuthor').value=current?.author||$('nick').value.trim()||'匿名玩家';
    $('libWords').value=item?.words.join('\n')||'';
    $('libDelete').hidden=!current;
    $('libSave').textContent=current?.published?'撤回并保存':'存为私有';
    $('libPublish').textContent=current?.published?'更新公开版':'公开发布';
    count();
  }
  function save(published){
    run(async()=>{
      const title=$('libHeading').value.trim(),author=$('libAuthor').value.trim();
      if(!title||!author)throw Error('请填写题库名和署名');
      const data={id:current?.id,revision:current?.revision,requestId,title,author,words:words(),published};
      const result=await api('save',data);
      detail({...result,words:data.words,mine:true});
      $('libTitle').textContent=published?'已公开':'已保存 · 仅自己可见';
      mine=true;$('libQuery').value='';
      page=0;
    });
  }
  const discard=()=>!loading&&(!dirty||confirm('放弃尚未保存的修改？'));
  box.oncancel=e=>{if(!discard())e.preventDefault()};
  $('libClose').onclick=()=>{if(discard())box.close()};
  for(const btn of box.querySelectorAll('.libBack'))btn.onclick=()=>{if(discard())run(()=>list(mine,page))};
  $('libForm').oninput=()=>{dirty=true;count()};
  $('libUnique').onclick=()=>{
    const seen=new Set();
    $('libWords').value=words().filter(w=>{const k=w.toLowerCase();if(seen.has(k))return false;seen.add(k);return true}).join('\n');
    dirty=true;count();
  };
  $('libSave').onclick=()=>save(false);
  $('libPublish').onclick=()=>save(true);
  $('libDelete').onclick=()=>{
    if(confirm('删除这套题库？其他玩家也将无法再选择它。'))run(async()=>{
      await api('delete',{id:current.id,revision:current.revision});
      dirty=false;await list(true);
    });
  };
  $('libNew').onclick=()=>{msg.textContent='';edit(null)};
  $('libEdit').onclick=()=>edit(current);
  $('libCopy').onclick=()=>edit(current,true);
  $('libPublic').onclick=()=>{$('libQuery').value='';run(()=>list(false))};
  $('libMine').onclick=()=>{$('libQuery').value='';run(()=>list(true))};
  $('libSearch').onsubmit=e=>{e.preventDefault();run(()=>list())};
  $('libPrev').onclick=()=>run(()=>list(mine,page-1));
  $('libNext').onclick=()=>run(()=>list(mine,page+1));
  $('libUse').onclick=()=>run(async()=>{
    const library={title:current.title,words:current.words};
    const name=$('libNick').value.trim();
    if(!state&&!name){throw Error('请填写开房昵称')}
    if(!state){$('nick').value=name;localStorage.identityName=name}
    if(!await send(state?'deck':'create',{library,name}))throw Error('应用未确认，请检查房间状态后重试');
    box.close();
  });
  function open(){
    $('libQuery').value='';
    $('libPages').hidden=true;
    screen('libBrowse','题库广场');
    $('libGrid').replaceChildren();
    box.showModal();
    run(()=>list(false));
  }
  $('libOpen').onclick=open;
  $('game').addEventListener('click',e=>{if(e.target.id==='libRoom')open()});
  $('libFromEditor').onclick=()=>{
    box.showModal();msg.textContent='';
    edit({title:preset?.title||state?.libraryTitle||'',words:names()},true);
    dirty=true;
  };
})();

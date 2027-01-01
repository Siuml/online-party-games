import { bodyLimit } from 'hono/body-limit';

const fields='id,title,author,size,published,revision,updated';
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const isId=x=>typeof x==='string'&&uuid.test(x);
const valid=(x,max)=>typeof x==='string' && x.trim() && x.length<=max && !/[\u0000-\u001f\u007f]/.test(x);

export function validWords(words,min){
  return Array.isArray(words) && words.length>=min && words.length<=500 &&
    words.every(w=>valid(w,16) && w===w.trim()) &&
    new Set(words.map(w=>w.toLowerCase())).size===words.length;
}

export function registerLibrary(app){
  app.post('/api/identity/library',bodyLimit({maxSize:65536,onError:c=>c.json({error:'内容太长'},413)}),async c=>{
    c.header('Cache-Control','no-store');
    const fail=(error,status=400)=>c.json({error},status);
    const b=await c.req.json().catch(()=>null);
    if(!b || typeof b.action!=='string')return fail('请求无效');
    const key=c.req.header('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const owner=key?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))),v=>v.toString(16).padStart(2,'0')).join(''):'';
    const db=c.env.DB;
    try{
      if(b.action==='list'){
        if(b.mine && !owner)return fail('需要本机管理凭证',401);
        if(typeof b.q!=='string'||b.q.length>40||!Number.isSafeInteger(b.page)||b.page<0||b.page>10000)return fail('搜索条件无效');
        const where=b.mine?'owner=?':'published=1';
        const args=b.mine?[owner]:[];
        const {results}=await db.prepare(`SELECT ${fields} FROM identity_library WHERE deleted=0 AND ${where}
          AND instr(lower(title||' '||author),lower(?))>0 ORDER BY updated DESC,id LIMIT 13 OFFSET ?`)
          .bind(...args,b.q.trim(),b.page*12).all();
        return c.json({items:results.slice(0,12),more:results.length>12});
      }
      if(b.action==='read' && isId(b.id)){
        const row=await db.prepare(`SELECT ${fields},words,owner=? AS mine FROM identity_library
          WHERE id=? AND deleted=0 AND (published=1 OR owner=?)`).bind(owner,b.id,owner).first();
        return row?c.json({...row,words:JSON.parse(row.words)}):fail('题库已撤回或不存在',404);
      }
      if(!owner)return fail('需要本机管理凭证',401);
      if(b.id && (!isId(b.id)||!Number.isSafeInteger(b.revision)))return fail('题库版本无效');
      const now=Date.now();
      let row;
      if(b.action==='delete' && b.id){
        row=await db.prepare('UPDATE identity_library SET deleted=1,published=0,revision=revision+1,updated=? WHERE id=? AND owner=? AND revision=? AND deleted=0 RETURNING id')
          .bind(now,b.id,owner,b.revision).first();
      }else if(b.action==='save'){
        if(!valid(b.title,30)||!valid(b.author,12)||typeof b.published!=='boolean')return fail('请检查标题与署名');
        if(!validWords(b.words,b.published?8:1))return fail('请检查张数、重复项及牌名长度');
        const values=[b.title.trim(),b.author.trim(),JSON.stringify(b.words),b.words.length,Number(b.published),now];
        if(b.id){
          row=await db.prepare(`UPDATE identity_library SET title=?,author=?,words=?,size=?,published=?,updated=?,revision=revision+1
            WHERE id=? AND owner=? AND revision=? AND deleted=0 RETURNING ${fields}`).bind(...values,b.id,owner,b.revision).first();
        }else{
          if(!isId(b.requestId))return fail('缺少保存编号');
          await db.prepare(`INSERT INTO identity_library (id,owner,request_id,title,author,words,size,published,updated)
            VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,request_id) DO NOTHING`).bind(crypto.randomUUID(),owner,b.requestId,...values).run();
          row=await db.prepare(`SELECT ${fields} FROM identity_library WHERE owner=? AND request_id=? AND deleted=0`).bind(owner,b.requestId).first();
        }
      }else return fail('操作无效');
      return row?c.json(row):fail('无法修改：请检查管理权或重新打开最新版本',409);
    }catch(e){
      console.error('identity library',e.name);
      return fail('题库暂时无法访问，请稍后重试',503);
    }
  });
}

/* Сервер-посредник для поиска роликов YouTube (Cloudflare Workers).
   Ключ YouTube хранится здесь как секрет YT_KEY и не попадает в код сайта.
   Настройки (Settings → Variables and Secrets):
     YT_KEY           — секрет: ключ YouTube Data API v3
     ALLOWED_ORIGINS  — адрес сайта плеера, например https://login.github.io (несколько — через запятую)
   Необязательно: KV-хранилище с именем CACHE — найденные ролики запоминаются на 30 дней для всех слушателей,
   и квота YouTube тратится один раз на трек, а не на каждого человека. */
const json=(o,s,h)=>new Response(JSON.stringify(o),{status:s||200,headers:Object.assign({'Content-Type':'application/json; charset=utf-8'},h||{})});
const YT='https://www.googleapis.com/youtube/v3/';
async function yt(env,p,params){
  const u=new URL(YT+p);for(const k in params)u.searchParams.set(k,params[k]);u.searchParams.set('key',env.YT_KEY);
  const r=await fetch(u.href);const j=await r.json().catch(()=>({}));
  if(!r.ok){const er=j.error||{};const e=new Error(er.message||('HTTP '+r.status));e.status=r.status;
    e.reason=String((er.errors&&er.errors[0]&&er.errors[0].reason)||(er.details&&er.details[0]&&er.details[0].reason)||er.status||'');throw e}
  return j}
async function check(env,ids){if(!ids.length)return'';
  const j=await yt(env,'videos',{part:'status',id:ids.join(',')});
  const ok=new Set((j.items||[]).filter(v=>v&&v.status&&v.status.embeddable!==false&&!v.status.madeForKids&&v.status.privacyStatus!=='private'&&v.status.uploadStatus!=='rejected').map(v=>v.id));
  return ids.find(i=>ok.has(i))||''}
export default{async fetch(req,env,ctx){
  const url=new URL(req.url),origin=req.headers.get('Origin')||'';
  const allowed=String(env.ALLOWED_ORIGINS||'').split(',').map(s=>s.trim().replace(/\/+$/,'')).filter(Boolean);
  const okOrigin=!allowed.length||allowed.includes(origin);
  const cors={'Access-Control-Allow-Origin':okOrigin&&origin?origin:(allowed[0]||'*'),'Access-Control-Allow-Methods':'GET, OPTIONS','Vary':'Origin'};
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
  if(url.pathname==='/'||url.pathname==='/health')return json({ok:true,key:!!env.YT_KEY,cache:!!env.CACHE,origins:allowed},200,cors);
  if(url.pathname!=='/find')return json({error:'not_found'},404,cors);
  if(!okOrigin)return json({error:'origin',message:'Этот сайт не указан в ALLOWED_ORIGINS'},403,cors);
  if(!env.YT_KEY)return json({error:'no_key',message:'На сервере не задан секрет YT_KEY'},500,cors);
  const q=(url.searchParams.get('q')||'').trim().slice(0,200),pre=(url.searchParams.get('pre')||'').replace(/[^\w-]/g,'').slice(0,20);
  if(!q&&!pre)return json({error:'bad_request',message:'Нет запроса'},400,cors);
  const ck='v1|'+q.toLowerCase()+'|'+pre;
  if(env.CACHE){const hit=await env.CACHE.get(ck);if(hit!==null)return json({id:hit,cached:true},200,cors)}
  try{
    let id=pre?await check(env,[pre]):'';
    if(!id&&q){const s=await yt(env,'search',{part:'id',type:'video',videoEmbeddable:'true',videoCategoryId:'10',maxResults:'5',q});
      id=await check(env,(s.items||[]).map(x=>x&&x.id&&x.id.videoId).filter(Boolean))}
    if(env.CACHE)ctx.waitUntil(env.CACHE.put(ck,id,{expirationTtl:id?2592000:86400}));
    return json({id},200,cors)}
  catch(e){return json({error:e.reason||'youtube',status:e.status||500,message:e.message},e.status===403?403:502,cors)}
}};

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import {hedgedFetch,isRead,readOnlyFunctions} from './hedged-fetch.js'
import {authorize,_resetAuthCache} from './auth.js'
import {cadenceReport} from './scalency-cadence.js'
import {scalencyHandler} from './scalency-workspace.js'
import {smallPhoto} from '../src/lib/smallPhoto.js'
import {fillBackgroundPreviews,readPhotos} from './account-photos.js'
import {readStoredHealth} from './scalency-account-health.js'
import {preloadScreens} from '../src/lib/preloadScreens.js'

const wait=ms=>new Promise(r=>setTimeout(r,ms))
const answer=()=>{const r={headers:{},status(c){r.code=c;return r},json(b){r.body=b;return r},setHeader(k,v){r.headers[k]=v}};return r}

test('une lecture par fonction de base est relancée si elle bloque, jamais une fonction qui écrit',async()=>{
  const count=async name=>{let calls=0;const url='https://base/rest/v1/rpc/'+name
    await hedgedFetch(async()=>{calls++;await wait(calls===1?80:5);return new Response('{}')},{delay:15})(url,{method:'POST',body:'{}'});return calls}
  assert.equal(await count('scalency_daily_capacity'),2)
  for(const name of ['scalency_set_cadence','scalency_accept_limited_lot','save_sales_sku'])assert.equal(await count(name),1,name)
  assert.equal(isRead('POST','https://base/rest/v1/listing_drafts'),false)
  assert.equal(isRead('DELETE','https://base/rest/v1/rpc/scalency_finance'),false)
})
test('chaque fonction relancée est déclarée en lecture seule dans sa dernière version',()=>{
  const dir=new URL('../supabase/migrations/',import.meta.url),last={}
  for(const file of fs.readdirSync(dir).sort())for(const m of fs.readFileSync(new URL(file,dir),'utf8')
    .matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_]+)\s*\(([\s\S]*?)\$([a-z_]*)\$([\s\S]*?)\$\3\$([^;]*);/gi))last[m[1]]=m[2]+m[5]
  for(const name of readOnlyFunctions)assert.match(last[name]||'',/\b(stable|immutable)\b/i,name)
})

const uid='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222'
const token=sub=>'h.'+Buffer.from(JSON.stringify({sub,exp:Date.now()/1000+3600})).toString('base64url')+'.s'
async function signIn(t,sub,{valid=true}={}){
  process.env.VITE_SUPABASE_URL='https://base.test';process.env.SUPABASE_SERVICE_ROLE_KEY='cle';_resetAuthCache()
  const original=globalThis.fetch,order=[];let running=0,together=0
  t.after(()=>{globalThis.fetch=original;_resetAuthCache()})
  globalThis.fetch=async url=>{url=String(url);together=Math.max(together,++running);order.push(url);await wait(15);running--
    if(url.includes('/auth/v1/user'))return valid?Response.json({id:uid,aud:'authenticated'}):Response.json({message:'invalide'},{status:401})
    return Response.json({role:url.includes(other)?'admin':'stock'})}
  const res=answer(),auth=await authorize({headers:{authorization:'Bearer '+token(sub)}},res,['admin','stock'])
  return {auth,res,together}
}
test('la session et le rôle sont lus ensemble',async t=>{
  const {auth,together}=await signIn(t,uid);assert.equal(auth.role,'stock');assert.equal(together,2)
})
test('le rôle annoncé par le jeton d’une autre personne n’est jamais pris',async t=>{
  assert.equal((await signIn(t,other)).auth.role,'stock')
})
test('un jeton refusé ne donne aucun accès, même si un rôle a été lu',async t=>{
  const {auth,res}=await signIn(t,other,{valid:false});assert.equal(auth,null);assert.equal(res.code,401)
})

const planning=day=>({accounts:[{account:'b',login:'brune',queued:2,capacity:{day,remaining:3,day_limit:5}},{account:'a',login:'alice',queued:0,capacity:{day,remaining:1,day_limit:4}}],rows:[],total:0,pageSize:40})
test('le rythme de tous les comptes tient en une seule requête, rangé par pseudo',async()=>{
  const calls=[],db={rpc:async(name,p)=>{calls.push(name);return {data:planning(p.p_day),error:null}}}
  const rows=await cadenceReport(db,uid,'2026-12-20')
  assert.deepEqual(calls,['scalency_publication_planning'])
  assert.deepEqual(rows.map(r=>[r.account,r.login,r.remaining,r.queued]),[['a','alice',1,0],['b','brune',3,2]])
})
test('la première réponse du rythme et du planning n’attend pas Scalency',async t=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original})
  globalThis.fetch=async()=>{throw Error('Scalency ne doit pas être appelé')}
  const db={rpc:async(name,p)=>({data:planning(p.p_day),error:null}),from(){throw Error('aucune synchronisation')}}
  for(const query of [{view:'cadence',quick:'1'},{view:'publication-planning',quick:'1',day:'2026-12-20',filter:'planned'}]){
    const res=answer();await scalencyHandler({method:'GET',query},res,{db,user:{id:uid},role:'admin'})
    assert.equal((res.body.accounts||res.body).length,2)
  }
})

test('planning : toutes les lignes du jour sont lues, sans doublon, seulement quand la page les demande',async()=>{
  const lines=Array.from({length:95},(_,n)=>({account:'a',id:String(n)})),asked=[]
  const db={rpc:async(name,p)=>{asked.push(p.p_page);return {data:{accounts:[],total:95,pageSize:40,rows:p.p_page===1?[lines[39],...lines.slice(41,80)]:lines.slice(p.p_page*40,p.p_page*40+40)},error:null}},from(){throw Error('aucune synchronisation')}}
  const read=async more=>{const res=answer();await scalencyHandler({method:'GET',query:{view:'publication-planning',quick:'1',day:'2026-12-20',filter:'planned',...more}},res,{db,user:{id:uid},role:'admin'});return res.body.rows}
  const all=await read({all:'1'})
  assert.deepEqual(asked.splice(0).sort(),[0,1,2]);assert.equal(all.length,94);assert.equal(new Set(all.map(r=>r.id)).size,94)
  assert.equal((await read({page:'2'})).length,15);assert.deepEqual(asked,[2])
})
test('la liste provisoire des comptes vient de la base, garde les bannissements et n’écrit rien',async t=>{
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original});globalThis.fetch=async()=>{throw Error('Scalency ne doit pas être appelé')}
  const agent={paused:false,paused_until:null},checked_at='2026-12-20T10:00:00Z'
  const tables={scalency_records:[{remote_id:'vt-1',payload:{login:'ok',linked:true,agent}},{remote_id:'vt-2',payload:{login:'banni',linked:true,agent}}],
    scalency_sync:{updated_at:checked_at},vinted_accounts:[{id:uid,pseudo:'banni',statut:'actif'}]}
  const db={from(name){let prefix='';const b={like:(k,p)=>{prefix=p;return b},maybeSingle:async()=>({data:tables[name]}),
      range:async()=>({data:tables[name],count:tables[name].length}),
      then:(ok,ko)=>Promise.resolve({data:name==='scalency_settings'?(prefix.startsWith('profile-ban:')?[{id:'profile-ban:vt-2',value:{status:'banned',checked_at}}]:[]):tables[name],count:tables[name]?.length}).then(ok,ko)}
    for(const k of ['select','eq','is','in','order','limit'])b[k]=()=>b
    for(const k of ['update','insert','upsert','delete'])b[k]=()=>{throw Error('aucune écriture')}
    return b}}
  const report=await readStoredHealth(db)
  assert.equal(report.partial,true);assert.equal(report.checkedAt,checked_at)
  assert.deepEqual(report.accounts.map(a=>[a.id,a.block?.kind||null]),[['vt-1',null],['vt-2','banned']])
})

test('les photos SHEIN sont demandées en taille moyenne, les autres restent telles quelles',()=>{
  const base='https://img.ltwebstatic.com/v4/j/pi/a/b1'
  assert.equal(smallPhoto(base+'_thumbnail_900x.webp'),base+'_thumbnail_405x552.webp')
  assert.equal(smallPhoto(base+'.jpg'),base+'_thumbnail_405x552.jpg')
  for(const same of [base+'_thumbnail_220x293.webp',base+'_thumbnail_405x552.webp','https://img.ltwebstatic.com.evil.test/x.jpg','https://images1.vinted.net/t/x.webp',undefined,''])assert.equal(smallPhoto(same),same)
})

test('les aperçus des fonds sont faits trois par trois et l’original reste disponible',async()=>{
  const rows=[1,2,3,4].map(n=>({id:String(n),title:'Fond '+n,image_path:'account-photos/speed'+n+'.png'})),made=new Set()
  const bucket={createSignedUrls:async paths=>({data:paths.map(path=>({path,signedUrl:!path.startsWith('listing-thumbs/')||made.has(path)?'https://test/'+path:null}))})}
  const db={supabaseUrl:'https://apercus.test',storage:{from:()=>bucket,getBucket:async()=>({data:{public:false}})},
    from:name=>{const b={select:()=>b,order:()=>b,range:async()=>({data:name==='account_photo_profiles'?[{id:'c',background_id:'4'}]:rows})};return b}}
  const make=async(_bucket,path)=>{if(path.includes('speed1'))throw Error('fichier illisible');const key='listing-thumbs/v1/'+path+'.webp';made.add(key);return 'https://test/'+key}
  // The background of an account first, then the others; the unreadable file is skipped.
  const first=await fillBackgroundPreviews(db,0,{make,most:2})
  assert.deepEqual(first,{created:1,failed:1,next:2});assert.deepEqual([...made],['listing-thumbs/v1/account-photos/speed4.png.webp'])
  assert.deepEqual(await fillBackgroundPreviews(db,first.next,{make}),{created:2,failed:0,next:null})
  const {backgrounds}=await readPhotos(db,null,true)
  assert.match(backgrounds[3].image,/listing-thumbs/);assert.doesNotMatch(backgrounds[3].original,/listing-thumbs/)
  assert.doesNotMatch(backgrounds[0].image,/listing-thumbs/)
})

function worker(){
  const stores=new Map(),handlers={},network=[]
  const caches={keys:async()=>[...stores.keys()],delete:async n=>stores.delete(n),open:async n=>{if(!stores.has(n))stores.set(n,new Map());const s=stores.get(n)
    return {match:async k=>s.get(k)?.clone(),put:async(k,v)=>{s.set(k,v)},keys:async()=>[...s.keys()],delete:async k=>s.delete(k)}}}
  const self={addEventListener:(n,f)=>{handlers[n]=f},skipWaiting(){},clients:{claim(){}}}
  const net={status:200,type:'image/webp'}
  const fetch=async input=>{const url=input.url||input;network.push(url);return new Response(new Blob(['photo'],{type:net.type}),{status:net.status})}
  vm.runInNewContext(fs.readFileSync(new URL('../public/sw.js',import.meta.url),'utf8'),{self,caches,fetch,URL,Response,Math,console})
  async function load(url,destination='image',method='GET'){
    let reply,extra=[];handlers.fetch({request:{url,destination,method},respondWith:p=>{reply=p},waitUntil:p=>extra.push(p)})
    if(!reply)return null
    const response=await reply;await Promise.all(extra);return response
  }
  return {load,network,net,stores}
}
const signed=(path,key)=>'https://base.test/storage/v1/object/sign/creative-assets/'+path+'?token='+key
test('une photo déjà vue n’est plus retéléchargée, même avec un nouveau lien signé',async()=>{
  const w=worker()
  assert.equal((await w.load(signed('a.webp','1'))).status,200);assert.equal((await w.load(signed('a.webp','2'))).status,200)
  assert.equal(w.network.length,1)
  await w.load(signed('b.webp','1'));assert.equal(w.network.length,2)
})
test('un lien refusé n’est pas gardé ; pages, API, scripts et téléchargements ne sont jamais touchés',async()=>{
  const w=worker();w.net.status=400;await w.load(signed('a.webp','1'));w.net.status=200
  await w.load(signed('a.webp','2'));assert.equal(w.network.length,2)
  for(const [url,kind,method] of [['https://site.test/','document'],['https://site.test/api/sales','' ],[signed('a.webp','3'),''],['https://site.test/assets/x.js','script'],
    [signed('a.webp','3')+'&download=x','image'],['https://base.test/storage/v1/object/sign/bordereaux/retours-shein/1.png?token=1','image'],['https://images1.vinted.net/t/x.webp','image'],[signed('a.webp','3'),'image','POST']])assert.equal(await w.load(url,kind,method),null,url)
})

test('le code des autres pages est lu après la première, selon le rôle',async t=>{
  const previous=globalThis.navigator;t.after(()=>Object.defineProperty(globalThis,'navigator',{value:previous,configurable:true}))
  Object.defineProperty(globalThis,'navigator',{value:{},configurable:true})
  const seen=[],list=[[async()=>{seen.push('a');throw Error('coupure')}],[async()=>seen.push('b'),'admin'],[async()=>seen.push('c')]]
  preloadScreens('stock',list,work=>work());await wait(1600);assert.deepEqual(seen,['a','c'])
  seen.length=0;preloadScreens('employe',list,work=>work());const stop=preloadScreens('admin',list,work=>work());stop();await wait(1600);assert.deepEqual(seen,[])
})

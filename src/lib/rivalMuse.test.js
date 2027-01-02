import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {Module} from 'node:module'
import {fileURLToPath} from 'node:url'

// La file de Muse telle qu'elle tourne dans la page : les vrais modules, un faux serveur, aucune image payée.
const file=fileURLToPath(import.meta.url),rootDir=fileURLToPath(new URL('../..',import.meta.url))
const stubs={
  api:'export const authenticatedFetch=(...a)=>globalThis.fx.fetch(...a);export const catalogRequest=()=>{throw Error("inattendu")};export const uploadListingPhoto=(...a)=>globalThis.fx.upload(...a)',
  scalency:'export const query=()=>{throw Error("inattendu")};export const act=(...a)=>globalThis.fx.act(...a)',
  chatPhotoExtension:'export const registerExtensionPhotos=()=>{throw Error("inattendu")};export const requestPhotoExtension=(...a)=>globalThis.fx.request(...a);export const watchPhotoExtension=n=>{globalThis.fx.version&&n(globalThis.fx.version)}',
}
let code
async function load(){
  code||=(await build({stdin:{contents:"export * from './src/lib/rivalPhotos.js';export {runMuse} from './src/lib/rivalMuse.js';export {goSure} from './src/lib/rivalGo.js'",resolveDir:rootDir},bundle:true,write:false,platform:'node',format:'cjs',packages:'external',
    plugins:[{name:'fixtures',setup(b){
      b.onResolve({filter:/^\.\/(api|scalency|chatPhotoExtension)$/},a=>({path:a.path.slice(2),namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:stubs[a.path]}))
    }}]})).outputFiles[0].text
  const mod=new Module(file);mod.paths=Module._nodeModulePaths(rootDir);mod._compile(code,file)
  return mod.exports
}
const idOf=n=>'c5971cde-a614-49cb-865d-'+String(n).padStart(12,'0'),temu='https://img.kwcdn.com/product/fancy/abcdef-123.jpg',sold=['https://images1.vinted.net/t/01/a.webp?s=1','https://images1.vinted.net/t/02/b.webp?s=1']
const article=(n,plan)=>({id:idOf(n),state:'draft',count:0,fields:{title:'Lampe '+n,drop:{sale:String(n),source:{temu,sold},...(plan?{plan:{account:'a1'}}:{})}}})
const image=JSON.stringify({mime:'image/png',base64:Buffer.alloc(30,1).toString('base64')})
const key='stock-vinted:rival-jobs'
async function page({kept=new Map([['stock-vinted:rival-engine','muse']]),version=null,answer=()=>null,locks}={}){
  const events=new EventTarget(),p={kept,asked:[],uploads:0,acts:[],ext:[],answer,flying:0,most:0,
    jobs:()=>JSON.parse(kept.get(key)||'{}'),
    async until(check,why){for(let i=0;i<400;i++){if(check())return;await new Promise(r=>setTimeout(r,5))}assert.fail('attente trop longue : '+why)},
    close(){for(const k of ['window','localStorage','sessionStorage','fx'])delete globalThis[k];Object.defineProperty(globalThis,'navigator',p.nav)}}
  // Node a de vrais verrous, partagés entre les pages de ces tests : chaque page a les siens, ou aucun.
  p.nav=Object.getOwnPropertyDescriptor(globalThis,'navigator');Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks}})
  globalThis.window=events
  globalThis.localStorage={getItem:k=>kept.has(k)?kept.get(k):null,setItem:(k,v)=>{kept.set(k,String(v))},removeItem:k=>{kept.delete(k)},key:i=>[...kept.keys()][i]??null,get length(){return kept.size}}
  globalThis.sessionStorage={getItem:()=>null}
  globalThis.fx={version,
    async fetch(url,options){
      const body=JSON.parse(options.body);assert.deepEqual([url,body.action],['/api/catalog','rival-muse'])
      p.asked.push([Number(body.id.slice(-3)),body.view,body.scene]);p.flying++;p.most=Math.max(p.most,p.flying)
      await new Promise(r=>setTimeout(r,3));p.flying--
      const refused=await p.answer(body)
      return refused?new Response(JSON.stringify({error:refused[1]}),{status:refused[0]}):new Response(image)
    },
    async upload(blob){if(p.uploadFail?.())throw Error('La photo n’a pas pu être envoyée. Réessaie.');assert.equal(blob.type,'image/png');return {path:'moi/'+(++p.uploads)+'.png'}},
    async act(action,fields){p.acts.push([action,structuredClone(fields)]);if(action==='drop-go'){const refused=p.goError?.();if(refused)throw refused;return {sent:true}};if(p.actError)throw p.actError;return {deposited:true,count:fields.photos.length}},
    async request(body){p.ext.push(body.action);if(p.extFail)throw Error(p.extFail);return {}},
  }
  p.lib=await load();p.seen=[];p.lib.watchRivalPhotos(s=>p.seen.push(s));p.window=events
  return p
}
const deposits=p=>p.acts.filter(a=>a[0]==='drop-photos')

test('Muse : trois photos par annonce, la première sert de décor aux deux autres, puis dépôt et départ de l’annonce répartie',async()=>{
  const p=await page()
  try{
    const sent=[];p.window.addEventListener('stock-vinted:rival-sent',e=>sent.push(e.detail.id))
    assert.deepEqual(await p.lib.startRivalPhotos(article(1,true)),{state:'running'})
    await p.until(()=>sent.length,'départ')
    assert.deepEqual(p.asked.map(a=>a.slice(0,2)).sort(),[[1,1],[1,2],[1,3]]);assert.deepEqual(p.asked[0],[1,1,undefined])
    assert.ok(p.asked.slice(1).every(a=>a[2]==='moi/1.png'),'même décor')
    assert.equal(deposits(p).length,1);assert.equal(deposits(p)[0][1].photos.length,3);assert.equal(deposits(p)[0][1].photos[0].path,'moi/1.png')
    assert.deepEqual(p.acts.at(-1),['drop-go',{id:idOf(1)}]);assert.ok(p.jobs()[idOf(1)].closed);assert.deepEqual(p.ext,[],'l’extension n’est jamais sollicitée')
  }finally{p.close()}
})
test('annonce répartie : Scalency demande une pause à l’arrivée des photos, le départ est redemandé tout seul, même page fermée entre-temps',async()=>{
  const p=await page(),go=q=>q.acts.filter(a=>a[0]==='drop-go').length
  try{
    p.goError=()=>Object.assign(Error('Limite Scalency atteinte. Réessaie après une minute.'),{status:429})
    await p.lib.startRivalPhotos(article(1,true));await p.until(()=>go(p)===1,'premier essai');await new Promise(r=>setTimeout(r,20))
    assert.ok(JSON.parse(p.kept.get('stock-vinted:rival-go'))[idOf(1)],'le départ attendu est gardé')
  }finally{p.close()}
  // Page rouverte ailleurs que dans les Concurrents : le départ est redemandé, puis oublié.
  const q=await page({kept:p.kept})
  try{
    const sent=[];q.window.addEventListener('stock-vinted:rival-sent',e=>sent.push(e.detail.id))
    q.lib.resumeRivalPhotos();await q.until(()=>sent.length,'départ')
    assert.deepEqual([go(q),sent,q.kept.get('stock-vinted:rival-go')],[1,[idOf(1)],'{}'])
    // Annonce supprimée entre-temps : plus rien à redemander. Panne : nouvel essai après l'attente.
    await q.lib.goSure(idOf(2),async()=>{throw Object.assign(Error('introuvable'),{status:404})});assert.equal(q.kept.get('stock-vinted:rival-go'),'{}')
    let turns=0;await q.lib.goSure(idOf(3),async()=>{if(!turns++)throw Error('coupure');return {sent:true}},()=>{},5)
    await q.until(()=>turns===2&&q.kept.get('stock-vinted:rival-go')==='{}','second essai')
  }finally{q.close()}
})
test('Muse : trois annonces à la fois au plus, toutes finies, sans extension ChatGPT',async()=>{
  const p=await page()
  try{
    for(let n=1;n<=7;n++)await p.lib.startRivalPhotos(article(n))
    await p.until(()=>deposits(p).length===7,'7 dépôts')
    assert.equal(p.asked.length,21);assert.ok(p.most<=6,'images en même temps : '+p.most)
  }finally{p.close()}
})
test('Muse : page fermée en route, la file reprend sans repayer les photos déjà reçues',async()=>{
  const p=await page();let kept
  try{
    p.answer=body=>body.view===3?new Promise(()=>{}):null
    await p.lib.startRivalPhotos(article(1));await p.until(()=>Object.keys(p.jobs()[idOf(1)].photos||{}).length===2,'2 photos')
    kept=new Map(p.kept)
  }finally{p.close()}
  const q=await page({kept})
  try{
    q.lib.resumeRivalPhotos();await q.until(()=>deposits(q).length===1,'reprise')
    assert.deepEqual(q.asked,[[1,3,'moi/1.png']])
  }finally{q.close()}
})
test('Muse : crédit épuisé, toute la file s’arrête et la répartition avec elle ; un nouvel essai garde les photos reçues',async()=>{
  const p=await page()
  try{
    p.answer=body=>body.view===3?[402,'Le crédit Muse est épuisé. Recharge-le dans Vercel, puis relance.']:null
    for(let n=1;n<=5;n++)await p.lib.startRivalPhotos(article(n),{series:n>1}).catch(()=>{})
    await p.until(()=>Object.values(p.jobs()).every(j=>j.failed),'arrêt')
    assert.match(p.jobs()[idOf(5)].failed,/crédit Muse est épuisé/);assert.equal(deposits(p).length,0)
    await assert.rejects(p.lib.startRivalPhotos(article(6),{series:true}),/crédit Muse est épuisé/)
    p.answer=()=>null;const before=p.asked.length,had=Object.keys(p.jobs()[idOf(1)].photos).length
    await p.lib.startRivalPhotos(article(1));await p.until(()=>deposits(p).length===1,'relance')
    assert.equal(p.asked.length-before,3-had)
  }finally{p.close()}
})
test('Muse : une annonce refusée n’arrête pas les autres ; une annonce supprimée est oubliée',async()=>{
  const p=await page()
  try{
    p.answer=body=>body.id===idOf(1)?[422,'Muse a refusé cette image deux fois.']:body.id===idOf(2)?[404,'Cette annonce préparée n’existe plus.']:null
    for(let n=1;n<=3;n++)await p.lib.startRivalPhotos(article(n))
    await p.until(()=>deposits(p).length===1&&p.jobs()[idOf(1)].failed&&!p.jobs()[idOf(2)],'suite')
    assert.equal(deposits(p)[0][1].id,idOf(3))
  }finally{p.close()}
})
test('Muse : annuler arrête la création, rien n’est déposé ensuite',async()=>{
  const p=await page()
  try{
    let free;p.answer=()=>new Promise(r=>{free=()=>r(null)})
    await p.lib.startRivalPhotos(article(1));await p.until(()=>free,'demande')
    await p.lib.cancelRivalPhotos(idOf(1));free();await new Promise(r=>setTimeout(r,40))
    assert.deepEqual([p.asked.length,p.uploads,p.acts,p.jobs()],[1,0,[],{}])
  }finally{p.close()}
})
test('Muse : serveur occupé au dépôt, seule cette annonce échoue ; une photo payée est renvoyée jusqu’à arriver',async()=>{
  const p=await page()
  try{
    p.actError=Object.assign(Error('Réessaie plus tard.'),{status:503})
    await p.lib.startRivalPhotos(article(1));await p.until(()=>p.jobs()[idOf(1)].failed,'échec')
    p.actError=null
    await p.lib.startRivalPhotos(article(2),{series:true});await p.until(()=>deposits(p).length===2,'suivante')
  }finally{p.close()}
  const q=await page()
  try{
    let left=2;q.uploadFail=()=>left-->0
    q.kept.set(key,JSON.stringify({[idOf(1)]:{by:'muse',token:'muse',reference:'r',at:Date.now(),source:'x'}}))
    q.lib.runMuse({wait:async()=>{}});await q.until(()=>deposits(q).length===1,'envois')
    assert.equal(q.asked.length,3,'aucune image redemandée')
  }finally{q.close()}
})
test('Muse : trop de demandes, la même attend une minute puis repart, sans arrêter la file',async()=>{
  const p=await page()
  try{
    let left=1;const waits=[];p.answer=()=>left-->0?[429,'Muse reçoit trop de demandes. Attends une minute, puis relance.']:null
    p.kept.set(key,JSON.stringify({[idOf(1)]:{by:'muse',token:'muse',reference:'r',at:Date.now(),source:'x'}}))
    p.lib.runMuse({wait:async ms=>{waits.push(ms)}});await p.until(()=>deposits(p).length===1,'dépôt')
    assert.deepEqual([waits,p.asked.length],[[60000],4])
  }finally{p.close()}
})
test('Muse : deux onglets, un seul travaille ; le second prend la suite quand le premier se ferme',async()=>{
  const line=[];const locks={request:(_n,work)=>new Promise(r=>line.push(()=>Promise.resolve(work()).then(r)))}
  const p=await page({locks})
  try{
    await p.lib.startRivalPhotos(article(1));await p.lib.startRivalPhotos(article(2));await new Promise(r=>setTimeout(r,30))
    assert.deepEqual([line.length,p.asked.length],[1,0]);line[0]()
    await p.until(()=>deposits(p).length===2,'suite')
  }finally{p.close()}
})
test('Muse après ChatGPT sur la même annonce : l’extension oublie d’abord ; si elle refuse, rien ne part',async()=>{
  const p=await page({version:'1.7.4'})
  try{
    const old={token:'t',reference:'r0',sku:'S',at:Date.now()};p.kept.set(key,JSON.stringify({[idOf(1)]:old}));p.kept.set('stock-vinted:photo-grant:t',JSON.stringify({id:idOf(1),created:Date.now()}))
    p.extFail='Le message est en train de partir.'
    await assert.rejects(p.lib.startRivalPhotos(article(1)),/en train de partir/);assert.deepEqual([p.jobs()[idOf(1)],p.asked.length],[old,0])
    p.extFail='';p.ext.length=0
    await p.lib.startRivalPhotos(article(1));p.lib.resumeRivalPhotos();assert.ok(!p.kept.has('stock-vinted:photo-grant:t'))
    await p.until(()=>deposits(p).length===1,'dépôt')
    assert.deepEqual(p.ext,['reset'],'l’extension n’est jamais interrogée sur une création de Muse')
  }finally{p.close()}
})

test('Muse : une annonce vendue avec 1 ou 2 photos ne demande que 1 ou 2 images',async()=>{
  for(const shots of [1,2]){
    const p=await page()
    try{
      const a=article(1),got=[];a.fields.drop.source={temu,sold,shots}
      p.window.addEventListener('stock-vinted:rival-deposited',e=>got.push([e.detail.count,e.detail.expected]))
      await p.lib.startRivalPhotos(a);assert.equal(p.jobs()[idOf(1)].shots,shots)
      await p.until(()=>got.length,'dépôt');await new Promise(r=>setTimeout(r,30))
      assert.deepEqual(p.asked.map(x=>x.slice(0,2)).sort(),Array.from({length:shots},(_,i)=>[1,i+1]))
      assert.equal(deposits(p).length,1);assert.equal(deposits(p)[0][1].photos.length,shots);assert.equal(p.uploads,shots);assert.deepEqual(got,[[shots,shots]])
    }finally{p.close()}
  }
})

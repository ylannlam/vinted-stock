import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

const file=fileURLToPath(import.meta.url),require=createRequire(file)
const uid=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0')
// The site talks to a fake extension: a queue, one robe being prepared, robes already in ChatGPT.
async function load(entry){
  const compiled=await build({entryPoints:[fileURLToPath(new URL(entry,import.meta.url))],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',
    loader:{'.css':'empty'},define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(b){
      b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'api',namespace:'fixture'}))
      b.onResolve({filter:/\/chatPhotoExtension$/},()=>({path:'extension',namespace:'fixture'}))
      b.onResolve({filter:/^\.\/PhotoExtensionJournal$/},()=>({path:'journal',namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='journal'?'export default ()=>null'
        :path==='api'?'export const catalogRequest=(...a)=>globalThis.siteRequest(...a);export const authenticatedFetch=()=>{throw Error("image")};export const uploadListingPhoto=async()=>({})'
        :'export const requestPhotoExtension=r=>globalThis.extensionRequest(r);export const watchPhotoExtension=n=>{n("1.7.2");return ()=>{}};export const registerExtensionPhotos=(token,id,read,confirm)=>{globalThis.photoReaders?.set(id,{read,confirm});return {started(){},release(){}}};export const watchPhotoDiagnostics=()=>()=>{}'}))
    }}]})
  const mod=new Module(file);mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('..',import.meta.url)));mod._compile(compiled.outputFiles[0].text,file)
  return mod.exports
}
function fakeExtension(states){
  const reset=[],calls=[]
  globalThis.extensionRequest=async req=>{
    calls.push(req)
    if(req.action==='status'){assert.ok(req.ids.length<=100);return Object.fromEntries(req.ids.map(id=>[id,{...(states[id]||{state:'ready'})}]))}
    if(req.action==='reset'){
      if(states[req.id]?.leaving){states[req.id].leaving--;throw Error('Le message de cette robe est en train de partir.')}
      // Seule exception : une robe dont « Refaire les photos » a été demandé (marquée redo dans ces tests).
      assert.ok(states[req.id]?.state==='running'||states[req.id]?.redo,'une robe déjà envoyée ne doit jamais être remise à zéro')
      reset.push(req.id);delete states[req.id];return {state:'ready'}
    }
    if(req.action==='run'){states[req.id]={state:'running'};return {state:'running'}}
    throw Error('action '+req.action)
  }
  return {reset,calls}
}
const now={wait:async()=>{}}

test('arrêt : toute la file est reprise, la dernière robe d’abord ; les robes déjà dans ChatGPT ne sont pas touchées',async()=>{
  const {stopQueue,noteAccepted}=await load('../src/lib/photoStop.js')
  const states={[uid(1)]:{state:'sent'},[uid(2)]:{state:'running'},[uid(3)]:{state:'running'},[uid(4)]:{state:'running'}},ext=fakeExtension(states)
  for(let n=1;n<=4;n++)noteAccepted(uid(n))
  assert.deepEqual(await stopQueue([],now),[uid(4),uid(3),uid(2)])
  assert.deepEqual(ext.reset,[uid(4),uid(3),uid(2)])
  assert.deepEqual(states,{[uid(1)]:{state:'sent'}})
})

test('une robe en train de partir est revue : envoyée, elle est laissée ; non partie, elle est arrêtée',async()=>{
  const {stopQueue,noteAccepted}=await load('../src/lib/photoStop.js')
  const states={[uid(1)]:{state:'running',leaving:99},[uid(2)]:{state:'running',leaving:2}};fakeExtension(states)
  noteAccepted(uid(1));noteAccepted(uid(2))
  let turns=0
  const stopped=await stopQueue([],{wait:async()=>{if(++turns===3)states[uid(1)]={state:'submitted'}}})
  assert.deepEqual(stopped,[uid(2)]);assert.equal(states[uid(1)].state,'submitted')
})

test('une robe remise à l’extension au moment même de l’arrêt est reprise aussi',async()=>{
  const {stopQueue,noteAccepted,trackLaunch}=await load('../src/lib/photoStop.js')
  const states={},ext=fakeExtension(states)
  let hand
  trackLaunch(new Promise(resolve=>{hand=()=>{states[uid(9)]={state:'running'};noteAccepted(uid(9));resolve()}}))
  const done=stopQueue([],now)
  hand()
  assert.deepEqual(await done,[uid(9)]);assert.deepEqual(ext.reset,[uid(9)])
})

test('seul un arrêt postérieur à la première lecture compte',async()=>{
  const {newStop,knownStop}=await load('../src/lib/photoStop.js')
  assert.equal(newStop('2026-12-20T10:00:00Z'),false);assert.equal(newStop('2026-12-20T10:00:00Z'),false)
  assert.equal(newStop('2026-12-20T11:00:00Z'),true);assert.equal(newStop('2026-12-20T11:00:00Z'),false)
  assert.equal(newStop(null),false)
  knownStop('2026-12-20T12:00:00Z');assert.equal(newStop('2026-12-20T12:00:00Z'),false)
})

async function screen(t,{states={},chain=true,rows=[1,2,3],all=rows,site,loadAll,photo='https://img.test/a.jpg',photos=[],views,rowMore=()=>({}),resources=async()=>({background:'/fond.png',front:'Génère 2 photos'})}={}){
  const {window}=parseHTML('<html><body><main id="root"></main></body></html>'),store=new Map([['photo-chain',JSON.stringify(chain)]])
  window.location={hash:'#alicia/preparations',reload(){throw Error('rechargement')}}
  const keep={setInterval:globalThis.setInterval,setTimeout:globalThis.setTimeout}
  Object.assign(globalThis,{window,document:window.document,CustomEvent:window.CustomEvent,IS_REACT_ACT_ENVIRONMENT:true,
    localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},sessionStorage:{getItem:()=>null,setItem(){}}})
  const ext=fakeExtension(states),posts=[],ticks=[],readers=new Map()
  globalThis.setInterval=(run,ms)=>{ticks.push({run,ms});return ticks.length}
  // Les longues attentes de la page ne retiennent pas la fin des tests.
  globalThis.setTimeout=(run,ms,...a)=>{const id=keep.setTimeout(run,ms,...a);if(ms>=30000)id.unref();return id}
  const server={stop_at:null}
  globalThis.siteRequest=async(method,body,query)=>{
    if(method==='POST')posts.push(body)
    const own=await site?.(method,body,query,server)
    if(own)return own
    if(query?.includes('view=photo-chain'))return {restart_at:null,stop_at:server.stop_at}
    if(query?.includes('view=pricing'))return {pricing:null}
    if(body?.action==='photo-chain-lease')return server.stop_at?{mine:false,stopped:server.stop_at}:{mine:true}
    if(body?.action==='photo-chain-stop'){
      if(body.resume){server.stop_at=null;return {stop_at:null}}
      if(body.ack)return {ok:true}
      server.stop_at='2026-12-20T18:00:00.000Z';return {stop_at:server.stop_at}
    }
    throw Error('requête '+JSON.stringify(body||query))
  }
  const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
  const robot=await load('../src/components/PhotoRobot.jsx')
  const make=n=>({id:uid(n),sku:'SKU-'+n,size_label:'L',account:rows.includes(n)?'a':'b',product:{title:'Robe '+n},...rowMore(n)}),list=rows.map(make),every=all.map(make),read=[]
  const settle=async(ms=30)=>{await act(async()=>{await new Promise(r=>keep.setTimeout(r,ms))})}
  // Ce que le robot annonce « généré » à la page (la vraie page marque alors la robe « Images générées »).
  const generated=[],onGenerated=ids=>{generated.push(...ids)}
  const show=()=>act(async()=>root.render(createElement(robot.default,{rows:[...list],onGenerated,allCount:every.length,accountName:id=>id==='b'?'compte autre':'',getTask:async id=>{read.push(id);return {sku:every.find(r=>r.id===id).sku,size:'L',product:{id:'p',photo_url:photo,photos}}},
    getResources:id=>resources(id),...(views&&{getViews:id=>views(id)}),loadAllRows:async accept=>loadAll?loadAll(every,accept):every})))
  // Une robe de plus dans la file : la page se redessine avec le nouveau total.
  const add=async n=>{every.push(make(n));list.push(make(n));await show()}
  await show()
  await settle()
  t.after(async()=>{await act(async()=>root.unmount());Object.assign(globalThis,keep)
    for(const k of ['window','document','CustomEvent','IS_REACT_ACT_ENVIRONMENT','localStorage','sessionStorage','siteRequest','extensionRequest','photoReaders'])delete globalThis[k]})
  const button=name=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(name))
  globalThis.photoReaders=readers
  return {act,settle,ext,posts,ticks,read,add,store,server,states,button,readers,generated,text:()=>document.body.textContent,click:async name=>{await act(async()=>button(name).click());await settle()}}
}

test('bouton « Arrêter la génération » : la file s’arrête, l’automatique se coupe partout, puis on peut reprendre',async t=>{
  const ui=await screen(t,{states:{[uid(1)]:{state:'sent'},[uid(2)]:{state:'running'},[uid(3)]:{state:'running'}}})
  assert.ok(ui.button('Arrêter la génération'))
  await ui.click('Arrêter la génération')
  assert.deepEqual([...ui.ext.reset].sort(),[uid(2),uid(3)])
  assert.equal(JSON.parse(ui.store.get('photo-chain')),false)
  assert.deepEqual(ui.posts.filter(p=>p.action==='photo-chain-stop'),[{action:'photo-chain-stop'},{action:'photo-chain-stop',ack:ui.server.stop_at}])
  assert.match(ui.text(),/Génération arrêtée\. 2 robes pas encore envoyées restent à préparer\. 1 robe déjà envoyée à ChatGPT se termine/)
  await ui.settle(1100)
  assert.equal(ui.button('Arrêter la génération'),undefined,'plus rien à arrêter')
  await ui.click('Reprendre la génération automatique')
  assert.equal(ui.server.stop_at,null);assert.equal(JSON.parse(ui.store.get('photo-chain')),true)
  assert.ok(ui.button('Arrêter la génération'))
})

test('lancement à la main, automatique coupé : le bouton apparaît et arrête les robes en attente',async t=>{
  const ui=await screen(t,{chain:false})
  assert.equal(ui.button('Arrêter la génération'),undefined)
  ui.states[uid(1)]={state:'running'}
  await ui.settle(1100)
  await ui.click('Arrêter la génération')
  assert.deepEqual(ui.ext.reset,[uid(1)])
})

test('arrêt demandé depuis le téléphone ou un autre ordinateur : cette page s’arrête et le confirme',async t=>{
  const ui=await screen(t,{states:{[uid(2)]:{state:'running'}}})
  ui.server.stop_at='2026-12-20T19:00:00.000Z'
  await ui.act(async()=>{await Promise.all(ui.ticks.filter(x=>x.ms===20000).map(x=>x.run()))});await ui.settle()
  assert.deepEqual(ui.ext.reset,[uid(2)]);assert.equal(JSON.parse(ui.store.get('photo-chain')),false)
  assert.deepEqual(ui.posts.filter(p=>p.action==='photo-chain-stop'),[{action:'photo-chain-stop',ack:'2026-12-20T19:00:00.000Z'}],'l’arrêt reçu n’est pas redemandé')
})

test('une page ouverte après un arrêt ne relance rien',async t=>{
  const ui=await screen(t,{site:(m,b,q,server)=>{server.stop_at||='2026-12-20T19:00:00.000Z'}})
  assert.match(ui.text(),/Génération arrêtée/);assert.equal(JSON.parse(ui.store.get('photo-chain')),false)
  await ui.settle(4300)
  assert.equal(ui.ext.calls.some(c=>c.action==='run'),false);assert.deepEqual(ui.read,[])
})

test('serveur injoignable : l’arrêt agit quand même ici et le dit pour les autres ordinateurs',async t=>{
  const ui=await screen(t,{states:{[uid(1)]:{state:'running'}},site:(m,b)=>{if(b?.action==='photo-chain-stop')throw Error('réseau')}})
  await ui.click('Arrêter la génération')
  assert.deepEqual(ui.ext.reset,[uid(1)]);assert.match(ui.text(),/autres ordinateurs n’ont pas pu être prévenus/)
})

// Une longue liste ne doit pas repousser la fiche, sans jamais cacher une robe à vérifier.
test('longue liste repliée, ouverte dès qu’une robe est à vérifier',async t=>{
  const ten=Array.from({length:10},(_,i)=>i+1),ui=await screen(t,{chain:false,rows:ten})
  const list=()=>document.querySelector('.sh-robot-choices'),fold=()=>document.querySelector('.sh-robot-fold').getAttribute('aria-expanded')
  assert.equal(list().hasAttribute('hidden'),true);assert.equal(fold(),'false')
  await ui.click('Robes de cette page')
  assert.equal(list().hasAttribute('hidden'),false);assert.equal(ui.store.get('photo-robot-folded'),'false')
})
test('une robe à vérifier garde la longue liste ouverte et comptée',async t=>{
  const ten=Array.from({length:10},(_,i)=>i+1),ui=await screen(t,{chain:false,rows:ten,states:{[uid(4)]:{state:'check',text:'À vérifier'}}})
  assert.equal(document.querySelector('.sh-robot-choices').hasAttribute('hidden'),false)
  assert.match(document.querySelector('.sh-robot-list').textContent,/1 à vérifier/)
})

// 24/12/2026 : après un redémarrage de Chrome, une robe envoyée avant bloquait toutes les suivantes.
test('robe envoyée avant un redémarrage : elle est reprise, jamais renvoyée, et la file continue sans elle',async t=>{
  const lost={state:'sent',needsDepositRecovery:true,text:'Génération en cours dans ChatGPT.'}
  const ui=await screen(t,{states:{[uid(1)]:{...lost}}})
  const real=Date.now
  t.after(()=>{Date.now=real})
  await ui.settle(4300)
  assert.deepEqual([...new Set(ui.read)].sort(),[uid(2),uid(3)],'les autres partent, sans deuxième génération de la première')
  // Des robes arrivent ensuite : sans conversation retrouvée au bout de deux minutes, la file repart quand même.
  Date.now=()=>real()+130000
  await ui.add(4)
  await ui.settle(5300)
  assert.deepEqual([...new Set(ui.read)].sort(),[uid(2),uid(3),uid(4)])
})
test('échec sur un autre compte : la robe reste signalée avec son compte',async t=>{
  const ui=await screen(t,{rows:[1],all:[1,9],site:(m,b)=>b?.action==='photo-claims'?{taken:[]}:null})
  await ui.settle(4300)
  assert.match(ui.text(),/À vérifier sur les autres comptes · 1/);assert.match(ui.text(),/compte autre/);assert.match(ui.text(),/Robe 9compte autre · SKU-9 · Taille LEnvoi interrompu/)
  await ui.click('Masquer')
  assert.doesNotMatch(ui.text(),/À vérifier sur les autres comptes/)
})
test('robe déjà en cours sur un autre ordinateur : elle n’est pas générée ici',async t=>{
  const ui=await screen(t,{site:(m,b)=>b?.action==='photo-claims'&&b.ids?{taken:[uid(2)]}:null})
  await ui.settle(4300)
  assert.deepEqual([...new Set(ui.read)].sort(),[uid(1),uid(3)])
  assert.match(ui.text(),/Déjà en cours sur un autre ordinateur/)
})

// 25/12/2026 : cinquante robes déjà connues de l'extension (« à vérifier », envoyées) remplissaient chaque lecture de la
// file : les robes suivantes ne partaient plus jamais, sans aucun message.
const firstFifty=(every,accept=()=>true)=>every.filter(accept).slice(0,50)
// Une vraie photo de galerie : la robe va jusqu'à l'extension (avec l'adresse d'essai habituelle, elle s'arrête avant).
const gallery='https://img.ltwebstatic.com/images3_pi/2026/12/01/robe.webp'
const numbers=(from,to)=>Array.from({length:to-from+1},(_,i)=>from+i)
test('55 robes à vérifier en tête de file : la génération automatique lance quand même les suivantes',async t=>{
  const states=Object.fromEntries(numbers(1,55).map(n=>[uid(n),{state:'check',text:'À vérifier'}]))
  const reads=[],ui=await screen(t,{states,photo:gallery,rows:[56,57,58],all:numbers(1,58),loadAll:(every,accept)=>{const list=firstFifty(every,accept);reads.push(list.length);return list}})
  await ui.settle(4500)
  assert.deepEqual([...new Set(ui.read)].sort(),[uid(56),uid(57),uid(58)],'les robes après les 55 partent')
  assert.deepEqual(ui.ext.calls.filter(c=>c.action==='run').map(c=>c.id).sort(),[uid(56),uid(57),uid(58)],'aucune robe à vérifier n’est renvoyée')
  assert.deepEqual(reads,[50,8],'deux lectures : la seconde va plus loin')
})
test('file entièrement faite de robes déjà suivies : quelques lectures, puis la page attend',async t=>{
  const states=Object.fromEntries(numbers(1,260).map(n=>[uid(n),{state:'check',text:'À vérifier'}]))
  const reads=[],ui=await screen(t,{states,rows:[1],all:numbers(1,260),loadAll:(every,accept)=>{const list=firstFifty(every,accept);reads.push(list.length);return list}})
  await ui.settle(4500)
  assert.deepEqual(reads,[50,50,50,50],'quatre lectures au plus par passage')
  assert.equal(ui.ext.calls.some(c=>c.action==='run'),false);assert.deepEqual(ui.read,[])
})
test('bouton « Tous les comptes », automatique coupé : les robes après les 55 à vérifier partent aussi',async t=>{
  const states=Object.fromEntries(numbers(1,55).map(n=>[uid(n),{state:'check',text:'À vérifier'}]))
  const ui=await screen(t,{chain:false,states,photo:gallery,rows:[56,57,58],all:numbers(1,58),loadAll:firstFifty})
  assert.deepEqual(ui.read,[])
  await ui.click('Tous les comptes')
  await ui.settle(300)
  assert.deepEqual(ui.ext.calls.filter(c=>c.action==='run').map(c=>c.id).sort(),[uid(56),uid(57),uid(58)])
})

// 25/12/2026 : le fond du compte est un lien valable une heure ; sur une longue file, les dernières robes échouaient.
function fakeFiles(t,answers){
  const keep={fetch:globalThis.fetch,FileReader:globalThis.FileReader},asked=[]
  globalThis.fetch=async url=>{asked.push(String(url));const a=answers(String(url));return a?new Response(new Blob(['image'],{type:'image/png'}),{status:200,headers:{'content-type':'image/png'}}):new Response('',{status:400})}
  globalThis.FileReader=class{readAsDataURL(blob){blob.arrayBuffer().then(b=>{this.result='data:image/png;base64,'+Buffer.from(b).toString('base64');this.onload()})}}
  t.after(()=>Object.assign(globalThis,keep))
  return asked
}
test('lien du fond expiré au tour de la robe : un lien neuf est demandé, la robe part',async t=>{
  const asked=fakeFiles(t,url=>url==='/fond-neuf.png')
  let calls=0
  const ui=await screen(t,{photo:gallery,rows:[1],resources:async()=>({background:++calls===1?'/fond.png':'/fond-neuf.png',front:'Génère 2 photos'})})
  await ui.settle(4500)
  const reader=ui.readers.get(uid(1))
  assert.ok(reader,'la robe est remise à l’extension')
  const file=await reader.read(0)
  assert.equal(file.ext,'png');assert.equal(Buffer.from(file.base64,'base64').toString(),'image')
  assert.deepEqual(asked,['/fond.png','/fond-neuf.png']);assert.equal(calls,2)
  // Le lien neuf est gardé pour les lectures suivantes de cette robe.
  await reader.read(0)
  assert.deepEqual(asked.slice(2),['/fond-neuf.png']);assert.equal(calls,2)
})
test('fond vraiment inaccessible : une seule nouvelle demande, puis l’erreur d’origine',async t=>{
  const asked=fakeFiles(t,()=>false)
  let calls=0
  const ui=await screen(t,{photo:gallery,rows:[1],resources:async()=>{calls++;return {background:'/fond.png',front:'Génère 2 photos'}}})
  await ui.settle(4500)
  await assert.rejects(ui.readers.get(uid(1)).read(0),/Le fond du compte est inaccessible/)
  assert.deepEqual(asked,['/fond.png'],'même lien : pas de deuxième téléchargement');assert.equal(calls,2)
  // Une photo de robe en panne ne redemande jamais le fond.
  await assert.rejects(ui.readers.get(uid(1)).read(1),/image/)
  assert.equal(calls,2)
})

// 25/12/2026 : repérage face/dos en panne (Gemini absent, quota) → la deuxième photo de SHEIN était annoncée à ChatGPT
// comme « la vue de dos », même quand c'était un profil ou un détail.
const second='https://img.ltwebstatic.com/images3_pi/2026/12/01/robe-2.webp',third='https://img.ltwebstatic.com/images3_pi/2026/12/01/robe-3.webp'
const sentPrompts=ui=>ui.ext.calls.filter(c=>c.action==='run').map(c=>c.prompt)
test('repérage face/dos réussi : le texte dit laquelle est le dos, et c’est la photo repérée qui part',async t=>{
  const ui=await screen(t,{photo:gallery,photos:[second,third],rows:[1],views:async()=>({front:gallery,back:third,by:'gemini'})})
  await ui.settle(4500)
  const [prompt]=sentPrompts(ui)
  assert.match(prompt,/« 02-robe » est sa vue de face, « 03-robe » sa vue de dos\./)
  const reader=[...ui.readers.values()][0]
  assert.equal(ui.ext.calls.find(c=>c.action==='run').count,3,'fond, face, dos')
  assert.ok(reader,'photos remises à l’extension')
})
for(const [name,views] of [['en panne (ordre habituel de SHEIN)',async()=>({front:gallery,back:second,by:'usual'})],['injoignable',async()=>{throw Error('coupure')}],['sans réponse',async()=>null]]){
  test('repérage face/dos '+name+' : le texte n’affirme pas que la deuxième photo est le dos',async t=>{
    const ui=await screen(t,{photo:gallery,photos:[second,third],rows:[1],views})
    await ui.settle(4500)
    const [prompt]=sentPrompts(ui)
    assert.ok(prompt,'la robe part quand même : la file ne se bloque pas')
    assert.doesNotMatch(prompt,/« 03-robe » sa vue de dos/)
    assert.match(prompt,/« 03-robe » est une autre photo du même vêtement, dont la vue n’a pas été vérifiée/)
    assert.equal(ui.ext.calls.find(c=>c.action==='run').count,3)
  })
}
test('choix fait à la main : le texte l’affirme comme un repérage réussi',async t=>{
  const ui=await screen(t,{photo:gallery,photos:[second,third],rows:[1],views:async()=>({front:third,back:gallery,by:'user'})})
  await ui.settle(4500)
  assert.match(sentPrompts(ui)[0],/« 03-robe » sa vue de dos\./)
})

// « Refaire les photos » demandé depuis le téléphone : le PC qui a fait l’ancienne série doit la refaire tout seul.
const askedAt='2026-12-25T08:00:00.000Z'
const resets=ui=>ui.ext.calls.filter(c=>c.action==='reset').map(c=>c.id)
test('« refaire » demandé ailleurs : l’extension oublie l’ancienne série une seule fois, et la robe repart avec la file',async t=>{
  const ui=await screen(t,{states:{[uid(1)]:{state:'generated',redo:true}},rowMore:n=>n===1?{redo_at:askedAt}:{}})
  await ui.settle(4500)
  assert.deepEqual(resets(ui),[uid(1)])
  assert.deepEqual([...new Set(ui.read)].sort(),[uid(1),uid(2),uid(3)],'la robe à refaire est renvoyée avec les autres')
  assert.equal(JSON.parse(ui.store.get('stock-vinted:photo-redo'))[uid(1)],askedAt)
  // La nouvelle série est là : même demande, plus jamais de remise à zéro (sinon la robe serait générée en boucle).
  ui.states[uid(1)]={state:'generated'}
  await ui.settle(2300)
  assert.deepEqual(resets(ui),[uid(1)])
})
test('« refaire » : sans demande, une robe « Images générées » n’est jamais remise à zéro ni renvoyée',async t=>{
  const ui=await screen(t,{states:{[uid(1)]:{state:'generated'}}})
  await ui.settle(4500)
  assert.deepEqual(resets(ui),[]);assert.deepEqual([...new Set(ui.read)].sort(),[uid(2),uid(3)])
})
test('« refaire » : un dépôt en cours ou un envoi en route n’est pas interrompu',async t=>{
  const ui=await screen(t,{chain:false,states:{[uid(1)]:{state:'generated',pendingDeposit:true,redo:true},[uid(2)]:{state:'sent',redo:true}},rowMore:()=>({redo_at:askedAt})})
  await ui.settle(1500)
  assert.deepEqual(resets(ui),[])
  // La robe 3, inconnue de l’extension : rien à oublier, la demande est réglée dans ce navigateur.
  assert.deepEqual(Object.keys(JSON.parse(ui.store.get('stock-vinted:photo-redo'))),[uid(3)])
})
test('« refaire » avec la file automatique coupée : la robe redevient cochable sur la page',async t=>{
  const ui=await screen(t,{chain:false,states:{[uid(1)]:{state:'generated',redo:true}},rowMore:n=>n===1?{redo_at:askedAt}:{}})
  await ui.settle(1500)
  assert.deepEqual(resets(ui),[uid(1)])
  // L’ancienne série n’est pas annoncée « générée » à la page : la robe n’y resterait pas à envoyer.
  assert.deepEqual(ui.generated,[])
  assert.doesNotMatch(ui.text(),/Images générées/)
  // Sa nouvelle série, elle, est bien annoncée.
  ui.states[uid(1)]={state:'generated'}
  await ui.settle(1300)
  assert.deepEqual(ui.generated,[uid(1)]);assert.deepEqual(resets(ui),[uid(1)])
})
test('« refaire » sur un autre compte que la page : la file oublie l’ancienne série puis envoie la robe',async t=>{
  const ui=await screen(t,{rows:[2,3],all:[1,2,3],states:{[uid(1)]:{state:'generated',redo:true}},rowMore:n=>n===1?{redo_at:askedAt}:{}})
  await ui.settle(4500)
  assert.deepEqual(resets(ui),[uid(1)])
  assert.ok(ui.read.includes(uid(1)),'la robe à refaire part avec la file')
  assert.equal(JSON.parse(ui.store.get('stock-vinted:photo-redo'))[uid(1)],askedAt)
})
test('« refaire » : une robe envoyée d’ici a sa demande réglée dès l’envoi, même si son état n’avait pas été lu',async t=>{
  // 100 robes « à vérifier » remplissent la lecture d’état ; la 101e, à refaire, part sans que son état ait été demandé.
  const states=Object.fromEntries(numbers(1,100).map(n=>[uid(n),{state:'check',text:'À vérifier'}]))
  const ui=await screen(t,{rows:[102],all:numbers(1,101),states,rowMore:n=>n===101?{redo_at:askedAt}:{}})
  await ui.settle(4700)
  assert.ok(ui.read.includes(uid(101)))
  assert.deepEqual(resets(ui),[])
  // Sans cela, sa nouvelle série serait prise pour l’ancienne à la prochaine visite, et générée une deuxième fois.
  assert.equal(JSON.parse(ui.store.get('stock-vinted:photo-redo')||'{}')[uid(101)],askedAt)
})

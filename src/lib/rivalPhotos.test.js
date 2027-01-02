import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {Module} from 'node:module'
import {fileURLToPath} from 'node:url'

// Le suivi des photos « Poster » tel qu'il tourne dans la page : le vrai module, le vrai dépôt, une fausse extension.
const file=fileURLToPath(import.meta.url),rootDir=fileURLToPath(new URL('../..',import.meta.url))
const stubs={
  api:'export const authenticatedFetch=(...a)=>globalThis.fx.fetch(...a);export const catalogRequest=(...a)=>globalThis.fx.catalog(...a);export const uploadListingPhoto=(...a)=>globalThis.fx.upload(...a)',
  scalency:'export const query=(...a)=>globalThis.fx.query(...a);export const act=(...a)=>globalThis.fx.act(...a)',
  chatPhotoExtension:'export const registerExtensionPhotos=(...a)=>globalThis.fx.register(...a);export const requestPhotoExtension=(...a)=>globalThis.fx.request(...a);export const watchPhotoExtension=(...a)=>globalThis.fx.watch(...a)',
}
async function load(entry){
  const bundle=await build({entryPoints:[rootDir+entry],bundle:true,write:false,platform:'node',format:'cjs',packages:'external',
    plugins:[{name:'fixtures',setup(b){
      b.onResolve({filter:/^\.\/(api|scalency|chatPhotoExtension)$/},a=>({path:a.path.slice(2),namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:stubs[a.path]}))
    }}]})
  const mod=new Module(file);mod.paths=Module._nodeModulePaths(rootDir);mod._compile(bundle.outputFiles[0].text,file)
  return mod.exports
}
const id='c5971cde-a614-49cb-865d-000000000001',sku='TEMU-C5971CDEA6',temu='https://img.kwcdn.com/product/fancy/abcdef-123.jpg'
const sold=['https://images1.vinted.net/t/01/a.webp?s=1','https://images1.vinted.net/t/02/b.webp?s=1']
const article=(more={})=>({id,state:'draft',count:0,fields:{title:'Lampe champignon',drop:{sale:'9',source:{temu,sold}}},...more})
const jobsKey='stock-vinted:rival-jobs',grantKey='stock-vinted:photo-grant:'
const tick=(ms=5)=>new Promise(r=>setTimeout(r,ms))

// Une page neuve : stockage vide, fausse extension (version donnée), minuteur du suivi tenu à la main.
async function page({version='1.7.4',status=()=>({})}={}){
  const kept=new Map(),events=new EventTarget(),calls=[],readers=[],fetched=[]
  const storage={getItem:k=>kept.has(k)?kept.get(k):null,setItem:(k,v)=>{kept.set(k,String(v))},removeItem:k=>{kept.delete(k)},key:i=>[...kept.keys()][i]??null,get length(){return kept.size}}
  const real={setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval}
  const p={kept,calls,readers,fetched,status,run:()=>({state:'running',text:''}),reset:()=>({state:'ready',text:''}),recover:()=>({state:'depositing',text:''}),draft:'draft',timers:new Set(),images:new Map(),
    jobs:()=>JSON.parse(kept.get(jobsKey)||'{}'),grants:()=>[...kept.keys()].filter(k=>k.startsWith(grantKey)).map(k=>JSON.parse(kept.get(k))),
    turn:async()=>{for(const fn of [...p.timers])await fn();await tick()},
    close(){Object.assign(globalThis,real);for(const k of ['window','localStorage','sessionStorage','fx'])delete globalThis[k]}}
  globalThis.window=events;globalThis.localStorage=storage;globalThis.sessionStorage={getItem:()=>null}
  globalThis.setInterval=fn=>{p.timers.add(fn);return fn};globalThis.clearInterval=fn=>{p.timers.delete(fn)}
  p.window=events;p.storage=storage
  globalThis.fx=p.fx={
    watch(notify){p.notify=notify;if(version)queueMicrotask(()=>notify(version));return ()=>{}},
    register(token,jobId,read,confirm){const r={token,id:jobId,read,confirm,started:false,released:false};readers.push(r);return {started:()=>{r.started=true},release:()=>{r.released=true}}},
    async request(req){
      calls.push(structuredClone(req))
      if(req.action==='status')return p.status(req.ids)
      if(req.action==='reset')return p.reset(req)
      if(req.action==='recover-deposit')return p.recover(req)
      return p.run(req)
    },
    async fetch(url,options){
      fetched.push(url);assert.ok(options.signal instanceof AbortSignal)
      const target=new URL(url,'https://site.invalid').searchParams.get('url'),answer=p.images.get(target)
      if(!answer)return new Response(JSON.stringify({error:'La photo Temu est inaccessible pour le moment.'}),{status:502,headers:{'Content-Type':'application/json'}})
      return new Response(answer.data,{status:200,headers:{'Content-Type':answer.type}})
    },
    async query(view,fields){assert.equal(view,'real-article');assert.deepEqual(fields,{id});return {id,state:p.draft}},
    async act(action,fields){p.acts=[...(p.acts||[]),[action,fields]];if(p.actError)throw Object.assign(Error(p.actError),{status:p.actStatus});return {deposited:true,count:fields.photos.length}},
    async upload(...args){const [blob]=args;assert.equal(args.length,1,'envoi ordinaire, sans passer par les robes');p.uploads=[...(p.uploads||[]),blob];return {path:'moi/photo-'+p.uploads.length+'.png',type:blob.type,size:blob.size}},
    catalog(){throw Error('Le dépôt d’une annonce « Poster » ne passe jamais par les robes.')},
  }
  const lib=await load('src/lib/rivalPhotos.js'),deposit=await load('src/lib/generatedPhotoDeposit.js')
  const seen=[];lib.watchRivalPhotos(s=>seen.push(s));await tick()
  return Object.assign(p,{lib,deposit,seen,last:()=>seen.at(-1)})
}

test('photos « Poster » : extension absente ou trop ancienne, photos manquantes : rien n’est lancé ni gardé',async()=>{
  for(const [version,wanted] of [[null,/n’est pas détectée dans ce navigateur/],['1.4.7',/trop ancienne \(1\.4\.7\)/],['0',/trop ancienne/]]){
    const p=await page({version})
    try{
      assert.deepEqual([p.last().extension,p.last().usable],[version,false])
      await assert.rejects(p.lib.startRivalPhotos(article()),wanted)
      assert.deepEqual([p.calls,p.readers,p.jobs(),p.grants()],[[],[],{},[]])
    }finally{p.close()}
  }
  const p=await page()
  try{
    assert.deepEqual([p.last().extension,p.last().usable],['1.7.4',true])
    await assert.rejects(p.lib.startRivalPhotos(article({fields:{title:'x',drop:{source:{sold:sold.slice(0,1)}}}})),/Ajoute l’adresse de la photo du produit/)
    await assert.rejects(p.lib.startRivalPhotos(article({fields:{title:'x',drop:{}}})),/Aucune photo/)
    await assert.rejects(p.lib.startRivalPhotos(article({fields:{title:'x'}})),/Aucune photo/)
    assert.deepEqual([p.calls,p.readers,p.jobs(),p.grants()],[[],[],{},[]])
  }finally{p.close()}
})

test('photos « Poster » : lancement, photos jointes relayées par le serveur, vérification juste avant l’envoi',async()=>{
  const p=await page()
  try{
    p.kept.set('photo-level','"high"');p.kept.set('photo-chat-tab-limit','2')
    const result=await p.lib.startRivalPhotos(article())
    assert.deepEqual(result,{state:'running',text:''})
    // L'extension oublie d'abord une éventuelle création précédente, puis reçoit la demande.
    assert.deepEqual(p.calls.map(c=>c.action),['reset','run','status']);assert.deepEqual(p.calls[0],{action:'reset',id})
    const run=p.calls[1],job=p.jobs()[id]
    assert.deepEqual({...run,prompt:'',token:'',deposit:{}},{action:'run',id,token:'',mode:'high',count:3,prompt:'',autoSend:true,tabLimit:2,deposit:{}})
    assert.deepEqual(run.deposit,{sku,reference:job.reference,minimum:3});assert.equal(run.token,job.token);assert.notEqual(job.token,job.reference)
    assert.match(run.token,/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
    assert.ok(run.prompt.includes('Référence de suivi : '+sku+'.')&&run.prompt.includes('Repère de génération : '+job.reference+'.')&&run.prompt.includes('Lampe champignon'))
    assert.deepEqual(Object.keys(job).sort(),['at','reference','shots','sku','token']);assert.equal(job.shots,3);assert.equal(job.sku,sku)
    // L'autorisation de dépôt vise cette annonce et cette tentative seulement.
    const [grant]=p.grants();assert.deepEqual({...grant,created:0},{kind:'rival',id,sku,reference:job.reference,minimum:3,created:0})
    const [reader]=p.readers;assert.deepEqual([reader.token,reader.id,reader.started,reader.released],[job.token,id,true,false])
    assert.deepEqual(p.last().states[id],{state:'running',text:''});assert.equal(p.timers.size,1)
    // Les trois fichiers : la photo Temu puis les deux photos vendues, demandées au serveur du site, jamais ailleurs.
    const jpg=Buffer.from([0xff,0xd8,0xff,0xe0,1,2,3,4,5]),webp=Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(4),Buffer.from('WEBPVP8 '),Buffer.alloc(70000,7)])
    p.images.set(temu,{type:'image/jpeg',data:jpg});p.images.set(sold[0],{type:'image/webp',data:webp})
    assert.deepEqual(await reader.read(0),{ext:'jpg',base64:jpg.toString('base64')})
    assert.deepEqual(await reader.read(1),{ext:'webp',base64:webp.toString('base64')})
    assert.deepEqual(p.fetched,[temu,sold[0]].map(u=>'/api/catalog?'+new URLSearchParams({view:'rival-image',url:u})))
    await assert.rejects(reader.read(2),/La photo Temu est inaccessible pour le moment\./)
    p.images.set(sold[1],{type:'text/html',data:Buffer.from('<html>')});await assert.rejects(reader.read(2),/Format d’image illisible/)
    p.images.set(sold[1],{type:'image/png',data:Buffer.alloc(0)});await assert.rejects(reader.read(2),/Image vide/)
    for(const index of [3,-1,1.5,'0',undefined])await assert.rejects(reader.read(index),/Photo inconnue/)
    assert.equal(p.fetched.length,5)
    // Juste avant l'envoi : l'annonce doit encore attendre dans la réserve.
    assert.equal(await reader.confirm(),true)
    p.draft='scheduled';await assert.rejects(reader.confirm(),/déjà partie : ses photos ne changent plus/)
  }finally{p.close()}
})

test('photos « Poster » : réglages illisibles, refus de l’extension, relance et annulation',async()=>{
  const p=await page()
  try{
    // Réglages abîmés : niveau « moyen », 4 onglets.
    p.kept.set('photo-level','{');p.kept.set('photo-chat-tab-limit','"beaucoup"')
    await p.lib.startRivalPhotos(article())
    assert.deepEqual([p.calls[1].mode,p.calls[1].tabLimit],['medium',4])
    const first=p.jobs()[id]
    // Relance : l'ancienne création est oubliée par l'extension, son autorisation est rendue, une nouvelle part.
    p.calls.length=0
    await p.lib.startRivalPhotos(article())
    const second=p.jobs()[id]
    assert.deepEqual(p.calls.map(c=>c.action),['reset','run']);assert.notEqual(second.token,first.token);assert.notEqual(second.reference,first.reference)
    assert.deepEqual(p.grants().map(g=>g.reference),[second.reference])
    // L'extension refuse d'oublier (message en train de partir) : rien ne change, la création en cours reste suivie.
    p.reset=()=>{throw Error('Le message de cette robe est en train de partir.')};p.calls.length=0
    await assert.rejects(p.lib.startRivalPhotos(article()),/en train de partir/)
    assert.deepEqual(p.calls.map(c=>c.action),['reset']);assert.deepEqual(p.jobs()[id],second);assert.deepEqual(p.grants().map(g=>g.reference),[second.reference])
    // L'extension refuse la demande : rien n'est gardé, le lecteur de photos est libéré.
    p.reset=()=>({state:'ready',text:''});p.run=()=>{throw Error('Ouvre ChatGPT et connecte-toi.')};p.readers.length=0
    await assert.rejects(p.lib.startRivalPhotos(article()),/Ouvre ChatGPT et connecte-toi/)
    assert.deepEqual([p.jobs(),p.grants()],[{},[]]);assert.deepEqual(p.readers.map(r=>[r.started,r.released]),[[false,true]]);assert.equal(p.last().states[id],undefined)
    // L'extension répond autre chose que « en cours » : le lecteur est libéré, la création reste suivie.
    p.run=()=>({state:'error',text:'Trop d’onglets.'});p.readers.length=0
    assert.deepEqual(await p.lib.startRivalPhotos(article()),{state:'error',text:'Trop d’onglets.'})
    assert.deepEqual(p.readers.map(r=>[r.started,r.released]),[[false,true]]);assert.ok(p.jobs()[id])
    // Annulation : oubliée partout, même si l'extension refuse.
    p.calls.length=0;await p.lib.cancelRivalPhotos(id)
    assert.deepEqual(p.calls,[{action:'reset',id}]);assert.deepEqual([p.jobs(),p.grants()],[{},[]]);assert.equal(p.last().states[id],undefined)
    p.run=()=>({state:'running',text:''});await p.lib.startRivalPhotos(article())
    p.reset=()=>{throw Error('refus')};await assert.rejects(p.lib.cancelRivalPhotos(id),/refus/)
    assert.deepEqual([p.jobs(),p.grants()],[{},[]])
    // Annuler une annonce jamais lancée ne casse rien.
    p.reset=()=>({state:'ready',text:''});await p.lib.cancelRivalPhotos('autre');assert.deepEqual(p.jobs(),{})
  }finally{p.close()}
})

test('photos « Poster » : suivi jusqu’au dépôt, reprise automatique et à la main',async()=>{
  const p=await page()
  try{
    let remote={state:'sent',text:'',url:'https://chatgpt.com/c/1'};p.status=ids=>Object.fromEntries(ids.map(i=>[i,remote]))
    await p.lib.startRivalPhotos(article());await tick()
    assert.deepEqual(p.last().states[id],remote)
    // Chat perdu de vue : une reprise automatique, sans ouvrir d'onglet, puis pas avant 30 secondes.
    let refuse;remote={state:'sent',text:'',needsDepositRecovery:true};p.calls.length=0
    p.recover=()=>new Promise((_,reject)=>{refuse=()=>reject(Error('Aucun chat enregistré à reprendre pour cette annonce.'))})
    // Tant que la reprise n'a pas répondu, les tours suivants n'en lancent pas une deuxième.
    await p.turn();await p.turn();refuse();await tick();await p.turn()
    p.recover=()=>{throw Error('Aucun chat enregistré à reprendre pour cette annonce.')}
    const job=p.jobs()[id],recover=p.calls.filter(c=>c.action==='recover-deposit')
    assert.deepEqual(recover,[{action:'recover-deposit',openExistingOnly:true,id,sku,token:job.token,reference:job.reference,minimum:3}])
    assert.equal(p.last().states[id].needsDepositRecovery,true)
    // À la main : l'onglet peut être rouvert, et le refus est dit.
    await assert.rejects(p.lib.recoverRivalPhotos(id),/Aucun chat enregistré/)
    p.recover=()=>({state:'depositing',text:'Reprise.'});assert.deepEqual(await p.lib.recoverRivalPhotos(id),{state:'depositing',text:'Reprise.'})
    assert.equal(p.calls.at(-1).openExistingOnly,false);assert.deepEqual(p.last().states[id],{state:'depositing',text:'Reprise.'})
    await assert.rejects(p.lib.recoverRivalPhotos('autre'),/lancée depuis un autre navigateur/)
    // L'extension dépose : envoi des fichiers puis rattachement à l'annonce, par le vrai module de dépôt.
    const png='iVBORw0KGgo=',base={token:job.token,id,reference:job.reference}
    const sent=await p.deposit.receivePhotoDeposit({...base,operation:'upload',mime:'image/png',base64:png})
    assert.deepEqual(sent,{path:'moi/photo-1.png',type:'image/png',size:8});assert.equal(p.uploads.length,1)
    let event=null;window.addEventListener('stock-vinted:rival-deposited',e=>{event=e.detail})
    const photos=[1,2,3].map(n=>({path:'moi/photo-'+n+'.png',size:9}))
    assert.deepEqual(await p.deposit.receivePhotoDeposit({...base,operation:'submit',photos}),{deposited:true,count:3})
    assert.deepEqual(p.acts,[['drop-photos',{id,photos:photos.map(({path})=>({path}))}]]);assert.deepEqual(event,{id,count:3,expected:3})
    // La page le sait tout de suite ; l'autorisation n'est rendue que lorsque l'extension confirme (elle peut renvoyer le dépôt).
    assert.ok(p.jobs()[id].deposited);assert.equal(p.jobs()[id].closed,undefined);assert.equal(p.grants().length,1);assert.ok(p.last().jobs[id].deposited)
    assert.deepEqual(await p.deposit.receivePhotoDeposit({...base,operation:'submit',photos}),{deposited:true,count:3})
    remote={state:'generated',text:'',deposited:true};await p.turn()
    assert.equal(p.jobs()[id].closed,true);assert.deepEqual(p.grants(),[])
    // Plus rien à suivre : le suivi s'arrête, et un dépôt tardif est refusé.
    await p.turn();assert.equal(p.timers.size,0)
    await assert.rejects(p.deposit.receivePhotoDeposit({...base,operation:'submit',photos}),/ne correspond plus à la préparation/)
  }finally{p.close()}
})

test('photos « Poster » : dépôt refusé ou étranger, formats, et reprise du suivi à l’ouverture du site',async()=>{
  const p=await page()
  try{
    await p.lib.startRivalPhotos(article())
    const job=p.jobs()[id],base={token:job.token,id,reference:job.reference},photos=[{path:'moi/a.png'}]
    // Une autre tentative, une autre annonce ou un jeton inconnu : refusés avant tout envoi.
    for(const wrong of [{...base,reference:'autre'},{...base,id:'autre'},{...base,token:'inconnu'}])
      await assert.rejects(p.deposit.receivePhotoDeposit({...wrong,operation:'submit',photos}),/ne correspond plus à la préparation/)
    for(const bad of [{mime:'image/gif',base64:'AAAA'},{mime:'image/png',base64:5},{mime:'image/png',base64:'A'.repeat(4*Math.ceil(8000000/3)+1)}])
      await assert.rejects(p.deposit.receivePhotoDeposit({...base,operation:'upload',...bad}),/Format de la photo incorrect/)
    for(const bad of [{operation:'submit',photos:[]},{operation:'submit'},{operation:'submit',photos:Array(21).fill({path:'x'})},{operation:'autre',photos}])
      await assert.rejects(p.deposit.receivePhotoDeposit({...base,...bad}),/Dépôt incomplet/)
    assert.equal(p.acts,undefined);assert.equal(p.uploads,undefined)
    // Le serveur refuse (photos déjà utilisées) : le refus est dit, et répété sans redemander au serveur tout de suite.
    // Panne passagère (réseau, serveur occupé) : chaque nouvel essai de l'extension repart au serveur.
    for(const [status,message] of [[undefined,'Connexion interrompue.'],[503,'Serveur occupé.'],[429,'Trop de demandes.'],[408,'Trop long.']]){
      p.actError=message;p.actStatus=status
      await assert.rejects(p.deposit.receivePhotoDeposit({...base,operation:'submit',photos}),new RegExp(message))
    }
    assert.equal(p.acts.length,4)
    // Refus définitif (photos déjà utilisées) : dit, puis répété sans redemander au serveur tout de suite.
    p.actError='Cette photo sert déjà à l’annonce « Lampe ».';p.actStatus=409
    await assert.rejects(p.deposit.receivePhotoDeposit({...base,operation:'submit',photos}),/sert déjà/)
    p.actError='';await assert.rejects(p.deposit.receivePhotoDeposit({...base,operation:'submit',photos}),/sert déjà/)
    assert.equal(p.acts.length,5);assert.equal(p.jobs()[id].deposited,undefined)
  }finally{p.close()}
  // Site rouvert : la création en cours est retrouvée dans le navigateur et son suivi reprend seul.
  const q=await page({status:ids=>Object.fromEntries(ids.map(i=>[i,{state:'sent',text:''}]))})
  try{
    assert.equal(q.timers.size,0)
    q.kept.set(jobsKey,JSON.stringify({[id]:{token:'t',reference:'r',sku,at:Date.now()}}))
    q.lib.resumeRivalPhotos();await tick()
    assert.deepEqual(q.calls,[{action:'status',ids:[id]}]);assert.equal(q.timers.size,1);assert.deepEqual(q.last().states[id],{state:'sent',text:''})
    // (Extension détectée après l'ouverture : le suivi démarre à ce moment-là.)
    const late=await page({version:null,status:ids=>Object.fromEntries(ids.map(i=>[i,{state:'sent',text:''}]))})
    try{
      late.kept.set(jobsKey,JSON.stringify({[id]:{token:'t',reference:'r',sku,at:Date.now()}}))
      late.lib.resumeRivalPhotos();await tick();assert.deepEqual([late.timers.size,late.calls.length],[0,0])
      late.notify('1.7.4');await tick();assert.equal(late.timers.size,1);assert.deepEqual(late.calls,[{action:'status',ids:[id]}]);assert.equal(late.last().usable,true)
    }finally{late.close()}
    globalThis.window=q.window;globalThis.localStorage=q.storage;globalThis.sessionStorage={getItem:()=>null};globalThis.fx=q.fx
    globalThis.setInterval=fn=>{q.timers.add(fn);return fn};globalThis.clearInterval=fn=>{q.timers.delete(fn)}
    // Extension muette : pas d'erreur, nouvel essai au tour suivant.
    q.status=()=>{throw Error('L’extension ne répond pas.')};await q.turn();assert.equal(q.timers.size,1)
    // Dépôt reçu par le site il y a plus de deux minutes, jamais confirmé par l'extension : l'autorisation est rendue quand même.
    q.kept.set(jobsKey,JSON.stringify({[id]:{token:'t',reference:'r',sku,at:Date.now()-600000,deposited:Date.now()-121000}}));q.kept.set(grantKey+'t','{"kind":"rival"}')
    q.status=ids=>Object.fromEntries(ids.map(i=>[i,{state:'sent',text:''}]));await q.turn()
    assert.equal(q.jobs()[id].closed,true);assert.equal(q.kept.has(grantKey+'t'),false)
  }finally{q.close()}
})

test('photos « Poster » : une annonce vendue avec une seule photo ne demande qu’une image à ChatGPT',async()=>{
  const p=await page()
  try{
    const a=article();a.fields.drop.source={...a.fields.drop.source,shots:1}
    await p.lib.startRivalPhotos(a)
    const run=p.calls[1],job=p.jobs()[id]
    assert.equal(run.deposit.minimum,1);assert.equal(job.shots,1);assert.equal(p.grants()[0].minimum,1)
    // Le chat est rouvert pour récupérer la photo : une seule est attendue, pas trois.
    p.recover=()=>({state:'depositing',text:'Reprise.'});await p.lib.recoverRivalPhotos(id)
    assert.equal(p.calls.filter(c=>c.action==='recover-deposit').at(-1).minimum,1)
    assert.match(run.prompt,/Crée 1 photo réaliste/);assert.match(run.prompt,/Livre exactement 1 image finale, ni plus ni moins\./)
  }finally{p.close()}
})

// Panne du 02/01/2027 : Edge avait endormi l'onglet du site resté en arrière-plan, et plus aucune photo n'arrivait.
test('photos « Poster » : la page tient un verrou tant qu’une création est suivie, pour ne pas être endormie par le navigateur',async()=>{
  const held=[],freed=[],before=Object.getOwnPropertyDescriptor(globalThis,'navigator')
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request(name,work){held.push(name);return work().then(()=>{freed.push(name)})}}}})
  const p=await page()
  try{
    assert.deepEqual(held,[],'rien à suivre : aucun verrou')
    let remote={state:'sent',text:''};p.status=ids=>Object.fromEntries(ids.map(i=>[i,remote]))
    await p.lib.startRivalPhotos(article());await tick()
    assert.equal(held.length,1);assert.match(held[0],/^stock-vinted-photos-/);assert.deepEqual(freed,[])
    // Le suivi continue : toujours un seul verrou, jamais rendu en route.
    await p.turn();await p.turn();assert.deepEqual([held.length,freed.length],[1,0])
    // Photos déposées : plus rien à suivre, le verrou est rendu.
    remote={state:'deposited',text:'',deposited:true};await p.turn();await p.turn();await tick()
    assert.deepEqual(freed,held)
    // Une création suivante reprend un verrou neuf.
    remote={state:'sent',text:''};await p.lib.startRivalPhotos(article());await tick();assert.equal(held.length,2);assert.notEqual(held[1],held[0])
  }finally{p.close();if(before)Object.defineProperty(globalThis,'navigator',before);else delete globalThis.navigator}
})

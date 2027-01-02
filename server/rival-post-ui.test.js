import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {slotRoom,spreadDay} from '../src/lib/rivalSpread.js'

// Les places d'une journée dépendent de l'heure : les départs vont de « maintenant + 40 minutes » à 21 h 30. Entre 19 h 50 et
// 20 h 50 il n'en reste qu'une ou deux, puis tout passe au lendemain : ces essais, qui en attendent trois le jour même,
// échouaient le soir (vu le 02/01/2027). L'horloge de ce fichier est donc décalée : il y est toujours 10 h, aujourd'hui, et
// le temps continue de passer. Les cas du soir sont essayés à part, avec une heure donnée (src/lib/rivalSpread.test.js).
const RealDate=Date,clockShift=(()=>{const d=new RealDate();return new RealDate(d.getFullYear(),d.getMonth(),d.getDate(),10,0,0).getTime()-d.getTime()})()
globalThis.Date=class extends RealDate{constructor(...a){super(...(a.length?a:[RealDate.now()+clockShift]))} static now(){return RealDate.now()+clockShift}}

// Bouton « Poster » de l'onglet Concurrents : le vrai écran, avec un faux serveur et une fausse extension photo.
const file=fileURLToPath(import.meta.url),require=createRequire(file),rootDir=fileURLToPath(new URL('..',import.meta.url))
const stubs={
  api:'export const catalogRequest=(...a)=>globalThis.fx.catalog(...a)',
  scalency:'export const query=(...a)=>globalThis.fx.query(...a);export const act=(...a)=>globalThis.fx.act(...a);export const formatMoney=v=>Number(v).toFixed(2).replace(".",",")+" €";export const formatDate=v=>"le "+String(v).slice(0,10)',
  rivalPhotos:'export const watchRivalPhotos=n=>globalThis.fx.watch(n);export const startRivalPhotos=(...a)=>globalThis.fx.start(...a);export const cancelRivalPhotos=(...a)=>globalThis.fx.cancel(...a);export const recoverRivalPhotos=(...a)=>globalThis.fx.recover(...a)',
  RealArticles:'import {createElement as h} from "react";export const Review=({id,onDone,onClose})=>h("section",{"data-review":id},h("button",{type:"button",onClick:()=>onDone("Annonce enregistrée.")},"Fin de relecture"),h("button",{type:"button",onClick:onClose},"Fermer la relecture"))',
}
const compiled={}
async function bundle(entry){
  compiled[entry]||=(await build({entryPoints:[rootDir+entry],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
    plugins:[{name:'fixtures',setup(b){
      b.onResolve({filter:/^((\.\.\/lib|\.)\/(api|scalency|rivalPhotos)|\.\/RealArticles)$/},a=>({path:a.path.split('/').pop(),namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:stubs[a.path],resolveDir:rootDir}))
    }}]})).outputFiles[0].text
  const mod=new Module(file);mod.paths=Module._nodeModulePaths(rootDir);mod._compile(compiled[entry],file)
  return mod.exports
}
const screen=async()=>(await bundle('src/components/Rivals.jsx')).default
const uuid=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0')
const temu='https://img.kwcdn.com/product/fancy/abcdef-123.jpg',shots=n=>Array.from({length:n},(_,i)=>'https://images1.vinted.net/t/0'+(i+1)+'/f800/a.webp?s=x')
const sale=(id,more={})=>({id:String(id),title:'Lampe champignon chromée',brand:'',size:'',price:40,likes:4,hours:5,image:shots(1)[0],since:'2026-01-05T09:00:00.000Z',at:new Date(Date.now()-3600000).toISOString(),url:'https://www.vinted.fr/items/'+id,
  category:['Maison','Décoration','Luminaires'],category_id:'1960',color:'Argenté',condition:'Neuf sans étiquette',description:'Lampe champignon.\nEnvoi rapide',photos:shots(5),
  temu:{state:'found',sure:false,title:'Lampe champignon tactile',price:8.47,image:temu+'?imageView2/2/w/800',url:'https://www.temu.com/fr/lampe-g-601.html'},...more})
const prepared=(n,more={})=>({id:uuid(n),version:1,state:'draft',fields:{title:'Annonce '+n,price:'32.99',drop:{sale:'9',kind:'articles',source:{temu,sold:shots(2)}}},photo:null,count:0,missing:['Photos'],category:'Luminaires',ready:false,login:'',message:null,published_at:null,scheduled_at:null,...more})
const ready={count:3,photo:'https://stock.example/p.jpg',missing:[],ready:true}

async function page({sold=[sale(1)],articles=[],extension='1.7.4',extra={},storage={},sort=null,fail={},taken=null}={}){
  const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const p={muse:{ready:true,price:0.01,balance:14,spent:0.2,cap:3},calls:[],articles:structuredClone(articles),accounts:[{id:'a1',login:'clea',kind:'articles',free:3,...(taken&&{taken})},{id:'a2',login:'fleur',kind:'articles',free:2},{id:'a3',login:'robes',kind:'clothes',free:5}],photos:{extension,usable:!!extension,jobs:{},states:{}},fail:{...fail},confirm:true,confirms:[]}
  window.confirm=text=>{p.confirms.push(text);return p.confirm}
  // Réglages gardés dans le navigateur (marge, nombre d'annonces, répartition du matin).
  p.storage=new Map(Object.entries(storage));p.sort=sort;p.sorts=[]
  globalThis.localStorage={getItem:k=>p.storage.has(k)?p.storage.get(k):null,setItem:(k,v)=>{p.storage.set(k,String(v))},removeItem:k=>{p.storage.delete(k)}}
  const data={...extra,on:true,max:20,last_at:new Date().toISOString(),paused_until:null,reason:null,accounts:[{id:'7',login:'lea',url:'https://www.vinted.fr/member/7',read_at:new Date().toISOString(),since:new Date().toISOString(),online:12,complete:true,problem:null,waiting:0,sold}]}
  const gate=async name=>{if(p.wait?.[name])await p.wait[name];if(p.fail[name])throw p.fail[name] instanceof Error?p.fail[name]:Error(p.fail[name])}
  globalThis.fx={
    async catalog(method,body,query=''){
      if(method==='GET'&&query.includes('view=rival-sort')){p.sorts.push(query);await gate('rival-sort');return structuredClone({...p.sort,accounts:p.sort.accounts.filter(a=>!query.includes(a.id)).slice(0,6)})}
      if(method==='GET'&&query.includes('view=muse-status')){p.museReads=(p.museReads||0)+1;await gate('muse-status');return structuredClone(p.muse)}
      if(method==='GET')return structuredClone(data)
      p.calls.push([body.action,structuredClone(body)]);await gate(body.action)
      if(body.action==='rival-keep'||body.action==='rival-reject'){p.sort.accounts=p.sort.accounts.filter(a=>a.id!==body.id);p.sort.left--;data.unsorted--;return body.action==='rival-keep'?{kept:1}:{removed:1}}
      return {title:'Lampe champignon tactile chromée',description:'Jolie lampe, neuve.\n\nEnvoi soigné.',condition:'Neuf sans étiquette',by:'ai'}
    },
    async query(view){assert.equal(view,'drop-articles');p.reads=(p.reads||0)+1;await gate('drop-articles');return {accounts:p.accounts,articles:structuredClone(p.articles)}},
    async act(action,fields){
      p.calls.push([action,structuredClone(fields)]);await gate(action)
      if(action==='drop-create'){const made=prepared(0,{id:fields.id,fields:{title:fields.title,price:fields.price,drop:{sale:fields.sale,kind:fields.clothes?'clothes':'articles',source:fields.source,...(fields.plan?{plan:fields.plan}:{})}}});p.articles.unshift(made);return structuredClone(made)}
      if(action==='account-kind'){p.accounts.find(a=>a.id===fields.account).kind=fields.kind;return fields}
      if(action==='cadence-save'){const a=p.accounts.find(x=>x.id===fields.account),n=fields.mode==='starter'?fields.starter:fields.normal;a.free=Math.max(0,a.free+n-a.cap.limit);a.cap={limit:n,mode:fields.mode,starter:fields.starter,normal:fields.normal};return {day_limit:n}}
      if(action==='drop-go')return {sent:false,waiting:true}
      if(action==='drop-source'){const a=p.articles.find(x=>x.id===fields.id);a.fields.drop.source={...(fields.temu?{temu:fields.temu}:{}),sold:a.fields.drop.source.sold};a.version++;return structuredClone(a)}
      if(action==='real-delete'){p.articles=p.articles.filter(x=>x.id!==fields.id);return {removed:fields.id}}
      if(action==='real-send'){Object.assign(p.articles.find(x=>x.id===fields.id),{state:'scheduled',login:'clea',scheduled_at:'2026-12-30T10:00:00Z'});return {job:{id:'1'}}}
      // Annonce partie : heure changée, sortie de la file (comme le serveur, son départ réparti est arrêté), vérifiée chez Scalency.
      if(action==='real-move'){const a=p.articles.find(x=>x.id===fields.id);a.scheduled_at=fields.schedule;return {at:fields.schedule}}
      if(action==='real-return'){const a=p.articles.find(x=>x.id===fields.id),plan=a.fields.drop.plan;for(const k of ['movable','returnable','lost'])delete a[k]
        Object.assign(a,{state:'draft',login:'',scheduled_at:null,message:null,fields:{...a.fields,account_id:'',drop:{...a.fields.drop,...(plan?{plan:{...plan,stopped:'Retirée de la file de ce compte.'}}:{})}}});return structuredClone(a)}
      if(action==='real-check'){const a=p.articles.find(x=>x.id===fields.id);delete a.checkable;Object.assign(a,p.found?{state:'scheduled',movable:true,scheduled_at:'2026-12-30T10:00:00Z'}:{state:'draft',login:'',fields:{...a.fields,account_id:''}});return {found:!!p.found}}
      throw Error('action inattendue : '+action)
    },
    watch(notify){p.notify=()=>notify(structuredClone(p.photos));p.notify();return ()=>{}},
    async start(article){p.calls.push(['photos',structuredClone(article)]);await gate('photos');return {state:'running'}},
    async cancel(id){p.calls.push(['cancel',id]);await gate('cancel')},
    async recover(id){p.calls.push(['recover',id]);await gate('recover');return {state:'depositing'}},
  }
  const {act,createElement}=require('react'),root=require('react-dom/client').createRoot(document.getElementById('root'))
  const settle=async(n=6)=>{for(let i=0;i<n;i++)await act(async()=>{await new Promise(r=>setTimeout(r,4))})}
  const all=sel=>[...document.querySelectorAll(sel)],region=name=>document.querySelector('[aria-label="'+name+'"]')
  const within=(box,label)=>[...box.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(label))
  const click=async el=>{assert.ok(el,'bouton introuvable');assert.ok(!el.disabled,'bouton grisé : '+el.textContent);await act(async()=>{el.dispatchEvent(new window.Event('click',{bubbles:true}))});await settle()}
  const set=async(el,value)=>{assert.ok(el,'champ introuvable');await act(async()=>{el[Object.keys(el).find(k=>k.startsWith('__reactProps'))].onChange({target:{value}})})}
  const submit=async form=>{await act(async()=>{form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}))});await settle()}
  const field=(box,label)=>[...box.querySelectorAll('label')].find(l=>l.textContent.startsWith(label))?.querySelector('input,select')
  const Rivals=await screen()
  await act(async()=>root.render(createElement(Rivals)));await settle()
  return Object.assign(p,{act,settle,all,region,within,click,set,submit,field,
    text:()=>document.body.textContent,notice:()=>document.querySelector('.shop-sku-notice>span')?.textContent||'',
    panel:()=>region('Poster cet article'),list:()=>region('Mes annonces'),
    // Le bandeau des étapes : son compte, et l'étape ouverte dans « Mes annonces ».
    count:name=>all('.rb-strip [data-k]').find(b=>b.getAttribute('aria-label').startsWith(name+' :')).querySelector('strong').textContent,
    stage:()=>document.querySelector('[data-stage]:not([hidden])')?.getAttribute('data-stage'),
    part:()=>all('.rv-parts button').find(b=>b.getAttribute('aria-pressed')==='true')?.querySelector('span').textContent,rows:()=>all('.rp-rows>li'),
    row:n=>all('.rp-rows>li').find(li=>li.querySelector('.rb-what b').textContent==='Annonce '+n),
    // Le bouton d'une vente : « Poster », « Comparer » si le robot hésite, « Donner le lien » si le produit n'est pas trouvé.
    post:()=>all('.rc-card button')[0],tile:name=>all('.rv-parts button').find(b=>b.querySelector('span').textContent===name),
    alerts:box=>[...box.querySelectorAll('[role=alert]')].map(e=>e.textContent),
    names:()=>p.calls.map(c=>c[0]),
    async close(){await act(async()=>root.unmount());for(const k of ['window','document','IS_REACT_ACT_ENVIRONMENT','fx','localStorage'])delete globalThis[k]}})
}

test('« Poster » : une vente devient une annonce préparée — texte écrit une fois, annonce créée, photos lancées dans ChatGPT',async()=>{
  const p=await page()
  try{
    assert.match(p.list().textContent,/Aucune annonce pour l’instant/,'aucune annonce : la liste le dit');assert.equal(p.panel(),null)
    assert.equal(p.post().textContent,'Comparer','le robot hésite');assert.equal(p.post().getAttribute('aria-label'),'Comparer : Lampe champignon chromée')
    await p.click(p.post())
    const panel=p.panel()
    // Les deux côtés : 3 photos vendues au plus pour l'inspiration, la photo Temu sans ses paramètres, l'avis du robot.
    assert.deepEqual([...panel.querySelectorAll('.rp-shots img')].map(i=>i.getAttribute('src')),[...shots(3),temu])
    assert.match(panel.textContent,/Vendu par lea/)
    assert.match(panel.textContent,/Le robot n’est pas sûr que ce soit le même produit\./);assert.match(panel.textContent,/Marge 31,53 € · ×4,7 avant les frais\. Minimum : 15,25 €\./)
    // Le robot hésite : par défaut l'annonce attend une relecture, elle ne part pas seule.
    assert.equal(p.field(panel,'Compte Vinted').value,'later');assert.equal(p.field(panel,'Départ'),undefined)
    assert.match(panel.textContent,/Rien ne part sur Vinted avant/);assert.match(panel.textContent,/quota d’images ChatGPT/)
    assert.equal(p.field(panel,'Prix de vente').getAttribute('value'),'40');assert.deepEqual(p.alerts(panel),[])
    assert.equal(panel.querySelector('a[href^="https://www.temu.com"]').getAttribute('rel'),'noreferrer')
    // Deux clics d'affilée : une seule création.
    const go=p.within(panel,'Créer l’annonce et les photos')
    await p.act(async()=>{go.dispatchEvent(new window.Event('click',{bubbles:true}));go.dispatchEvent(new window.Event('click',{bubbles:true}))});await p.settle()
    assert.deepEqual(p.names(),['rival-text','drop-create','photos'])
    assert.deepEqual(p.calls[0][1],{size:'',sale:'1',action:'rival-text',title:'Lampe champignon chromée',description:'Lampe champignon.\nEnvoi rapide',category:'Maison › Décoration › Luminaires',color:'Argenté',condition:'Neuf sans étiquette'})
    const made=p.calls[1][1]
    assert.match(made.id,/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
    assert.deepEqual(made,{id:made.id,sale:'1',sold:'Lampe champignon chromée',title:'Lampe champignon tactile chromée',description:'Jolie lampe, neuve.\n\nEnvoi soigné.',price:'40',condition:'Neuf sans étiquette',catalog_id:'1960',color:'Argenté',
      temu:'https://www.temu.com/fr/lampe-g-601.html',cost:8.47,source:{temu:temu+'?imageView2/2/w/800',sold:shots(3),shots:3}})
    // Les photos partent pour l'annonce que le serveur vient de créer.
    assert.equal(p.calls[2][1].id,made.id);assert.deepEqual(p.calls[2][1].fields.drop.source,made.source)
    // Ensuite : panneau fermé, message, liste rechargée, et la vente dit qu'une annonce existe déjà.
    assert.equal(p.panel(),null);assert.match(p.notice(),/« Lampe champignon tactile chromée » est dans « Mes annonces »\. ChatGPT crée ses 3 photos/)
    assert.equal(p.reads,2);assert.equal(p.rows().length,1);assert.equal(p.count('À faire'),'1')
    assert.equal(p.post(),undefined,'elle n’est plus proposée dans « À poster »');await p.click(p.tile('Leurs ventes'))
    assert.match(p.text(),/Annonce déjà préparée/);assert.equal(p.post().textContent,'Poster encore');assert.equal(p.post().getAttribute('aria-label'),'Poster encore : Lampe champignon chromée')
  }finally{await p.close()}
})

test('« Poster » : chaque échec est dit, rien n’est créé en double, et le texte n’est demandé qu’une fois à l’IA',async()=>{
  const p=await page()
  try{
    await p.click(p.post())
    const go=()=>p.within(p.panel(),'Créer l’annonce et les photos')
    // L'écriture échoue : rien n'est créé.
    p.fail['rival-text']='Le serveur ne répond pas.'
    await p.click(go());assert.deepEqual(p.names(),['rival-text']);assert.deepEqual(p.alerts(p.panel()),['Le serveur ne répond pas.']);assert.equal(p.rows().length,0)
    // Elle réussit, la création échoue : le panneau reste ouvert.
    p.fail={'drop-create':'Cette vente a déjà une annonce.'}
    await p.click(go());assert.deepEqual(p.names(),['rival-text','rival-text','drop-create']);assert.deepEqual(p.alerts(p.panel()),['Cette vente a déjà une annonce.'])
    // Nouvel essai : le texte déjà écrit est réutilisé, et l'annonce garde le même numéro (jamais deux annonces).
    p.fail={photos:'Ouvre ChatGPT et connecte-toi.'}
    await p.click(go())
    assert.deepEqual(p.names(),['rival-text','rival-text','drop-create','drop-create','photos']);assert.equal(p.calls[3][1].id,p.calls[2][1].id)
    // L'annonce existe, mais ses photos n'ont pas pu partir : c'est dit, et elle attend dans la liste avec « Créer les photos ».
    assert.equal(p.panel(),null);assert.match(p.notice(),/est dans « Mes annonces »\. Mais ses photos n’ont pas pu être lancées : Ouvre ChatGPT et connecte-toi\./)
    assert.equal(p.rows().length,1);assert.ok(p.within(p.rows()[0],'Créer les photos'))
  }finally{await p.close()}
})

test('« Poster » : adresse Temu, prix et photos vérifiés avant de créer ; sans extension, l’annonce est créée sans ses photos',async()=>{
  // La deuxième vente est plus ancienne d'une heure : l'ordre ne dépend pas de la milliseconde où les deux sont fabriquées.
  const p=await page({sold:[sale(1,{photos:shots(1),price:39.9}),sale(2,{title:'Miroir soleil',photos:undefined,temu:{state:'none'},at:new Date(Date.now()-7200000).toISOString()})],extension:null})
  try{
    await p.click(p.tile('Leurs ventes'));const posts=p.all('.rc-card button')
    assert.deepEqual(posts.map(b=>b.getAttribute('aria-label')),['Comparer : Lampe champignon chromée','Donner le lien : Miroir soleil'])
    await p.click(posts[0])
    let panel=p.panel();const go=()=>p.within(p.panel(),'Créer l’annonce')
    // Prix proposé : celui de l'annonce vendue, écrit avec ses deux décimales.
    assert.equal(p.field(panel,'Prix de vente').getAttribute('value'),'39,90')
    // Pas d'extension dans ce navigateur : c'est dit, et le bouton l'annonce.
    assert.equal(go().textContent,'Créer l’annonce (photos plus tard)');assert.match(panel.textContent,/n’est pas détectée dans ce navigateur/)
    // Adresse qui n'est pas une photo Temu : refusée.
    for(const bad of ['https://www.temu.com/fr/lampe-g-601.html','https://evil.example/product/a/abcdef.jpg','lampe']){
      await p.set(p.field(panel,'Adresse de la photo'),bad)
      assert.ok(go().disabled,bad);assert.match(p.alerts(panel).join(),/Adresse de photo refusée/);assert.equal(panel.querySelectorAll('.rp-shots img').length,1)
    }
    // Sans photo Temu, une seule photo vendue ne suffit pas.
    await p.set(p.field(panel,'Adresse de la photo'),'  ')
    assert.ok(go().disabled);assert.match(p.alerts(panel).join(),/Ajoute l’adresse de la photo du produit/)
    await p.set(p.field(panel,'Adresse de la photo'),temu);assert.ok(!go().disabled);assert.deepEqual(p.alerts(panel),[])
    // Prix illisible ou nul : refusé.
    for(const bad of ['','0','abc','12,345','-5','1e3']){await p.set(p.field(panel,'Prix de vente'),bad);assert.ok(go().disabled,bad);assert.match(p.alerts(panel).join(),/Indique un prix de vente/)}
    // Sous 1,8 fois le prix d'achat : jamais.
    await p.set(p.field(panel,'Prix de vente'),'15,24');assert.ok(go().disabled);assert.match(p.alerts(panel).join(),/Prix trop bas : au moins 15,25 €, soit ×1,8 le prix d’achat/)
    await p.set(p.field(panel,'Prix de vente'),'15,25');assert.ok(!go().disabled)
    await p.set(p.field(panel,'Prix de vente'),' 24,90 ');assert.ok(!go().disabled)
    assert.match(panel.textContent,/Marge 16,43 € · ×2,9 avant les frais/)
    await p.click(go())
    assert.deepEqual(p.names(),['rival-text','drop-create'],'aucune photo lancée sans extension')
    assert.equal(p.calls[1][1].price,'24.90');assert.deepEqual(p.calls[1][1].source,{temu,sold:shots(1),shots:1})
    assert.match(p.notice(),/Lance ses photos depuis le navigateur où l’extension ChatGPT est installée\./)
    // Dans la liste : « Créer les photos » est grisé, avec l'explication.
    assert.ok(p.within(p.rows()[0],'Créer les photos').disabled);assert.match(p.rows()[0].textContent,/n’est pas détectée dans ce navigateur/)
    // Vente sans fiche ni produit Temu : la photo de la carte sert d'inspiration, il faut l'adresse Temu.
    p.calls.length=0;await p.click(p.all('button').find(b=>b.getAttribute('aria-label')==='Donner le lien : Miroir soleil'))
    panel=p.panel()
    assert.match(panel.textContent,/Le robot n’a pas trouvé ce produit sur Temu ni sur SHEIN\./);assert.equal(panel.querySelectorAll('.rp-shots img').length,1);assert.doesNotMatch(panel.textContent,/Marge/)
    assert.ok(go().disabled);assert.match(p.alerts(panel).join(),/Ajoute l’adresse de la photo du produit/)
    await p.set(p.field(panel,'Adresse de la photo'),temu);await p.click(go())
    assert.deepEqual(p.calls[1][1],{id:p.calls[1][1].id,sale:'2',sold:'Miroir soleil',title:'Lampe champignon tactile chromée',description:'Jolie lampe, neuve.\n\nEnvoi soigné.',price:'40',condition:'Neuf sans étiquette',catalog_id:'1960',color:'Argenté',temu:'',cost:0,source:{temu,sold:shots(1)}})
    // Fermer sans rien créer.
    p.calls.length=0;await p.click(p.all('button').find(b=>b.getAttribute('aria-label')==='Poster encore : Miroir soleil'))
    await p.click(p.within(p.panel(),'Annuler'));assert.equal(p.panel(),null);assert.deepEqual(p.calls,[])
  }finally{await p.close()}
})

test('annonces préparées : chaque annonce dit où en sont ses photos et ne montre que les boutons utiles',async()=>{
  const job={token:'t',reference:'r',sku:'TEMU-A',at:Date.now()-60000}
  const p=await page({articles:[prepared(1,ready),prepared(2),prepared(3,{...ready,missing:['Couleur'],ready:false}),prepared(4),prepared(5),prepared(6),prepared(7),prepared(11,ready),
    prepared(8,{...ready,state:'scheduled',movable:true,login:'fleur',scheduled_at:'2026-12-30T10:00:00Z'}),prepared(9,{...ready,state:'published',vinted_id:'555',login:'clea',published_at:'2026-12-28T10:00:00Z'}),prepared(10,{...ready,state:'attention',returnable:true,login:'clea',message:'Scalency a refusé.'})]})
  try{
    p.photos.jobs={[uuid(4)]:job,[uuid(5)]:job,[uuid(6)]:job,[uuid(7)]:job,[uuid(11)]:job}
    p.photos.states={[uuid(11)]:{state:'sent',text:''},[uuid(4)]:{state:'sent',text:'',url:'https://chatgpt.com/c/4'},[uuid(5)]:{state:'sent',text:'',needsDepositRecovery:true},[uuid(6)]:{state:'error',text:'La préparation de cette robe a été interrompue.'},[uuid(7)]:{state:'running',text:''}}
    await p.act(async()=>p.notify());await p.settle()
    // Le bandeau compte chaque étape ; la première qui demande un geste est ouverte.
    assert.deepEqual(['À faire','En préparation','Programmées','En ligne','Vendues'].map(p.count),['6','3','1','1','0']);assert.equal(p.stage(),'todo')
    const seen=n=>{const row=p.row(n);return [row.querySelector('.rp-state span').textContent,[...row.querySelectorAll('.rp-actions button,.rp-actions a')].map(b=>b.textContent+(b.disabled?' (grisé)':'')).join(' | ')]}
    assert.deepEqual(seen(1),['Prête à programmer','Programmer | Relire | Refaire les photos | Annonce du concurrent ↗ | Supprimer'])
    assert.deepEqual(seen(2),['À compléter','Créer les photos | Compléter | Annonce du concurrent ↗ | Supprimer']);assert.match(p.row(2).textContent,/Photos pas encore créées\./)
    assert.deepEqual(seen(3),['À compléter','Compléter | Refaire les photos | Annonce du concurrent ↗ | Supprimer']);assert.match(p.row(3).querySelector('.rp-state').textContent,/Couleur/)
    // Photos en cours : pas de « Programmer » ni de « Refaire », le chat s'ouvre.
    assert.deepEqual(seen(4),['Photos en cours','Compléter | Ouvrir le chat ↗ | Annonce du concurrent ↗ | Supprimer']);assert.match(p.row(4).textContent,/ChatGPT crée les 3 photos/)
    assert.equal(p.row(4).querySelector('.rp-actions a').getAttribute('href'),'https://chatgpt.com/c/4')
    assert.deepEqual(seen(5),['Photos en cours','Récupérer les photos | Compléter | Refaire les photos | Annonce du concurrent ↗ | Supprimer']);assert.match(p.row(5).textContent,/n’est plus suivi/)
    assert.deepEqual(seen(6),['Photos à relancer','Refaire les photos | Compléter | Annonce du concurrent ↗ | Supprimer']);assert.match(p.row(6).textContent,/La préparation de cette annonce a été interrompue\./)
    assert.deepEqual(seen(7),['Photos en cours','Compléter | Annuler les photos | Annonce du concurrent ↗ | Supprimer'])
    // Photos en train d'être refaites sur une annonce prête : elle ne se programme pas avant leur arrivée.
    assert.deepEqual(seen(11),['Photos en cours','Relire | Annonce du concurrent ↗ | Supprimer'])
    // Annonces parties : elles se suivent ici, plus dans « Articles réels » — changer l'heure, retirer de la file, voir sur Vinted.
    assert.deepEqual(seen(8),['Programmée','Changer l’heure | Retirer de la file | Annonce du concurrent ↗']);assert.match(p.row(8).querySelector('.rb-where').textContent,/^fleurle 2026-12-30/)
    assert.deepEqual(seen(9),['En ligne','Voir sur Vinted ↗ | Annonce du concurrent ↗']);assert.match(p.row(9).querySelector('.rb-where').textContent,/^cleale 2026-12-28/)
    assert.deepEqual(seen(10),['Refusée après l’envoi','Remettre à programmer | Annonce du concurrent ↗']);assert.match(p.row(10).textContent,/Scalency a refusé\./)
    assert.equal(p.row(9).querySelector('a').getAttribute('href'),'https://www.vinted.fr/items/555');assert.doesNotMatch(p.text(),/Articles réels/)
    assert.match(p.row(1).textContent,/32,99 € · Luminaires/);assert.match(p.row(2).textContent,/32,99 € · Luminaires$|32,99 € · Luminaires[^·]/)
    // Les photos arrivent (ici ou dans un autre onglet) : la liste se recharge seule.
    const before=p.reads;p.articles[3]=prepared(4,ready);p.photos.jobs[uuid(4)]={...job,deposited:Date.now()}
    await p.act(async()=>p.notify());await p.settle()
    assert.equal(p.reads,before+1);assert.deepEqual(seen(4),['Prête à programmer','Programmer | Relire | Refaire les photos | Annonce du concurrent ↗ | Supprimer'])
    await p.act(async()=>p.notify());await p.settle();assert.equal(p.reads,before+1,'pas de rechargement sans nouveau dépôt')
    // Dépôt confirmé mais liste pas encore à jour : pas de bouton « Créer les photos » qui relancerait tout.
    p.photos.jobs[uuid(2)]={...job,deposited:Date.now()};p.fail['drop-articles']='hors ligne'
    await p.act(async()=>p.notify());await p.settle()
    assert.deepEqual(seen(2),['Photos en cours','Compléter | Annonce du concurrent ↗ | Supprimer']);assert.match(p.row(2).textContent,/Les photos arrivent sur l’annonce/)
  }finally{await p.close()}
})

test('annonces préparées : programmer sur un compte, refaire avec une autre photo Temu, récupérer, annuler, relire, supprimer',async()=>{
  const job={token:'t',reference:'r',sku:'TEMU-A',at:Date.now()-60000}
  const p=await page({articles:[prepared(1,ready),prepared(2),prepared(5),prepared(7)]})
  try{
    p.photos.jobs={[uuid(5)]:job,[uuid(7)]:job};p.photos.states={[uuid(5)]:{state:'sent',text:'',needsDepositRecovery:true},[uuid(7)]:{state:'running',text:''}}
    await p.act(async()=>p.notify());await p.settle()
    // Programmer : un compte est obligatoire, une heure passée est refusée sans rien envoyer.
    await p.click(p.within(p.row(1),'Programmer'))
    let form=p.row(1).querySelector('form')
    assert.deepEqual([...form.querySelectorAll('option')].map(o=>o.textContent),['Choisir un compte','clea','fleur']);assert.ok(p.within(form,'Programmer l’annonce').disabled)
    await p.set(p.field(form,'Compte Vinted'),'a2');await p.set(p.field(form,'Départ'),'2020-01-01T10:00')
    await p.submit(form);assert.deepEqual(p.calls,[]);assert.match(p.alerts(p.list()).join(),/Choisis une heure à venir/)
    form=p.row(1).querySelector('form');await p.set(p.field(form,'Départ'),'2099-01-01T10:00');await p.submit(form)
    assert.deepEqual(p.calls,[['real-send',{id:uuid(1),version:1,account:'a2',schedule:new Date('2099-01-01T10:00').toISOString()}]])
    assert.match(p.notice(),/« Annonce 1 » est programmée sur fleur\./);assert.equal(p.row(1).querySelector('.rp-state span').textContent,'Programmée');assert.equal(p.row(1).querySelector('form'),null)
    // Refus du serveur (compte neuf, quota…) : dit, et la liste est relue.
    p.articles[0]=prepared(1,ready);p.fail['real-send']='Ce compte est en cours de démarrage.';p.calls.length=0
    await p.act(async()=>p.notify());await p.click(p.within(p.row(2),'Compléter'));await p.click(p.within(document.querySelector('[data-review]'),'Fin de relecture'))
    await p.click(p.within(p.row(1),'Programmer'));form=p.row(1).querySelector('form');await p.set(p.field(form,'Compte Vinted'),'a1');await p.submit(form)
    assert.deepEqual(p.calls,[['real-send',{id:uuid(1),version:1,account:'a1',schedule:null}]]);assert.deepEqual(p.alerts(p.list()),['Ce compte est en cours de démarrage.'])
    // Refaire les photos : même photo Temu → relance directe ; autre photo → enregistrée d'abord, puis relance avec elle.
    p.fail={};p.calls.length=0
    await p.click(p.within(p.row(1),'Refaire les photos'));form=p.row(1).querySelector('form')
    assert.equal(p.field(form,'Adresse de la photo').getAttribute('value'),temu);assert.match(form.textContent,/remplacent les anciennes et comptent dans ton quota/)
    await p.set(p.field(form,'Adresse de la photo'),'https://www.temu.com/fr/x.html');assert.ok(p.within(form,'Refaire les 3 photos').disabled);assert.match(form.textContent,/Adresse refusée/)
    await p.submit(form);assert.deepEqual(p.calls,[],'une adresse refusée ne lance rien')
    await p.set(p.field(form,'Adresse de la photo'),temu);await p.submit(form)
    assert.deepEqual(p.names(),['photos']);assert.equal(p.calls[0][1].id,uuid(1));assert.match(p.notice(),/ChatGPT crée les 3 photos de « Annonce 1 »/)
    const other='https://img.kwcdn.com/product/open/autre_987.png';p.calls.length=0
    await p.click(p.within(p.row(1),'Refaire les photos'));form=p.row(1).querySelector('form');await p.set(p.field(form,'Adresse de la photo'),' '+other+' ');await p.submit(form)
    assert.deepEqual(p.names(),['drop-source','photos']);assert.deepEqual(p.calls[0][1],{id:uuid(1),temu:other})
    assert.equal(p.calls[1][1].fields.drop.source.temu,other);assert.equal(p.calls[1][1].version,2);assert.equal(p.calls[1][1].id,uuid(1))
    // L'enregistrement de l'adresse échoue : aucune photo n'est lancée.
    p.fail['drop-source']='Cette annonce a changé. Actualise la page.';p.calls.length=0
    await p.click(p.within(p.row(1),'Refaire les photos'));form=p.row(1).querySelector('form');await p.set(p.field(form,'Adresse de la photo'),'');await p.submit(form)
    assert.deepEqual(p.names(),['drop-source']);assert.deepEqual(p.alerts(p.list()),['Cette annonce a changé. Actualise la page.'])
    // Créer les photos d'une annonce qui n'en a pas.
    p.fail={};p.calls.length=0;await p.click(p.within(p.row(2),'Créer les photos'))
    assert.deepEqual(p.names(),['photos']);assert.equal(p.calls[0][1].id,uuid(2));assert.match(p.notice(),/ChatGPT crée les 3 photos de « Annonce 2 »/)
    // Récupérer, annuler : transmis à l'extension ; un refus est affiché.
    p.calls.length=0;await p.click(p.within(p.row(5),'Récupérer les photos'));assert.deepEqual(p.calls,[['recover',uuid(5)]])
    p.fail.recover='Aucun chat enregistré à reprendre pour cette annonce.';await p.click(p.within(p.row(5),'Récupérer les photos'))
    assert.deepEqual(p.alerts(p.list()),['Aucun chat enregistré à reprendre pour cette annonce.'])
    p.calls.length=0;await p.click(p.within(p.row(7),'Annuler les photos'));assert.deepEqual(p.calls,[['cancel',uuid(7)]]);assert.match(p.notice(),/Création des photos annulée\./)
    // Relire : le formulaire de l'annonce s'ouvre au-dessus de la liste ; à la fin, la liste est relue.
    const reads=p.reads;await p.click(p.within(p.row(1),'Relire'))
    const review=document.querySelector('[data-review]');assert.equal(review.getAttribute('data-review'),uuid(1));assert.deepEqual([...document.getElementById('mes-annonces').children].map(e=>e===review.parentNode?'relecture':e===p.list()?'liste':'?'),['relecture','liste'],'au-dessus de la liste')
    await p.click(p.within(review,'Fin de relecture'));assert.equal(document.querySelector('[data-review]'),null);assert.equal(p.reads,reads+1);assert.equal(p.notice(),'Annonce enregistrée.')
    await p.click(p.within(p.row(1),'Relire'));await p.click(p.within(document.querySelector('[data-review]'),'Fermer la relecture'));assert.equal(document.querySelector('[data-review]'),null)
    assert.deepEqual(p.names().filter(n=>n==='cancel'),['cancel'],'une relecture ordinaire n’annule aucune création de photos')
    // Annonce supprimée depuis le formulaire de relecture : sa création de photos est abandonnée aussi. Liste illisible : rien n'est annulé.
    p.calls.length=0;await p.click(p.within(p.row(2),'Compléter'));p.fail['drop-articles']='hors ligne'
    await p.click(p.within(document.querySelector('[data-review]'),'Fin de relecture'));assert.deepEqual(p.calls,[])
    p.fail={};await p.click(p.within(p.row(2),'Compléter'));const kept=p.articles.find(a=>a.id===uuid(2));p.articles=p.articles.filter(a=>a!==kept)
    await p.click(p.within(document.querySelector('[data-review]'),'Fin de relecture'));assert.deepEqual(p.calls,[['cancel',uuid(2)]]);assert.equal(p.row(2),undefined)
    p.articles.push(kept);await p.act(async()=>p.notify());await p.click(p.within(p.row(1),'Relire'));await p.click(p.within(document.querySelector('[data-review]'),'Fin de relecture'))
    // Supprimer : seulement après confirmation ; l'extension oublie la création, puis l'annonce disparaît.
    p.calls.length=0;p.confirm=false;await p.click(p.within(p.row(7),'Supprimer'))
    assert.deepEqual(p.calls,[]);assert.deepEqual(p.confirms,['Supprimer cette annonce préparée et ses photos ?']);assert.ok(p.row(7))
    p.confirm=true;await p.click(p.within(p.row(7),'Supprimer'))
    assert.deepEqual(p.calls,[['cancel',uuid(7)],['real-delete',{id:uuid(7),version:1}]]);assert.equal(p.row(7),undefined);assert.equal(p.notice(),'Annonce supprimée.')
    // L'extension refuse d'oublier (message en train de partir) : l'annonce est supprimée quand même.
    p.calls.length=0;p.fail.cancel='Le message est en train de partir.';await p.click(p.within(p.row(5),'Supprimer'))
    assert.deepEqual(p.names(),['cancel','real-delete']);assert.equal(p.row(5),undefined)
    // Pendant une action, un deuxième clic ne lance rien.
    p.fail={};p.calls.length=0;let free;p.wait={photos:new Promise(r=>{free=r})}
    const create=p.within(p.row(2),'Créer les photos')
    await p.act(async()=>{create.dispatchEvent(new window.Event('click',{bubbles:true}))});await p.settle(2)
    assert.equal(p.row(2).querySelector('.rp-state span').textContent,'Envoi à ChatGPT…');assert.ok(p.within(p.row(2),'Créer les photos').disabled);assert.ok(p.within(p.row(1),'Supprimer'))
    await p.act(async()=>{p.within(p.row(1),'Supprimer').dispatchEvent(new window.Event('click',{bubbles:true}))});await p.settle(2)
    free();await p.settle();assert.deepEqual(p.names(),['photos'])
  }finally{await p.close()}
})

// ——— « Répartir les articles » : un bouton, la liste, le lancement ———
const sure=(id,title,more={})=>sale(id,{title,temu:{state:'found',sure:true,title,price:8.47,image:temu,url:'https://www.temu.com/fr/x-g-'+id+'.html'},...more})
// La liste est rangée par compte : le compte d'une ligne est celui de son groupe.
const loginOf=li=>li.closest('.rs-account').querySelector('.rs-login').textContent
const spread=p=>p.region('Répartir les articles'),planRows=p=>[...spread(p).querySelectorAll('.rs-rows>li')]
test('« Poster » : l’heure affichée évite celles déjà prises dans la file de Scalency',async()=>{
  const free=new Date();free.setDate(free.getDate()+2);free.setHours(0,0,0,0)
  const taken=[];for(let t=Date.now()-3600000;t<free.getTime();t+=30*60000)taken.push(new Date(t).toISOString())
  const p=await page({sold:[sure(1,'Lampe champignon chromée')],taken})
  try{
    await p.click(p.post())
    assert.ok(p.panel().textContent.includes('sur clea le '+free.toLocaleDateString('fr-FR',{day:'numeric',month:'long'})+' vers 09:00'),p.panel().textContent)
  }finally{await p.close()}
})
test('« Poster » : produit sûr — le compte et l’heure se choisissent dans le panneau, et l’annonce part seule',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée')],articles:[prepared(3,{...ready,state:'scheduled',login:'clea',scheduled_at:'2020-01-01T10:00:00Z',fields:{title:'Annonce 3',price:'20',account_id:'a1',drop:{sale:'77',kind:'articles'}}})]})
  try{
    assert.equal(p.post().textContent,'Poster');await p.click(p.post())
    const box=()=>p.field(p.panel(),'Compte Vinted'),go=()=>p.within(p.panel(),'Créer l’annonce et les photos')
    // Seulement les comptes Articles ; « Automatique » prend celui qui a le plus de places. Rien ne part avant le clic.
    assert.deepEqual([...box().querySelectorAll('option')].map(o=>o.textContent),['Automatique : clea','Je relis d’abord, je choisis après','clea (3 places)','fleur (2 places)'])
    assert.equal(box().value,'auto');assert.match(p.panel().textContent,/Le robot pense que c’est le même produit/);assert.match(p.panel().textContent,/Puis l’annonce part seule sur clea .*vers \d\d:\d\d, sans relecture\./);assert.deepEqual(p.calls,[])
    // Une heure passée est refusée ; « Je relis d'abord » retire le départ.
    await p.set(p.field(p.panel(),'Départ'),'2020-01-01T10:00');assert.ok(go().disabled);assert.match(p.alerts(p.panel()).join(),/Choisis une heure à venir/)
    await p.set(box(),'later');assert.equal(p.field(p.panel(),'Départ'),undefined);assert.ok(!go().disabled);assert.match(p.panel().textContent,/Rien ne part sur Vinted avant/)
    await p.set(box(),'a2');await p.set(p.field(p.panel(),'Départ'),'2099-01-01T10:00');await p.click(go())
    assert.deepEqual(p.names(),['rival-text','drop-create','photos']);assert.deepEqual(p.calls[1][1].plan,{account:'a2',at:new Date('2099-01-01T10:00').toISOString()})
    assert.match(p.notice(),/Une fois prête, elle part seule sur fleur\./)
  }finally{await p.close()}
  // Sans rien changer : le compte automatique, à une heure à venir.
  const q=await page({sold:[sure(1,'Lampe champignon chromée')]})
  try{
    await q.click(q.post());await q.click(q.within(q.panel(),'Créer l’annonce et les photos'))
    const plan=q.calls[1][1].plan;assert.equal(plan.account,'a1');assert.ok(Date.parse(plan.at)>Date.now()+30*60000)
  }finally{await q.close()}
  // Aucune place : l'annonce attend une relecture.
  const r=await page({sold:[sure(1,'Lampe champignon chromée')]})
  try{
    for(const a of r.accounts)a.free=0
    await r.click(r.all('button').find(b=>b.textContent==='Actualiser'));await r.click(r.post())
    assert.deepEqual([...r.field(r.panel(),'Compte Vinted').querySelectorAll('option')].map(o=>o.value),['later'])
  }finally{await r.close()}
})
test('« Répartir sur mes comptes » : le bouton du haut ouvre la répartition avec sa liste déjà faite, sans rien lancer',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié')]})
  try{
    const top=p.within(document.querySelector('.rc-head'),'Répartir sur mes comptes');assert.equal(top.textContent,'Répartir sur mes comptes · 5 places')
    await p.click(top);assert.equal(document.querySelector('[data-part=spread]').hasAttribute('hidden'),false);assert.equal(planRows(p).length,2);assert.deepEqual(p.calls,[])
  }finally{await p.close()}
})

test('répartir les articles : un bouton fait la liste (articles sûrs, comptes Articles seulement), un autre lance tout',async()=>{
  // Le vase s'est vendu une heure avant la lampe : à ventes égales, la plus récente passe d'abord.
  const p=await page({sold:[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié',{price:25,at:new Date(Date.now()-7200000).toISOString()}),sure(3,'Robe longue fleurie',{clothes:true}),sale(4,{title:'Miroir soleil doré bohème'})]})
  try{
    assert.match(spread(p).querySelector('.rs-sum').textContent,/^2 comptes Articles · 5 places aujourd’hui$/)
    // Deux côtés : les articles et les vêtements ne se mélangent pas, chacun a sa propre répartition.
    const side=label=>p.all('[aria-label="Genre"] button').find(x=>x.textContent===label)
    assert.ok(side('Articles')&&side('Vêtements'));assert.equal(p.part(),'À poster','ce qu’il y a à poster est la première partie')
    await p.click(side('Vêtements'));assert.equal(spread(p),null);assert.ok(p.region('Répartir les vêtements'));assert.match(p.text(),/Robe longue fleurie/);assert.doesNotMatch(p.text(),/Vase céramique/)
    await p.click(side('Articles'));assert.doesNotMatch(p.text(),/Robe longue fleurie/)
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    // Le vêtement n'y est pas ; l'article où le robot hésite non plus, et c'est dit. Jamais le compte Vêtements.
    assert.match(spread(p).querySelector('h3').textContent,/^Répartition pour (aujourd’hui|demain) · 2 annonces$/)
    assert.deepEqual(planRows(p).map(li=>[li.querySelector('.ra-name b').textContent,loginOf(li)]).sort(),[['Lampe champignon chromée','clea'],['Vase céramique blanc strié','fleur']])
    assert.match(spread(p).textContent,/1 autre article est laissé de côté : le robot hésite/);assert.match(spread(p).textContent,/ · 6 images ChatGPT en tout/)
    assert.match(spread(p).querySelector('.rs-sum').textContent,/^2 articles sûrs à poster · /)
    assert.deepEqual(p.calls,[],'la liste ne crée rien')
    // Un prix vide bloque le lancement ; corrigé, il est repris tel quel.
    const price=()=>spread(p).querySelector('[aria-label="Prix de vente de Vase céramique blanc strié"]')
    await p.set(price(),'');assert.ok(p.within(spread(p),'Lancer la répartition').disabled);assert.match(p.alerts(spread(p)).join(),/Indique un prix/)
    await p.set(price(),'27,50')
    const go=p.within(spread(p),'Lancer la répartition (2 annonces)')
    await p.act(async()=>{go.dispatchEvent(new window.Event('click',{bubbles:true}));go.dispatchEvent(new window.Event('click',{bubbles:true}))});await p.settle(24)
    assert.deepEqual(p.names(),['rival-text','drop-create','photos','rival-text','drop-create','photos'])
    const made=p.calls.filter(c=>c[0]==='drop-create').map(c=>c[1]),vase=made.find(m=>m.sale==='2'),lamp=made.find(m=>m.sale==='1')
    assert.deepEqual([vase.price,vase.plan.account,lamp.price,lamp.plan.account],['27.50','a2','40','a1'])
    for(const m of made){assert.ok(Date.parse(m.plan.at)>Date.now()+30*60000,'départ après le temps des photos');assert.equal(m.title,'Lampe champignon tactile chromée');assert.equal(m.temu,'https://www.temu.com/fr/x-g-'+m.sale+'.html');assert.equal(m.cost,8.47)}
    assert.match(p.notice(),/2 annonces créées\. ChatGPT crée leurs photos : chaque annonce part seule/)
    // Tout est lancé : l'onglet passe sur « Mes annonces », étape « En préparation », pour suivre la suite.
    assert.equal(p.part(),'Mes annonces');assert.equal(p.stage(),'making')
    assert.equal(spread(p).querySelector('.rs-rows'),null,'la liste se referme')
    assert.match(spread(p).querySelector('.rs-sum').textContent,/^0 article sûr à poster · /,'les deux articles attendent leurs photos : plus rien à proposer')
    // Ils ne sont plus proposés tant que leur annonce attend, et c'est dit.
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    assert.equal(planRows(p).length,0);assert.match(spread(p).textContent,/tout ce qui est sûr est déjà en attente ou en ligne/);assert.match(spread(p).textContent,/2 articles déjà en attente ne sont plus proposés : annonce préparée ou programmée\./)
  }finally{await p.close()}
})
test('répartir les articles : quota de l’IA atteint, rien n’est créé avec le titre du concurrent et la suite s’arrête',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié')]})
  try{
    p.fail['rival-text']=Object.assign(Error('Quota gratuit de l’IA atteint.'),{status:503})
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'));await p.click(p.within(spread(p),'Lancer la répartition'));await p.settle(24)
    assert.deepEqual(p.names(),['rival-text']);assert.match(spread(p).textContent,/Quota gratuit de l’IA atteint\./)
  }finally{await p.close()}
})
test('répartir les articles : un article sans titre possible laisse sa place au suivant, sans échec ; panne du réseau, l’annonce n’est demandée qu’une fois de plus',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié'),sure(3,'Horloge murale dorée')]})
  try{
    p.accounts.splice(0,3,{id:'a1',login:'clea',kind:'articles',free:2})
    const refuse=Object.assign(Error('Aucun titre assez différent de celui du concurrent.'),{status:422}),catalog=globalThis.fx.catalog,act=globalThis.fx.act
    globalThis.fx.catalog=async(method,body,query)=>{if(body?.action==='rival-text'&&body.sale===p.first)throw p.calls.push(['rival-text',body])&&refuse;return catalog(method,body,query)}
    let cut=0;globalThis.fx.act=async(action,fields)=>{if(action==='drop-create'&&!cut++){p.calls.push(['drop-create',fields]);throw Object.assign(Error('Connexion interrompue.'),{transient:true})}return act(action,fields)}
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'));assert.equal(planRows(p).length,2)
    p.first=String([1,2,3].find(n=>planRows(p)[0].textContent.includes(({1:'Lampe',2:'Vase',3:'Horloge'})[n])))
    await p.click(p.within(spread(p),'Lancer la répartition'));await p.settle(30)
    assert.deepEqual(p.names(),['rival-text','rival-text','drop-create','drop-create','photos','rival-text','drop-create','photos'])
    const made=p.calls.filter(c=>c[0]==='drop-create').map(c=>c[1]);assert.equal(made[0].id,made[1].id,'la même annonce, jamais deux')
    assert.ok(!made.some(m=>m.sale===p.first));assert.equal(new Set(made.map(m=>m.sale)).size,2);assert.equal(new Set(made.map(m=>m.plan.at)).size,2)
    assert.match(p.notice(),/^2 annonces créées\./)
  }finally{await p.close()}
})
test('répartir les articles : la même liste lancée dans un autre onglet ne dépasse pas les places et ne paie rien deux fois',async()=>{
  const sold=[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié'),sure(3,'Horloge murale dorée')]
  let p=await page({sold})
  try{
    // L'autre onglet a fini : sa place est prise par le même article, aucun autre ne vient s'y ajouter.
    p.accounts.splice(0,3,{id:'a1',login:'clea',kind:'articles',free:2})
    p.fail['drop-create']=Object.assign(Error('Cet article est déjà prévu sur ce compte.'),{status:409})
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'));assert.equal(planRows(p).length,2)
    await p.click(p.within(spread(p),'Lancer la répartition'));await p.settle(30)
    assert.deepEqual(p.names(),['rival-text','drop-create','rival-text','drop-create']);assert.match(spread(p).textContent,/déjà prévu sur ce compte/)
  }finally{await p.close()}
  p=await page({sold})
  let free
  try{
    // L'autre onglet est en train de créer les annonces : rien ne part d'ici.
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    await new Promise(ready=>navigator.locks.request('stock-vinted-rival-launch',()=>new Promise(r=>{free=r;ready()})))
    await p.click(p.within(spread(p),'Lancer la répartition'));await p.settle(24)
    assert.deepEqual(p.names(),[]);assert.match(p.notice(),/déjà en cours dans un autre onglet/);assert.equal(planRows(p).length,0,'la liste se referme')
    const {runAuto,autoLast,setAuto}=await bundle('src/lib/rivalLaunch.js')
    setAuto('articles',true);assert.equal(await runAuto('articles',{now:new Date(2026,11,30,10,5),usable:true}),null)
    assert.equal(autoLast('articles'),null,'la liste du matin réessaie plus tard');assert.deepEqual(p.names(),[])
  }finally{free?.();await p.close()}
})
test('répartir les articles : photos impossibles à lancer, la suite s’arrête ; sans extension ou sans compte Articles, rien ne se lance',async()=>{
  const sold=[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié')]
  let p=await page({sold})
  try{
    p.fail.photos='ChatGPT ne répond pas.'
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'));await p.click(p.within(spread(p),'Lancer la répartition'));await p.settle(24)
    assert.deepEqual(p.names(),['rival-text','drop-create','photos'],'la 2e annonce n’est pas créée sans ses photos')
    assert.match(spread(p).textContent,/Annonce créée, mais ses photos n’ont pas pu être lancées : ChatGPT ne répond pas\./)
    assert.equal(p.within(spread(p),'Lancer la répartition'),undefined);assert.ok(p.within(spread(p),'Fermer'))
  }finally{await p.close()}
  p=await page({sold})
  try{
    // Le serveur refuse une annonce (déjà prévue sur ce compte) : c'est dit sur sa ligne, la suivante se fait quand même.
    p.fail['drop-create']='Cet article est déjà prévu sur ce compte.'
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'));await p.click(p.within(spread(p),'Lancer la répartition'));await p.settle(24)
    assert.deepEqual(p.names(),['rival-text','drop-create','rival-text','drop-create']);assert.equal(planRows(p).filter(li=>/déjà prévu sur ce compte/.test(li.textContent)).length,2)
    assert.equal(p.notice(),'')
  }finally{await p.close()}
  p=await page({sold,extension:''})
  try{
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    assert.ok(p.within(spread(p),'Lancer la répartition').disabled);assert.match(spread(p).textContent,/extension photo pour ChatGPT n’est pas détectée/)
  }finally{await p.close()}
  p=await page({sold})
  try{
    // Plus de place sur les comptes Articles : la raison, et aucun bouton pour lancer.
    for(const a of p.accounts)a.free=0
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    assert.match(p.alerts(spread(p)).join(),/n’ont plus de place/);assert.ok(p.within(spread(p),'Lancer la répartition').disabled);assert.deepEqual(planRows(p),[])
  }finally{await p.close()}
})
test('comptes Articles : une case par compte, enregistrée tout de suite ; sans compte coché, le bouton de répartition attend',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée')]})
  try{
    for(const a of p.accounts)a.kind='clothes'
    await p.click(p.all('button').find(b=>b.textContent==='Actualiser'))
    assert.ok(p.within(spread(p),'Répartir sur tous les comptes').disabled);assert.match(spread(p).textContent,/Pour commencer, choisis les comptes qui reçoivent des articles/)
    // Le bouton mène à la partie « Comptes et robots », où se cochent les comptes.
    await p.click(p.within(spread(p),'Comptes Articles (0)'));assert.equal(p.part(),'Comptes')
    const boxes=()=>[...p.region('Comptes Articles').querySelectorAll('.rs-accounts label')],tick=async(label,checked)=>{const el=label.querySelector('input');await p.act(async()=>{el[Object.keys(el).find(k=>k.startsWith('__reactProps'))].onChange({target:{checked}})});await p.settle()}
    assert.deepEqual(boxes().map(l=>l.textContent),['cleaCompte Vêtements','fleurCompte Vêtements','robesCompte Vêtements'])
    await tick(boxes()[2],true)
    assert.deepEqual(p.calls,[['account-kind',{account:'a3',kind:'articles'}]]);assert.equal(boxes()[2].textContent,'robesCompte Articles')
    assert.ok(p.within(spread(p),'Comptes Articles (1)'));assert.ok(!p.within(spread(p),'Répartir sur tous les comptes').disabled)
    await tick(boxes()[2],false);assert.deepEqual(p.calls[1],['account-kind',{account:'a3',kind:'clothes'}])
    // Refus du serveur : dit sur place, la case ne change pas.
    p.fail['account-kind']='Ce compte n’existe plus.';await tick(boxes()[0],true)
    assert.match(p.alerts(p.region('Comptes Articles')).join(),/Ce compte n’existe plus/);assert.equal(boxes()[0].textContent,'cleaCompte Vêtements')
  }finally{await p.close()}
})

const twelve=['Lampe champignon chromée','Vase céramique blanc strié','Miroir soleil doré bohème','Tapis berbère rond','Horloge murale dorée','Plaid polaire gris','Coussin velours côtelé','Bougie parfumée vanille','Panier osier tressé','Cadre photo bois','Statue bouddha résine','Plateau marbre rond']
test('nombre d’annonces : sans choix, la répartition remplit les places de chaque compte ; un nombre choisi est gardé',async()=>{
  // L'ancien réglage (10 d'office) n'est plus lu.
  const p=await page({sold:twelve.map((title,i)=>sure(i+1,title)),storage:{'stock-vinted:rival-spread-size':'10'}})
  try{
    Object.assign(p.accounts[0],{free:6});Object.assign(p.accounts[1],{free:4})
    await p.click(p.all('button').find(b=>b.textContent==='Actualiser'))
    assert.match(spread(p).querySelector('.rs-sum').textContent,/2 comptes Articles · 10 places aujourd’hui$/)
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    // Un compte ne reçoit jamais plus d'annonces que la journée n'a d'heures de départ : le test tient à toute heure.
    const room=slotRoom(spreadDay(new Date())),clea=Math.min(6,room),fleur=Math.min(4,room),size=()=>p.field(spread(p),'Nombre d’annonces')
    const per=()=>planRows(p).reduce((n,li)=>{const login=loginOf(li);return {...n,[login]:(n[login]||0)+1}},{})
    assert.deepEqual([...size().querySelectorAll('option')].map(o=>o.textContent),['Toutes les places','5','10','20'])
    assert.equal(size().value,'0');assert.deepEqual(per(),{clea,fleur},'chaque compte reçoit ses places')
    assert.match(spread(p).querySelector('h3').textContent,new RegExp(' · '+(clea+fleur)+' annonces?$'))
    assert.equal(/Un compte reçoit au plus/.test(spread(p).textContent),room<6,'journée trop courte : c’est dit')
    assert.doesNotMatch(spread(p).textContent,/pas assez d’articles sûrs/)
    // Un nombre choisi : la liste se réduit, et le choix est gardé dans ce navigateur.
    await p.set(size(),'5');assert.equal(planRows(p).length,Math.min(5,clea+fleur));assert.equal(p.storage.get('stock-vinted:rival-spread-count'),'5')
    assert.doesNotMatch(spread(p).textContent,/Un compte reçoit au plus/)
    await p.set(size(),'0');assert.deepEqual(per(),{clea,fleur});assert.equal(p.storage.get('stock-vinted:rival-spread-count'),'0')
    assert.equal(p.storage.get('stock-vinted:rival-spread-size'),'10','l’ancien réglage n’est pas touché')
    assert.deepEqual(p.calls,[],'la liste ne crée rien')
  }finally{await p.close()}
})
test('toutes les places, mais trop peu d’articles sûrs : les places qui restent libres sont dites',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée')]})
  try{
    Object.assign(p.accounts[0],{free:6});Object.assign(p.accounts[1],{free:4})
    await p.click(p.all('button').find(b=>b.textContent==='Actualiser'));await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    const room=slotRoom(spreadDay(new Date())),places=Math.min(6,room)+Math.min(4,room)
    assert.equal(planRows(p).length,1)
    assert.match(spread(p).textContent,new RegExp('Il reste '+(places-1)+' places? libres? : pas assez d’articles sûrs pour tout remplir\\. Un article vendu 3 fois ou plus va sur 2 comptes, les autres sur un seul\\.'))
    assert.doesNotMatch(spread(p).textContent,/déjà en attente|Winner/)
    // Avec un nombre choisi, la remarque n'a plus lieu d'être.
    await p.set(p.field(spread(p),'Nombre d’annonces'),'5');assert.doesNotMatch(spread(p).textContent,/pas assez d’articles sûrs/)
  }finally{await p.close()}
})
test('winner : vendu 3 fois, il est proposé sur 2 comptes à des heures différentes, et c’est dit ; retirer une ligne garde l’autre',async()=>{
  const p=await page({sold:[1,2,3].map(n=>sure(n,'Lampe champignon chromée')).concat(sure(4,'Vase céramique blanc strié'))})
  try{
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    const lamps=()=>planRows(p).filter(li=>/Lampe/.test(li.textContent)),late=slotRoom(spreadDay(new Date()))<2
    // Après 20 h 05, il ne reste qu'une heure de départ : une seule annonce.
    assert.equal(lamps().length,late?1:2);if(late)return
    assert.equal(planRows(p).length,3);assert.equal(new Set(lamps().map(li=>loginOf(li))).size,2)
    assert.equal(new Set(lamps().map(li=>li.querySelector('.rs-hour').textContent)).size,2,'deux heures différentes')
    assert.match(lamps()[0].querySelector('.rs-win').textContent,/^Winner : aussi sur (clea|fleur) à \d\d h \d\d$/)
    assert.ok(!planRows(p).find(li=>/Vase/.test(li.textContent)).querySelector('.rs-win'))
    await p.click(p.within(lamps()[0],'Retirer'));assert.equal(lamps().length,1);assert.ok(!lamps()[0].querySelector('.rs-win'))
    await p.click(p.within(spread(p),'Lancer la répartition (2 annonces)'));await p.settle(24)
    assert.equal(p.calls.filter(c=>c[0]==='drop-create').length,2)
  }finally{await p.close()}
})
test('comptes Articles : le nombre d’annonces par jour de chaque compte se règle sur place, sans toucher à son rythme',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée')]})
  try{
    Object.assign(p.accounts[0],{cap:{limit:3,mode:'starter',starter:3,normal:10}});Object.assign(p.accounts[1],{cap:{limit:2,mode:'normal',starter:4,normal:2}});Object.assign(p.accounts[2],{cap:{limit:5,mode:'normal',starter:4,normal:5}})
    await p.click(p.all('button').find(b=>b.textContent==='Actualiser'));await p.click(p.within(spread(p),'Comptes Articles (2)'))
    const input=login=>p.region('Comptes Articles').querySelector('[aria-label="Annonces par jour de '+login+'"]'),form=login=>input(login).closest('form'),save=login=>p.within(form(login),'Enregistrer')
    assert.match(p.region('Comptes Articles').textContent,/règle son nombre d’annonces par jour : « Répartir » remplit ces places/)
    // Un champ par compte Articles, avec son nombre du jour. Le compte Vêtements n'en a pas : il se règle dans Annonces.
    assert.deepEqual([input('clea').getAttribute('value'),input('fleur').getAttribute('value'),input('robes')],['3','2',null])
    assert.equal(save('clea'),undefined,'rien à enregistrer tant que le nombre n’a pas changé')
    // Compte en démarrage : seul le nombre du démarrage change.
    await p.set(input('clea'),'8');assert.ok(save('clea'));await p.submit(form('clea'))
    assert.deepEqual(p.calls,[['cadence-save',{account:'a1',mode:'starter',starter:8,normal:10}]])
    assert.deepEqual([input('clea').getAttribute('value'),save('clea'),form('clea').querySelector('[role=status]')?.textContent],['8',undefined,'Enregistré.'],'c’est dit, et le bouton s’efface')
    assert.match(spread(p).querySelector('.rs-sum').textContent,/2 comptes Articles · 10 places aujourd’hui$/,'les places du jour suivent tout de suite')
    // Compte au rythme normal : seul le nombre normal change. Zéro est permis : le compte ne reçoit plus rien.
    await p.set(input('fleur'),'0');await p.submit(form('fleur'))
    assert.deepEqual(p.calls[1],['cadence-save',{account:'a2',mode:'normal',starter:4,normal:0}])
    // Pas un nombre de 0 à 99 : dit sur place, rien à enregistrer.
    for(const bad of ['','abc','120','-2','2,5']){await p.set(input('clea'),bad);assert.equal(save('clea'),undefined,bad);assert.match(p.alerts(form('clea')).join(),/Un nombre de 0 à 99/)}
    await p.submit(form('clea'));assert.equal(p.calls.length,2,'un nombre faux ne part pas')
    // Refus du serveur : dit sur place, le nombre tapé reste et peut être renvoyé.
    p.fail['cadence-save']='Compte introuvable.';await p.set(input('clea'),'9');await p.submit(form('clea'))
    assert.match(p.alerts(form('clea')).join(),/Compte introuvable/);assert.deepEqual([input('clea').getAttribute('value'),!!save('clea')],['9',true])
    delete p.fail['cadence-save'];await p.submit(form('clea'));assert.deepEqual(p.calls.at(-1),['cadence-save',{account:'a1',mode:'starter',starter:9,normal:10}])
    // Places du jour illisibles pour un compte : pas de champ, plutôt qu'un nombre inventé.
    delete p.accounts[1].cap;await p.click(p.all('button').find(b=>b.textContent==='Actualiser'));assert.equal(input('fleur'),null);assert.ok(input('clea'))
  }finally{await p.close()}
})

const clothesSpread=p=>p.region('Répartir les vêtements'),side=(p,label)=>p.all('[aria-label="Genre"] button').find(x=>x.textContent===label)
const days=n=>new Date(Date.now()-n*86400000).toISOString()
test('répartir les vêtements : seulement les vêtements avec leur taille, sur les comptes Vêtements, jamais sur un compte Articles',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée',{size:'Autre'}),sure(3,'Robe longue fleurie',{clothes:true,size:'M'}),sure(5,'Pull torsadé beige',{clothes:true,size:''})]})
  try{
    await p.click(side(p,'Vêtements'))
    const box=()=>clothesSpread(p)
    assert.match(box().querySelector('.rs-sum').textContent,/^1 compte Vêtements · 5 places aujourd’hui$/)
    // Les comptes Articles se choisissent côté Articles seulement.
    assert.equal(p.within(box(),'Comptes Articles'),undefined);assert.match(box().textContent,/Les vêtements vont sur tes comptes Vêtements/)
    await p.click(p.within(box(),'Répartir sur tous les comptes'))
    // Les places des comptes Vêtements servent aussi aux robes du Catalogue : sans choix, 10 annonces au plus, pas toutes.
    assert.equal(p.field(box(),'Nombre d’annonces').value,'10');assert.equal(p.field(spread(p)||box(),'Nombre d’annonces').querySelector('option').textContent,'Toutes les places')
    const rows=[...box().querySelectorAll('.rs-rows>li')]
    // Le pull n'a pas de taille lue : il attend. La lampe n'est pas un vêtement.
    assert.deepEqual(rows.map(li=>[li.querySelector('.ra-name b').textContent,loginOf(li)]),[['Robe longue fleurie','robes']])
    assert.match(rows[0].querySelector('.ra-name small').textContent,/^Vendu 1 fois · taille M · acheté 8,47 € sur Temu$/)
    assert.match(box().querySelector('.rs-sum').textContent,/^1 vêtement sûr à poster · /)
    await p.click(p.within(box(),'Lancer la répartition (1 annonce)'));await p.settle(24)
    assert.deepEqual(p.names(),['rival-text','drop-create','photos'])
    const made=p.calls.find(c=>c[0]==='drop-create')[1]
    assert.deepEqual([made.sale,made.clothes,made.size,made.plan.account],['3',true,'M','a3'])
    // Côté Articles : jamais « vêtement », jamais de taille, jamais le compte Vêtements.
    p.calls.length=0
    await p.click(side(p,'Articles'));await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    assert.deepEqual(planRows(p).map(li=>li.querySelector('.ra-name b').textContent),['Lampe champignon chromée'])
    await p.click(p.within(spread(p),'Lancer la répartition (1 annonce)'));await p.settle(24)
    const lamp=p.calls.find(c=>c[0]==='drop-create')[1]
    assert.deepEqual(['clothes' in lamp,lamp.size,['a1','a2'].includes(lamp.plan.account)],[false,'Autre',true])
  }finally{await p.close()}
})
test('vêtements : marge minimum ×2,2, jamais moins, dans la répartition et dans « Poster »',async()=>{
  // Robe : 40 € pour 8,47 € (×4,7). Jupe : 18 € pour 8,47 € (×2,1), sous ×2,2. L'ancien réglage ×1,8 gardé dans ce navigateur n'est plus lu.
  const p=await page({sold:[sure(3,'Robe longue fleurie',{clothes:true,size:'M'}),sure(7,'Jupe plissée noire',{clothes:true,size:'S',price:18})],storage:{'stock-vinted:rival-ratio-clothes':'1.8','stock-vinted:rival-aim-clothes':'0'}})
  try{
    await p.click(side(p,'Vêtements'))
    const box=()=>clothesSpread(p),margin=()=>p.field(box(),'Marge minimum'),titles=()=>[...box().querySelectorAll('.rs-rows>li')].map(li=>li.querySelector('.ra-name b').textContent).sort()
    await p.click(p.within(box(),'Répartir sur tous les comptes'))
    assert.deepEqual([margin().value,[...margin().querySelectorAll('option')].map(o=>o.textContent),titles()],['2.2',['×2,2','×2,5','×3'],['Robe longue fleurie']])
    assert.match(box().textContent,/1 vêtement écarté : moins de ×2,2 le prix d’achat, ou prix d’achat pas encore lu\./)
    await p.set(margin(),'2.5');assert.equal(p.storage.get('stock-vinted:rival-ratio-clothes'),'2.5')
    // Le côté Articles garde ×1,8 et ses quatre choix.
    await p.click(side(p,'Articles'));await p.click(side(p,'Vêtements'))
    // « Poster » à la main : la jupe n'est pas proposée dans « À poster » ; la robe ne descend pas sous 8,47 × 2,2 = 18,64 €.
    const posts=()=>p.all('.rc-card button').map(b=>b.getAttribute('aria-label'))
    assert.deepEqual(posts(),['Poster : Robe longue fleurie']);assert.match(p.all('.rc-low').map(x=>x.textContent).join(' '),/1 autre vente trouvée rapporte moins de ×2,2/)
    await p.click(p.all('.rc-card button')[0])
    const panel=()=>p.panel(),go=()=>p.within(panel(),'Créer l’annonce')
    await p.set(p.field(panel(),'Prix de vente'),'18,63');assert.ok(go().disabled);assert.match(p.alerts(panel()).join(),/Prix trop bas : au moins 18,64 €, soit ×2,2 le prix d’achat/)
    await p.set(p.field(panel(),'Prix de vente'),'18,64');assert.ok(!go().disabled);assert.deepEqual(p.alerts(panel()),[])
  }finally{await p.close()}
})
test('répartir sans compte Vêtements : c’est dit, et rien ne se lance',async()=>{
  const p=await page({sold:[sure(3,'Robe longue fleurie',{clothes:true,size:'M'})]})
  try{
    p.accounts.find(a=>a.id==='a3').kind='articles'
    await p.click(p.all('button').find(b=>b.textContent==='Actualiser'));await p.click(side(p,'Vêtements'))
    assert.ok(p.within(clothesSpread(p),'Répartir sur tous les comptes').disabled);assert.match(clothesSpread(p).textContent,/Aucun compte Vêtements disponible/)
    assert.equal(clothesSpread(p).querySelector('.rs-auto'),null)
  }finally{await p.close()}
})
test('marge minimum : chaque ligne montre sa marge, les articles trop justes attendent, et un prix sous le prix d’achat bloque le lancement',async()=>{
  const blind={state:'found',sure:true,title:'Tapis',price:null,image:temu,url:'https://www.temu.com/fr/x-g-6.html'}
  const p=await page({sold:[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié',{price:12}),sure(6,'Tapis berbère rond',{temu:blind})]})
  try{
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    const titles=()=>planRows(p).map(li=>li.querySelector('.ra-name b').textContent).sort(),margin=()=>p.field(spread(p),'Marge minimum')
    const aim=()=>p.field(spread(p),'Monter les prix trop bas'),row=title=>planRows(p).find(li=>li.textContent.includes(title)),price=title=>row(title).querySelector('input').value
    // Au départ, les prix trop bas sont montés jusqu'à ×2,5 : la lampe (40 / 8,47 = ×4,7) garde le prix du concurrent, le vase
    // (12 / 8,47 = ×1,4) est affiché à 22 € (8,47 × 2,5, à l'euro du dessus). Le tapis attend son prix d'achat.
    assert.deepEqual([margin().value,aim().value,titles()],['1.8','2.5',['Lampe champignon chromée','Vase céramique blanc strié']])
    assert.deepEqual([...aim().querySelectorAll('option')].map(o=>o.textContent),['Non','Jusqu’à ×2','Jusqu’à ×2,5','Jusqu’à ×3'])
    assert.deepEqual([price('Lampe'),price('Vase')],['40','22'])
    assert.match(row('Vase').textContent,/Vendu 12,00 € par le concurrent/);assert.doesNotMatch(row('Lampe').textContent,/par le concurrent/)
    assert.match(spread(p).textContent,/Un article vendu moins de ×2,5 son prix d’achat est affiché à ×2,5, pour garder ta marge après la négociation de l’acheteur\. Les autres gardent le prix du concurrent\./)
    assert.match(spread(p).textContent,/1 article écarté : prix d’achat pas encore lu\./)
    assert.equal(spread(p).querySelector('input[type=checkbox]'),null,'plus de case à cocher ni de hausse en pour cent')
    assert.doesNotMatch(spread(p).textContent,/Concurrent \+|Comme le concurrent/)
    // « Non » : rien n'est monté. Le vase, sous ×1,8, est écarté comme le tapis.
    await p.set(aim(),'0')
    assert.deepEqual([margin().value,titles()],['1.8',['Lampe champignon chromée']])
    assert.equal(planRows(p)[0].querySelector('.rs-price small').textContent,'×4,7 · marge 31,53 €')
    assert.match(spread(p).textContent,/2 articles écartés : moins de ×1,8 le prix d’achat, ou prix d’achat pas encore lu\./)
    assert.match(spread(p).textContent,/Aucun prix n’est monté/)
    assert.deepEqual([...margin().querySelectorAll('option')].map(o=>o.textContent),['×1,8','×2','×2,5','×3'],'jamais sous ×1,8')
    // Jusqu'à ×2 : le vase revient, à 17 € (8,47 × 2, à l'euro du dessus). La lampe ne bouge toujours pas. Le choix est gardé
    // pour la prochaine fois.
    await p.set(aim(),'2')
    assert.deepEqual(titles(),['Lampe champignon chromée','Vase céramique blanc strié']);assert.deepEqual([price('Lampe'),price('Vase')],['40','17'])
    assert.deepEqual(['ratio','aim'].map(k=>p.storage.get('stock-vinted:rival-'+k)),['1.8','2'])
    // La marge minimum passe au-dessus : les prix trop bas montent au moins jusqu'à elle.
    await p.set(margin(),'3');assert.deepEqual([price('Lampe'),price('Vase')],['40','26'])
    assert.match(spread(p).textContent,/vendu moins de ×3 son prix d’achat est affiché à ×3/)
    await p.set(margin(),'1.8')
    // Prix changé à la main sous ×1,8 : signalé, mais permis. C'est ton choix.
    await p.set(spread(p).querySelector('[aria-label="Prix de vente de Vase céramique blanc strié"]'),'14')
    assert.match(row('Vase').querySelector('.rs-doubt').textContent,/moins de ×1,8/);assert.ok(!p.within(spread(p),'Lancer la répartition').disabled)
    // Prix baissé sous le prix d'achat : « à perte », et le lancement attend.
    await p.set(spread(p).querySelector('[aria-label="Prix de vente de Lampe champignon chromée"]'),'8')
    assert.equal(row('Lampe').querySelector('.rs-price small').textContent,'à perte');assert.match(p.alerts(spread(p)).join(),/sous le prix d’achat/)
    assert.ok(p.within(spread(p),'Lancer la répartition').disabled);assert.deepEqual(p.calls,[])
    await p.click(p.within(row('Lampe'),'Retirer'));assert.ok(!p.within(spread(p),'Lancer la répartition (1 annonce)').disabled)
  }finally{await p.close()}
})
test('réglages de prix : repris à l’ouverture suivante, l’ancienne marge en euros oubliée, et le prix monté part avec l’annonce',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié',{price:12})],storage:{'stock-vinted:rival-margin':'0','stock-vinted:rival-ratio':'2','stock-vinted:rival-raise':'20','stock-vinted:rival-lift':'1','stock-vinted:rival-aim':'3'}})
  try{
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    // L'ancienne hausse de 20 % n'est plus lue : la lampe part au prix du concurrent (40 €), le vase monté à ×3 (26 €).
    assert.deepEqual([p.field(spread(p),'Marge minimum').value,p.field(spread(p),'Monter les prix trop bas').value,planRows(p).length],['2','3',2])
    await p.click(p.within(spread(p),'Lancer la répartition (2 annonces)'));await p.settle(24)
    assert.deepEqual(p.calls.filter(c=>c[0]==='drop-create').map(c=>c[1].price).sort(),['26','40'])
  }finally{await p.close()}
})
test('liste par compte : résumé, filtres, photos agrandies ; une ligne corrigée reste sous les yeux',async()=>{
  const blind={state:'found',sure:true,title:'Tapis',price:8.47,image:'',url:'https://www.temu.com/fr/x-g-6.html'}
  const p=await page({sold:[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié',{price:25}),sure(6,'Tapis berbère rond',{temu:blind,photos:['https://images1.vinted.net/t/01/a.webp?s=1','https://images1.vinted.net/t/02/a.webp?s=1','https://images1.vinted.net/t/03/a.webp?s=1']})]})
  try{
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    const heads=()=>[...spread(p).querySelectorAll('.rs-account h4 button')],filter=label=>[...spread(p).querySelectorAll('.rs-filters [role=group] button')].find(b=>b.textContent.startsWith(label))
    assert.deepEqual(heads().map(b=>b.querySelector('.rs-login').textContent),['clea','fleur'],'comptes par ordre alphabétique')
    assert.match(spread(p).querySelector('.rs-bar').textContent,/^3 annonces sur 2 comptesmarge prévue \d+,\d\d €/)
    // Peu d'annonces : ouvert d'office ; un compte se ferme et se rouvre.
    assert.deepEqual(heads().map(b=>b.getAttribute('aria-expanded')),['true','true'])
    await p.click(heads()[0]);assert.equal(heads()[0].getAttribute('aria-expanded'),'false');assert.equal(spread(p).querySelector('.rs-account .rs-rows').hidden,true);await p.click(heads()[0])
    // Une seule ligne à vérifier : le tapis, sans photo du fournisseur.
    assert.equal(filter('À vérifier').textContent,'À vérifier · 1')
    const vase=()=>spread(p).querySelector('[aria-label="Prix de vente de Vase céramique blanc strié"]')
    await p.set(vase(),'');assert.equal(filter('À vérifier').textContent,'À vérifier · 2')
    await p.click(filter('À vérifier'));assert.equal(planRows(p).length,2)
    await p.set(vase(),'2');await p.set(vase(),'26');assert.ok(vase(),'la ligne corrigée ne disparaît pas pendant la frappe');assert.equal(filter('À vérifier').textContent,'À vérifier · 1')
    await p.click(filter('Tout'));assert.equal(planRows(p).length,3)
    // Photos agrandies côte à côte, avec les deux liens.
    const tapis=planRows(p).find(li=>/Tapis/.test(li.textContent))
    await p.click(tapis.querySelector('.rs-shots'));const big=spread(p).querySelector('.rs-compare')
    assert.match(big.textContent,/Annonce vendue.*Pas de photo Temu · Voir sur Temu/);assert.equal([...big.querySelectorAll('a')].at(-1).href,'https://www.temu.com/fr/x-g-6.html')
    await p.click(planRows(p).find(li=>/Tapis/.test(li.textContent)).querySelector('.rs-shots'));assert.equal(spread(p).querySelector('.rs-compare'),null)
  }finally{await p.close()}
})
test('mes articles postés : vendus, en ligne, arrêtés ; un article déjà vendu chez toi repart en premier, un article qui traîne ne repart plus',async()=>{
  const mine=(n,more)=>prepared(n,{...ready,state:'published',...more})
  const p=await page({sold:[sure(1,'Lampe champignon chromée'),sure(11,'Lampe champignon chromée rétro',{at:new Date(Date.now()-7200000).toISOString()}),sure(2,'Vase céramique blanc strié',{price:25}),sure(6,'Tapis berbère rond')],articles:[
    mine(1,{sold:true,login:'clea',published_at:days(3),fields:{title:'Vase vendu',price:'25',account_id:'a1',drop:{sale:'2',kind:'articles',cost:8.47}}}),
    mine(2,{login:'fleur',published_at:days(12),fields:{title:'Tapis lent',price:'20',account_id:'a2',drop:{sale:'6',kind:'articles'}}}),
    mine(3,{sold:true,login:'robes',published_at:days(2),fields:{title:'Robe vendue',price:'22',account_id:'a3',drop:{sale:'77',kind:'clothes'}}})]})
  try{
    // Le bandeau les compte ; chaque étape a sa liste, avec le compte, le prix et la marge.
    assert.deepEqual(['En ligne','Vendues'].map(p.count),['1','1'])
    const stage=name=>[...p.list().querySelectorAll('[data-stage="'+name+'"] .rb-row')].map(li=>[li.querySelector('.rb-what').textContent,li.querySelector('.rb-where b').textContent,li.querySelector('.rp-state').textContent])
    assert.deepEqual(stage('sold'),[['Vase vendu25,00 € · marge 16,53 € · LuminairesAnnonce du concurrent ↗','clea','Vendue']])
    assert.deepEqual(stage('online'),[['Tapis lent20,00 € · Luminaires','fleur','En ligneDepuis 12 jours sans vente : elle n’est plus repostée ailleurs.']])
    // Un clic sur le bandeau ouvre l'étape dans « Mes annonces ».
    await p.click(p.tile('Mes annonces'));await p.click(p.all('.rb-strip [data-k]')[4]);assert.equal(p.part(),'Mes annonces');assert.equal(p.stage(),'sold')
    await p.click(p.all('.rv-parts button')[0])
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    const rows=planRows(p).map(li=>[li.querySelector('.ra-name b').textContent,li.querySelector('.rs-win')?.textContent||'']).sort()
    // La liste est rangée par heure de départ. Le vase, vendu chez toi, y est signalé ; le tapis, 12 jours sans vente, ne repart pas.
    // Vendu chez toi, le vase est un winner : il part sur les deux comptes.
    assert.deepEqual(rows,[['Lampe champignon chromée',''],['Vase céramique blanc strié','Déjà vendu 1 fois chez toi'],['Vase céramique blanc strié','Déjà vendu 1 fois chez toi']])
    // Côté Vêtements : seulement les vêtements postés.
    await p.click(p.within(spread(p),'Annuler'));await p.click(side(p,'Vêtements'))
    assert.deepEqual(['En ligne','Vendues'].map(p.count),['0','1']);assert.equal(p.tile('Mes annonces').querySelector('b').textContent,'0')
  }finally{await p.close()}
})
const engine=box=>box.querySelector('[aria-label="Photos créées par"]')
test('photos : ChatGPT ou Muse, au choix avant de lancer ; Muse dit son prix et n’a pas besoin de l’extension',async()=>{
  const p=await page({extension:null,sold:[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié',{price:25})]})
  try{
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    const box=()=>engine(spread(p)),go=()=>p.within(spread(p),'Lancer la répartition')
    // ChatGPT au départ : rien n'est demandé à Muse, et sans extension on ne peut pas lancer.
    assert.deepEqual([...box().querySelectorAll('button')].map(b=>[b.textContent,b.getAttribute('aria-pressed')]),[['ChatGPT','true'],['Muse','false']])
    assert.match(box().textContent,/Compris dans ton abonnement ChatGPT : 6 images/);assert.equal(p.museReads,undefined);assert.ok(go().disabled)
    await p.click(p.within(box(),'Muse'))
    assert.equal(p.storage.get('stock-vinted:rival-engine'),'muse');assert.match(box().textContent,/Payant : 6 images, soit 0,06 \$\. Il te reste 2,80 \$ aujourd’hui\./)
    assert.doesNotMatch(spread(p).textContent,/extension photo/);assert.match(spread(p).textContent,/ · 6 images Muse en tout/)
    assert.deepEqual(p.calls,[],'choisir ne lance rien')
    await p.click(go());await p.settle(24)
    assert.deepEqual(p.names(),['rival-text','drop-create','photos','rival-text','drop-create','photos']);assert.match(p.notice(),/2 annonces créées\. Muse crée leurs photos/)
    // Le même choix sert à la liste des annonces préparées et à la répartition du matin.
    assert.equal(p.within(engine(p.list()),'Muse').getAttribute('aria-pressed'),'true')
    await p.click(p.within(engine(p.list()),'ChatGPT'));assert.equal(p.storage.has('stock-vinted:rival-engine'),false);assert.ok(p.within(p.rows()[0],'Créer les photos').disabled)
  }finally{await p.close()}
})
test('Muse : plafond du jour trop juste, épuisé ou illisible : rien ne part, et la raison est dite',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié',{price:25})],storage:{'stock-vinted:rival-engine':'muse'}})
  try{
    const open=async()=>{await p.click(p.within(spread(p),'Répartir sur tous les comptes'))},go=()=>p.within(spread(p),'Lancer la répartition'),shut=()=>p.click(p.within(spread(p).querySelector('.rs-bar'),'Annuler'))
    p.muse.spent=2.95;await open();assert.ok(go().disabled);assert.match(p.alerts(spread(p)).join(),/Muse peut faire 5 images de plus aujourd’hui, pas 6\./)
    await p.click(p.within(planRows(p)[0],'Retirer'));assert.ok(!go().disabled);await shut()
    p.muse.spent=2.98;await open();assert.ok(go().disabled);assert.match(p.alerts(spread(p)).join(),/plafond du jour ou le crédit est épuisé/);await shut()
    p.muse.spent=0;p.muse.balance=0.04;await open();assert.match(p.alerts(spread(p)).join(),/Muse peut faire 4 images de plus/);await shut()
    p.fail['muse-status']='Le serveur ne répond pas.';await open();assert.ok(go().disabled);assert.match(p.alerts(spread(p)).join(),/Le serveur ne répond pas/)
    await p.click(p.within(engine(spread(p)),'ChatGPT'));assert.ok(!go().disabled);assert.deepEqual(p.alerts(spread(p)),[])
  }finally{await p.close()}
})
test('« Poster » et annonces préparées avec Muse : même choix, avancement, échec et relance',async()=>{
  const p=await page({extension:null,storage:{'stock-vinted:rival-engine':'muse'},articles:[prepared(1),prepared(2),prepared(3)]})
  try{
    const job=more=>({by:'muse',token:'muse',reference:'r',at:Date.now(),...more})
    p.photos.jobs={[uuid(1)]:job({photos:{1:'a',3:'b'}}),[uuid(2)]:job({failed:'Muse n’a pas répondu à temps. Réessaie cette robe.'})};await p.act(async()=>p.notify())
    assert.match(p.row(1).textContent,/Muse crée les photos : 2 sur 3/);assert.ok(p.within(p.row(1),'Annuler les photos'))
    assert.match(p.row(2).textContent,/Photos à relancer.*Réessaie cette annonce\./)
    await p.click(p.within(p.row(2),'Refaire les photos'));assert.doesNotMatch(p.row(2).querySelector('form').textContent,/quota d’images ChatGPT/)
    assert.equal(p.within(p.row(2).querySelector('form'),'Muse').getAttribute('aria-pressed'),'true','le choix ChatGPT ou Muse est dans le formulaire')
    await p.submit(p.row(2).querySelector('form'));assert.deepEqual(p.names(),['photos']);assert.match(p.notice(),/Muse crée les 3 photos de « Annonce 2 »/)
    await p.click(p.within(p.row(3),'Créer les photos'));assert.equal(p.names().length,2)
    await p.click(p.post());assert.match(p.panel().textContent,/Muse crée 3 photos/);assert.match(engine(p.panel()).textContent,/Payant : 3 images, soit 0,03 \$/)
    await p.click(p.within(p.panel(),'Créer l’annonce et les photos'));assert.deepEqual(p.names().slice(2),['rival-text','drop-create','photos']);assert.match(p.notice(),/Muse crée ses 3 photos/)
  }finally{await p.close()}
})
test('répartition du matin avec Muse : sans extension, et jamais plus d’annonces que le plafond ne le permet',async()=>{
  const p=await page({extension:null,sold:[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié',{price:25})],storage:{'stock-vinted:rival-auto':'1','stock-vinted:rival-engine':'muse'}})
  try{
    assert.match(spread(p).querySelector('.rs-auto small').textContent,/avec Muse, payant : 0,01 \$ l’image, 1 à 3 par annonce/);assert.doesNotMatch(spread(p).querySelector('.rs-auto small').textContent,/extension/)
    const {runAuto,autoLast}=await bundle('src/lib/rivalLaunch.js'),at=d=>new Date(2026,11,d,10,5)
    p.muse={ready:false,reason:'gateway',error:'illisible'};assert.equal(await runAuto('articles',{now:at(29)}),null);assert.equal(autoLast('articles'),null,'solde illisible : nouvel essai plus tard')
    p.muse={ready:true,price:0.01,balance:14,spent:2.96,cap:3};assert.equal((await runAuto('articles',{now:at(29)})).made,1)
    p.muse.spent=3;p.calls.length=0;assert.match((await runAuto('articles',{now:at(30)})).why,/plus de crédit/);assert.deepEqual(p.calls,[])
  }finally{await p.close()}
})
test('répartition du matin : une case par côté, éteinte au départ, gardée dans ce navigateur',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée')]})
  try{
    const box=()=>spread(p).querySelector('.rs-auto'),tick=async checked=>{const el=box().querySelector('input');await p.act(async()=>{el[Object.keys(el).find(k=>k.startsWith('__reactProps'))].onChange({target:{checked}})});await p.settle()}
    assert.deepEqual([box().querySelector('input').checked,box().querySelector('small'),box().querySelector('label').textContent],[false,null,'Répartition automatique chaque matin'])
    await tick(true)
    assert.equal(p.storage.get('stock-vinted:rival-auto'),'1');assert.match(box().querySelector('small').textContent,/à partir de 9 h.*la liste du jour \(toutes les places de tes comptes\) part seule.*sans relecture.*quota ChatGPT/)
    // Un nombre choisi dans la liste est repris ici.
    p.storage.set('stock-vinted:rival-spread-count','10');await tick(false);await tick(true)
    assert.match(box().querySelector('small').textContent,/la liste du jour \(10 annonces au plus\) part seule/);p.storage.delete('stock-vinted:rival-spread-count')
    assert.equal(p.storage.has('stock-vinted:rival-auto-clothes'),false,'le côté Vêtements reste éteint')
    await tick(false);assert.equal(p.storage.has('stock-vinted:rival-auto'),false);assert.equal(box().querySelector('small'),null)
    assert.deepEqual(p.calls,[],'cocher la case ne lance rien')
  }finally{await p.close()}
})
test('répartition du matin : la liste part seule une fois par jour, entre 9 h et 20 h, jamais sans l’extension photo',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié',{price:25}),sure(3,'Robe longue fleurie',{clothes:true,size:'M'})]})
  try{
    const {runAuto,autoDue,autoLast,setAuto}=await bundle('src/lib/rivalLaunch.js'),at=(h,d=30)=>new Date(2026,11,d,h,5)
    // Éteinte : rien, à aucune heure.
    assert.equal(await runAuto('articles',{now:at(10),usable:true}),null);assert.deepEqual(p.calls,[])
    setAuto('articles',true)
    assert.deepEqual([8,9,19,20].map(h=>autoDue('articles',at(h))),[false,true,true,false])
    // Sans extension photo, ou site injoignable : rien n'est lancé ni noté, le passage suivant réessaie.
    assert.equal(await runAuto('articles',{now:at(10),usable:false}),null)
    p.fail['drop-articles']='panne';assert.equal(await runAuto('articles',{now:at(10),usable:true}),null);delete p.fail['drop-articles']
    assert.deepEqual([p.calls,autoLast('articles')],[[],null])
    const done=await runAuto('articles',{now:at(10),usable:true})
    assert.deepEqual([done.day,done.made,done.failed],['2026-12-30',2,0])
    assert.deepEqual(p.names(),['rival-text','drop-create','photos','rival-text','drop-create','photos'])
    const made=p.calls.filter(c=>c[0]==='drop-create').map(c=>c[1])
    // Seulement des articles, sur des comptes Articles, au prix de l'annonce vendue.
    assert.deepEqual(made.map(m=>[m.sale,m.price,'clothes' in m]).sort(),[['1','40',false],['2','25',false]]);assert.ok(made.every(m=>['a1','a2'].includes(m.plan.account)))
    // Le même jour : plus rien, même après un rechargement de la page. Le côté Vêtements, éteint, n'a rien lancé.
    p.calls.length=0
    assert.deepEqual([autoDue('articles',at(15)),await runAuto('articles',{now:at(15),usable:true}),await runAuto('clothes',{now:at(15),usable:true})],[false,null,null]);assert.deepEqual(p.calls,[])
    // Le lendemain : elle repart. Aucune place sur les comptes : c'est noté avec la raison, et pas retenté ce jour-là.
    for(const a of p.accounts)a.free=0
    const empty=await runAuto('articles',{now:at(9,31),usable:true})
    assert.deepEqual([empty.day,empty.made],['2026-12-31',0]);assert.match(empty.why,/n’ont plus de place/)
    assert.equal(await runAuto('articles',{now:at(11,31),usable:true}),null);assert.deepEqual(p.calls,[])
    // Côté Vêtements allumé : la robe part sur le compte Vêtements, avec sa taille.
    for(const a of p.accounts)a.free=3
    setAuto('clothes',true)
    const dress=await runAuto('clothes',{now:at(10,31),usable:true}),sent=p.calls.find(c=>c[0]==='drop-create')[1]
    assert.deepEqual([dress.made,sent.sale,sent.clothes,sent.size,sent.plan.account],[1,'3',true,'M','a3'])
  }finally{await p.close()}
})
test('répartition du matin : les photos ne se lancent pas, la suite s’arrête et la journée est notée',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié',{price:25})],storage:{'stock-vinted:rival-auto':'1'}})
  try{
    const {runAuto}=await bundle('src/lib/rivalLaunch.js')
    p.fail.photos='ChatGPT ne répond pas.'
    const done=await runAuto('articles',{now:new Date(2026,11,30,10,0),usable:true})
    assert.deepEqual([done.made,done.failed,p.names()],[0,1,['rival-text','drop-create','photos']])
    assert.equal(await runAuto('articles',{now:new Date(2026,11,30,12,0),usable:true}),null)
  }finally{await p.close()}
})
const robots=[{role:'articles',name:'Robot des articles',seen_at:new Date().toISOString(),online:true},{role:'clothes',name:'Robot des vêtements',seen_at:'2026-12-29T17:45:00.000Z',online:false}]
// « Mes annonces » : le suivi complet, de l'annonce à faire jusqu'à la vente.
const gone=(n,state,login,more={})=>prepared(n,{...ready,state,login,fields:{title:'Annonce '+n,price:'32.99',account_id:login,drop:{sale:String(n),kind:'articles',plan:{account:login,at:'2026-12-30T10:00:00Z'}}},...more})
const stageNamesShown=['À faire','En préparation','Programmées','En ligne','Vendues']
test('mes annonces : cinq étapes en haut de l’onglet, une liste par étape, filtre par compte et 30 lignes à la fois',async()=>{
  const queue=Array.from({length:34},(_,i)=>gone(100+i,'scheduled',i<20?'clea':'fleur',{movable:true,scheduled_at:new Date(Date.UTC(2026,11,30,10,i)).toISOString()}))
  const p=await page({articles:[prepared(1,ready),...queue.slice().reverse(),gone(200,'published','clea',{published_at:'2026-12-28T10:00:00Z'})]})
  try{
    assert.deepEqual(stageNamesShown.map(p.count),['1','0','34','1','0'])
    // Les cases disent ce qui attend : « Mes annonces » compte ce qui est à faire, le reste est écrit dessous.
    assert.equal(p.part(),'À poster');assert.deepEqual(p.all('.rv-parts button').map(b=>b.querySelector('b').textContent),['1','0','1','1'])
    assert.match(p.tile('Mes annonces').textContent,/à faire · 34 programmées · 1 en ligne · 0 vendue/);await p.click(p.tile('Mes annonces'))
    // Toutes les étapes qui ont des annonces se suivent, 8 lignes chacune au plus.
    assert.deepEqual(p.all('[data-stage]:not([hidden])').map(d=>[d.getAttribute('data-stage'),d.querySelectorAll('.rb-row').length]),[['todo',1],['queued',8],['online',1]])
    const tiles=()=>p.all('.rb-strip [data-k]');assert.deepEqual(tiles().map(b=>b.getAttribute('aria-pressed')),Array(5).fill('false'))
    assert.deepEqual(tiles().map(b=>b.className),['warn','','','',''],'« À faire » ressort dès qu’il y a quelque chose')
    await p.click(tiles()[2])
    assert.equal(p.part(),'Mes annonces');assert.equal(p.stage(),'queued');assert.deepEqual(tiles().map(b=>b.getAttribute('aria-pressed')),['false','false','true','false','false'])
    const open=()=>document.querySelector('[data-stage]:not([hidden])'),lines=()=>[...open().querySelectorAll('.rb-row')],name=l=>l.querySelector('.rb-what b').textContent
    assert.equal(open().querySelector('h3').textContent,'Programmées · 34');assert.match(open().textContent,/En file chez Scalency : chacune part à son heure/)
    // 30 lignes, le prochain départ en haut ; le reste sur demande.
    assert.equal(lines().length,30);assert.deepEqual(lines().slice(0,2).map(name),['Annonce 100','Annonce 101']);assert.match(open().querySelector('.rb-next').textContent,/Voir les 4 suivantes 30 sur 34/)
    await p.click(p.within(open(),'Voir les 4 suivantes'));assert.equal(lines().length,34);assert.equal(open().querySelector('.rb-next'),null)
    // Filtre par compte : celui qui a le plus d'annonces d'abord ; le filtre revient à 30 lignes.
    const select=()=>open().querySelector('select');assert.deepEqual([...select().querySelectorAll('option')].map(o=>o.textContent),['Tous les comptes (34)','clea (20)','fleur (14)'])
    await p.set(select(),'fleur');assert.equal(lines().length,14);assert.ok(lines().every(l=>l.querySelector('.rb-where b').textContent==='fleur'))
    await p.set(select(),'');await p.settle();assert.equal(lines().length,30)
    // Une étape vide le dit ; une étape à un seul compte n'a pas de filtre.
    await p.click(tiles()[4]);assert.equal(open().querySelector('h3').textContent,'Vendues · 0');assert.match(open().textContent,/Aucune vente pour l’instant\./);assert.equal(lines().length,0)
    await p.click(tiles()[3]);assert.equal(open().querySelector('h3').textContent,'En ligne · 1');assert.equal(select(),null)
    // Le côté Vêtements a ses propres comptes : ici, aucune annonce.
    await p.click(p.all('[aria-label="Genre"] button')[1]);assert.deepEqual(stageNamesShown.map(p.count),['0','0','0','0','0']);assert.match(open().textContent,/Aucune annonce pour l’instant : lance une répartition/)
    assert.deepEqual(tiles().map(b=>b.className),['','','','',''])
  }finally{await p.close()}
})
test('mes annonces : une annonce partie se suit ici — ses 3 photos, changer l’heure, retirer de la file, vérifier chez Scalency, voir sur Vinted',async()=>{
  const pics=[1,2,3].map(n=>({small:'https://stock.example/s'+n+'.webp',full:'https://stock.example/f'+n+'.jpg'}))
  const p=await page({articles:[gone(1,'scheduled','clea',{movable:true,shots:pics}),gone(2,'attention','clea',{returnable:true,message:'Scalency a annulé la publication.'}),
    gone(3,'attention','clea',{checkable:true}),gone(4,'preparing','clea',{checkable:true}),gone(5,'published','clea',{vinted_id:'555',published_at:'2026-12-29T10:00:00Z'}),gone(6,'preparing','clea')]})
  try{
    // Envoi en cours depuis peu : il compte déjà comme programmé. Sans reçu de Scalency ou refusé : à faire.
    assert.deepEqual(stageNamesShown.map(p.count),['3','0','2','1','0'])
    const state=n=>p.row(n).querySelector('.rp-state span').textContent,buttons=n=>[...p.row(n).querySelectorAll('.rp-actions button,.rp-actions a')].map(b=>b.textContent).join(' | ')
    assert.deepEqual([1,2,3,4,5,6].map(state),['Programmée','Refusée après l’envoi','Réponse de Scalency perdue','Réponse de Scalency perdue','En ligne','Envoi en cours'])
    assert.deepEqual([2,3,6].map(buttons),['Remettre à programmer | Annonce du concurrent ↗','Vérifier chez Scalency | Annonce du concurrent ↗','Annonce du concurrent ↗'])
    // Les 3 photos se voient avant la mise en ligne ; un clic ouvre la grande.
    assert.deepEqual([...p.row(1).querySelectorAll('.rb-shots a')].map(a=>[a.getAttribute('href'),a.getAttribute('aria-label'),a.querySelector('img').getAttribute('src'),a.getAttribute('rel')]),
      [1,2,3].map(n=>['https://stock.example/f'+n+'.jpg','Ouvrir la photo '+n+' de « Annonce 1 »','https://stock.example/s'+n+'.webp','noreferrer']))
    assert.equal(p.row(5).querySelectorAll('.rb-shots a').length,0);assert.equal(p.row(5).querySelector('.rb-shots img').getAttribute('src'),'https://stock.example/p.jpg')
    // Changer l'heure : le formulaire s'ouvre sur la ligne, l'heure confirmée est dite, il se referme.
    await p.click(p.within(p.row(1),'Changer l’heure'));const form=()=>p.row(1).querySelector('form')
    assert.match(form().textContent,/Nouveau départ \(vide = tout de suite\)/);await p.set(form().querySelector('input'),'2026-12-31T09:15');await p.submit(form())
    assert.deepEqual(p.calls.at(-1),['real-move',{id:uuid(1),schedule:new Date('2026-12-31T09:15').toISOString()}]);assert.match(p.notice(),/^« Annonce 1 » partira le \d{4}-\d\d-\d\d\.$/);assert.equal(form(),null)
    // Refus de Scalency : dit sur place, le formulaire reste ouvert avec ce qui était saisi.
    await p.click(p.within(p.row(1),'Changer l’heure'));p.fail['real-move']='Scalency n’a pas confirmé la nouvelle heure.';await p.submit(form())
    assert.match(p.alerts(p.list()).join(),/Scalency n’a pas confirmé la nouvelle heure\./);assert.ok(form());delete p.fail['real-move']
    // Retirer de la file : elle revient dans « À faire », départ annulé — elle ne repartira pas d'elle-même.
    await p.click(p.within(p.row(1),'Retirer de la file'));assert.deepEqual(p.calls.at(-1),['real-return',{id:uuid(1)}])
    assert.equal(p.notice(),'« Annonce 1 » est sortie de la file : elle attend dans « À faire ».');assert.deepEqual(stageNamesShown.map(p.count),['4','0','1','1','0'])
    assert.equal(state(1),'Départ annulé');assert.match(p.row(1).querySelector('.rp-state').textContent,/Retirée de la file de ce compte\. Programme-la à la main\./)
    assert.equal(buttons(1),'Programmer | Relire | Refaire les photos | Annonce du concurrent ↗ | Supprimer');assert.ok(!p.names().includes('drop-go'),'aucun renvoi automatique')
    // Refusée après l'envoi : un bouton la remet à programmer.
    await p.click(p.within(p.row(2),'Remettre à programmer'));assert.deepEqual(p.calls.at(-1),['real-return',{id:uuid(2)}]);assert.equal(state(2),'Départ annulé')
    // Réponse de Scalency perdue : retrouvée, son suivi reprend ; jamais arrivée, elle revient et repart seule.
    p.found=true;await p.click(p.within(p.row(3),'Vérifier chez Scalency'));assert.deepEqual(p.calls.at(-1),['real-check',{id:uuid(3)}])
    assert.equal(p.notice(),'« Annonce 3 » est bien chez Scalency : son suivi reprend.');assert.equal(state(3),'Programmée')
    p.found=false;p.calls.length=0;await p.click(p.within(p.row(4),'Vérifier chez Scalency'));assert.deepEqual(p.calls[0],['real-check',{id:uuid(4)}])
    assert.equal(p.notice(),'« Annonce 4 » n’était jamais arrivée chez Scalency : elle revient en préparation et repart seule sur son compte.')
    // En ligne : le lien Vinted, et rien d'autre.
    assert.equal(buttons(5),'Voir sur Vinted ↗ | Annonce du concurrent ↗');assert.deepEqual([p.row(5).querySelector('.rp-actions a').getAttribute('href'),p.row(5).querySelector('.rp-actions a').getAttribute('rel')],['https://www.vinted.fr/items/555','noreferrer'])
    // Le message se ferme d'un clic.
    await p.click(p.within(document.querySelector('.rv-notice'),'Fermer'));assert.equal(document.querySelector('.rv-notice'),null)
  }finally{await p.close()}
})
test('mes annonces : une annonce vendue montre où la commander (Temu ou SHEIN) puis Vinted ; en ligne, seulement Vinted',async()=>{
  const online=(n,link,more={})=>{const a=gone(n,'published','clea',{vinted_id:'55'+n,published_at:'2026-12-30T10:00:00Z',...more});a.fields.drop.temu=link;return a}
  const p=await page({articles:[online(1,'https://share.temu.com/EssaiLien01',{sold:true}),online(2,'https://onelink.shein.com/1/essai0001',{sold:true}),online(3,'https://share.temu.com/EssaiLien03')]})
  try{
    const links=n=>[...p.row(n).querySelectorAll('.rp-actions a')].map(a=>[a.textContent,a.getAttribute('href')])
    await p.click(document.querySelectorAll('.rb-strip [data-k]')[4])
    // 02/01/2027 : vendue, ses deux annonces Vinted sont sur la ligne (la sienne, celle du concurrent) ; le bouton reste « Commander ».
    const ads=n=>[...p.row(n).querySelectorAll('.rb-what .rb-ads a')].map(a=>[a.textContent,a.getAttribute('href'),a.getAttribute('rel')])
    assert.deepEqual(links(1),[['Commander sur Temu ↗','https://share.temu.com/EssaiLien01']])
    assert.deepEqual(ads(1),[['Mon annonce ↗','https://www.vinted.fr/items/551','noreferrer'],['Annonce du concurrent ↗','https://www.vinted.fr/items/1','noreferrer']])
    assert.deepEqual([links(2).map(l=>l[0]),ads(2).map(l=>l[0])],[['Commander sur SHEIN ↗'],['Mon annonce ↗','Annonce du concurrent ↗']])
    await p.click(document.querySelectorAll('.rb-strip [data-k]')[3])
    assert.deepEqual(links(3).map(l=>l[0]),['Voir sur Vinted ↗','Annonce du concurrent ↗']);assert.equal(p.row(3).querySelector('.rb-ads'),null,'pas vendue : rien de plus sur la ligne')
  }finally{await p.close()}
})
test('mes annonces : compte bloqué avant l’envoi — l’annonce en file revient d’elle-même dans « À faire », une seule fois',async()=>{
  const lost=(n,kind='articles')=>{const a=gone(n,'scheduled','ex',{movable:true,lost:true,scheduled_at:'2026-12-30T10:00:00Z'});a.fields.drop.kind=kind;return a}
  const p=await page({articles:[lost(1),lost(2,'clothes'),gone(3,'scheduled','clea',{movable:true})]})
  try{
    // Les deux genres reviennent, sans clic ; l'annonce d'un compte qui marche ne bouge pas.
    assert.deepEqual(p.calls.filter(c=>c[0]==='real-return'),[['real-return',{id:uuid(1)}],['real-return',{id:uuid(2)}]])
    assert.equal(p.notice(),'2 annonces sont revenues dans « À faire » : compte bloqué avant l’envoi.');assert.deepEqual(stageNamesShown.map(p.count),['1','0','1','0','0'])
    assert.equal(p.row(1).querySelector('.rp-state span').textContent,'Départ annulé')
    await p.click(p.all('button').find(b=>b.textContent==='Actualiser'));assert.equal(p.calls.filter(c=>c[0]==='real-return').length,2)
  }finally{await p.close()}
  // Le retour échoue : c'est dit, l'annonce reste dans « À faire » avec son bouton, et la page ne réessaie pas en boucle.
  const q=await page({articles:[lost(1)],fail:{'real-return':'Scalency ne répond pas.'}})
  try{
    assert.deepEqual(q.calls.filter(c=>c[0]==='real-return').length,1);assert.match(q.alerts(q.list()).join(),/Scalency ne répond pas\./);assert.equal(q.count('À faire'),'1')
    assert.equal(q.row(1).querySelector('.rp-state span').textContent,'Compte bloqué');assert.match(q.row(1).textContent,/Ce compte ne publie plus\. Retire-la de la file pour la programmer sur un autre compte\./)
    assert.deepEqual([...q.row(1).querySelectorAll('.rp-actions button')].map(b=>b.textContent),['Retirer de la file','Changer l’heure'])
    await q.click(q.all('button').find(b=>b.textContent==='Actualiser'));assert.equal(q.calls.filter(c=>c[0]==='real-return').length,1)
    delete q.fail['real-return'];await q.click(q.within(q.row(1),'Retirer de la file'));assert.equal(q.row(1).querySelector('.rp-state span').textContent,'Départ annulé')
  }finally{await q.close()}
})
test('robot muet : une ligne en haut de l’onglet mène à « Comptes », où est le détail',async()=>{
  const p=await page({extra:{robots}})
  try{
    const line=()=>document.querySelector('.rv-silent');assert.equal(line().textContent,'Robot des vêtements : muet. Voir quoi faire')
    await p.click(p.within(line(),'Voir quoi faire'));assert.equal(p.part(),'Comptes');assert.equal(line(),null,'le détail est sous les yeux')
    assert.match(p.region('Robots').textContent,/Robot des vêtements : muet depuis/)
    await p.click(p.all('.rv-parts button')[0]);assert.ok(line())
  }finally{await p.close()}
  // Tous les robots en marche : rien en haut.
  const q=await page({extra:{robots:[robots[0]]}})
  try{assert.equal(document.querySelector('.rv-silent'),null)}finally{await q.close()}
})
test('robots : une ligne par robot, en marche ou muet, avec ce qu’il lui reste à chercher',async()=>{
  const p=await page({extra:{robots,temu:{on:true,phone:{paused:[]},queues:{articles:12,clothes:1}}}})
  try{
    const lines=[...p.region('Robots').querySelectorAll('li')]
    assert.equal(lines[0].textContent,'Robot des articles : en marche · 12 articles à chercher.');assert.equal(lines[0].className,'')
    assert.match(lines[1].textContent,/^Robot des vêtements : muet depuis le 29 déc\.,? (à )?\d\d:45 · 1 vêtement à chercher\. Sur son PC, vérifie que sa fenêtre noire est ouverte\.$/);assert.equal(lines[1].className,'off')
  }finally{await p.close()}
  // Aucun robot connu (ancien serveur, ou jamais associé) : pas de ligne. File vide : « rien en attente ».
  const q=await page({extra:{robots:[robots[0]]}})
  try{assert.equal(q.region('Robots').textContent,'Robot des articles : en marche · rien en attente.')}finally{await q.close()}
  const r=await page()
  try{assert.equal(r.region('Robots'),null)}finally{await r.close()}
})
test('robots : le contrôle de démarrage s’affiche sous chaque robot, en alerte s’il y a un point à corriger ; fenêtre noire fermée : c’est dit',async()=>{
  const at=new Date().toISOString(),old='2026-12-29T17:39:00.000Z'
  const p=await page({extra:{robots:[{...robots[0],check:{at,ok:true,fails:[],notes:['Pas de téléphone Android sur ce PC.']}},
    {role:'clothes',name:'Robot des vêtements',seen_at:at,online:true,check:{at:old,ok:false,fails:['Vinted refuse les pages de ce PC.','Autre point.'],notes:['À savoir.']}}]}})
  try{
    const [a,c]=[...p.region('Robots').querySelectorAll('li')]
    assert.match(a.querySelector('small').textContent,/^Contrôle de démarrage de \d\d:\d\d : tout marche\. À savoir : Pas de téléphone Android sur ce PC\.$/)
    assert.deepEqual([a.className,a.querySelector('small').className],['',''])
    assert.match(c.querySelector('small').textContent,/^Contrôle de démarrage du 29 déc\.,? (à )?\d\d:39 : à corriger\. Vinted refuse les pages de ce PC\. Autre point\.$/)
    assert.deepEqual([c.className,c.querySelector('small').className],['off','bad'],'en marche, mais un point à corriger : la ligne passe en alerte')
    assert.match(c.textContent,/^Robot des vêtements : en marche · rien en attente\.Contrôle/)
  }finally{await p.close()}
  const q=await page({extra:{robots:[{...robots[1],closed:true,check:{at:old,ok:true,fails:[],notes:[]}}]}})
  try{
    const li=q.region('Robots').querySelector('li')
    assert.match(li.firstChild.firstChild.textContent,/^Robot des vêtements : arrêté, sa fenêtre noire a été fermée le 29 déc\.,? (à )?\d\d:45 · rien en attente\. Sur son PC, relance « run\.bat »\.$/)
    assert.match(li.querySelector('small').textContent,/: tout marche\.$/);assert.equal(li.className,'off')
  }finally{await q.close()}
})
const toSort=(id,login,verdict,more={})=>({id,login,url:'https://www.vinted.fr/member/'+id,verdict,n:8,other:verdict==='out'?6:verdict==='doubt'?2:0,found:true,online:14,sold_at:null,
  photos:Array.from({length:4},(_,k)=>({title:'Photo '+id+'-'+k,price:10+k,image:'https://images1.vinted.net/t/'+id+k+'.jpeg?s=1'})),...more})
const sorting=p=>p.region('Trier les comptes'),state=p=>sorting(p).querySelector('[role=status]').textContent
test('tri des comptes : une carte par compte avec ses photos ; « Drop : je garde », « Pas du drop », « Plus tard »',async()=>{
  const p=await page({extra:{unsorted:3},sort:{left:3,kept:0,accounts:[toSort('10','friperie','out'),toSort('20','melange','doubt'),toSort('30','neuf','unknown',{n:0,photos:[]})]}})
  try{
    assert.match(p.tile('Comptes').textContent,/^Comptes3à trier/);assert.equal(sorting(p),null)
    await p.click(p.tile('Comptes'))
    const cards=()=>[...sorting(p).querySelectorAll('article')],names=()=>cards().map(c=>c.querySelector('h3 a').textContent),card=name=>cards().find(c=>c.querySelector('h3 a').textContent===name+' ↗')
    assert.deepEqual([sorting(p).querySelector('h2').textContent,names()],['À trier · 3',['friperie ↗','melange ↗','neuf ↗']])
    const link=card('friperie').querySelector('h3 a')
    assert.deepEqual([link.getAttribute('href'),link.getAttribute('target'),card('friperie').querySelectorAll('.rso-photos li').length],['https://www.vinted.fr/member/10','_blank',4])
    assert.match(card('friperie').querySelector('.rso-opinion').textContent,/pense : pas du drop 6 photos sur 8/);assert.match(card('friperie').textContent,/14 annonces en ligne · aucune vente vue · trouvé par le robot/)
    assert.match(card('melange').querySelector('.rso-opinion').textContent,/hésite 2 photos sur 8/);assert.match(card('neuf').textContent,/n’a pas encore regardé ce compte/);assert.match(card('neuf').textContent,/Aucune photo en mémoire/)
    assert.deepEqual(p.calls,[],'ouvrir le tri ne change rien')
    // « Pas du drop » : le compte sort du suivi, les autres restent.
    await p.click(p.within(card('friperie'),'Pas du drop'))
    assert.deepEqual(p.calls,[['rival-reject',{action:'rival-reject',id:'10'}]]);assert.deepEqual(names(),['melange ↗','neuf ↗'])
    assert.deepEqual([sorting(p).querySelector('h2').textContent,state(p),p.tile('Comptes').querySelector('b').textContent],['À trier · 2','0 gardé, 1 retiré cette fois','2'])
    // « Plus tard » : rien n'est envoyé, le compte est seulement passé.
    await p.click(p.within(card('melange'),'Plus tard'));assert.equal(p.calls.length,1);assert.deepEqual(names(),['neuf ↗'])
    // « Drop : je garde » : validé. La suite est redemandée sans le compte remis à plus tard.
    await p.click(p.within(card('neuf'),'Drop : je garde'))
    assert.deepEqual(p.calls[1],['rival-keep',{action:'rival-keep',id:'30'}]);assert.match(p.sorts.at(-1),/skip=20$/)
    assert.deepEqual(names(),[]);assert.match(sorting(p).textContent,/Il ne reste que les 1 compte remis à plus tard/)
    assert.deepEqual([sorting(p).querySelector('h2').textContent,state(p)],['À trier · 1','1 gardé, 1 retiré cette fois'])
  }finally{await p.close()}
})
test('tri des comptes : un refus du serveur est dit et le compte reste affiché ; plus rien à trier, plus de liste',async()=>{
  const p=await page({extra:{unsorted:1},sort:{left:1,kept:4,accounts:[toSort('10','friperie','drop')]}})
  try{
    await p.click(p.tile('Comptes'))
    p.fail['rival-keep']='Ce compte n’est plus suivi.'
    await p.click(p.within(sorting(p),'Drop : je garde'))
    assert.match(p.alerts(sorting(p)).join(),/Ce compte n’est plus suivi/);assert.equal(sorting(p).querySelector('h3 a').textContent,'friperie ↗')
    assert.match(sorting(p).querySelector('.rso-opinion').textContent,/pense : drop/)
    // Double clic : une seule demande.
    delete p.fail['rival-keep'];p.calls.length=0
    const keep=p.within(sorting(p),'Drop : je garde')
    await p.act(async()=>{keep.dispatchEvent(new window.Event('click',{bubbles:true}));keep.dispatchEvent(new window.Event('click',{bubbles:true}))});await p.settle()
    assert.equal(p.calls.length,1);assert.match(sorting(p).textContent,/Tous tes comptes suivis sont vérifiés/)
  }finally{await p.close()}
  const q=await page({extra:{unsorted:0}})
  try{await q.click(q.tile('Comptes'));assert.equal(sorting(q),null);assert.match(q.tile('Comptes').textContent,/rien à trier/)}finally{await q.close()}
})

test('photos : autant que l’annonce vendue avait de photos (1 à 3), dans « Poster », « Refaire » et la répartition',async()=>{
  // « Poster » : l'annonce vendue n'avait qu'une photo.
  let p=await page({sold:[sale(1,{photos:shots(1)})]})
  try{
    await p.click(p.post())
    assert.match(p.panel().textContent,/ChatGPT crée 1 photo \(elle compte dans ton quota d’images ChatGPT\)\./)
    assert.match(engine(p.panel()).textContent,/Compris dans ton abonnement ChatGPT : 1 image, prise sur ton quota\./)
    await p.click(p.within(p.panel(),'Créer l’annonce et les photos'))
    assert.deepEqual(p.names(),['rival-text','drop-create','photos']);assert.equal(p.calls[1][1].source.shots,1)
    assert.match(p.notice(),/ChatGPT crée sa photo : elle arrive toute seule sur l’annonce\./)
  }finally{await p.close()}
  // « Refaire » : le bouton dit le nombre gardé avec l'annonce.
  const kept=n=>prepared(n,{...ready,fields:{title:'Annonce '+n,price:'32.99',drop:{sale:'9',kind:'articles',source:{temu,sold:shots(2),shots:n}}}})
  p=await page({articles:[kept(1),kept(2),prepared(3,{fields:{title:'Annonce 3',price:'32.99',drop:{sale:'9',kind:'articles',source:{temu,sold:shots(2),shots:2}}}})]})
  try{
    // Au-dessus de la liste, aucun nombre à dire : chaque annonce a le sien.
    assert.match(engine(p.list()).textContent,/Compris dans ton abonnement ChatGPT : 1 à 3 images par annonce, prises sur ton quota\./)
    await p.click(p.within(engine(p.list()),'Muse'));assert.match(engine(p.list()).textContent,/Payant : 1 à 3 images par annonce, soit au plus 0,03 \$\./)
    await p.click(p.within(engine(p.list()),'ChatGPT'))
    await p.click(p.within(p.row(1),'Refaire les photos'));let form=p.row(1).querySelector('form')
    assert.ok(p.within(form,'Refaire la photo'));assert.match(engine(form).textContent,/ChatGPT : 1 image, prise sur ton quota/)
    await p.submit(form);assert.match(p.notice(),/ChatGPT crée la photo de « Annonce 1 »/)
    await p.click(p.within(p.row(2),'Refaire les photos'));form=p.row(2).querySelector('form')
    assert.ok(p.within(form,'Refaire les 2 photos'));assert.match(engine(form).textContent,/ChatGPT : 2 images, prises sur ton quota/)
    await p.click(p.within(p.row(3),'Créer les photos'));assert.match(p.notice(),/ChatGPT crée les 2 photos de « Annonce 3 »/)
  }finally{await p.close()}
  // Répartition : le total des images suit chaque annonce vendue (1 + 2), pas trois par annonce.
  p=await page({sold:[sure(1,'Lampe champignon chromée',{photos:shots(1)}),sure(2,'Vase céramique blanc strié',{price:25,photos:shots(2)})],storage:{'stock-vinted:rival-engine':'muse'}})
  try{
    p.muse.spent=2.97
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    assert.match(engine(spread(p)).textContent,/Payant : 3 images, soit 0,03 \$/);assert.match(spread(p).textContent,/ · 3 images Muse en tout/)
    // Trois images tiennent dans les 3 centimes qui restent : avant, deux annonces en auraient demandé six.
    assert.ok(!p.within(spread(p),'Lancer la répartition').disabled);assert.deepEqual(p.alerts(spread(p)),[])
  }finally{await p.close()}
})

// 02/01/2027, sa consigne : « c'est très mal fait on doit tout faire un par un, idem pour les autres à programmer […] regroupe-les entre eux ».
test('à faire : rangé par geste, et un seul bouton règle tout un groupe — photos, récupération, programmation',async()=>{
  const job={token:'t',reference:'r',sku:'TEMU-A',at:Date.now()-60000},stopped=(n,account)=>prepared(n,{...ready,fields:{title:'Annonce '+n,price:'32.99',drop:{sale:String(n),kind:'articles',source:{temu,sold:shots(2)},plan:{account,at:'2026-12-30T10:00:00Z',stopped:'Ce compte a déjà toutes ses annonces du jour.'}}}})
  const p=await page({articles:[prepared(1),prepared(2),prepared(3),prepared(4),prepared(5),stopped(6,'a1'),stopped(7,'a1'),stopped(8,'a2'),stopped(9,'parti'),prepared(10,{...ready,missing:['Couleur'],ready:false}),prepared(11,ready)]})
  try{
    p.photos.jobs={[uuid(4)]:job,[uuid(5)]:job};p.photos.states={[uuid(4)]:{state:'generated',text:''},[uuid(5)]:{state:'check',text:''}}
    await p.act(async()=>p.notify());await p.settle()
    await p.click(p.tile('Mes annonces'));await p.click(p.all('.rb-strip [data-k]')[0])
    const groups=()=>p.all('[data-stage=todo] .rb-group'),group=key=>groups().find(g=>g.getAttribute('data-group')===key),names=g=>[...g.querySelectorAll('.rb-what b')].map(b=>b.textContent.replace('Annonce ',''))
    const button=key=>group(key)?.querySelector('.rb-ghead>button')
    // Quatre groupes, dans l'ordre, chacun avec son titre, son compte et ses annonces.
    assert.deepEqual(groups().map(g=>[g.querySelector('h4').textContent,names(g).join(' ')]),[['Photos à créer · 3','1 2 3'],['Photos à récupérer · 2','4 5'],['À programmer · 5','6 7 8 9 11'],['À régler une par une · 1','10']])
    assert.deepEqual(['photos','recover','send','fix'].map(k=>button(k)?.textContent||''),['Créer les photos des 3','Récupérer les photos des 2','Programmer les 3',''])
    // Le choix ChatGPT ou Muse est dans le groupe des photos, avec le nombre d'images ; les départs sont annoncés avant le clic.
    assert.match(group('photos').querySelector('.pe').textContent,/9 images/);assert.match(group('photos').textContent,/garde cet onglet affiché à l’écran/)
    assert.match(group('send').textContent,/Départs : 3 aujourd’hui\..*2 annonces sans compte restent à programmer une par une/)
    // Photos : les 3 partent l'une après l'autre ; la 2e et la 3e sont la suite d'une même série.
    await p.click(button('photos'))
    assert.deepEqual(p.calls.filter(c=>c[0]==='photos').map(c=>c[1].fields.title),['Annonce 1','Annonce 2','Annonce 3'])
    assert.match(p.notice(),/ChatGPT crée les photos de 3 annonces\. Garde cet onglet affiché/)
    // Récupération : les 2.
    await p.click(button('recover'));assert.deepEqual(p.calls.filter(c=>c[0]==='recover').map(c=>c[1]),[uuid(4),uuid(5)]);assert.match(p.notice(),/Photos reprises pour 2 annonces\./)
    // Programmation : chacune sur le compte de sa répartition, à une heure à venir ; deux annonces d'un même compte à 45 minutes d'écart.
    await p.click(button('send'))
    const sent=p.calls.filter(c=>c[0]==='real-send').map(c=>c[1])
    assert.deepEqual(sent.map(s=>[s.id,s.account,s.version]),[[uuid(6),'a1',1],[uuid(7),'a1',1],[uuid(8),'a2',1]])
    assert.ok(sent.every(s=>Date.parse(s.schedule)>Date.now()));assert.ok(Date.parse(sent[1].schedule)-Date.parse(sent[0].schedule)>=45*60000)
    assert.match(p.notice(),/3 annonces programmées : chacune sur son compte/)
    // Ce qui reste : les deux sans compte, une par une ; un groupe d'une seule annonce n'a pas de bouton de groupe.
    assert.deepEqual(names(group('send')),['9','11']);assert.equal(button('send'),null)
    assert.ok(p.within(p.row(9),'Programmer'))
  }finally{await p.close()}
})
test('à faire : deux échecs de suite arrêtent la série et le disent ; « Arrêter » la coupe après l’annonce en cours',async()=>{
  const alone=prepared(6,{...ready,fields:{title:'Annonce 6',price:'32.99',drop:{sale:'6',kind:'articles',source:{temu,sold:shots(2)},plan:{account:'a1',at:'2026-12-30T10:00:00Z',stopped:'Ce compte a déjà toutes ses annonces du jour.'}}}})
  const p=await page({articles:[prepared(1),prepared(2),prepared(3),prepared(4),alone]})
  try{
    await p.click(p.tile('Mes annonces'));await p.click(p.all('.rb-strip [data-k]')[0])
    const head=()=>document.querySelector('[data-group=photos] .rb-ghead'),button=()=>head().querySelector(':scope>button')
    // Une seule annonce à programmer : pas de bouton de groupe, le bouton de sa ligne suffit.
    assert.equal(document.querySelector('[data-group=send] h4').textContent,'À programmer · 1');assert.equal(document.querySelector('[data-group=send] .rb-ghead>button'),null);assert.ok(p.within(p.row(6),'Programmer'))
    // L'extension ne répond plus : inutile d'essayer les 4.
    p.fail.photos='L’extension photo ne répond pas.'
    await p.click(button())
    assert.equal(p.calls.filter(c=>c[0]==='photos').length,2)
    assert.deepEqual(p.alerts(p.list()),['2 annonces n’ont pas abouti : L’extension photo ne répond pas. La suite est arrêtée : 2 annonces restent à faire.'])
    // Arrêt demandé pendant la 1re : elle finit, les autres attendent.
    p.fail={};p.calls.length=0
    let release;p.wait={photos:new Promise(r=>{release=r})}
    await p.act(async()=>{button().dispatchEvent(new window.Event('click',{bubbles:true}))});await p.settle(2)
    assert.match(head().querySelector('[role=status]').textContent,/Envoi à ChatGPT : 1 sur 4…/)
    await p.click(p.within(head(),'Arrêter après celle-ci'))
    p.wait=null;release();await p.settle()
    assert.equal(p.calls.filter(c=>c[0]==='photos').length,1);assert.match(p.notice(),/ChatGPT crée les photos de 1 annonce\. Garde cet onglet.* 3 annonces restent à faire\./)
  }finally{await p.close()}
})

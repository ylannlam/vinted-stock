import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

// Bouton « Poster » de l'onglet Concurrents : le vrai écran, avec un faux serveur et une fausse extension photo.
const file=fileURLToPath(import.meta.url),require=createRequire(file),rootDir=fileURLToPath(new URL('..',import.meta.url))
const stubs={
  api:'export const catalogRequest=(...a)=>globalThis.fx.catalog(...a)',
  scalency:'export const query=(...a)=>globalThis.fx.query(...a);export const act=(...a)=>globalThis.fx.act(...a);export const formatMoney=v=>Number(v).toFixed(2).replace(".",",")+" €";export const formatDate=v=>"le "+String(v).slice(0,10)',
  rivalPhotos:'export const watchRivalPhotos=n=>globalThis.fx.watch(n);export const startRivalPhotos=(...a)=>globalThis.fx.start(...a);export const cancelRivalPhotos=(...a)=>globalThis.fx.cancel(...a);export const recoverRivalPhotos=(...a)=>globalThis.fx.recover(...a)',
  RealArticles:'import {createElement as h} from "react";export const Review=({id,onDone,onClose})=>h("section",{"data-review":id},h("button",{type:"button",onClick:()=>onDone("Annonce enregistrée.")},"Fin de relecture"),h("button",{type:"button",onClick:onClose},"Fermer la relecture"))',
}
let compiled
async function screen(){
  compiled||=(await build({entryPoints:[rootDir+'src/components/Rivals.jsx'],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
    plugins:[{name:'fixtures',setup(b){
      b.onResolve({filter:/^((\.\.\/lib|\.)\/(api|scalency|rivalPhotos)|\.\/RealArticles)$/},a=>({path:a.path.split('/').pop(),namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:stubs[a.path],resolveDir:rootDir}))
    }}]})).outputFiles[0].text
  const mod=new Module(file);mod.paths=Module._nodeModulePaths(rootDir);mod._compile(compiled,file)
  return mod.exports.default
}
const uuid=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0')
const temu='https://img.kwcdn.com/product/fancy/abcdef-123.jpg',shots=n=>Array.from({length:n},(_,i)=>'https://images1.vinted.net/t/0'+(i+1)+'/f800/a.webp?s=x')
const sale=(id,more={})=>({id:String(id),title:'Lampe champignon chromée',brand:'',size:'',price:40,likes:4,hours:5,image:shots(1)[0],since:'2026-01-05T09:00:00.000Z',at:new Date(Date.now()-3600000).toISOString(),url:'https://www.vinted.fr/items/'+id,
  category:['Maison','Décoration','Luminaires'],category_id:'1960',color:'Argenté',condition:'Neuf sans étiquette',description:'Lampe champignon.\nEnvoi rapide',photos:shots(5),
  temu:{state:'found',sure:false,title:'Lampe champignon tactile',price:8.47,image:temu+'?imageView2/2/w/800',url:'https://www.temu.com/fr/lampe-g-601.html'},...more})
const prepared=(n,more={})=>({id:uuid(n),version:1,state:'draft',fields:{title:'Annonce '+n,price:'32.99',drop:{sale:'9',kind:'articles',source:{temu,sold:shots(2)}}},photo:null,count:0,missing:['Photos'],category:'Luminaires',ready:false,login:'',message:null,published_at:null,scheduled_at:null,...more})
const ready={count:3,photo:'https://stock.example/p.jpg',missing:[],ready:true}

async function page({sold=[sale(1)],articles=[],extension='1.7.4'}={}){
  const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const p={calls:[],articles:structuredClone(articles),accounts:[{id:'a1',login:'clea',kind:'articles',free:3},{id:'a2',login:'fleur',kind:'articles',free:2},{id:'a3',login:'robes',kind:'clothes',free:5}],photos:{extension,usable:!!extension,jobs:{},states:{}},fail:{},confirm:true,confirms:[]}
  window.confirm=text=>{p.confirms.push(text);return p.confirm}
  const data={on:true,max:20,last_at:new Date().toISOString(),paused_until:null,reason:null,accounts:[{id:'7',login:'lea',url:'https://www.vinted.fr/member/7',read_at:new Date().toISOString(),since:new Date().toISOString(),online:12,complete:true,problem:null,waiting:0,sold}]}
  const gate=async name=>{if(p.wait?.[name])await p.wait[name];if(p.fail[name])throw Error(p.fail[name])}
  globalThis.fx={
    async catalog(method,body){
      if(method==='GET')return structuredClone(data)
      p.calls.push([body.action,structuredClone(body)]);await gate(body.action)
      return {title:'Lampe champignon tactile chromée',description:'Jolie lampe, neuve.\n\nEnvoi soigné.',condition:'Neuf sans étiquette',by:'ai'}
    },
    async query(view){assert.equal(view,'drop-articles');p.reads=(p.reads||0)+1;await gate('drop-articles');return {accounts:p.accounts,articles:structuredClone(p.articles)}},
    async act(action,fields){
      p.calls.push([action,structuredClone(fields)]);await gate(action)
      if(action==='drop-create'){const made=prepared(0,{id:fields.id,fields:{title:fields.title,price:fields.price,drop:{sale:fields.sale,source:fields.source,...(fields.plan?{plan:fields.plan}:{})}}});p.articles.unshift(made);return structuredClone(made)}
      if(action==='account-kind'){p.accounts.find(a=>a.id===fields.account).kind=fields.kind;return fields}
      if(action==='drop-go')return {sent:false,waiting:true}
      if(action==='drop-source'){const a=p.articles.find(x=>x.id===fields.id);a.fields.drop.source={...(fields.temu?{temu:fields.temu}:{}),sold:a.fields.drop.source.sold};a.version++;return structuredClone(a)}
      if(action==='real-delete'){p.articles=p.articles.filter(x=>x.id!==fields.id);return {removed:fields.id}}
      if(action==='real-send'){Object.assign(p.articles.find(x=>x.id===fields.id),{state:'scheduled',login:'clea',scheduled_at:'2026-12-30T10:00:00Z'});return {job:{id:'1'}}}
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
    text:()=>document.body.textContent,notice:()=>document.querySelector('.shop-sku-notice')?.textContent||'',
    panel:()=>region('Poster cet article'),list:()=>region('Annonces préparées'),rows:()=>all('.rp-rows>li'),
    row:n=>all('.rp-rows>li').find(li=>li.textContent.includes('Annonce '+n)),
    post:()=>all('button').find(b=>/^Poster/.test(b.getAttribute('aria-label')||'')),
    alerts:box=>[...box.querySelectorAll('[role=alert]')].map(e=>e.textContent),
    names:()=>p.calls.map(c=>c[0]),
    async close(){await act(async()=>root.unmount());for(const k of ['window','document','IS_REACT_ACT_ENVIRONMENT','fx'])delete globalThis[k]}})
}

test('« Poster » : une vente devient une annonce préparée — texte écrit une fois, annonce créée, photos lancées dans ChatGPT',async()=>{
  const p=await page()
  try{
    assert.equal(p.list(),null,'aucune annonce préparée : pas de liste');assert.equal(p.panel(),null)
    assert.equal(p.post().textContent,'Poster');assert.equal(p.post().getAttribute('aria-label'),'Poster : Lampe champignon chromée')
    await p.click(p.post())
    const panel=p.panel()
    // Les deux côtés : 3 photos vendues au plus pour l'inspiration, la photo Temu sans ses paramètres, l'avis du robot.
    assert.deepEqual([...panel.querySelectorAll('.rp-shots img')].map(i=>i.getAttribute('src')),[...shots(3),temu])
    assert.match(panel.textContent,/Annonce vendue par lea/);assert.match(panel.textContent,/ces 3 photos servent d’inspiration/)
    assert.match(panel.textContent,/Le robot n’est pas sûr que ce soit le même produit\./);assert.match(panel.textContent,/Acheté 8,47 € sur Temu : il reste 31,53 € avant les frais\./)
    assert.match(panel.textContent,/Rien ne part sur Vinted avant/);assert.match(panel.textContent,/quota d’images ChatGPT/)
    assert.equal(p.field(panel,'Prix de vente').getAttribute('value'),'40');assert.deepEqual(p.alerts(panel),[])
    assert.equal(panel.querySelector('a[href^="https://www.temu.com"]').getAttribute('rel'),'noreferrer')
    // Deux clics d'affilée : une seule création.
    const go=p.within(panel,'Créer l’annonce et les photos')
    await p.act(async()=>{go.dispatchEvent(new window.Event('click',{bubbles:true}));go.dispatchEvent(new window.Event('click',{bubbles:true}))});await p.settle()
    assert.deepEqual(p.names(),['rival-text','drop-create','photos'])
    assert.deepEqual(p.calls[0][1],{action:'rival-text',title:'Lampe champignon chromée',description:'Lampe champignon.\nEnvoi rapide',category:'Maison › Décoration › Luminaires',color:'Argenté',condition:'Neuf sans étiquette'})
    const made=p.calls[1][1]
    assert.match(made.id,/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
    assert.deepEqual(made,{id:made.id,sale:'1',title:'Lampe champignon tactile chromée',description:'Jolie lampe, neuve.\n\nEnvoi soigné.',price:'40',condition:'Neuf sans étiquette',catalog_id:'1960',color:'Argenté',
      temu:'https://www.temu.com/fr/lampe-g-601.html',cost:8.47,source:{temu:temu+'?imageView2/2/w/800',sold:shots(3)}})
    // Les photos partent pour l'annonce que le serveur vient de créer.
    assert.equal(p.calls[2][1].id,made.id);assert.deepEqual(p.calls[2][1].fields.drop.source,made.source)
    // Ensuite : panneau fermé, message, liste rechargée, et la vente dit qu'une annonce existe déjà.
    assert.equal(p.panel(),null);assert.match(p.notice(),/« Lampe champignon tactile chromée » est dans les annonces préparées\. ChatGPT crée ses 3 photos/)
    assert.equal(p.reads,2);assert.equal(p.rows().length,1);assert.match(p.list().textContent,/Annonces préparées · 1 en attente/)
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
    await p.click(go());assert.deepEqual(p.names(),['rival-text']);assert.deepEqual(p.alerts(p.panel()),['Le serveur ne répond pas.']);assert.equal(p.list(),null)
    // Elle réussit, la création échoue : le panneau reste ouvert.
    p.fail={'drop-create':'Cette vente a déjà une annonce.'}
    await p.click(go());assert.deepEqual(p.names(),['rival-text','rival-text','drop-create']);assert.deepEqual(p.alerts(p.panel()),['Cette vente a déjà une annonce.'])
    // Nouvel essai : le texte déjà écrit est réutilisé, et l'annonce garde le même numéro (jamais deux annonces).
    p.fail={photos:'Ouvre ChatGPT et connecte-toi.'}
    await p.click(go())
    assert.deepEqual(p.names(),['rival-text','rival-text','drop-create','drop-create','photos']);assert.equal(p.calls[3][1].id,p.calls[2][1].id)
    // L'annonce existe, mais ses photos n'ont pas pu partir : c'est dit, et elle attend dans la liste avec « Créer les photos ».
    assert.equal(p.panel(),null);assert.match(p.notice(),/est dans les annonces préparées\. Mais ses photos n’ont pas pu être lancées : Ouvre ChatGPT et connecte-toi\./)
    assert.equal(p.rows().length,1);assert.ok(p.within(p.rows()[0],'Créer les photos'))
  }finally{await p.close()}
})

test('« Poster » : adresse Temu, prix et photos vérifiés avant de créer ; sans extension, l’annonce est créée sans ses photos',async()=>{
  const p=await page({sold:[sale(1,{photos:shots(1),price:39.9}),sale(2,{title:'Miroir soleil',photos:undefined,temu:{state:'none'}})],extension:null})
  try{
    const posts=p.all('button').filter(b=>/^Poster/.test(b.getAttribute('aria-label')||''))
    assert.deepEqual(posts.map(b=>b.getAttribute('aria-label')),['Poster : Lampe champignon chromée','Poster : Miroir soleil'])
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
    await p.set(p.field(panel,'Prix de vente'),' 24,90 ');assert.ok(!go().disabled)
    assert.match(panel.textContent,/il reste 16,43 € avant les frais/)
    await p.click(go())
    assert.deepEqual(p.names(),['rival-text','drop-create'],'aucune photo lancée sans extension')
    assert.equal(p.calls[1][1].price,'24.90');assert.deepEqual(p.calls[1][1].source,{temu,sold:shots(1)})
    assert.match(p.notice(),/Lance ses photos depuis le navigateur où l’extension ChatGPT est installée\./)
    // Dans la liste : « Créer les photos » est grisé, avec l'explication.
    assert.ok(p.within(p.rows()[0],'Créer les photos').disabled);assert.match(p.rows()[0].textContent,/n’est pas détectée dans ce navigateur/)
    // Vente sans fiche ni produit Temu : la photo de la carte sert d'inspiration, il faut l'adresse Temu.
    p.calls.length=0;await p.click(p.all('button').find(b=>b.getAttribute('aria-label')==='Poster : Miroir soleil'))
    panel=p.panel()
    assert.match(panel.textContent,/Le robot n’a pas trouvé ce produit sur Temu ni sur SHEIN\./);assert.match(panel.textContent,/cette photo sert d’inspiration/);assert.doesNotMatch(panel.textContent,/Acheté/)
    assert.ok(go().disabled);assert.match(p.alerts(panel).join(),/Ajoute l’adresse de la photo du produit/)
    await p.set(p.field(panel,'Adresse de la photo'),temu);await p.click(go())
    assert.deepEqual(p.calls[1][1],{id:p.calls[1][1].id,sale:'2',title:'Lampe champignon tactile chromée',description:'Jolie lampe, neuve.\n\nEnvoi soigné.',price:'40',condition:'Neuf sans étiquette',catalog_id:'1960',color:'Argenté',temu:'',cost:0,source:{temu,sold:shots(1)}})
    // Fermer sans rien créer.
    p.calls.length=0;await p.click(p.all('button').find(b=>b.getAttribute('aria-label')==='Poster encore : Miroir soleil'))
    await p.click(p.within(p.panel(),'Annuler'));assert.equal(p.panel(),null);assert.deepEqual(p.calls,[])
  }finally{await p.close()}
})

test('annonces préparées : chaque annonce dit où en sont ses photos et ne montre que les boutons utiles',async()=>{
  const job={token:'t',reference:'r',sku:'TEMU-A',at:Date.now()-60000}
  const p=await page({articles:[prepared(1,ready),prepared(2),prepared(3,{...ready,missing:['Couleur'],ready:false}),prepared(4),prepared(5),prepared(6),prepared(7),prepared(11,ready),
    prepared(8,{...ready,state:'scheduled',login:'fleur',scheduled_at:'2026-12-30T10:00:00Z'}),prepared(9,{...ready,state:'published',login:'clea',published_at:'2026-12-28T10:00:00Z'}),prepared(10,{...ready,state:'attention',login:'clea',message:'Scalency a refusé.'})]})
  try{
    p.photos.jobs={[uuid(4)]:job,[uuid(5)]:job,[uuid(6)]:job,[uuid(7)]:job,[uuid(11)]:job}
    p.photos.states={[uuid(11)]:{state:'sent',text:''},[uuid(4)]:{state:'sent',text:'',url:'https://chatgpt.com/c/4'},[uuid(5)]:{state:'sent',text:'',needsDepositRecovery:true},[uuid(6)]:{state:'error',text:'La préparation de cette robe a été interrompue.'},[uuid(7)]:{state:'running',text:''}}
    await p.act(async()=>p.notify());await p.settle()
    assert.match(p.list().textContent,/Annonces préparées · 8 en attente/)
    const seen=n=>{const row=p.row(n);return [row.querySelector('.rp-state span').textContent,[...row.querySelectorAll('.rp-actions button,.rp-actions a')].map(b=>b.textContent+(b.disabled?' (grisé)':'')).join(' | ')]}
    assert.deepEqual(seen(1),['Prête à programmer','Programmer | Relire | Refaire les photos | Supprimer'])
    assert.deepEqual(seen(2),['À compléter','Créer les photos | Compléter | Supprimer']);assert.match(p.row(2).textContent,/Photos pas encore créées\./)
    assert.deepEqual(seen(3),['À compléter','Compléter | Refaire les photos | Supprimer']);assert.match(p.row(3).querySelector('.rp-state').textContent,/Couleur/)
    // Photos en cours : pas de « Programmer » ni de « Refaire », le chat s'ouvre.
    assert.deepEqual(seen(4),['Photos en cours','Compléter | Ouvrir le chat ↗ | Supprimer']);assert.match(p.row(4).textContent,/ChatGPT crée les 3 photos/)
    assert.equal(p.row(4).querySelector('.rp-actions a').getAttribute('href'),'https://chatgpt.com/c/4')
    assert.deepEqual(seen(5),['Photos en cours','Compléter | Récupérer les photos | Refaire les photos | Supprimer']);assert.match(p.row(5).textContent,/n’est plus suivi/)
    assert.deepEqual(seen(6),['Photos à relancer','Compléter | Refaire les photos | Supprimer']);assert.match(p.row(6).textContent,/La préparation de cette annonce a été interrompue\./)
    assert.deepEqual(seen(7),['Photos en cours','Compléter | Annuler les photos | Supprimer'])
    // Photos en train d'être refaites sur une annonce prête : elle ne se programme pas avant leur arrivée.
    assert.deepEqual(seen(11),['Photos en cours','Relire | Supprimer'])
    // Annonces parties : leur état, le compte, et un lien vers leur suivi ; plus aucun bouton.
    assert.deepEqual(seen(8),['Programmée','Suivre dans Articles réels']);assert.match(p.row(8).textContent,/fleur · le 2026-12-30/)
    assert.deepEqual(seen(9),['En ligne','Suivre dans Articles réels']);assert.match(p.row(9).textContent,/clea · le 2026-12-28/)
    assert.deepEqual(seen(10),['À vérifier','Suivre dans Articles réels']);assert.match(p.row(10).textContent,/clea · Scalency a refusé\./)
    assert.equal(p.row(8).querySelector('a').getAttribute('href'),'#comptes/articles')
    assert.match(p.row(1).textContent,/32,99 € · Luminaires · 3 photos/);assert.match(p.row(2).textContent,/32,99 € · Luminaires$|32,99 € · Luminaires[^·]/)
    // Les photos arrivent (ici ou dans un autre onglet) : la liste se recharge seule.
    const before=p.reads;p.articles[3]=prepared(4,ready);p.photos.jobs[uuid(4)]={...job,deposited:Date.now()}
    await p.act(async()=>p.notify());await p.settle()
    assert.equal(p.reads,before+1);assert.deepEqual(seen(4),['Prête à programmer','Programmer | Relire | Refaire les photos | Supprimer'])
    await p.act(async()=>p.notify());await p.settle();assert.equal(p.reads,before+1,'pas de rechargement sans nouveau dépôt')
    // Dépôt confirmé mais liste pas encore à jour : pas de bouton « Créer les photos » qui relancerait tout.
    p.photos.jobs[uuid(2)]={...job,deposited:Date.now()};p.fail['drop-articles']='hors ligne'
    await p.act(async()=>p.notify());await p.settle()
    assert.deepEqual(seen(2),['Photos en cours','Compléter | Supprimer']);assert.match(p.row(2).textContent,/Les photos arrivent sur l’annonce/)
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
    const review=document.querySelector('[data-review]');assert.equal(review.getAttribute('data-review'),uuid(1));assert.deepEqual([...document.getElementById('annonces-preparees').children].map(e=>e===review.parentNode?'relecture':e===p.list()?'liste':'?'),['relecture','liste'],'au-dessus de la liste')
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
const spread=p=>p.region('Répartir les articles'),planRows=p=>[...spread(p).querySelectorAll('.rs-rows>li')]
test('répartir les articles : un bouton fait la liste (articles sûrs, comptes Articles seulement), un autre lance tout',async()=>{
  const p=await page({sold:[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié',{price:25}),sure(3,'Robe longue fleurie',{clothes:true}),sale(4,{title:'Miroir soleil doré bohème'})]})
  try{
    assert.match(spread(p).querySelector('.rs-sum').textContent,/^2 comptes Articles · 5 places aujourd’hui$/)
    // Deux côtés : les articles et les vêtements ne se mélangent pas, et la répartition n'existe que côté Articles.
    const side=label=>p.all('button').find(x=>x.textContent.startsWith(label+' · '))
    assert.deepEqual([side('Articles').textContent,side('Vêtements').textContent],['Articles · 3','Vêtements · 1'])
    await p.click(side('Vêtements'));assert.equal(spread(p),null);assert.match(p.text(),/Robe longue fleurie/);assert.doesNotMatch(p.text(),/Vase céramique/)
    await p.click(side('Articles'));assert.doesNotMatch(p.text(),/Robe longue fleurie/)
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'))
    // Le vêtement n'y est pas ; l'article où le robot hésite non plus, et c'est dit. Jamais le compte Vêtements.
    assert.match(spread(p).querySelector('h3').textContent,/^Répartition pour (aujourd’hui|demain) · 2 annonces$/)
    assert.deepEqual(planRows(p).map(li=>[li.querySelector('.ra-name b').textContent,li.querySelector('.rs-where b').textContent]).sort(),[['Lampe champignon chromée','clea'],['Vase céramique blanc strié','fleur']])
    assert.match(spread(p).textContent,/1 autre article est laissé de côté : le robot hésite/);assert.match(spread(p).textContent,/soit 6 images en tout/)
    assert.match(spread(p).querySelector('.rs-sum').textContent,/^2 articles sûrs à poster · /)
    assert.deepEqual(p.calls,[],'la liste ne crée rien')
    // Un prix vide bloque le lancement ; corrigé, il est repris tel quel.
    const price=()=>spread(p).querySelector('[aria-label="Prix de vente de Vase céramique blanc strié"]')
    await p.set(price(),'');assert.ok(p.within(spread(p),'Lancer la répartition').disabled);assert.match(p.alerts(spread(p)).join(),/Indique un prix/)
    await p.set(price(),'27,50')
    const go=p.within(spread(p),'Lancer la répartition (2 annonces)')
    await p.act(async()=>{go.dispatchEvent(new window.Event('click',{bubbles:true}));go.dispatchEvent(new window.Event('click',{bubbles:true}))});await p.settle(12)
    assert.deepEqual(p.names(),['rival-text','drop-create','photos','rival-text','drop-create','photos'])
    const made=p.calls.filter(c=>c[0]==='drop-create').map(c=>c[1]),vase=made.find(m=>m.sale==='2'),lamp=made.find(m=>m.sale==='1')
    assert.deepEqual([vase.price,vase.plan.account,lamp.price,lamp.plan.account],['27.50','a2','40','a1'])
    for(const m of made){assert.ok(Date.parse(m.plan.at)>Date.now()+30*60000,'départ après le temps des photos');assert.equal(m.title,'Lampe champignon tactile chromée');assert.equal(m.temu,'https://www.temu.com/fr/x-g-'+m.sale+'.html');assert.equal(m.cost,8.47)}
    assert.match(p.notice(),/2 annonces créées\. ChatGPT crée leurs photos : chaque annonce part seule/)
    assert.equal(spread(p).querySelector('.rs-rows'),null,'la liste se referme')
    assert.match(spread(p).querySelector('.rs-sum').textContent,/^2 articles sûrs à poster · /,'chaque article peut encore aller sur un 2e compte')
  }finally{await p.close()}
})
test('répartir les articles : photos impossibles à lancer, la suite s’arrête ; sans extension ou sans compte Articles, rien ne se lance',async()=>{
  const sold=[sure(1,'Lampe champignon chromée'),sure(2,'Vase céramique blanc strié')]
  let p=await page({sold})
  try{
    p.fail.photos='ChatGPT ne répond pas.'
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'));await p.click(p.within(spread(p),'Lancer la répartition'));await p.settle(12)
    assert.deepEqual(p.names(),['rival-text','drop-create','photos'],'la 2e annonce n’est pas créée sans ses photos')
    assert.match(spread(p).textContent,/Annonce créée, mais ses photos n’ont pas pu être lancées : ChatGPT ne répond pas\./)
    assert.equal(p.within(spread(p),'Lancer la répartition'),undefined);assert.ok(p.within(spread(p),'Fermer'))
  }finally{await p.close()}
  p=await page({sold})
  try{
    // Le serveur refuse une annonce (déjà prévue sur ce compte) : c'est dit sur sa ligne, la suivante se fait quand même.
    p.fail['drop-create']='Cet article est déjà prévu sur ce compte.'
    await p.click(p.within(spread(p),'Répartir sur tous les comptes'));await p.click(p.within(spread(p),'Lancer la répartition'));await p.settle(12)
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
    await p.click(p.within(spread(p),'Comptes Articles (0)'))
    const boxes=()=>[...spread(p).querySelectorAll('.rs-accounts label')],tick=async(label,checked)=>{const el=label.querySelector('input');await p.act(async()=>{el[Object.keys(el).find(k=>k.startsWith('__reactProps'))].onChange({target:{checked}})});await p.settle()}
    assert.deepEqual(boxes().map(l=>l.textContent),['cleaCompte Vêtements','fleurCompte Vêtements','robesCompte Vêtements'])
    await tick(boxes()[2],true)
    assert.deepEqual(p.calls,[['account-kind',{account:'a3',kind:'articles'}]]);assert.equal(boxes()[2].textContent,'robesCompte Articles')
    assert.ok(p.within(spread(p),'Comptes Articles (1)'));assert.ok(!p.within(spread(p),'Répartir sur tous les comptes').disabled)
    await tick(boxes()[2],false);assert.deepEqual(p.calls[1],['account-kind',{account:'a3',kind:'clothes'}])
    // Refus du serveur : dit sur place, la case ne change pas.
    p.fail['account-kind']='Ce compte n’existe plus.';await tick(boxes()[0],true)
    assert.match(p.alerts(spread(p)).join(),/Ce compte n’existe plus/);assert.equal(boxes()[0].textContent,'cleaCompte Vêtements')
  }finally{await p.close()}
})

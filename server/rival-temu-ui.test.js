import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

test('onglet Concurrents : sous chaque vente, le produit Temu, son prix et la marge ; pause Temu visible, reprise et interrupteur',async()=>{
 const file=fileURLToPath(import.meta.url),require=createRequire(file)
 const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
 globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const now=Date.now(),iso=ago=>new Date(now-ago).toISOString()
 const temu={1:{state:'found',sure:true,title:'Lot de 20 boules disco demi-sphères argentées, ornements réfléchissants multi-tailles pour décoration murale',price:9.55,image:'',url:'https://www.temu.com/fr/boules-g-600000000001.html'},
   2:{state:'none'},3:{state:'found',sure:false,title:'Miroir dauphin',price:9.45,image:'',url:'https://www.temu.com/fr/miroir-g-600000000003.html'},4:{state:'waiting'},5:null}
 const sale=(id,price,minutes)=>({hours:null,id:String(id),title:'Article '+id,brand:'',size:'',price,likes:1,image:'',since:iso(9e6),at:iso(minutes*60000),url:'https://www.vinted.fr/items/'+id,temu:temu[id]})
 const data={on:true,max:400,last_at:iso(600000),paused_until:null,reason:null,
   temu:{on:true,paused_until:null,reason:null,waiting:null,queue:1,pages:4,found:2,none:1,ai_late:false},
   accounts:[{id:'7',login:'lea',url:'https://www.vinted.fr/member/7',read_at:iso(600000),since:iso(9e7),online:12,complete:true,problem:null,waiting:0,
     sold:[sale(1,34.85,10),sale(2,20,20),sale(3,30,30),sale(4,25,40),sale(5,22,50)]}]}
 const calls=[]
 globalThis.rivalRequest=async(method,body)=>{
   if(method==='GET')return structuredClone(data)
   calls.push(structuredClone(body))
   if(body.temu!==undefined)data.temu.on=body.temu
   if(body.temu_resume)Object.assign(data.temu,{paused_until:null,reason:null})
   return {on:data.on}
 }
 const {act,createElement}=require('react'),{createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'))
 const wait=async()=>{for(let i=0;i<10;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5))})}
 const cards=()=>[...document.querySelectorAll('article')],names=()=>cards().map(c=>/Article \d/.exec(c.textContent)[0])
 const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith(label))
 const box=label=>[...document.querySelectorAll('label')].find(l=>l.textContent.trim()===label).querySelector('input')
 const click=async el=>{await act(async()=>{if(el.type==='checkbox')el.checked=!el.checked;el.dispatchEvent(new window.Event('click',{bubbles:true}))});await wait()}
 const status=()=>[...document.querySelectorAll('p.shop-hidden-intro')].map(p=>p.textContent.replace(/ Réessayer maintenant$/,'')).find(t=>/Temu/.test(t))
 try{
   const compiled=await build({entryPoints:[fileURLToPath(new URL('../src/components/Rivals.jsx',import.meta.url))],
     bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
     plugins:[{name:'api-fixture',setup(b){
       b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'api',namespace:'fixture'}))
       b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const catalogRequest=globalThis.rivalRequest'}))
       // Le bouton « Poster » a ses propres tests (rival-post-ui.test.js) : ici, aucune annonce préparée, pas d'extension.
       b.onResolve({filter:/^((\.\.\/lib|\.)\/(scalency|rivalPhotos)|\.\/RealArticles)$/},a=>({path:a.path.split('/').pop(),namespace:'poster'}))
       b.onLoad({filter:/.*/,namespace:'poster'},a=>({contents:{
         scalency:'export const query=async()=>({accounts:[],articles:[]});export const act=async()=>{throw Error("aucune action attendue")};export const formatMoney=v=>v+" €";export const formatDate=v=>String(v)',
         rivalPhotos:'export const watchRivalPhotos=notify=>{notify({extension:null,usable:false,jobs:{},states:{}});return ()=>{}};export const startRivalPhotos=async()=>{};export const cancelRivalPhotos=async()=>{};export const recoverRivalPhotos=async()=>{}',
         RealArticles:'export const Review=()=>null'}[a.path]}))
     }}]})
   const mod=new Module(file);mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('..',import.meta.url)));mod._compile(compiled.outputFiles[0].text,file)
   await act(async()=>root.render(createElement(mod.exports.default)));await wait()
   // « À poster » : le produit dont le robot est sûr, puis celui à vérifier. Les autres ventes sont dans « Leurs ventes ».
   const titles=()=>[...document.querySelectorAll('[data-part="post"] h2')].map(h=>h.textContent),acts=()=>cards().map(c=>[...c.querySelectorAll('button')].map(b=>b.textContent).join())
   assert.deepEqual([names(),titles(),acts()],[['Article 1','Article 3'],['À poster · 1','À vérifier · 1'],['Poster','Comparer']])
   assert.match(button('À poster').textContent,/produit trouvé · 1 autre à vérifier/)
   // Marge sous ×1,8 : jamais « À poster », et c'est dit.
   data.accounts[0].sold[1].temu={...temu[1],price:15};await click(button('Actualiser'))
   assert.deepEqual(names(),['Article 1','Article 3']);assert.match(document.querySelector('[data-part="post"]').textContent,/1 autre vente trouvée rapporte moins de ×1,8/)
   data.accounts[0].sold[1].temu={state:'none'};await click(button('Actualiser'))
   await click(button('Leurs ventes'))
   assert.deepEqual([names(),acts()],[['Article 1','Article 2','Article 3','Article 4','Article 5'],['Poster','Donner le lien','Comparer','Donner le lien','Donner le lien']])
   // Trouvé : prix Temu, marge et lien vers la fiche, avec le titre du produit au survol (il dit si c'est un lot).
   const [first,second,third,fourth,fifth]=cards(),link=c=>c.querySelector('a[href^="https://www.temu.com"]')
   assert.match(first.textContent,/Temu 9,55 € ↗Marge 25,30 € ×3,6/);assert.equal(link(first).getAttribute('href'),temu[1].url)
   assert.equal(link(first).getAttribute('target'),'_blank');assert.equal(link(first).getAttribute('rel'),'noreferrer');assert.match(link(first).getAttribute('title'),/^Lot de 20 boules disco/)
   assert.match(second.textContent,/Pas trouvé sur Temu ni SHEIN/);assert.equal(link(second),null)
   assert.match(third.textContent,/Temu 9,45 € ↗Marge 20,55 €.*Même produit \? Pas sûr/)
   assert.match(fourth.textContent,/Recherche sur Temu en attente/);assert.match(fifth.textContent,/Pas encore cherché sur Temu/)
   assert.equal(status(),'Recherche Temu : le robot cherche sur Temu chaque article vendu, une page toutes les 35 secondes au plus. Aujourd’hui : 2 articles trouvés sur 3 cherchés, 1 en attente.')
   // Une panne n'est pas un « pas trouvé » : la raison est dite. Produit sûr sans son lien : c'est dit aussi.
   data.accounts[0].sold[1].temu={state:'none',why:'photo'};data.accounts[0].sold[0].temu={...temu[1],nolink:true};await click(button('Actualiser'))
   assert.match(cards()[1].textContent,/La photo de l’annonce ne s’ouvre pas/);assert.doesNotMatch(cards()[1].textContent,/Pas trouvé/);assert.match(cards()[0].textContent,/Lien direct pas encore copié/)
   data.accounts[0].sold[1].temu={state:'none'};data.accounts[0].sold[0].temu=temu[1];await click(button('Actualiser'))
   assert.doesNotMatch(cards()[0].textContent,/Lien direct/)
   // Tri par marge : la plus grosse d'abord, les articles sans prix Temu à la fin, avec une phrase qui le dit.
   const tri=label=>[...document.querySelectorAll('[data-part="sales"] button[aria-pressed]')].find(b=>b.textContent===label)
   await click(tri('Marge'));await click(tri('Vendus récemment'))
   assert.deepEqual(names().slice(0,2),['Article 1','Article 3']);assert.match(document.body.textContent,/Attention aux lots/)
   // Par article : le prix Temu suit l'article.
   await click(button('Par article'));assert.match(cards().find(c=>/Article 1/.test(c.textContent)).textContent,/Temu 9,55 €/)
   await click(button('Vente par vente'))
   // Pause : la raison, l'heure du prochain essai, et « Réessayer maintenant ».
   assert.equal(button('Réessayer maintenant'),undefined)
   Object.assign(data.temu,{paused_until:iso(-3*3600000),reason:'login'});await click(button('Actualiser'))
   assert.match(status(),/Temu demande une connexion et personne ne s’est connecté.*Nouvel essai le /)
   await click(button('Réessayer maintenant'))
   assert.deepEqual(calls.at(-1),{action:'rival-config',temu_resume:true});assert.equal(button('Réessayer maintenant'),undefined)
   // Le robot attend devant la page de connexion.
   data.temu.waiting='login';await click(button('Actualiser'));assert.match(status(),/connecte-toi dans la fenêtre Temu/)
   data.temu.waiting=null
   // Interrupteur.
   await click(button('Comptes'));assert.equal(document.querySelector('[data-part="setup"]').hasAttribute('hidden'),false)
   assert.equal(box('Recherche des produits (Temu et SHEIN)').checked,true)
   await click(box('Recherche des produits (Temu et SHEIN)'));assert.deepEqual(calls.at(-1),{action:'rival-config',temu:false});assert.match(status(),/Recherche des produits éteinte/)
   // Une réponse de l'ancien serveur, sans la partie Temu : la page s'affiche comme avant.
   delete data.temu;for(const s of data.accounts[0].sold)delete s.temu
   await click(button('Actualiser'));assert.equal(status(),undefined);await click(button('Leurs ventes'));assert.equal(names().length,5)
 }finally{await act(async()=>root.unmount());delete globalThis.rivalRequest}
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

test('filtre par type : un ou plusieurs types, des nombres qui suivent, un choix gardé par côté, et un retour à « Tout »',async()=>{
 const file=fileURLToPath(import.meta.url),require=createRequire(file)
 const {window}=parseHTML('<html><body><main id="root"></main></body></html>')
 globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const kept=new Map([['stock-vinted:rival-part','sales']]);globalThis.localStorage={getItem:k=>kept.has(k)?kept.get(k):null,setItem:(k,v)=>{kept.set(k,String(v))},removeItem:k=>{kept.delete(k)}}
 const hit=(price=8)=>({temu:{state:'found',sure:true,price,image:'',url:'https://www.temu.com/fr/a-g-1.html'}})
 let minute=59
 const sale=(id,title,more={})=>({id:String(id),title,brand:'',size:'',hours:null,price:30,likes:1,image:'',since:null,at:'2026-01-05T10:'+String(minute--).padStart(2,'0')+':00.000Z',url:'https://www.vinted.fr/items/'+id,...more})
 const account=(id,login,sold)=>({id,login,url:'https://www.vinted.fr/member/'+id,read_at:new Date().toISOString(),since:null,online:12,complete:true,problem:null,waiting:0,sold})
 const day=()=>[account('7','lea',[sale(1,'Bague dorée',{category:['Femmes','Accessoires','Bijoux'],...hit()}),sale(2,'Table basse noire',{category:['Maison','Décoration'],...hit()}),sale(3,'Porte-bagues velours'),sale(4,'Collier perles')]),
   account('8','nina',[sale(5,'Objet mystère',hit()),sale(6,'Lampe chromée',hit(25)),sale(7,'Robe longue',{clothes:true,size:'M',category:['Femmes','Vêtements','Robes']}),sale(8,'Jupe plissée',{clothes:true,size:'M'})])]
 const data={on:true,max:20,paused_until:null,reason:null,accounts:day()}
 globalThis.rivalRequest=async method=>{assert.equal(method,'GET','le filtre n’envoie rien');return structuredClone(data)}
 const {act,createElement}=require('react'),{createRoot}=require('react-dom/client')
 const wait=async()=>{for(let i=0;i<8;i++)await act(async()=>{await new Promise(r=>setTimeout(r,5))})}
 const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith(label)),click=async el=>{await act(async()=>{el.dispatchEvent(new window.Event('click',{bubbles:true}))});await wait()}
 const chips=()=>[...document.querySelectorAll('.rc-types button')].map(b=>(b.getAttribute('aria-pressed')==='true'?'*':'')+b.textContent),chip=async name=>click([...document.querySelectorAll('.rc-types button')].find(b=>b.textContent.startsWith(name)))
 const titles=()=>[...document.querySelectorAll('article .shop-card-title')].map(t=>t.textContent),tiles=()=>[...document.querySelectorAll('.rv-parts b')].slice(0,2).map(b=>b.textContent)
 const head=()=>document.querySelector('[data-part]:not([hidden]) h2')?.textContent,empty=()=>document.querySelector('.shop-empty')?.textContent,sellers=()=>[...document.querySelectorAll('.rv-seller option')].map(o=>o.textContent)
 let root
 try{
   const compiled=await build({entryPoints:[fileURLToPath(new URL('../src/components/Rivals.jsx',import.meta.url))],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
     plugins:[{name:'api-fixture',setup(b){
       b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'api',namespace:'fixture'}))
       b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const catalogRequest=globalThis.rivalRequest'}))
       b.onResolve({filter:/^((\.\.\/lib|\.)\/(scalency|rivalPhotos)|\.\/RealArticles)$/},a=>({path:a.path.split('/').pop(),namespace:'poster'}))
       b.onLoad({filter:/.*/,namespace:'poster'},a=>({contents:{
         scalency:'export const query=async()=>({accounts:[],articles:[]});export const act=async()=>{throw Error("aucune action attendue")};export const formatMoney=v=>v+" €";export const formatDate=v=>String(v)',
         rivalPhotos:'export const watchRivalPhotos=notify=>{notify({extension:null,usable:false,jobs:{},states:{}});return ()=>{}};export const startRivalPhotos=async()=>{};export const cancelRivalPhotos=async()=>{};export const recoverRivalPhotos=async()=>{}',
         RealArticles:'export const Review=()=>null'}[a.path]}))
     }}]})
   const mod=new Module(file);mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('..',import.meta.url)));mod._compile(compiled.outputFiles[0].text,file)
   const open=async()=>{if(root)await act(async()=>root.unmount());root=createRoot(document.getElementById('root'));await act(async()=>root.render(createElement(mod.exports.default)));await wait()}
   await open()
   // Seuls les types présents, avec leur nombre ; l'inconnu est dans « Autres » : rien ne se perd.
   assert.deepEqual(chips(),['*Tout 6','Bijoux 2','Meubles 1','Luminaires 1','Rangement 1','Autres 1']);assert.equal(titles().length,6);assert.deepEqual(tiles(),['6','3']);assert.deepEqual(sellers(),['Tous les vendeurs (6)','lea (4)','nina (2)'])
   // Le choix du vendeur compte les mêmes ventes, et reste proposé tant qu'un vendeur est choisi.
   const seller=async value=>{const el=document.querySelector('.rv-seller select');await act(async()=>{el[Object.keys(el).find(k=>k.startsWith('__reactProps'))].onChange({target:{value}})});await wait()}
   await seller('8');assert.deepEqual(chips(),['*Tout 2','Luminaires 1','Autres 1']);await seller('7');await chip('Bijoux');assert.deepEqual(sellers(),['Tous les vendeurs (2)','lea (2)']);await seller('');await chip('Tout')
   await chip('Bijoux');assert.deepEqual(titles(),['Bague dorée','Collier perles']);assert.equal(head(),'Leurs ventes · 2');assert.deepEqual(tiles(),['2','1'])
   assert.match(button('Leurs ventes').textContent,/Bijoux · aujourd’hui/,'la case dit que son nombre est filtré')
   // Un second type s'ajoute. Les boutons gardent le nombre de la liste entière.
   await chip('Meubles');assert.deepEqual(titles(),['Bague dorée','Table basse noire','Collier perles']);assert.deepEqual(chips(),['Tout 6','*Bijoux 2','*Meubles 1','Luminaires 1','Rangement 1','Autres 1'])
   // Le tri et « Par article » marchent sur les types choisis.
   await click(button('Par article'));assert.equal(titles().length,3);await click(button('Vente par vente'))
   // « À poster » suit le même choix, avec ses propres nombres (la lampe rapporte moins de ×1,8 : elle n'y est pas).
   await click(button('À poster'));assert.deepEqual(titles(),['Bague dorée','Table basse noire']);assert.equal(head(),'À poster · 2');assert.deepEqual(chips(),['Tout 3','*Bijoux 1','*Meubles 1','Autres 1'])
   assert.doesNotMatch(document.body.textContent,/moins de ×1,8/,'la lampe n’est pas dans les types choisis');await chip('Tout');assert.match(document.body.textContent,/1 autre vente trouvée rapporte moins de ×1,8/);await chip('Bijoux')
   // Les vêtements ont leurs types et leur choix à eux.
   await click(button('Vêtements'));await click(button('Leurs ventes'));assert.deepEqual(chips(),['*Tout 2','Robes 1','Jupes 1']);await chip('Jupes');assert.deepEqual(titles(),['Jupe plissée'])
   await click(button('Articles'));assert.deepEqual(titles(),['Bague dorée','Collier perles'])
   // La page est quittée puis rouverte : les deux choix sont là.
   await open();assert.ok(chips().includes('*Bijoux 2'));await click(button('Vêtements'));assert.ok(chips().includes('*Jupes 1'));await click(button('Articles'))
   // Plus aucun bijou ce jour-là : le type choisi reste visible, le message le dit, et un clic ramène tout.
   data.accounts=day();data.accounts[0].sold=data.accounts[0].sold.slice(1,3);await click(button('Hier'))
   assert.ok(chips().includes('*Bijoux 0'));assert.match(empty(),/Rien dans « Bijoux » hier\. Tout afficher/);await click(button('À poster'));assert.match(empty(),/Rien à poster dans « Bijoux » hier\. Tout afficher/)
   await click(button('Tout afficher'));assert.equal(chips()[0],'*Tout 2');assert.deepEqual(titles(),['Table basse noire','Objet mystère']);assert.equal(JSON.parse(kept.get('stock-vinted:rival-types')).clothes[0],'skirts','l’autre côté garde son choix')
   // Choisir un type depuis la dernière page ramène à la première.
   await click(button('Leurs ventes'));data.accounts=[account('7','lea',[...Array.from({length:130},(_,i)=>({...sale(100+i,'Lampe '+i),at:'2026-01-05T09:00:00.000Z'})),...Array.from({length:70},(_,i)=>({...sale(300+i,'Bague '+i),at:'2026-01-05T08:00:00.000Z'}))])]
   await click(button('7 jours'));assert.equal(titles().length,60);await click(button('Suivant'));await click(button('Suivant'));await chip('Bijoux');assert.equal(titles()[0].slice(0,5),'Bague');assert.equal(titles().length,60)
   await click(button('Suivant'));assert.equal(titles().length,10);await chip('Bijoux');assert.equal(chips()[0],'*Tout 200','retirer le dernier type revient à « Tout »');assert.equal(titles().length,60)
   // Un seul type : rien à choisir, pas de ligne en plus. Aucune vente : le message habituel.
   data.accounts=[account('7','lea',[sale(900,'Bague')])];await click(button('30 jours'));assert.deepEqual(chips(),[])
   data.accounts=[account('7','lea',[])];await click(button('Hier'));assert.match(empty(),/Aucun article vendu hier/)
 }finally{if(root)await act(async()=>root.unmount());delete globalThis.rivalRequest;delete globalThis.localStorage}
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

const file=fileURLToPath(import.meta.url),require=createRequire(file),rootDir=fileURLToPath(new URL('..',import.meta.url))
const api='export const catalogRequest=(...a)=>globalThis.museCatalog(...a);export const authenticatedFetch=(...a)=>globalThis.museFetch(...a);export const uploadListingPhoto=async()=>({path:"photo.jpg"})'
async function compile(entry,more=()=>{}){
  const bundle=await build({entryPoints:[rootDir+entry],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'},
    plugins:[{name:'fixtures',setup(b){
      b.onResolve({filter:/^(\.\.\/lib|\.)\/api$/},()=>({path:'api',namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:api}))
      more(b)
    }}]})
  const mod=new Module(file);mod.paths=Module._nodeModulePaths(rootDir);mod._compile(bundle.outputFiles[0].text,file)
  return mod.exports.default
}
function page(){
  const {window}=parseHTML('<html><body><main id="root"></main></body></html>'),kept=new Map()
  globalThis.window=window;globalThis.document=window.document;globalThis.CustomEvent=window.CustomEvent;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  globalThis.localStorage={getItem:k=>kept.has(k)?kept.get(k):null,setItem:(k,v)=>{kept.set(k,String(v))},removeItem:k=>{kept.delete(k)},key:i=>[...kept.keys()][i]??null,get length(){return kept.size}}
  const {act,createElement}=require('react'),root=require('react-dom/client').createRoot(document.getElementById('root'))
  return {kept,act,createElement,root,settle:(ms=40)=>act(async()=>{await new Promise(r=>setTimeout(r,ms))}),
    button:name=>[...document.querySelectorAll('button')].find(e=>e.textContent.startsWith(name)),
    async close(){await act(async()=>root.unmount());for(const k of ['window','document','CustomEvent','IS_REACT_ACT_ENVIRONMENT','localStorage','museCatalog','museFetch','museDeposit','robotProps'])delete globalThis[k]}}
}
const ids=[1,2,3,4].map(n=>n+'1111111-1111-4111-8111-111111111111')
const rows=ids.map((id,i)=>({id,sku:'SKU'+(i+1),size_label:'M',account:'acc',...(i===3?{images_generated:true}:{})}))

test('Muse : le bouton annonce le prix, chaque robe reçoit sa face et son dos, déposés dans l’ordre ; une robe prise ailleurs est laissée',async()=>{
  const p=page(),claims=[],asked=[]
  let status={ready:false,reason:'key',price:0.01},reads=0
  globalThis.museDeposit=[]
  globalThis.museCatalog=async(method,body)=>{
    if(method==='GET'){reads++;return status}
    assert.equal(body.action,'photo-claims');claims.push(body)
    return {taken:(body.ids||[]).filter(id=>id===ids[2])}
  }
  globalThis.museFetch=async(url,options)=>{
    const body=JSON.parse(options.body);asked.push(body)
    assert.equal(url,'/api/catalog');assert.equal(body.action,'muse-photo')
    return {ok:true,status:200,json:async()=>({mime:'image/webp',base64:body.view+':'+body.expected.sku})}
  }
  try{
    const MusePhotos=await compile('/src/components/MusePhotos.jsx',b=>{
      b.onResolve({filter:/generatedPhotoDeposit$/},()=>({path:'deposit',namespace:'deposit'}))
      b.onLoad({filter:/.*/,namespace:'deposit'},()=>({contents:`export const authorizePhotoDeposit=(token,target)=>globalThis.museDeposit.push(['authorize',target])
export const receivePhotoDeposit=async data=>{globalThis.museDeposit.push([data.operation,data]);return data.operation==='upload'?{path:data.base64}:{deposited:true}}
export const forgetPhotoDeposit=()=>globalThis.museDeposit.push(['forget'])`}))
    })
    const props={rows,getTask:async id=>({sku:rows.find(r=>r.id===id).sku,size:'M',product:{id:'p-'+id},price:'25'}),getViews:async()=>({front:'f',back:'b',by:'gemini'})}
    const view=()=>p.act(async()=>p.root.render(p.createElement(MusePhotos,props)))
    // Clé absente sur le serveur : rien ne peut partir, et la raison est dite.
    await view();await p.settle()
    assert.equal(p.button('Générer').disabled,true)
    assert.match(document.body.textContent,/Muse n’est pas encore branché : la clé manque sur le serveur/)
    await p.act(async()=>p.button('Générer').click());assert.equal(asked.length,0)
    // Tout est prêt : le bouton donne le nombre de robes (la robe déjà générée ne compte pas) et le prix.
    status={ready:true,price:0.01,balance:14.79,spent:0.21,cap:3}
    await p.act(async()=>p.root.render(null));await view();await p.settle()
    assert.equal(p.button('Générer').textContent,'Générer 3 robes · 0,06 $');assert.equal(p.button('Générer').disabled,false)
    assert.match(document.body.textContent,/0,02 \$ la robe · aujourd’hui 0,21 \$ sur 3,00 \$ · crédit restant 14,79 \$/)
    const before=reads
    await p.act(async()=>p.button('Générer').click());await p.settle(80)
    assert.equal(claims.length,1);assert.deepEqual(claims[0].ids,ids.slice(0,3));assert.match(claims[0].station,/^[0-9a-f-]{36}$/)
    assert.deepEqual(asked.map(a=>a.expected.sku+':'+a.view).sort(),['SKU1:back','SKU1:front','SKU2:back','SKU2:front'])
    assert.deepEqual(asked[0].expected,{sku:asked[0].expected.sku,size:'M',account:'acc',productId:'p-'+asked[0].id})
    const submits=globalThis.museDeposit.filter(d=>d[0]==='submit').map(d=>d[1].photos.map(f=>f.path))
    assert.deepEqual(submits.sort(),[['front:SKU1','back:SKU1'],['front:SKU2','back:SKU2']],'la face avant le dos')
    assert.equal(globalThis.museDeposit.filter(d=>d[0]==='authorize').every(d=>d[1].minimum===2&&d[1].account==='acc'),true)
    assert.equal(globalThis.museDeposit.filter(d=>d[0]==='forget').length,2)
    const text=document.querySelector('.sh-robot-result').textContent
    assert.match(text,/Dernier lot · 2 \/ 3 robes déposées/);assert.match(text,/4 images payées \(0,04 \$\)/);assert.match(text,/1 à revoir/)
    assert.match(text,/SKU3 · M : Déjà en cours avec ChatGPT ou sur un autre ordinateur/)
    assert.equal(reads,before+1,'le solde est relu une fois à la fin du lot')
    assert.equal(p.button('Tous les comptes'),undefined,'sans la file de tous les comptes, seul le compte ouvert est proposé')
  }finally{await p.close()}
})

test('Muse : l’envoi d’une image payée rate, il est refait sans redemander l’image ; un refus du site n’est pas répété',async()=>{
  const p=page(),asked=[],uploads=[],submits=[]
  globalThis.museCatalog=async method=>method==='GET'?{ready:true,price:0.01,balance:10,spent:0,cap:3}:{taken:[]}
  globalThis.museFetch=async(url,options)=>{const body=JSON.parse(options.body);asked.push(body.expected.sku+':'+body.view);return {ok:true,status:200,json:async()=>({mime:'image/webp',base64:body.view+':'+body.expected.sku})}}
  globalThis.museDeposit=async data=>{
    if(data.operation==='submit'){submits.push(data.photos.map(f=>f.path));return {deposited:true}}
    uploads.push(data.base64)
    if(data.base64==='back:SKU1'&&uploads.filter(u=>u===data.base64).length<3)throw Error('La photo n’a pas pu être envoyée. Réessaie.')
    if(data.base64==='front:SKU2')throw Object.assign(Error('Une autre robe a été attribuée à cette place.'),{status:409})
    return {path:data.base64}
  }
  try{
    const MusePhotos=await compile('/src/components/MusePhotos.jsx',b=>{
      b.onResolve({filter:/generatedPhotoDeposit$/},()=>({path:'deposit',namespace:'deposit'}))
      b.onLoad({filter:/.*/,namespace:'deposit'},()=>({contents:'export const authorizePhotoDeposit=()=>{};export const forgetPhotoDeposit=()=>{};export const receivePhotoDeposit=data=>globalThis.museDeposit(data)'}))
    })
    const two=rows.slice(0,2)
    await p.act(async()=>p.root.render(p.createElement(MusePhotos,{rows:two,retryDelay:5,getTask:async id=>({sku:two.find(r=>r.id===id).sku,size:'M',product:{id:'p-'+id}}),getViews:async()=>({front:'f',back:'b'})})))
    await p.settle();await p.act(async()=>p.button('Générer').click());await p.settle(150)
    assert.deepEqual(submits,[['front:SKU1','back:SKU1']]);assert.equal(asked.length,4,'aucune image repayée')
    assert.equal(uploads.filter(u=>u==='front:SKU2').length,1)
    assert.match(document.querySelector('.sh-robot-result').textContent,/1 \/ 2 robes déposées.*SKU2 · M : Une autre robe/)
  }finally{await p.close()}
})

test('Muse sur tous les comptes : un bouton pour tout lancer, et la case « Génération automatique » fait partir les robes sans clic',async()=>{
  const p=page(),asked=[],loads=[],others=[5,6,7,8,9,'a','b'].map(n=>({id:n+'1111111-1111-4111-8111-111111111111',sku:'AUTRE'+n,size_label:'S',account:'acc'+n}))
  globalThis.museDeposit=[]
  const done=()=>globalThis.museDeposit.filter(d=>d[0]==='submit').map(d=>d[1].id)
  globalThis.museCatalog=async(method,body)=>method==='GET'?{ready:true,price:0.01,balance:14.79,spent:0,cap:3}:{taken:[]}
  let slow=0
  globalThis.museFetch=async(url,options)=>{const body=JSON.parse(options.body);asked.push(body);if(slow)await new Promise(r=>setTimeout(r,slow));return {ok:true,status:200,json:async()=>({mime:'image/webp',base64:body.view+':'+body.expected.sku})}}
  try{
    const MusePhotos=await compile('/src/components/MusePhotos.jsx',b=>{
      b.onResolve({filter:/generatedPhotoDeposit$/},()=>({path:'deposit',namespace:'deposit'}))
      b.onLoad({filter:/.*/,namespace:'deposit'},()=>({contents:`export const authorizePhotoDeposit=()=>{}
export const receivePhotoDeposit=async data=>{globalThis.museDeposit.push([data.operation,data]);return data.operation==='upload'?{path:data.base64}:{deposited:true}}
export const forgetPhotoDeposit=()=>{}`}))
    })
    let pending=others.slice(0,2),stuck=0
    const props=()=>({rows:[],getTask:async id=>({sku:others.find(r=>r.id===id).sku,size:'S',product:{id:'p-'+id}}),getViews:async()=>({front:'f',back:'b'}),autoDelay:30,
      allCount:pending.filter(r=>!done().includes(r.id)).length+stuck,loadAllRows:async accept=>{await new Promise(r=>setTimeout(r,15));const ready=pending.filter(r=>!done().includes(r.id)).filter(accept);loads.push(ready.length);return ready}})
    const view=()=>p.act(async()=>p.root.render(p.createElement(MusePhotos,props())))
    // Attendre un état plutôt qu'une durée : les essais tournent en parallèle, les délais s'allongent.
    const wait=async(check,ms=8000)=>{for(const end=Date.now()+ms;!check()&&Date.now()<end;)await p.settle(40)}
    await view();await p.settle(120)
    // Case décochée au départ : rien ne part tout seul, même page ouverte.
    const box=()=>document.querySelector('input[type="checkbox"]')
    assert.equal(box().checked,false);assert.equal(asked.length,0);assert.equal(loads.length,0)
    assert.match(document.body.textContent,/Aucune robe à faire sur ce compte · 2 sur tous les comptes/)
    assert.equal(p.button('Tous les comptes').textContent,'Tous les comptes (2) · 0,04 $')
    // Un clic : les robes des autres comptes partent, chacune avec son compte.
    await p.act(async()=>p.button('Tous les comptes').click());await wait(()=>done().length===2);await p.settle()
    assert.deepEqual(asked.map(a=>a.expected.sku+':'+a.expected.account+':'+a.view).sort(),['AUTRE5:acc5:back','AUTRE5:acc5:front','AUTRE6:acc6:back','AUTRE6:acc6:front'])
    assert.equal(done().length,2);assert.match(document.querySelector('.sh-robot-result').textContent,/2 \/ 2 robes déposées/)
    // Case cochée (choix gardé) : une robe arrive, elle part seule après le délai.
    await view();await p.act(async()=>box().click())
    assert.equal(p.kept.get('muse-chain'),'true')
    pending=others.slice(0,3);asked.length=0
    await view();await wait(()=>done().length===3);await p.settle()
    assert.deepEqual(asked.map(a=>a.expected.sku+':'+a.view).sort(),['AUTRE7:back','AUTRE7:front']);assert.equal(done().length,3)
    assert.match(document.querySelector('.sh-robot-result').textContent,/3 \/ 3 robes déposées/,'le total de la visite reste affiché')
    // Plus rien à faire : la file n’est pas relue en boucle.
    await view();const quiet=loads.length;await p.settle(200);assert.equal(loads.length,quiet)
    // Une robe reste en attente sans pouvoir partir (déjà tentée, compte bloqué) : la file est lue une fois, pas en boucle.
    stuck=1;await view();await wait(()=>loads.length>quiet);for(let turn=0;turn<5;turn++)await p.settle(70)
    assert.equal(loads.length,quiet+1);assert.equal(asked.length,2)
    stuck=0
    // Arrêter pendant un lot automatique : les robes en cours se terminent, la quatrième ne part pas, et la case est décochée
    // pour que rien ne reparte tout seul.
    pending=others;asked.length=0;slow=600
    await view();await wait(()=>asked.length>=6)
    assert.equal(asked.length,6,'trois robes à la fois')
    await p.act(async()=>p.button('Arrêter').click());await wait(()=>done().length===6);await p.settle(80)
    assert.equal(p.kept.get('muse-chain'),'false');assert.equal(box().checked,false)
    assert.equal(asked.some(a=>a.expected.sku==='AUTREb'),false);assert.equal(done().length,6)
    await view();assert.equal(p.button('Tous les comptes').textContent,'Tous les comptes (1) · 0,02 $')
    await p.settle(150);assert.equal(asked.some(a=>a.expected.sku==='AUTREb'),false,'rien ne repart tout seul après un arrêt')
  }finally{await p.close()}
})

test('Préparation : choisir Muse cache le robot ChatGPT et coupe son départ automatique, sans le retirer de la page',async()=>{
  const p=page()
  const product={title:'Robe bleue',sizes:[{size:'L',availability:'available'}]},row={id:ids[0],sku:'SKU-B',account:'b',size_label:'L',product}
  globalThis.museFetch=async()=>{throw Error('aucune génération attendue')}
  globalThis.museCatalog=async(method,body,query)=>{
    const q=new URLSearchParams(query)
    if(q.get('view')==='muse-status')return {ready:true,price:0.01,balance:10,spent:0,cap:3}
    if(q.get('view')==='task')return {product,sku:row.sku,size:row.size_label,price:42,draft:null,measures:[]}
    if(q.get('view')==='tasks'){
      const list=q.get('stage')==='pending'?[row]:[]
      return {account:'b',groups:[{remote_id:'b',login:'Beta',count:1}],rows:list,pendingIds:list.map(r=>r.id),total:list.length,blocked:0,submitted:0,fix:0,waitingLots:[],order:null}
    }
    return {}
  }
  try{
    const Page=await compile('/src/components/SheinPreparations.jsx',b=>{
      b.onResolve({filter:/^\.\/PhotoRobot$/},()=>({path:'robot',namespace:'robot'}))
      b.onLoad({filter:/.*/,namespace:'robot'},()=>({resolveDir:rootDir,contents:'import {createElement} from "react"\nexport default function PhotoRobot(props){globalThis.robotProps=props;return createElement("section",{id:"robot-chatgpt"})}\nexport function forgetChainTried(){}'}))
    })
    await p.act(async()=>p.root.render(p.createElement(Page,{initialAccount:'b'})));await p.settle(200)
    const radios=()=>[...document.querySelectorAll('input[name="photo-engine"]')]
    assert.deepEqual(radios().map(r=>r.checked),[true,false],'ChatGPT reste le choix de départ')
    assert.equal(typeof globalThis.robotProps.loadAllRows,'function');assert.equal(document.querySelector('[aria-label="Photos avec Muse"]'),null)
    assert.equal(document.getElementById('robot-chatgpt').parentNode.style.display,'contents')
    await p.act(async()=>radios()[1].click());await p.settle(60)
    assert.equal(p.kept.get('photo-engine'),'"muse"','le choix est gardé sur cet appareil')
    assert.equal(globalThis.robotProps.loadAllRows,null,'plus de départ automatique vers ChatGPT')
    assert.equal(document.getElementById('robot-chatgpt').parentNode.style.display,'none')
    assert.match(document.querySelector('[aria-label="Photos avec Muse"]').textContent,/Générer 1 robe · 0,02 \$/)
    assert.match(document.querySelector('[aria-label="Photos avec Muse"]').textContent,/Tous les comptes \(1\) · 0,02 \$/,'Muse reçoit la file de tous les comptes')
    assert.equal(document.querySelector('[aria-label="Photos avec Muse"] input[type="checkbox"]').checked,false,'le départ automatique de Muse est décoché au départ')
    await p.act(async()=>radios()[0].click());await p.settle(60)
    assert.equal(typeof globalThis.robotProps.loadAllRows,'function');assert.equal(document.querySelector('[aria-label="Photos avec Muse"]'),null)
  }finally{await p.close()}
})

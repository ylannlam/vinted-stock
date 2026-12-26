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
    await p.act(async()=>radios()[0].click());await p.settle(60)
    assert.equal(typeof globalThis.robotProps.loadAllRows,'function');assert.equal(document.querySelector('[aria-label="Photos avec Muse"]'),null)
  }finally{await p.close()}
})

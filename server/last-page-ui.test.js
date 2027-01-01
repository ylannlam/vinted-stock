import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'

// La dernière page se vide après un geste : l'écran revient à la précédente au lieu de montrer une page blanche.
const rootPath=fileURLToPath(new URL('..',import.meta.url))
async function open(t,file,props){
  const bundle=await build({entryPoints:[rootPath+'/src/components/'+file],bundle:true,platform:'node',packages:'external',write:false,jsx:'automatic',loader:{'.css':'empty'},
    plugins:[{name:'base',setup(b){
      b.onResolve({filter:/(^|\/)(supabase|scalency|api)$/},a=>({path:a.path,namespace:'base'}))
      b.onLoad({filter:/.*/,namespace:'base'},()=>({contents:'export const supabase={},act=async()=>({}),query=async()=>({}),workspaceRequest=async()=>({})'}))
    }}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(rootPath);mod._compile(bundle.outputFiles[0].text,mod.id)
  const root=createRoot(document.getElementById('root'))
  t.after(async()=>{await React.act(async()=>root.unmount());delete globalThis.window;delete globalThis.document;delete globalThis.IS_REACT_ACT_ENVIRONMENT})
  const wait=async()=>{for(let i=0;i<6;i++)await React.act(async()=>{await new Promise(r=>setTimeout(r,5))})}
  await React.act(async()=>root.render(React.createElement(mod.exports.default,props)));await wait()
  return {text:()=>document.body.textContent,all:s=>[...document.querySelectorAll(s)],
    click:async label=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent===label);assert.ok(b,'bouton « '+label+' »');await React.act(async()=>b.dispatchEvent(new window.Event('click',{bubbles:true})));await wait()}}
}

test('Comptes : faire passer en prêt le seul compte de la page 2 ramène à la page 1',async t=>{
  const old=new Date(Date.now()-10*86400000).toISOString()
  const rows=Array.from({length:51},(_,i)=>({id:'c'+i,pseudo:'compte'+String(i).padStart(2,'0'),statut:'actif',creation_stage:'wait',creation_next_at:old,is_ready:false,created_at:old}))
  const client={from:()=>{
    let patch=null,id=null
    const q={select:()=>q,is:()=>q,order:()=>q,eq:(k,v)=>{if(k==='id')id=v;return q},update:v=>{patch=v;return q},
      range:async(a,b)=>({data:rows.filter(r=>!r.deleted_at).slice(a,b+1),count:rows.length,error:null}),
      single:async()=>{const row=rows.find(r=>r.id===id);Object.assign(row,patch);return {data:{...row},error:null}},
      maybeSingle:async()=>q.single()}
    return q
  }}
  const page=await open(t,'VintedAccountsTab.jsx',{client,initialView:'isolation',readSteps:async()=>({accounts:[]}),readFacts:async()=>null})
  assert.equal(page.all('article').length,50)
  await page.click('Suivant')
  assert.equal(page.all('article').length,1)
  await page.click('Passer en prêt')
  assert.equal(page.all('article').length,50,'la liste ne doit pas être blanche')
})

test('Corbeille : restaurer le dernier élément de la page 2 ramène à la page 1',async t=>{
  let rows=Array.from({length:51},(_,i)=>({id:'i'+i,size:'M',emplacement:'A'+i,deleted_at:'2027-01-01T08:00:00Z'}))
  const request=async(view,{page=0}={},body)=>{
    if(body?.action==='restore'){rows=rows.filter(r=>r.id!==body.id);return {restored:true}}
    if(view==='activity')return {rows:[],count:0}
    return {rows:rows.slice(page*50,page*50+50),count:rows.length}
  }
  const page=await open(t,'HistoryTab.jsx',{request})
  await page.click('Corbeille');await page.click('Suivant')
  assert.equal(page.all('article').length,1)
  await page.click('Restaurer')
  assert.equal(page.all('article').length,50)
  assert.ok(!page.text().includes('La corbeille est vide'))
})

test('Comptes : « Toujours bloqué » sur une page ancienne ne rebloque pas un compte remis en service ailleurs',async t=>{
  const old=new Date(Date.now()-10*86400000).toISOString()
  const shown={id:'c1',pseudo:'compte1',statut:'actif',creation_stage:'blocked',creation_next_at:old,blocked_at:old,is_ready:false,is_shadowbanned:false,created_at:old}
  let row={...shown}
  const client={from:()=>{
    let patch=null;const is=[]
    const hit=()=>is.every(([k,v])=>(row[k]??null)===v)
    const q={select:()=>q,order:()=>q,is:(k,v)=>{is.push([k,v]);return q},eq:(k,v)=>{is.push([k,v]);return q},update:v=>{patch=v;return q},
      range:async()=>({data:[{...row}],count:1,error:null}),
      maybeSingle:async()=>{if(!hit())return {data:null,error:null};Object.assign(row,patch);return {data:{...row},error:null}},
      single:async()=>{const r=await q.maybeSingle();return r.data?r:{data:null,error:{message:'no rows'}}}}
    return q
  }}
  const page=await open(t,'VintedAccountsTab.jsx',{client,initialView:'blocked',readSteps:async()=>({accounts:[]}),readFacts:async()=>null})
  // Pendant ce temps, le compte repasse en service depuis un autre appareil.
  row={...row,creation_stage:'ready',is_ready:true,creation_next_at:null}
  await page.click('Toujours bloqué')
  assert.equal(row.creation_stage,'ready')
  assert.match(page.text(),/Ce compte a changé/)
})

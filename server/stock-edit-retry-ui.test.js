import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'

test('Modifier une pièce : reçue puis exemplaires non ajoutés (coupure), réessayer termine sans dire qu’elle a changé ailleurs',async t=>{
  const rootPath=fileURLToPath(new URL('..',import.meta.url))
  const bundle=await build({entryPoints:[rootPath+'/src/components/EditItemModal.jsx'],bundle:true,platform:'node',packages:'external',write:false,jsx:'automatic',
    plugins:[{name:'base',setup(b){
      b.onResolve({filter:/\/supabase$/},a=>({path:a.path,namespace:'base'}))
      b.onLoad({filter:/.*/,namespace:'base'},()=>({contents:'export const supabase={from:(...a)=>globalThis.stockBase(...a)}'}))
    }}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  const rows=[{id:'a',size:'M',status:'a_recevoir',emplacement:null,photo_url:'p.jpg',shein_url:null}];let cut=true
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  globalThis.localStorage={getItem:()=>null,setItem(){}}
  globalThis.stockBase=()=>{
    const is=[];let patch=null,added=null
    const answer=()=>{
      if(added){if(cut){cut=false;return {data:null,error:{code:'',message:'TypeError: Failed to fetch'}}}rows.push(...added);return {data:added,error:null}}
      const hit=rows.filter(r=>is.every(([k,v])=>r[k]===v));hit.forEach(r=>Object.assign(r,patch));return {data:structuredClone(hit),error:null}
    }
    const q={update:v=>{patch=v;return q},insert:v=>{added=v;return q},eq:(k,v)=>{is.push([k,v]);return q},in:()=>q,select:()=>q,
      maybeSingle:async()=>{const r=answer();return {...r,data:r.data?.[0]||null}},then:(ok,ko)=>Promise.resolve(answer()).then(ok,ko)}
    return q
  }
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client'),{Simulate}=require('react-dom/test-utils')
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(rootPath);mod._compile(bundle.outputFiles[0].text,mod.id)
  const root=createRoot(document.getElementById('root'));let done=null
  t.after(async()=>{await React.act(async()=>root.unmount());for(const k of ['window','document','IS_REACT_ACT_ENVIRONMENT','localStorage','stockBase'])delete globalThis[k]})
  await React.act(async()=>root.render(React.createElement(mod.exports.default,{item:{...rows[0]},items:[{...rows[0]}],onClose(){},onUpdated:(item,extra)=>{done={item,extra}}})))
  const press=async label=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===label);assert.ok(b,label);await React.act(async()=>b.dispatchEvent(new window.Event('click',{bubbles:true})))}
  const send=()=>React.act(async()=>{Simulate.submit(document.querySelector('form'));await new Promise(r=>setTimeout(r,10))})
  await press('En stock')
  await React.act(async()=>document.querySelector('span.tabular-nums').nextElementSibling.dispatchEvent(new window.Event('click',{bubbles:true})))
  await send()
  assert.equal(done,null);assert.match(document.body.textContent,/rien ne sera créé en double/)
  await send()
  assert.doesNotMatch(document.body.textContent,/changé entre-temps/)
  assert.deepEqual([done.item.status,done.extra.length,rows.length],['en_stock',1,2])
})

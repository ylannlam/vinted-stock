import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'

// Onglet Outils : l'état vrai du robot, la relance, et les liens.
const rootPath=fileURLToPath(new URL('..',import.meta.url))
const robot=parts=>({id:'d1',name:'Robot Windows SHEIN',enabled:true,last_seen_at:new Date().toISOString(),expires_at:new Date(Date.now()+864e5).toISOString(),robot:{},restarts:{},parts})
const on={vinted:{state:'on'},clothes:{state:'on'},temu:{state:'on'},phone:{state:'on'}}
async function open(t,{devices,post=async()=>({})}){
  const calls=[];let list=devices
  globalThis.__tools={read:async()=>{calls.push('lecture');const d=typeof list==='function'?list():list;if(d instanceof Error)throw d;return {ok:true,json:async()=>({devices:d})}},post:async(...a)=>{calls.push(a);return post(...a)}}
  const bundle=await build({entryPoints:[rootPath+'/src/components/Tools.jsx'],bundle:true,platform:'node',format:'cjs',packages:'external',write:false,jsx:'automatic',loader:{'.css':'empty'},
    plugins:[{name:'base',setup(b){
      b.onResolve({filter:/(^|\/)(api|SheinRobot)$/},a=>({path:a.path,namespace:'base'}))
      b.onLoad({filter:/api$/,namespace:'base'},()=>({contents:'export const authenticatedFetch=()=>globalThis.__tools.read(),collectorRequest=(...a)=>globalThis.__tools.post(...a)'}))
      b.onLoad({filter:/SheinRobot$/,namespace:'base'},()=>({contents:'export default ()=>null'}))
    }}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  Object.defineProperty(window.document,'visibilityState',{value:'visible',configurable:true})
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(rootPath);mod._compile(bundle.outputFiles[0].text,mod.id)
  const root=createRoot(document.getElementById('root'))
  t.after(async()=>{await React.act(async()=>root.unmount());for(const k of ['window','document','IS_REACT_ACT_ENVIRONMENT','__tools'])delete globalThis[k]})
  const wait=async()=>{for(let i=0;i<5;i++)await React.act(async()=>{await new Promise(r=>setTimeout(r,5))})}
  await React.act(async()=>root.render(React.createElement(mod.exports.default)));await wait()
  const fire=async(el,type)=>{await React.act(async()=>el.dispatchEvent(new window.Event(type,{bubbles:true})));await wait()}
  return {calls,fire,set:d=>{list=d},q:s=>document.querySelector(s),text:()=>document.body.textContent,button:name=>[...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent)===name)}
}

test('Liens : « Gmail » ouvre la bonne adresse dans un nouvel onglet',async t=>{
  const page=await open(t,{devices:[robot(on)]})
  const link=[...document.querySelectorAll('a')].find(a=>a.textContent==='Gmail')
  assert.ok(link,'lien Gmail')
  assert.equal(link.getAttribute('href'),'https://www.z2u.com/items-12962625/E-Mail-Accounts-product-title-9hPG1.html')
  assert.equal(link.getAttribute('target'),'_blank')
  assert.equal(link.getAttribute('rel'),'noopener noreferrer')
  assert.ok(page.text().includes('Liens'))
})

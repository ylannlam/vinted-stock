import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'

test('Commandes Temu : un onglet caché ne relit rien, le retour sur l’onglet relit tout de suite',async t=>{
  const rootPath=fileURLToPath(new URL('..',import.meta.url))
  const bundle=await build({entryPoints:[rootPath+'/src/components/TemuOrders.jsx'],bundle:true,platform:'node',packages:'external',write:false,jsx:'automatic',loader:{'.css':'empty'},
    plugins:[{name:'base',setup(b){
      b.onResolve({filter:/\/api$/},a=>({path:a.path,namespace:'base'}))
      b.onLoad({filter:/.*/,namespace:'base'},()=>({contents:'export const catalogRequest=(...a)=>globalThis.temuRead(...a)'}))
    }}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  let seen='visible',reads=0
  Object.defineProperty(window.document,'visibilityState',{get:()=>seen,configurable:true})
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  globalThis.temuRead=async()=>{reads++;return {status:{on:true,read_at:null},orders:[],counts:{}}}
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(rootPath);mod._compile(bundle.outputFiles[0].text,mod.id)
  const root=createRoot(document.getElementById('root'))
  t.mock.timers.enable({apis:['setInterval']})
  t.after(async()=>{await React.act(async()=>root.unmount());for(const k of ['window','document','IS_REACT_ACT_ENVIRONMENT','temuRead'])delete globalThis[k]})
  const pass=async()=>{await React.act(async()=>{t.mock.timers.tick(120000)})}
  await React.act(async()=>root.render(React.createElement(mod.exports.default)))
  assert.equal(reads,1)
  await pass();assert.equal(reads,2,'onglet ouvert : relu toutes les deux minutes')
  seen='hidden';await pass();await pass();assert.equal(reads,2,'onglet caché : aucune lecture')
  seen='visible';await React.act(async()=>{document.dispatchEvent(new window.Event('visibilitychange'))})
  assert.equal(reads,3,'de retour : la liste est relue')
})

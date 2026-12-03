import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {Module,createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {parseHTML} from 'linkedom'

const file=fileURLToPath(import.meta.url),require=createRequire(file)
const directory=fileURLToPath(new URL('../',import.meta.url))
async function fixture(entry){
  const result=await build({entryPoints:[directory+'/'+entry],platform:'node',format:'cjs',packages:'external',
    write:false,bundle:true,jsx:'automatic',plugins:[{name:'mock-journal',setup(b){
      b.onResolve({filter:/\/(?:api|chatPhotoExtension)$/},({path})=>({path,namespace:'journal-fixture'}))
      b.onLoad({filter:/.*/,namespace:'journal-fixture'},()=>({contents:`
        export const requestPhotoExtension=(...args)=>globalThis.journalExtension(...args)
        export const watchPhotoDiagnostics=()=>()=>{}
        export const catalogRequest=(...args)=>globalThis.journalServer(...args)
      `}))
    }}]})
  const mod=new Module(file);mod.paths=Module._nodeModulePaths(directory);mod._compile(result.outputFiles[0].text,file)
  return mod.exports
}
const now=Date.now(),id='1a2a3a4a-0000-4000-8000-000000000001',task='ab12ab12-0000-4000-8000-000000000001'
const attempt={attemptId:id,taskId:task,version:'1.1.1',mode:'extra',expected:3,startedAt:now-9000,updatedAt:now,state:'blocked',
  events:[{seq:1,at:now-9000,step:'run',outcome:'start',details:{}},
    {seq:6,at:now-3000,step:'level',outcome:'blocked',details:{reason:'choice_missing',requested:'extra',actual:'high',control:'slider',prompt:'private-content'}},
    {seq:7,at:now,step:'finish',outcome:'blocked',details:{}}]}
test('les tentatives sont acquittées uniquement après confirmation du serveur, y compris les anciennes fiches supprimées',async()=>{
  const {uploadPhotoDiagnostics,failedStep,eventDetails,diagnosticText}=await fixture('src/lib/photoDiagnostics.js')
  const missing={...attempt,attemptId:'2a2a3a4a-0000-4000-8000-000000000002'},receipts=[]
  const extension=async req=>{
    if(req.action==='diagnostics')return {attempts:[missing,attempt]}
    assert.equal(req.action,'ack-diagnostics')
    receipts.push(req.receipts)
    return true
  }
  await assert.rejects(uploadPhotoDiagnostics(extension,async()=>{throw Error('offline')}),/offline/)
  assert.equal(receipts.length,0)
  const result=await uploadPhotoDiagnostics(extension,async()=>({saved:0,discarded:[missing.attemptId]}))
  assert.deepEqual(result,{uploaded:2,discarded:1})
  assert.deepEqual(receipts,[[{attemptId:missing.attemptId,seq:7},{attemptId:id,seq:7}]])
  assert.equal(failedStep(attempt).seq,6)
  assert.match(eventDetails(failedStep(attempt)),/Option introuvable.*Très élevé.*Élevé.*Curseur/)
  const text=diagnosticText(attempt,'SKU-23')
  assert.match(text,/SKU-23[\s\S]*Démarrage[\s\S]*Niveau de réflexion[\s\S]*Fin du passage/)
  assert.ok(!text.includes('private-content'))
})
test('journal lisible à distance en file vide et depuis les traces locales si le GET du site échoue',async()=>{
  const Journal=(await fixture('src/components/PhotoExtensionJournal.jsx')).default
  const {window}=parseHTML('<html><body><main></main></body></html>')
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const {act,createElement}=require('react'),root=require('react-dom/client').createRoot(document.querySelector('main'))
  const requests=[]
  let offline=false,remoteReads=0
  globalThis.journalExtension=async req=>{
    requests.push(req)
    assert.equal(req.action,'diagnostics')
    assert.ok(req.limit<=12)
    return {attempts:req.pendingOnly?[]:[attempt]}
  }
  globalThis.journalServer=async(method,_,query)=>{
    assert.equal(method,'GET');assert.equal(query,'?view=photo-diagnostics')
    remoteReads++;if(offline)throw Error('offline')
    return {attempts:[{...attempt,sku:'REMOTE-SKU'}]}
  }
  const props=e=>e[Object.keys(e).find(k=>k.startsWith('__reactProps$'))]
  async function toggle(open){
    const element=document.querySelector('details')
    element.open=open
    await act(async()=>props(element).onToggle({target:element,currentTarget:element}))
  }
  try{
    await act(async()=>root.render(createElement(Journal,{connected:false,rows:[]})))
    assert.equal(remoteReads,0)
    await toggle(true)
    assert.match(document.body.textContent,/REMOTE-SKU/)
    assert.match(document.body.textContent,/Étape en échec · Niveau de réflexion/)
    assert.ok(!document.body.textContent.includes('private-content'))
    assert.equal(requests.length,0)
    await toggle(false)
    offline=true
    await act(async()=>root.render(createElement(Journal,{key:'local',connected:true,rows:[{id:task,sku:'LOCAL-SKU'}]})))
    assert.ok(requests.some(r=>r.pendingOnly),'synchronise même journal replié')
    await toggle(true)
    assert.ok(requests.some(r=>!r.pendingOnly&&r.limit===12),'lecture locale après panne du GET, même si la synchronisation a réussi')
    assert.match(document.body.textContent,/LOCAL-SKU/)
    assert.match(document.body.textContent,/Impossible de lire le journal/)
  }finally{
    await act(async()=>root.unmount())
    delete globalThis.window;delete globalThis.document;delete globalThis.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.journalExtension;delete globalThis.journalServer
  }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {readFileSync} from 'node:fs'
import {build} from 'esbuild'

// Le vrai appel « logistique » et la vraie mémoire de page, avec un serveur simulé.
async function load(answer){
  const entry=fileURLToPath(new URL('../src/lib/logisticsRequest.js',import.meta.url)),require=createRequire(import.meta.url)
  const out=await build({stdin:{contents:"export * from './logisticsRequest.js';export {arrivalsFresh} from './viewCache.js'",resolveDir:fileURLToPath(new URL('../src/lib/',import.meta.url))},bundle:true,write:false,platform:'node',format:'cjs',external:['./api']})
  const mod=new Module(entry);mod.require=name=>name==='./api'?{authenticatedFetch:answer}:require(name);mod._compile(out.outputFiles[0].text,entry)
  return mod.exports
}
test('robes arrivées : relues dès qu’un colis vient d’être reçu, sinon gardées cinq minutes',async()=>{
  const {logisticsRequest,arrivalsFresh}=await load(async()=>({ok:true,json:async()=>({})})),read=Date.now()
  assert.equal(arrivalsFresh(read,read+60000),true);assert.equal(arrivalsFresh(read,read+300000),false)
  await logisticsRequest({view:'arrivals'});await logisticsRequest({},{op:'cart_line',id:'x',do:'retry'})
  assert.equal(arrivalsFresh(read,read+60000),true,'lire, ou parler au panier, ne change pas les arrivées')
  await logisticsRequest({},{op:'receive',supplier_line:'a'})
  assert.equal(arrivalsFresh(read,read+60000),false,'« Emballer maintenant » doit montrer la robe reçue')
  assert.equal(arrivalsFresh(Date.now()+5,Date.now()+1000),true)
})
test('réponse perdue pendant la réception : la pièce a pu être enregistrée, les arrivées sont relues',async()=>{
  const {logisticsRequest,arrivalsFresh}=await load(async()=>{throw Error('coupure')}),read=Date.now()
  await assert.rejects(logisticsRequest({},{op:'receive'}),/coupure/)
  assert.equal(arrivalsFresh(read,read+60000),false)
  assert.match(readFileSync(new URL('../src/components/SalesDesk.jsx',import.meta.url),'utf8'),/arrivalsKept&&arrivalsFresh\(arrivalsAt\)/)
})

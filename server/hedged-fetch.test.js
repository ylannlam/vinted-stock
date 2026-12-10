import test from 'node:test'
import assert from 'node:assert/strict'
import {hedgedFetch} from './hedged-fetch.js'

const wait=(ms,signal)=>new Promise((resolve,reject)=>{const t=setTimeout(resolve,ms);signal?.addEventListener('abort',()=>{clearTimeout(t);reject(signal.reason)})})

test('une lecture bloquée est relancée et la réponse la plus rapide gagne',async()=>{
  const calls=[];let aborted=0
  const fetcher=async(url,init)=>{const n=calls.push(url);init.signal.addEventListener('abort',()=>aborted++)
    await wait(n===1?5000:10,init.signal);return new Response('ok'+n)}
  const start=Date.now()
  const r=await hedgedFetch(fetcher,{delay:30})('https://base/rest/v1/items')
  assert.equal(await r.text(),'ok2');assert.ok(Date.now()-start<1000);assert.equal(calls.length,2);assert.equal(aborted,1)
})
test('une lecture rapide part une seule fois',async()=>{
  let calls=0
  const r=await hedgedFetch(async()=>{calls++;return new Response('vite')},{delay:30})('https://base/x')
  assert.equal(await r.text(),'vite');await wait(60);assert.equal(calls,1)
})
test('une écriture lente n’est jamais envoyée deux fois',async()=>{
  let calls=0
  await hedgedFetch(async(u,i)=>{calls++;await wait(80);return new Response('')},{delay:10})('https://base/x',{method:'POST',body:'{}'})
  assert.equal(calls,1)
})
test('si les deux échouent, l’erreur remonte',async()=>{
  await assert.rejects(hedgedFetch(async()=>{await wait(20);throw Error('coupure')},{delay:5})('https://base/x'),/coupure/)
})

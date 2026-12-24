import test from 'node:test'
import assert from 'node:assert/strict'
import {scalencyHandler} from './scalency-workspace.js'
import {loginDue} from '../src/lib/loginDue.js'

test('répondre à un acheteur marche après la vente ; une offre demande un article encore en vente',async()=>{
  const before={fetch:globalThis.fetch,key:process.env.SCALENCY_API_KEY},sent=[]
  process.env.SCALENCY_API_KEY='essai'
  let sold=true
  globalThis.fetch=async(url,o)=>{
    const path=new URL(url).pathname
    if(o.method==='POST'){sent.push([path.split('/').at(-1),JSON.parse(o.body)]);return Response.json({queued:true})}
    return Response.json(path.includes('/items/')?{id:'9',status:'active',sold}:{id:'5',item:{vinted_id:'9'}})
  }
  const chain={insert:()=>Promise.resolve({error:null}),update:()=>chain,delete:()=>chain,eq:()=>Promise.resolve({error:null,data:null})}
  const call=(action,more)=>new Promise((ok,ko)=>scalencyHandler({method:'POST',query:{},body:{action,id:'5',account:'7',request:crypto.randomUUID(),...more}},{json:ok,setHeader(){}},{db:{from:()=>chain},user:{id:'u'},role:'admin'}).catch(ko))
  try{
    assert.deepEqual(await call('reply',{text:' C’est parti ! '}),{queued:true})
    assert.deepEqual(sent,[['reply',{text:'C’est parti !',account_id:'7'}]])
    await assert.rejects(call('offer',{price:'12'}),e=>e.status===409&&/plus en vente/.test(e.message))
    await assert.rejects(call('reply',{text:'  '}),/contenu de la réponse/);assert.equal(sent.length,1)
    sold=false;await call('offer',{price:'12'});assert.deepEqual(sent[1],['offer',{price:12,account_id:'7'}])
  }finally{globalThis.fetch=before.fetch;if(before.key===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=before.key}
})
test('journal des connexions : une entrée par personne toutes les 12 heures sur le même appareil',()=>{
  const kept=new Map(),store={getItem:k=>kept.get(k)??null,setItem:(k,v)=>kept.set(k,v)},t=1.8e12
  assert.deepEqual([loginDue('a',t,store),loginDue('a',t+3600000,store),loginDue('b',t,store),loginDue('a',t+13*3600000,store)],[true,false,true,true])
  assert.equal(loginDue('a',t,{getItem(){throw Error('fermé')}}),true)
})

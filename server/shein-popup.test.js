import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseHTML} from 'linkedom'

test('le panneau rouvre le bon espace, accepte un scan et permet de relire une commande en erreur',async()=>{
  const {window}=parseHTML(readFileSync(new URL('../extensions/shein/popup.html',import.meta.url),'utf8'))
  const doc=window.document,calls=[],stored=new Map([['parcel-space','alicia']])
  const state={connected:true,phase:'idle',orders:{phase:'partial',enabled:true,done:2,total:3,cursor:3,errors:[{ref:'GTEST000001',message:'À vérifier'}],recentParcels:[{tracking:'AA000011',order:'GTEST000001',carrier:'Exemple'}]}}
  const original={document:globalThis.document,chrome:globalThis.chrome,localStorage:globalThis.localStorage,setInterval:globalThis.setInterval}
  globalThis.document=doc
  Object.defineProperty(doc.getElementById('parcel-space'),'value',{writable:true,value:'ylann'})
  globalThis.localStorage={getItem:k=>stored.get(k)||null,setItem:(k,v)=>stored.set(k,v)}
  globalThis.setInterval=()=>0
  globalThis.chrome={runtime:{getManifest:()=>({version:'0.9.0'}),sendMessage:async message=>{calls.push(message);return {ok:true,state}}}}
  const flush=()=>new Promise(r=>setImmediate(r))
  try{
    await import('../extensions/shein/popup.js?integration');await flush()
    assert.equal(doc.getElementById('panel-parcels').hidden,false)
    assert.equal(doc.getElementById('parcel-space').value,'alicia')
    doc.getElementById('parcel-tracking').value='AA000011'
    doc.getElementById('parcel-form').dispatchEvent(new window.Event('submit',{cancelable:true}));await flush()
    assert.deepEqual(calls.at(-1),{action:'open_parcel',space:'alicia',tracking:'AA000011'})
    assert.match(doc.getElementById('parcel-recent').textContent,/AA000011.*Exemple/)
    doc.querySelector('[data-panel="orders"]').click()
    assert.equal(stored.get('shein-panel'),'orders')
    doc.querySelector('#orders-errors button').click();await flush()
    assert.deepEqual(calls.at(-1),{action:'orders_start',options:{mode:'targeted',reference:'GTEST000001'}})
  }finally{Object.assign(globalThis,original)}
})

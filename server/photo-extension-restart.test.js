import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'

const at=name=>new URL('../extensions/chat-photo/'+name,import.meta.url)
const robe='10000000-0000-4000-8000-000000000001',attempt='20000000-0000-4000-8000-000000000001',mine='30000000-0000-4000-8000-000000000001',later='30000000-0000-4000-8000-000000000002',token='40000000-0000-4000-8000-000000000001'
const area=(items={})=>({items,
  async get(keys){if(keys==null)return structuredClone(items);const out={};for(const k of [].concat(keys))if(k in items)out[k]=structuredClone(items[k]);return out},
  async set(values){Object.assign(items,structuredClone(values))},async remove(keys){for(const k of [].concat(keys))delete items[k]}})
// The background script of the extension in a fake Chrome that has just restarted: only the receipts on disk remain.
function browser(receipt){
  let time=1800000000000,listener
  const local=area(receipt?{['photo-send:'+robe]:receipt}:{}),session=area(),opened=[]
  const event={addListener(){}}
  const chrome={storage:{local,session},runtime:{id:'ext',onMessage:{addListener(f){listener=f}},onInstalled:event,onStartup:event,getManifest:()=>({version:'0'})},
    alarms:{create(){},onAlarm:event},action:{onClicked:event},scripting:{executeScript:async()=>[]},
    tabs:{query:async()=>[],get:async id=>({id,status:'loading'}),remove:async()=>{},update:async()=>{},reload:async()=>{},sendMessage:async()=>true,
      create:async tab=>{opened.push(tab.url);return {id:100+opened.length,windowId:1}},onRemoved:event,onUpdated:event}}
  class Clock extends Date{constructor(...a){super(...(a.length?a:[time]))}static now(){return time}}
  const context=vm.createContext({chrome,Date:Clock,URL,crypto,console,setTimeout,clearTimeout,setInterval,clearInterval,structuredClone,AbortSignal,fetch:async()=>{throw Error('réseau')},btoa,
    importScripts:(...files)=>{for(const f of files)vm.runInContext(readFileSync(at(f),'utf8'),context,{filename:f})}})
  context.globalThis=context;context.self=context
  vm.runInContext(readFileSync(at('background.js'),'utf8'),context,{filename:'background.js'})
  const sender={id:'ext',frameId:0,documentId:'doc',url:'https://vinted-stock.vercel.app/',tab:{id:1,windowId:1}}
  const ask=request=>new Promise(resolve=>{listener({type:'stock',request},sender,resolve)})
  return {ask,local,opened,wait:ms=>{time+=ms},status:async()=>{const r=await ask({action:'status',ids:[robe]});return (r.value||r)[robe]}}
}
const receipt=(extra={})=>({state:'sent',at:1799990000000,attemptId:attempt,path:'/c/abc-1',reference:mine,...extra})
const recover=reference=>({action:'recover-deposit',openExistingOnly:true,id:robe,sku:'SKU1',token,reference,minimum:2})

test('redémarrage du navigateur : la robe déjà envoyée est signalée à reprendre et sa conversation est rouverte',async()=>{
  const b=browser(receipt())
  assert.equal((await b.status()).needsDepositRecovery,true)
  const answer=await b.ask(recover(mine))
  assert.deepEqual(b.opened,['https://chatgpt.com/c/abc-1'])
  assert.equal((answer.value||answer).state,'sent')
  assert.notEqual((await b.status()).needsDepositRecovery,true,'la conversation est de nouveau suivie')
})
test('un second lancement de la même robe ne reprend pas la conversation avec le mauvais repère',async()=>{
  const b=browser(receipt())
  const answer=await b.ask(recover(later))
  assert.match(JSON.stringify(answer),/autre tentative/);assert.deepEqual(b.opened,[])
})
test('conversation introuvable pendant une heure : la robe redevient à relancer au lieu d’attendre pour toujours',async()=>{
  const b=browser(receipt({path:undefined,at:1700000000000}))
  assert.equal((await b.status()).state,'sent')
  b.wait(50*60000);assert.equal((await b.status()).state,'sent')
  b.wait(11*60000)
  const lost=await b.status()
  assert.equal(lost.state,'error');assert.match(lost.text,/redémarré/)
  assert.equal(b.local.items['photo-send:'+robe],undefined)
  assert.equal((await b.status()).state,'error')
})
test('une robe déposée ou terminée n’est jamais rouverte ni relancée',async()=>{
  for(const extra of [{state:'generated'},{state:'generated',deposited:2}]){
    const b=browser(receipt(extra))
    b.wait(5*3600000);await b.status();b.wait(5*3600000)
    assert.equal((await b.status()).state,'generated')
  }
})

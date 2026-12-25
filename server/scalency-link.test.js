import test from 'node:test'
import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
import {remote,remoteLine,remoteId,snapshot} from './scalency-api.js'
import {enableWebhook,receiveScalency,webhookEvents,webhookState} from './scalency-webhook.js'
import {refreshShopPage} from './shop-refresh.js'
import {preserveShopCovers} from './shop-covers.js'
import {shopBoard} from './shop-board.js'

process.env.SCALENCY_API_KEY||='test-local'
const field=(row,key)=>key.split('->>').reduce((v,k)=>v?.[k]??null,row)
// Petite base qui applique vraiment les filtres : une mauvaise condition se voit.
function fakeDb(tables){
  return {rpc:async()=>({data:null,error:null}),from(name){
    let rows=[...(tables[name]||=[])],patch=null,gone=false
    const q={
      select:()=>q,update:p=>{patch=p;return q},delete:()=>{gone=true;return q},order:()=>q,limit:n=>{rows=rows.slice(0,n);return q},
      eq:(k,v)=>{rows=rows.filter(r=>String(field(r,k))===String(v));return q},
      in:(k,v)=>{const plain=v.map(x=>String(x).replace(/\\(.)/g,'$1'));rows=rows.filter(r=>plain.includes(String(field(r,k))));return q},
      insert:async row=>tables[name].some(r=>r.id===row.id)?{error:{code:'23505'}}:(tables[name].push(row),{error:null}),
      upsert:async(added,{ignoreDuplicates}={})=>{for(const a of [added].flat()){const i=tables[name].findIndex(r=>a.id!==undefined?r.id===a.id:r.kind===a.kind&&r.account===a.account&&r.remote_id===a.remote_id)
        if(i<0)tables[name].push(a);else if(!ignoreDuplicates)tables[name][i]={...tables[name][i],...a}}return {data:[],error:null}},
      maybeSingle:async()=>{const {data}=await q;return {data:data[0]||null,error:null}},
      then:(ok,ko)=>{if(patch)for(const r of rows)Object.assign(r,patch);if(gone)tables[name]=tables[name].filter(r=>!rows.includes(r));return Promise.resolve({data:rows,error:null}).then(ok,ko)}
    }
    return q
  }}
}
const refused=status=>Object.assign(new Error('refus'),{status})
const secret='cle-de-test'
function event(type,data,key=secret,more={}){
  const timestamp=Math.floor(Date.now()/1000),body=JSON.stringify({id:'evt',type,timestamp,data,...more})
  return {headers:{'x-scalency-timestamp':String(timestamp),'x-scalency-signature':'sha256='+createHmac('sha256',key).update(body).digest('hex')},
    async *[Symbol.asyncIterator](){yield body}}
}
const linked=()=>({scalency_settings:[{id:'webhook',value:{secret,id:23}}],scalency_records:[],listing_drafts:[]})

test('publication terminée : la fiche passe en ligne même si l’annonce n’est pas encore lisible (404)',async()=>{
  const tables=linked()
  tables.listing_drafts.push({id:'f',state:'scheduled',fields:{account_id:'a'},payload:{scalency_job_id:'7'}})
  const read=async path=>{if(path==='jobs/7')return {id:7,account_id:'a',type:'publish',status:'done',new_item_id:'99',updated_at:'2026-12-21T10:00:00Z'};throw refused(404)}
  assert.deepEqual(await receiveScalency(event('job.done',{job:{id:7}}),fakeDb(tables),read),{received:true})
  assert.equal(tables.listing_drafts[0].state,'published');assert.equal(tables.listing_drafts[0].vinted_id,'99')
})
test('vente reçue : elle est gardée malgré une annonce illisible, et une panne n’est pas un refus',async()=>{
  const tables=linked(),db=fakeDb(tables)
  const order={id:'ag-1',account:'boutique',order_date:'2026-12-20T10:00:00Z',items:[{id:'l',vinted_id:'5'}]}
  const read=async path=>{if(path==='orders/ag-1')return order;throw refused(404)}
  assert.deepEqual(await receiveScalency(event('sale.created',{sale:{order_id:'ag-1',account_id:'a'}}),db,read),{received:true})
  assert.equal(tables.scalency_records[0].remote_id,'ag-1')
  assert.deepEqual(await receiveScalency(event('job.done',{job:{id:7}}),db,async()=>{throw refused(429)}),{received:true,deferred:true})
  assert.deepEqual(await receiveScalency(event('job.done',{}),{from:()=>{throw Object.assign(new Error('base'),{code:'x'})}}),{received:false,deferred:true})
})
test('25/12/2026 : une rafale de messages ne relit la liste qu’une fois, et la lecture reste courte',async()=>{
  const tables={...linked(),scalency_sync:[{kind:'conversations',updated_at:new Date(Date.now()-600000).toISOString()}]}
  const db=fakeDb(tables),asked=[]
  const read=async(path,options={})=>{asked.push([path,options.query?.view||'liste',options.timeoutMs,options.retries]);return {data:[],total:0,has_more:false}}
  const message=ago=>event('message.new',{conversation:{id:'c1'}},secret,{created_at:new Date(Date.now()-ago).toISOString()})
  // Premier message : la dernière lecture date de dix minutes, la liste est relue (lecture bornée à 6 s, sans relance).
  assert.deepEqual(await receiveScalency(message(30000),db,read),{received:true})
  assert.deepEqual(asked,[['conversations','liste',6000,0],['conversations','unread',6000,0]])
  // Deuxième message de la même rafale, né avant cette lecture : elle l'a déjà rapporté, rien n'est redemandé.
  assert.deepEqual(await receiveScalency(message(20000),db,read),{received:true})
  assert.equal(asked.length,2)
  // Un message né après la dernière lecture la relance.
  tables.scalency_sync[0].updated_at=new Date(Date.now()-60000).toISOString()
  assert.deepEqual(await receiveScalency(message(1000),db,read),{received:true})
  assert.equal(asked.length,4)
  // Sans date dans l'événement : relecture, comme avant.
  tables.scalency_sync[0].updated_at=new Date().toISOString()
  assert.deepEqual(await receiveScalency(event('message.new',{}),db,read),{received:true})
  assert.equal(asked.length,6)
})
test('le code d’erreur de Scalency est gardé avec le refus',async()=>{
  const fetcher=async()=>new Response(JSON.stringify({error:{code:'compte_indisponible',message:'Compte hors ligne.'}}),{status:409,headers:{'Content-Type':'application/json'}})
  await assert.rejects(remote('items',{method:'POST',body:{},fetcher}),e=>e.status===409&&e.code==='compte_indisponible'&&e.message==='Compte hors ligne.')
})
test('une fausse signature reste refusée',async()=>{
  await assert.rejects(receiveScalency(event('job.done',{job:{id:7}},'autre'),fakeDb(linked()),()=>assert.fail('rien à lire')),e=>e.status===401)
})
test('notifications coupées chez Scalency : le site le dit puis les réactive sans doublon',async()=>{
  const tables=linked(),db=fakeDb(tables),calls=[]
  let hooks=[{id:23,active:false,disabled_at:'2026-12-01T09:14:34Z',disabled_reason:'20 échecs'}]
  const request=async(path,{method='GET',body}={})=>{
    if(method==='GET')return {data:hooks}
    calls.push(method+' '+path)
    if(method==='POST'){assert.deepEqual(body.events,webhookEvents);hooks=[...hooks,{id:24,active:true}];return {id:24,secret:'neuf'}}
    hooks=hooks.filter(h=>path!=='webhooks/'+h.id);return {}
  }
  assert.deepEqual(await webhookState(db,request),{webhook:false,cut:true,since:'2026-12-01T09:14:34Z',reason:'20 échecs'})
  assert.equal((await enableWebhook(db,request)).active,true)
  assert.deepEqual(tables.scalency_settings[0].value,{secret:'neuf',id:24})
  assert.deepEqual(calls,['POST webhooks','DELETE webhooks/23'])
  assert.deepEqual(await webhookState(db,request),{webhook:true})
  await enableWebhook(db,request);assert.equal(calls.length,2)
  // Scalency injoignable : ni fausse alerte, ni deuxième adresse créée à l'aveugle.
  const down=async()=>{throw refused(504)}
  assert.equal((await webhookState(db,down)).webhook,true)
  await assert.rejects(enableWebhook(db,down),e=>e.status===503)
})

const jobs=(from,count)=>Array.from({length:count},(_,i)=>({id:from-i,account_id:'a',type:'publish',status:'done',new_item_id:String(9000+from-i),updated_at:'2026-12-01T10:00:00Z',done_at:'2026-12-01T10:00:00Z'}))
function feed(list,size=2){
  const asked=[];let fail=null
  const request=async(_kind,{query})=>{
    const start=Number(query.cursor||0);asked.push(start)
    if(fail===start){fail=null;throw refused(429)}
    const more=start+size<list.length
    return {data:list.slice(start,start+size),has_more:more,next_cursor:more?String(start+size):null}
  }
  return {asked,request,failAt:n=>{fail=n}}
}
async function pass(db,{request},source='publications'){let cursor='';do{cursor=(await refreshShopPage(db,source,cursor,true,request)).next}while(cursor)}
test('les publications déjà connues ne sont plus toutes relues, et une lecture interrompue reprend où elle s’est arrêtée',async()=>{
  const tables={scalency_settings:[],scalency_records:[],listing_drafts:[{id:'f',state:'scheduled',fields:{account_id:'a'},payload:{scalency_job_id:'3'}}]}
  const db=fakeDb(tables),list=jobs(8,8),source=feed(list)
  source.failAt(4)
  await assert.rejects(pass(db,source));assert.deepEqual(source.asked,[0,2,4])
  source.asked.length=0;await pass(db,source)
  assert.deepEqual(source.asked,[0,4,6]);assert.equal(tables.scalency_records.length,8)
  // La fiche dont la publication est terminée est mise à jour pendant cette lecture.
  assert.equal(tables.listing_drafts[0].state,'published')
  source.asked.length=0;await pass(db,source);assert.deepEqual(source.asked,[0])
  list.unshift(...jobs(11,3));source.asked.length=0;await pass(db,source)
  assert.deepEqual(source.asked,[0,2,4]);assert.equal(tables.scalency_records.length,11)
  // Une coupure après une page nouvelle : la suite n'est pas oubliée au passage suivant.
  list.unshift(...jobs(16,5));source.failAt(4);await assert.rejects(pass(db,source));await pass(db,source)
  assert.equal(tables.scalency_records.length,16)
  tables.scalency_settings[0].value.fullAt='2026-12-01T00:00:00Z';source.asked.length=0;await pass(db,source)
  assert.equal(source.asked.length,8)
})

test('une lecture coupée est redemandée une fois, une écriture jamais, et l’erreur est compréhensible',async()=>{
  let calls=0
  const flaky=async()=>{calls++;if(calls===1)throw new TypeError('fetch failed');return new Response('{"id":1}')}
  assert.deepEqual(await remote('me',{fetcher:flaky,retryDelay:0}),{id:1})
  calls=0
  const broken=async()=>{calls++;throw new TypeError('fetch failed')}
  await assert.rejects(remote('items',{method:'POST',body:{},fetcher:broken,retryDelay:0}),e=>e.status===504&&/peut-être/.test(e.message));assert.equal(calls,1)
  calls=0
  await assert.rejects(remote('orders',{fetcher:async()=>{calls++;throw new DOMException('late','TimeoutError')},retryDelay:0}),e=>e.status===504&&/ne répond pas/.test(e.message));assert.equal(calls,1)
  calls=0
  await assert.rejects(remote('orders',{fetcher:async()=>{calls++;return new Response('{}',{status:503})},retryDelay:0}),e=>e.status===503);assert.equal(calls,2)
})
test('lot : l’identifiant « lot: » est accepté et les articles pas encore lus sont signalés',()=>{
  assert.equal(remoteLine('lot:24012345678:2'),'lot:24012345678:2')
  assert.throws(()=>remoteLine('../autre'));assert.throws(()=>remoteId('lot:1'))
  const order=snapshot('orders',{id:'ag-1',account:'boutique',order_date:'2026-12-20T10:00:00Z',normalized_status:'label_sent',state:'ready',bundle:true,bundle_count:3,items:[{id:'lot:1',title:'Robe'}]}).payload
  const board=orders=>shopBoard({accounts:[],inventory:[],jobs:[],orders,references:{lines:[],manual:[],archive:[],products:[]},drafts:[]}).sales[0]
  assert.equal(board([order]).unread,2);assert.equal(board([{...order,bundle_count:1}]).unread,undefined)
})
test('un compte banni chez Scalency garde cette information dans la copie du site',()=>{
  assert.equal(snapshot('accounts',{id:'a',login:'x',linked:true,banned:true,banned_why:'Banni par Vinted'}).payload.banned,true)
})
test('une photo introuvable n’est redemandée qu’une fois par jour, même les jours suivants',async()=>{
  const tables={scalency_settings:[{id:'dressing-cover:a:5',value:{id:'5',account:'a',checkedAt:'2026-12-01T00:00:00Z'}}]},db=fakeDb(tables)
  let calls=0
  const request=async()=>{calls++;throw refused(404)}
  const read=at=>preserveShopCovers(db,[{id:'5',account_id:'a',status:'active',sale:null}],request,at)
  await read('2026-12-21T10:00:00Z');await read('2026-12-21T10:05:00Z');assert.equal(calls,1)
  await read('2026-12-22T11:00:00Z');assert.equal(calls,2)
})

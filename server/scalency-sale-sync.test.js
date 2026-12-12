import test from 'node:test'
import assert from 'node:assert/strict'
import {writeSaleSku} from './scalency-sale-sync.js'
import {saveOrderPage} from './scalency-order-store.js'
import {saleBucket,printableLabel} from '../src/lib/shopView.js'
import {shippable} from './scalency-api.js'
import {preferOrder} from '../src/lib/scalencyOrderStatus.js'

const user={remote_id:'vt-7',payload:{login:'alice'}}
const base={id:'ag-1',account:'alice',normalized_status:'label_sent',state:'ready',has_label:true,order_date:'2026-11-20',items:[{id:'ag-1-1',sku:null}]}
const input={kind:'sale',account:'alice',id:'ag-1',line:'ag-1-1',sku:'SKU-M'}
function database(prior=[]){
  const writes=[],refs=[]
  return {writes,refs,from(table){
    if(table==='scalency_records')return {
      select:()=>({eq:(_key,value)=>value==='accounts'?{data:[user]}:{in:()=>({data:prior})}}),
      upsert:async rows=>{writes.push(...rows);return {error:null}}
    }
    return {select:()=>({in:()=>({data:[]})}),upsert:rows=>({select:()=>{refs.push(...rows);return {data:rows}}})}
  }}
}
function provider(params={}){
  let order=structuredClone(base)
  if(params.external)order.items[0].sku=params.external
  const writes=[]
  const request=async(path,options)=>{
    if(path==='orders/ag-1')return order
    assert.equal(path,'item-refs');assert.equal(options.method,'POST');writes.push(options.body)
    if(params.fail)throw Error('indisponible')
    if(!params.stale)order={...order,items:[{...order.items[0],sku:'SKU-M'}]}
    return {data:[{item_id:params.wrong?'other':'ag-1-1',sku:'SKU-M',account_id:'vt-7'}]}
  }
  return {request,writes}
}
test('le SKU sans numéro d’annonce est confirmé par la relecture de la ligne et réessayer est idempotent',async()=>{
  const db=database(),api=provider()
  const ack=await writeSaleSku(db,input,api.request)
  assert.equal(ack.cachePending,false);assert.equal(ack.sku,'SKU-M')
  assert.deepEqual(api.writes,[{items:[{item_id:'ag-1-1',account_id:'vt-7',sku:'SKU-M'}]}])
  assert.equal(db.writes[0].payload.items[0].sku,'SKU-M');assert.equal(db.refs[0].value.sku,'SKU-M')
  assert.equal((await writeSaleSku(db,input,api.request)).already,true);assert.equal(api.writes.length,1)
})
test('un compte incorrect, un accusé ambigu ou une relecture différente ne confirment aucun SKU',async()=>{
  for(const options of [{fail:true},{stale:true},{wrong:true}]){
    const db=database(),api=provider(options)
    await assert.rejects(writeSaleSku(db,input,api.request));assert.deepEqual(db.writes,[]);assert.deepEqual(db.refs,[])
  }
  const api=provider()
  await assert.rejects(writeSaleSku(database(),{...input,account:'bob'},api.request));assert.equal(api.writes.length,0)
  await assert.rejects(writeSaleSku(database(),{...input,line:'other'},api.request));assert.equal(api.writes.length,0)
  const external=provider({external:'CONFIRME'})
  assert.equal((await writeSaleSku(database(),input,external.request,{backfill:true})).conflict,true)
  assert.equal(external.writes.length,0)
})
test('la liste des annulations ferme la vente, même si le relevé général arrive incomplet ou plus ancien',async()=>{
  let db=database()
  const prior={...base,status_updated_at:'2026-11-27',status_fr:'Vente annulée par la vendeuse'}
  assert.equal(saleBucket(prior),'closed');assert.equal(shippable(prior),false)
  db=database([{account:'alice',remote_id:base.id,payload:prior}])
  await saveOrderPage(db,[{...base,items:undefined,status_updated_at:'2026-11-26'}])
  const stored=db.writes[0].payload
  assert.equal(stored.normalized_status,'cancelled');assert.deepEqual(stored.items,base.items);assert.equal(printableLabel(stored),false)
  assert.equal(preferOrder(prior,{...base,status_updated_at:prior.status_updated_at}),true)
  db=database([{account:'alice',remote_id:base.id,payload:base}])
  const summary=await saveOrderPage(db,[base],undefined,{cancelled:true})
  assert.equal(summary.statusChanged,1);assert.equal(db.writes[0].payload.normalized_status,'cancelled')
  assert.equal(saleBucket({...base,items:[{state:'canceled'}]}),'closed')
  assert.notEqual(saleBucket({...base,status:'label_sent',items:[{state:'cancelled'},{state:'ready'}]}),'closed')
})

test('à date égale, une version plus détaillée ne remet pas une vente expédiée « à envoyer »',()=>{
  const at='2026-12-10T10:00:00Z',v=(status,n)=>({order_date:at,normalized_status:status,items:Array.from({length:n},(_,i)=>({id:i}))})
  assert.equal(preferOrder(v('label_sent',2),v('shipped',1)),false)
  assert.equal(preferOrder(v('label_sent',2),v('label_sent',0)),true)
  assert.equal(preferOrder(v('label_sent',0),v('label_sent',2)),false)
  assert.equal(preferOrder(v('cancelled',0),v('label_sent',2)),true)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createClient} from '@supabase/supabase-js'
import {collect} from '../tools/shein-collector/collector.mjs'
import {validateCollection,preserveSizeReadings} from '../server/collector.js'
import {recordCollection} from '../server/shein-quotes.js'
import {allocationPool} from '../server/preparation-allocation.js'
import {assessPreparation,replacementId} from '../server/preparation-eligibility.js'
import {taskDetails} from '../server/shein-preparations.js'
import {guardSupplierSend} from '../server/shein-publication-guard.js'
import {runLotEntry} from '../server/scalency-lots.js'

const {chromium}=createRequire(new URL('../tools/shein-collector/package.json',import.meta.url))('playwright-core')
const sku='sz9901234567',supplierId='7654321',productId='10000000-0000-4000-8000-000000000001'
const task={id:'20000000-0000-4000-8000-000000000002',product_id:productId,sku,size_label:'L',account:'vt-test'}
const request={input:'https://fr.shein.com/Robe-test-p-'+supplierId+'.html',expected_supplier_id:supplierId,expected_sku:sku}

// The same product is read through the catalogue, an already allocated task and a pending publication.
function fixture(){
  const history=new Map(),state={product:null}
  const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
    const u=new URL(url),q=u.searchParams,table=u.pathname.split('/').pop()
    if(table==='catalog_observations')return Response.json([])
    if(table==='catalog_collection_jobs')return Response.json([{id:'verification-already-requested'}])
    if(table==='shein_preparations'){
      if(q.get('id')==='in.('+replacementId(task.id)+')')return Response.json([])
      assert.equal(q.get('id'),'eq.'+task.id)
      return Response.json(task)
    }
    if(table==='catalog_products'){
      assert.equal(q.get('supplier_id'),'in.('+supplierId+')')
      return Response.json([{id:productId,supplier_id:supplierId}])
    }
    if(table==='catalog_product_summary'||table==='scalency_product_library'){
      if(q.get('id')==='in.('+productId+')')return Response.json([state.product])
      assert.equal(q.get('id'),'eq.'+productId)
      return Response.json(state.product)
    }
    if(table==='catalog_product_meta')return Response.json({category:'robe',sale_price:54.90})
    if(table==='catalog_settings')return Response.json(null)
    assert.equal(table,'scalency_settings')
    if(init.method==='POST'){
      for(const row of JSON.parse(init.body))if(!history.has(row.id))history.set(row.id,row)
      return new Response(null,{status:201})
    }
    const id=q.get('id')
    if(id==='like.supplier-catalog-entry:%')return Response.json([{id:'supplier-catalog-entry:product:'+supplierId}])
    if(id==='eq.shein-distribution-rules-v1')return Response.json({value:{maxCost:80,allocationHours:10,publicationHours:2}})
    if(id?.startsWith('eq.'))return Response.json(null)
    return Response.json([...history.values()].filter(r=>r.id.startsWith(id.slice(5,-1))))
  }}})
  return {state,db}
}

test('la répartition directe utilise ses filtres et la publication conserve son contrôle de prix',async()=>{
  const browser=await chromium.launch({channel:process.env.TEST_PACKET_BROWSER||'chrome',headless:true})
  try{
    const page=await browser.newPage()
    await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`
      <h1>Robe longue bordeaux de soirée</h1><h2>Couleur : Bordeaux</h2>
      <button aria-label="Copier le SKU ${sku}">Copier</button>
      <strong id="productMainPriceId">9,00 €</strong><section role="radiogroup" aria-label="Taille">
      <button role="radio">38 (M)</button><button role="radio">40/42 (L)</button></section>
      <script>const sizes=[...document.querySelectorAll('[role=radio]')];
        sizes.forEach((s,i)=>s.onclick=()=>{sizes.forEach(x=>x.setAttribute('aria-checked',String(s===x)));
          productMainPriceId.textContent=i?'25,00 €':'24,50 €'})</script>`}))
    const raw=await collect(page,request)
    assert.equal(raw.error,undefined)
    assert.deepEqual(raw.sizes.map(s=>Number(s.quote.price)),[24.5,25])
    let {state,db}=fixture()
    const now=Date.now(),hour=3600000
    async function save(m,l,at,prior=state.product){
      const sample=structuredClone(raw)
      sample.observed_at=new Date(at).toISOString()
      for(const [index,price] of [m,l].entries()){
        Object.assign(sample.sizes[index].quote,{price,display:price.toFixed(2).replace('.',',')+' €'})
      }
      const valid=validateCollection(sample,request,at)
      const enriched=await recordCollection(db,preserveSizeReadings(valid,prior),prior)
      state.product={...enriched,id:productId,category:'robe',collection_status:'completed',last_checked_at:enriched.observed_at}
    }
    async function verify(reason){
      const product=state.product
      const pool=allocationPool([product],[],'L')
      assert.equal(pool.pool.length,1)
      const limited=allocationPool([product],[],'L',{maxPrice:25,maxRise:null})
      assert.equal(limited.pool.length,product.sizes[1].price>25?0:1)
      assert.equal(assessPreparation(task,new Map([[productId,product]]),now).reason||null,reason)
      const info=await taskDetails(db,task.id,false)
      // Ceiling and spread between sizes apply from the fiche on (the robe says why before any photo is made);
      // a stale or unverified price is checked again only at publication.
      assert.equal(info.rule_reason,['ceiling','spread'].includes(reason)?reason:null)
      assert.equal(info.recorded_purchase_price,product.sizes[1].price)
      let sent=false,outcome
      await runLotEntry({
        prepare:()=>guardSupplierSend(db,{id:task.id,fields:{sku,size_text:'L',price:54.90}},{product}),
        authorizeSend:()=>true,publish:async()=>{sent=true;return {job:{id:'fixture-job'}}},
        finish:status=>{outcome=status}
      })
      assert.equal(sent,!reason)
      // A stale reading waits for the new SHEIN reading instead of returning the listing to the drafts.
      assert.equal(outcome,reason?(reason==='unverified'?'pending':'failed'):'queued')
    }
    await save(24.5,25,now-30000)
    await verify(null)
    await save(24.5,25.01,now-20000)
    await verify('ceiling')
    assert.equal(allocationPool([state.product],[],'M').pool.length,1)
    await save(19.99,25,now-15000)
    await verify('spread')
    await save(20,25,now-10000)
    await verify(null)
    state.product.sizes[1].price_observed_at=new Date(now-3*hour).toISOString()
    assert.equal(allocationPool([state.product],[],'L').pool.length,1)
    assert.equal((await taskDetails(db,task.id,false)).recorded_purchase_price,25)
    await assert.rejects(guardSupplierSend(db,{fields:{sku,size_text:'L',price:54.90}},{product:state.product}),/Envoi en pause/)
    const oldQuote=new Date(now-12*hour-60000).toISOString()
    state.product.sizes[1].price_observed_at=oldQuote
    await verify('unverified')
    // Product-level freshness/price cannot renew the evidence for the selected size.
    assert.equal(state.product.price,9)
    ;({state,db}=fixture())
    await save(20,18.99,now-30000)
    await save(20,23.99,now-20000)
    await verify(null)
    await save(20,24,now-10000)
    await verify('history')
  }finally{await browser.close()}
})

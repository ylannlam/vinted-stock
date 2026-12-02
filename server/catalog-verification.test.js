import {catalogFixture} from '../tests/manual-catalog-db.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {verificationReference} from '../src/lib/catalogVerification.js'
import {handleLibraryAction} from './library.js'

const user={id:'00000000-0000-4000-8000-000000000001'}
function dress(i) {
  const supplier_id=String(260326280+i)
  return {id:'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),supplier_id,
    supplier_url:'https://fr.shein.com/Robe-p-'+supplier_id+'.html?source=shop',
    supplier_sku:'sz250925154294455'+String(i).padStart(2,'0')}
}

test('verification pins the supplier URL to its ID and requires an identifiable supplier SKU',()=>{
  const product=dress(0)
  const ref=verificationReference(product)
  assert.equal(ref.expected_sku,product.supplier_sku)
  assert.equal(ref.expected_supplier_id,product.supplier_id)
  assert.equal(ref.input,product.supplier_url.split('?')[0])
  assert.equal(verificationReference({...product,supplier_id:'111111'}),null)
  for(const supplier_sku of [null,'','N/A','inconnu','42',product.supplier_id]){
    assert.equal(verificationReference({...product,supplier_sku}),null)
  }
  const linked={...product,supplier_sku:null,catalog_sku_links:[{sku:product.supplier_sku}]}
  assert.deepEqual(verificationReference(linked),ref)
  assert.equal(verificationReference({...linked,catalog_sku_links:[...linked.catalog_sku_links,{sku:'sw123456789'}]}),null)
  assert.equal(verificationReference({...product,supplier_sku:'legacy-A2',last_checked_at:'2026-01-01'}).expected_sku,'legacy-A2')
})

test('full verification paginates, skips active SKU and product jobs, and queues completed products again',async()=>{
  const products=Array.from({length:53},(_,i)=>dress(i+1))
  products[1].supplier_sku=null
  const jobs=[
    {reference_key:'sku:'+products[0].supplier_sku,status:'running'},
    {reference_key:'sku:older',expected_supplier_id:products[2].supplier_id,status:'queued'},
    {reference_key:'sku:linked',product_id:products[3].id,status:'running'},
    {reference_key:'product:'+products[4].supplier_id,status:'completed'},
  ]
  const batches=[]
  const db={
    from(table){
      if(table!=='catalog_collection_jobs')return catalogFixture({
        catalog_products:products,scalency_settings:products.map(p=>({id:'supplier-catalog-entry:product:'+p.supplier_id})),
      }).from(table)
      assert.equal(table,'catalog_collection_jobs')
      return {select(){return this},in(field,statuses){assert.equal(field,'status');assert.deepEqual(statuses,['queued','running']);return this},
        or(query){return {data:jobs.filter(j=>['queued','running'].includes(j.status)&&[j.reference_key,j.expected_supplier_id,j.product_id].some(value=>value&&query.includes(value)))}}}
    },
    async rpc(name,{p_refs,p_source,p_user}){
      assert.equal(name,'library_add_references');assert.equal(p_source,'manual');assert.equal(p_user,user.id)
      batches.push(p_refs)
      jobs.push(...p_refs.map(ref=>({...ref,status:'queued'})))
      return {data:p_refs.length}
    }
  }
  const run=after=>handleLibraryAction(db,user,{action:'library-verify',after})
  const first=await run(null)
  assert.deepEqual(first,{next:products[49].id,queued:46,active:3,skipped:1})
  assert.deepEqual(await run(first.next),{next:null,queued:3,active:0,skipped:0})
  assert.deepEqual(await run(null),{next:first.next,queued:0,active:49,skipped:1})
  assert.equal(batches.length,2)
  assert.ok(batches[0].some(r=>r.expected_sku===products[4].supplier_sku))
  await assert.rejects(run('bad-cursor'),/invalide/)
})

import {catalogFixture} from '../tests/manual-catalog-db.js'
import {manualProductIds,manualCatalogRows,registerCatalogRefs} from './manual-catalog.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {removeCatalogDresses,removalPage} from './catalog-removal.js'
import {visibleCatalog} from '../src/lib/catalogRemoval.js'

function fixture(){
  const products=[
    {id:'p1',title:'Robe longue',supplier_sku:'  '},
    {id:'p2',title:'Party dress',supplier_sku:null,linked_skus:1},
    {id:'p3',title:'Robe droite',category:'ensemble'},
    {id:'p4',title:'Robe courte',supplier_sku:'00042'},
    {id:'p5',title:'Robe à col'},
    {id:'p6',title:'Gala',category:'robe'},
  ]
  const links=[{product_id:'p2',sku:'linked'}]
  const posted=[
    {id:'7',account_id:'a',title:'Robe bleue',sku:null},
    {id:'7',account_id:'b',title:'Evening dress',sku:'store-sku'},
    {id:'9',account_id:'a',product_id:'p1',title:'Robe longue'},
    {id:'10',account_id:'a',product_id:'p5',sku:'sku-p5'},
    {id:'11',account_id:'a',title:'Jupe courte'},
  ]
  const markers=[{id:'other-setting',value:{}}]
  const db=catalogFixture({catalog_products:products,scalency_product_library:products,catalog_sku_links:links,
    scalency_posted_catalog:posted,scalency_settings:markers})
  const register=async rows=>{for(const p of rows)p.supplier_id=p.id;await registerCatalogRefs(db,rows.map(p=>({reference_key:'product:'+p.id,input:p.id})))}
  const preview=()=>removeCatalogDresses(db,{id:'admin'},{action:'catalog-preview-dresses'})
  const confirm=token=>removeCatalogDresses(db,{id:'admin'},{action:'catalog-remove-dresses',token})
  const visible=async()=>visibleCatalog(await manualCatalogRows(db,await manualProductIds(db)),(await removalPage(db,0)).removed_keys)
  return {products,links,posted,markers,db,register,preview,confirm,visible}
}

test('previews without writing, deduplicates linked dresses, and only removes eligible catalog cards',async()=>{
  const f=fixture()
  await f.register(f.products)
  const before=await f.preview()
  assert.equal(before.count,2)
  assert.equal(f.markers.length,7)
  assert.equal((await f.visible()).products.length,6)
  assert.deepEqual(await f.confirm(before.token),{removed:2})
  const after=await f.visible()
  assert.deepEqual(after.products.map(p=>p.id),['p2','p3','p4','p5'])
  assert.deepEqual(after.posted.map(p=>[p.account_id,p.id]),[['a','10']])
  assert.equal(f.posted.length,5)
  assert.equal((await f.preview()).count,0)
  await assert.rejects(f.confirm(before.token),e=>e.status===409)
})

test('refuses a stale confirmation even if the total is unchanged; protects a concurrent SKU on subsequent reads',async()=>{
  const f=fixture()
  await f.register(f.products)
  const before=await f.preview()
  f.products[0].supplier_sku='SHEIN-001'
  f.products.push({id:'new',title:'Robe midi'})
  await f.register([f.products.at(-1)])
  assert.equal((await f.preview()).count,before.count)
  await assert.rejects(f.confirm(before.token),e=>e.status===409)
  assert.equal(f.markers.length,8)
  await f.confirm((await f.preview()).token)
  f.links.push({product_id:'new',sku:'linked-after-confirmation'})
  assert.ok((await f.visible()).products.some(p=>p.id==='new'))
  await assert.rejects(f.confirm(''),e=>e.status===400)
})

test('counts and removes candidates past the first 500 rows',async()=>{
  const f=fixture()
  f.products.push(...Array.from({length:501},(_,i)=>({id:'extra'+i,title:'Robe'})))
  await f.register(f.products)
  const preview=await f.preview()
  assert.equal(preview.count,503)
  await f.confirm(preview.token)
  assert.equal((await f.preview()).count,0)
})

test('starts empty with historical products present; only explicit references enter the catalog',async()=>{
  const f=fixture()
  assert.deepEqual(await manualProductIds(f.db),[])
  assert.equal((await f.visible()).posted.length,0)
  await registerCatalogRefs(f.db,[{reference_key:'sku:linked',input:'LINKED'}])
  assert.deepEqual(await manualProductIds(f.db),['p2'])
  f.products.push({id:'robot-only',title:'Robe',supplier_sku:'auto'})
  assert.deepEqual(await manualProductIds(f.db),['p2'])
  await f.register([f.products[1]])
  assert.deepEqual(await manualProductIds(f.db),['p2'])
})

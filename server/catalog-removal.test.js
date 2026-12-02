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
  const tables={scalency_product_library:products,catalog_sku_links:links,scalency_posted_catalog:posted,scalency_settings:markers}
  const db={from(table){
    const rows=tables[table]
    return {select(){return this},order(){return this},like(_,pattern){this.prefix=pattern.slice(0,-1);return this},
      range(a,b){const items=rows.filter(r=>!this.prefix||r.id.startsWith(this.prefix));return {data:items.slice(a,b+1),count:items.length}},
      upsert(batch,options){assert.equal(table,'scalency_settings');assert.ok(options.ignoreDuplicates)
        for(const row of batch)if(!markers.some(x=>x.id===row.id))markers.push(row)
        return {data:null}}
    }
  }}
  const preview=()=>removeCatalogDresses(db,{id:'admin'},{action:'catalog-preview-dresses'})
  const confirm=token=>removeCatalogDresses(db,{id:'admin'},{action:'catalog-remove-dresses',token})
  const visible=async()=>visibleCatalog({products,posted,links},(await removalPage(db,0)).removed_keys)
  return {products,links,posted,markers,preview,confirm,visible}
}

test('previews without writing, deduplicates linked dresses, and only removes eligible catalog cards',async()=>{
  const f=fixture(),before=await f.preview()
  assert.equal(before.count,3)
  assert.equal(f.markers.length,1)
  assert.equal((await f.visible()).products.length,6)
  assert.deepEqual(await f.confirm(before.token),{removed:3})
  const after=await f.visible()
  assert.deepEqual(after.products.map(p=>p.id),['p2','p3','p4','p5'])
  assert.deepEqual(after.posted.map(p=>[p.account_id,p.id]),[['b','7'],['a','10'],['a','11']])
  assert.equal(f.posted.length,5)
  assert.equal((await f.preview()).count,0)
  await assert.rejects(f.confirm(before.token),e=>e.status===409)
})

test('refuses a stale confirmation even if the total is unchanged; protects a concurrent SKU on subsequent reads',async()=>{
  const f=fixture(),before=await f.preview()
  f.products[0].supplier_sku='SHEIN-001'
  f.products.push({id:'new',title:'Robe midi'})
  assert.equal((await f.preview()).count,before.count)
  await assert.rejects(f.confirm(before.token),e=>e.status===409)
  assert.equal(f.markers.length,1)
  await f.confirm((await f.preview()).token)
  f.links.push({product_id:'new',sku:'linked-after-confirmation'})
  assert.ok((await f.visible()).products.some(p=>p.id==='new'))
  await assert.rejects(f.confirm(''),e=>e.status===400)
})

test('counts and removes candidates past the first 500 rows',async()=>{
  const f=fixture()
  f.products.push(...Array.from({length:501},(_,i)=>({id:'extra'+i,title:'Robe'})))
  const preview=await f.preview()
  assert.equal(preview.count,504)
  await f.confirm(preview.token)
  assert.equal((await f.preview()).count,0)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {performanceByProduct,byPerformance} from './allocation-performance.js'
import {allocationPool,allocationScope} from './preparation-allocation.js'
import {noPriceFilters} from './catalog-allocation-filters.js'

const skus=new Map([['a','A'],['b','B'],['c','C'],['d','D']])
test('score moitié ventes, moitié vues par jour, sur tous les comptes',()=>{
  const stats=performanceByProduct([
    {sku:'A',views:'300',favourites:'10',sold:'false',age:'3'},   // très vue, pas vendue
    {sku:'b',views:'20',favourites:'0',sold:'true',age:'10'},     // vendue
    {sku:'B',views:'15',favourites:'1',sold:'false',age:'10'},    // même robe sur un autre compte
    {sku:'C',views:'5',favourites:'0',sold:'false',age:'20'},     // faible
    {sku:'Z',views:'999',sold:'true',age:'1'},                    // hors catalogue : ignorée
  ],skus)
  assert.equal(stats.get('B').listings,2)
  assert.equal(stats.get('B').sales,1)
  assert.equal(stats.has('Z'),false)
  assert.ok(stats.get('A').score>stats.get('C').score)
  assert.ok(stats.get('B').score>stats.get('C').score)
  assert.equal(stats.get('A').tier,0)
  assert.equal(stats.get('B').tier,0)
  assert.equal(stats.get('C').tier,2)
})
test('âge manquant : la date de publication sert, au moins un jour',()=>{
  const now=Date.parse('2026-12-10T12:00:00Z')
  const stats=performanceByProduct([{sku:'A',views:'100',published:'2026-12-05T12:00:00Z'},{sku:'C',views:'100',published:'2026-12-10T11:00:00Z'}],skus,now)
  assert.equal(stats.get('A').interest,20)
  assert.equal(stats.get('C').interest,100)
})
test('ordre : celles qui marchent, puis jamais publiées, puis les faibles',()=>{
  const product=(id,performance,created)=>({product:{id,created_at:created,performance}})
  const items=[product('weak',{tier:2,score:0.1},'1'),product('new',null,'2'),product('top',{tier:0,score:0.9},'3'),product('good',{tier:0,score:0.6},'4')]
  items.sort(byPerformance((a,b)=>a.product.created_at.localeCompare(b.product.created_at)))
  assert.deepEqual(items.map(i=>i.product.id),['top','good','new','weak'])
})
test('la répartition accepte et applique « Les plus vues et vendues d’abord »',()=>{
  assert.deepEqual(allocationScope({order:'performance'}),{order:'performance'})
  const make=(n,performance)=>({id:'10000000-0000-4000-8000-'+String(n).padStart(12,'0'),supplier_id:String(n),supplier_sku:'SZ'+n,color:'Noir',category:'Robes',title:'Robe '+n,
    sizes:[{size:'L',availability:'available'}],created_at:'2026-01-0'+n,performance})
  const products=[make(1,null),make(2,{tier:2,score:0.2}),make(3,{tier:0,score:0.8})]
  const {pool}=allocationPool(products,[],'L',noPriceFilters,{scope:{order:'performance'}})
  assert.deepEqual(pool.map(p=>p.product.supplier_sku),['SZ3','SZ1','SZ2'])
})

test('relecture Codex : âge null, robes sans interaction, SKU en double',async()=>{
  const now=Date.parse('2026-12-10T12:00:00Z')
  const late=performanceByProduct([{sku:'A',views:'30',age:null,published:'2026-11-10T12:00:00Z'}],skus,now)
  assert.equal(late.get('A').interest,1)
  const flat=performanceByProduct([{sku:'A',views:'0',favourites:'0',sold:'false',age:'5'},{sku:'C',views:'0',favourites:'0',sold:'false',age:'5'}],skus,now)
  assert.equal(flat.get('A').tier,2)
  const {attachPerformance,clearPerformanceCache}=await import('./allocation-performance.js')
  clearPerformanceCache()
  const listings=[{sku:'DUP',views:'50',sold:'true',age:'2'},{sku:'ALIAS-1',product_id:'p3',views:'80',sold:'true',age:'2'},{sku:'SOLO',product_id:'p4',views:'1',age:'9'},
    {sku:null,product_id:'p3',views:'40',sold:'true',age:'4'}] // posted without SKU, linked by its draft
  const keys=[{sku:'alias-1',product_id:'p3'},{sku:'solo',product_id:'p4'}] // « dup » names two dresses: absent from the keys
  const query=table=>{const q={select:()=>q,eq:()=>q,order:()=>q,in:(_,list)=>Promise.resolve({data:keys.filter(k=>list.includes(k.sku)),error:null}),
    range:(from)=>Promise.resolve({data:table==='scalency_catalog_inventory'&&from===0?listings:[],error:null})};return q}
  // Only one of the two « DUP » dresses selected: it still gets nothing, and the ranking is that of the whole dressing.
  const products=[{id:'p1',supplier_sku:'DUP'},{id:'p3',supplier_sku:'X'}]
  await attachPerformance({from:query},products,now)
  assert.equal(products[0].performance,null)
  assert.equal(products[1].performance.sales,2)
  assert.equal(products[1].performance.listings,2)
  assert.equal(products[1].performance.tier,0)
  clearPerformanceCache()
})

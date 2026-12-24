import test from 'node:test'
import assert from 'node:assert/strict'
import {performanceByProduct,byPerformance,parisDay} from './allocation-performance.js'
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
test('15/12/2026 : vendues, puis les plus vues, puis ajoutées au catalogue le jour même (heure de Paris)',()=>{
  const product=(id,performance,created,sold)=>({product:{id,created_at:created,performance,...(sold?{sold:true}:{})}})
  const items=[
    product('vieille-jamais-postee',null,'2026-11-01T10:00:00Z'),
    product('faible',{tier:2,score:0.1,sales:0},'2026-11-02T10:00:00Z'),
    product('ajoutee-hier-soir',null,'2026-12-14T22:30:00Z'),        // 23h30 à Paris le 14 : pas aujourd’hui
    product('ajoutee-ce-matin',null,'2026-12-14T23:30:00Z'),         // 00h30 à Paris le 15
    product('tres-vue',{tier:0,score:0.7,sales:0},'2026-11-03T10:00:00Z'),
    product('vendue',{tier:0,score:0.6,sales:1},'2026-11-04T10:00:00Z'),
    product('vendue-catalogue',null,'2026-11-05T10:00:00Z',true),
  ]
  assert.equal(parisDay('2026-12-14T23:30:00Z'),'2026-12-15')
  items.sort(byPerformance((a,b)=>a.product.created_at.localeCompare(b.product.created_at),'2026-12-15'))
  assert.deepEqual(items.map(i=>i.product.id),['vendue','vendue-catalogue','tres-vue','ajoutee-ce-matin','vieille-jamais-postee','ajoutee-hier-soir','faible'])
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

test('une robe vendue sur un compte y revient en premier ; ce qui est encore en ligne la bloque toujours',()=>{
  const make=n=>({id:'20000000-0000-4000-8000-'+String(n).padStart(12,'0'),supplier_id:String(n),supplier_sku:'SV'+n,color:'Noir',category:'Robes',title:'Robe '+n,
    sizes:[{size:'L',availability:'available'}],created_at:'2026-01-0'+n})
  const [a,b,c]=[make(1),make(2),make(3)]
  const previous=[
    {product_id:c.id,sku:'SV3',submitted_at:'2026-12-01',history:true},   // déjà publiée puis vendue
    {catalog_product_id:c.id,sku:'SV3',state:'published',history:true},
    {product_id:c.id,sku:'SV3',resold:true},
    {product_id:b.id,sku:'SV2',submitted_at:'2026-12-01',history:true},   // publiée, pas vendue : reste bloquée
  ]
  const {pool}=allocationPool([a,b,c],previous,'L',noPriceFilters,{})
  assert.deepEqual(pool.map(p=>p.product.supplier_sku),['SV3','SV1'])
  // Vendue, mais déjà remise en ligne sur ce compte : pas de doublon.
  const live=allocationPool([a,b,c],[...previous,{product_id:c.id,sku:'SV3'}],'L',noPriceFilters,{})
  assert.deepEqual(live.pool.map(p=>p.product.supplier_sku),['SV1'])
  // Refusée à la main sur ce compte : jamais reproposée.
  const refused=allocationPool([a,b,c],[...previous,{account:'x',product_id:c.id,sku:'SV3',at:'2026-12-02'}],'L',noPriceFilters,{})
  assert.deepEqual(refused.pool.map(p=>p.product.supplier_sku),['SV1'])
})

test('annonce retirée de Vinted sans vente : la robe redevient disponible, sans passer devant les autres',()=>{
  const make=n=>({id:'20000000-0000-4000-8000-'+String(n).padStart(12,'0'),supplier_id:String(n),supplier_sku:'SG'+n,color:'Noir',category:'Robes',title:'Robe '+n,
    sizes:[{size:'L',availability:'available'}],created_at:'2026-01-0'+n})
  const [a,b]=[make(1),make(2)],done={id:'t2',product_id:b.id,sku:'SG2',submitted_at:'2026-12-01',history:true},posted={catalog_product_id:b.id,sku:'SG2',state:'published',history:true}
  const given=previous=>allocationPool([a,b],previous,'L',noPriceFilters,{}).pool
  assert.deepEqual(given([done,posted]).map(p=>p.product.supplier_sku),['SG1'],'encore en ligne ou inconnue : bloquée')
  const free=given([done,posted,{product_id:b.id,sku:'SG2',gone:true}])
  assert.deepEqual(free.map(p=>p.product.supplier_sku),['SG1','SG2']);assert.deepEqual(free[1].stale,['t2'])
  assert.deepEqual(given([done,posted,{product_id:b.id,sku:'SG2',gone:true},{product_id:b.id,sku:'SG2'}]).map(p=>p.product.supplier_sku),['SG1'],'une autre annonce de la même robe est en ligne')
})

test('robe revendue : ancienne préparation déposée remplacée, SKU partagé sans confusion, brouillon privé bloquant',()=>{
  const make=(n,sku)=>({id:'30000000-0000-4000-8000-'+String(n).padStart(12,'0'),supplier_id:String(n),supplier_sku:sku,color:'Noir',category:'Robes',title:'Robe '+n,
    sizes:[{size:'L',availability:'available'}],created_at:'2026-01-0'+n})
  const [a,b]=[make(1,'SAME'),make(2,'SAME')]
  const old={id:'40000000-0000-4000-8000-000000000001',product_id:b.id,sku:'SAME',submitted_at:'2026-12-01',history:true}
  const {pool}=allocationPool([a,b],[old,{product_id:b.id,sku:'SAME',resold:true}],'L',noPriceFilters,{})
  assert.equal(pool[0].product.id,b.id)               // la robe vendue, pas sa jumelle
  assert.deepEqual(pool[0].stale,[old.id])             // sa vieille préparation laisse la place
  // Brouillon Vinted privé encore publiable : bloque.
  const priv=allocationPool([b],[{product_id:b.id,sku:'SAME',resold:true},{catalog_product_id:b.id,sku:'SAME',state:'vinted_draft'}],'L',noPriceFilters,{})
  assert.equal(priv.pool.length,0)
})

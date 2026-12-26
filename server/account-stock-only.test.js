import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {dailyGoals,distributeToday,previewToday,listingSource,allocationPool,accountScope,allocationScope,stockPieces,stockSizeOf,stockSize,saveAccountStock,accountStockOnly} from './preparation-allocation.js'

// La lecture des annonces Scalency a son propre essai.
listingSource.refresh=async()=>{}

const now=new Date().toISOString()
const makeProduct=n=>({id:'10000000-0000-4000-8000-'+String(n).padStart(12,'0'),supplier_id:String(n),supplier_sku:'SZ'+n,color:'Noir',sold:true,sizes:['40/42 (L)','XL','M'].map(size=>({size,availability:'available',price:18,currency:'EUR',price_observed_at:now})),collection_status:'completed',created_at:'2026-01-0'+n+'T00:00:00Z',last_checked_at:now})
const link=n=>'https://fr.shein.com/Robe-de-soiree-p-'+n+'.html?mallCode=1'

test('compte « stock seulement » : chaque robe en rayon part dans la taille de sa pièce, quelle que soit la taille du compte',()=>{
 const products=[1,2,3,4,5].map(makeProduct),stock=new Map([['2',['L']],['3',['XL','M']],['4',['l']],['5',['',' ']]])
 const only=allocationPool(products,[],'L',undefined,{scope:{stock:true,order:'oldest'},stock})
 // La 3 n'est en rayon qu'en XL et en M : elle part en XL, pas en L. La 5 n'a pas de taille notée : expliquée.
 assert.deepEqual(only.pool.map(p=>[p.product.supplier_sku,p.size]),[['SZ2','L'],['SZ3','XL'],['SZ4','L']])
 assert.deepEqual(only.skipped,{stock_size:1})
 assert.deepEqual(only.reasons.stock_size.map(r=>[r.sku,r.detail]),[['SZ5','Note la taille de la pièce dans l’onglet Stock.']])
 // Un compte sans taille (« Stock ») reçoit les mêmes robes ; deux pièces de tailles différentes : la taille demandée d'abord.
 assert.deepEqual(allocationPool(products,[],stockSize,undefined,{scope:{stock:true},stock}).pool.map(p=>[p.product.supplier_sku,p.size]),[['SZ2','L'],['SZ3','XL'],['SZ4','L']])
 assert.deepEqual(allocationPool(products,[],'M',undefined,{scope:{stock:true},stock}).pool.map(p=>[p.product.supplier_sku,p.size]),[['SZ2','L'],['SZ3','M'],['SZ4','L']])
 // Les autres règles restent : une robe du stock déjà sur le compte n'est pas redonnée.
 assert.deepEqual(allocationPool(products,[{sku:'sz2'}],'L',undefined,{scope:{stock:true},stock}).pool.map(p=>p.product.supplier_sku),['SZ3','SZ4'])
 // Sans la liste du rayon, un compte « stock seulement » ne reçoit rien, jamais tout le catalogue.
 assert.deepEqual(allocationPool(products,[],'L',undefined,{scope:{stock:true}}).pool,[])
 assert.deepEqual(allocationPool(products,[],'L',undefined,{scope:{stock:true},stock:new Map()}).pool,[])
 // Un compte ordinaire n'est pas touché par le rayon.
 assert.equal(allocationPool(products,[],'L',undefined,{stock}).pool.length,5)
 assert.equal(stockSizeOf(stock,products[0],'L'),undefined)
 assert.equal(stockSizeOf(stock,products[2],'m'),'M')
 assert.equal(stockSizeOf(stock,products[2],''),'XL')
 assert.equal(stockSizeOf(stock,products[4],'L'),'')
})

test('le réglage du compte s’ajoute à ses catégories, et l’écran ne peut pas l’envoyer lui-même',()=>{
 assert.equal(accountScope(null,null,false),null)
 assert.deepEqual(accountScope(null,null,true),{stock:true,order:'oldest'})
 assert.deepEqual(accountScope({order:'sold'},'robe',true),{order:'sold',category:'robe',stock:true})
 assert.deepEqual(accountScope({order:'sold'},'robe'),{order:'sold',category:'robe'})
 assert.deepEqual(allocationScope({order:'sold',stock:true}),{order:'sold'})
})

test('« stock seulement » de bout en bout : réglage gardé, répartition limitée au rayon, les autres comptes inchangés',async t=>{
 const old=process.env.SCALENCY_API_KEY;process.env.SCALENCY_API_KEY='fixture'
 t.after(()=>{if(old===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=old})
 const names=['compte-1','compte-2'],owner={id:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'}
 t.mock.method(globalThis,'fetch',async()=>Response.json({data:names.map(id=>({id,login:id,linked:true,agent:{paused:false}}))}))
 const products=[1,2,3,4,5,6].map(makeProduct),settings=new Map(),tasks=new Map()
 // En rayon : la 3 en L, la 5 en XL, la 6 sans taille notée, une fiche absente du catalogue, un lien de boutique, une robe vendue.
 const items=[{id:'i1',size:'L',shein_url:link(3),status:'en_stock'},{id:'i2',size:'XL',shein_url:link(5),status:'en_stock'},{id:'i6',size:null,shein_url:link(6),status:'en_stock'},{id:'i3',size:'L',shein_url:link(99),status:'en_stock'},
   {id:'i4',size:'L',shein_url:'https://fr.shein.com/store/home?store_code=1',status:'en_stock'},{id:'i5',size:'L',shein_url:link(1),status:'vendu'}]
 const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
   const u=new URL(url),q=u.searchParams,table=u.pathname.split('/').pop(),method=init.method,body=init.body?JSON.parse(init.body):null
   const eq=k=>q.get(k)?.startsWith('eq.')?q.get(k).slice(3):null,inside=k=>(q.get(k)||'').slice(4,-1).split(',')
   if(table==='vinted_accounts')return Response.json([],{headers:{'content-range':'*/0'}})
   if(table==='items'){
     assert.equal(q.get('deleted_at'),'is.null');assert.equal(q.get('shein_url'),'not.is.null')
     return Response.json(items.filter(i=>i.status===eq('status')))
   }
   if(table==='scalency_settings'){
     const key=eq('id'),id=q.get('id')||''
     if(method==='POST'){for(const item of Array.isArray(body)?body:[body])if(!settings.has(item.id)||id==='')settings.set(item.id,settings.has(item.id)&&String(item.id).startsWith('shein-allocation:')?settings.get(item.id):item);return new Response(null,{status:201})}
     if(method==='PATCH'){settings.set(key,{id:key,value:body.value});return new Response(null,{status:204})}
     if(method==='DELETE'){settings.delete(key);return new Response(null,{status:204})}
     if(key)return Response.json(settings.get(key)||null)
     if(id.startsWith('in.'))return Response.json([...settings.values()].filter(r=>inside('id').includes(r.id)))
     // Le compte 1 n'a aucune taille : en « stock seulement », il n'en a pas besoin.
     if(id.includes('listing-size:'))return Response.json([{id:'listing-size:compte-2',value:{size:'L'}}])
     if(id.includes('listing-stock:'))return Response.json([...settings.values()].filter(r=>r.id.startsWith('listing-stock:')))
     if(id.includes('supplier-catalog-entry:'))return Response.json(products.map(p=>({id:'supplier-catalog-entry:product:'+p.supplier_id})))
     if(id.includes('shein-allocation:'))return Response.json([...settings.values()].filter(r=>r.id.startsWith('shein-allocation:')&&r.value.day===eq('value->>day')&&(!eq('value->>account')||r.value.account===eq('value->>account'))))
     return Response.json([])
   }
   if(table==='catalog_settings')return Response.json(null)
   if(table==='catalog_products'||table==='scalency_product_library')return Response.json(products.filter(p=>q.has('supplier_id')?inside('supplier_id').includes(p.supplier_id):inside('id').includes(p.id)))
   if(table==='scalency_daily_capacity')return Response.json({day:body.p_day,day_limit:3,posted:0,reserved:0,remaining:3})
   if(table==='shein_preparations'){
     if(method==='POST'){for(const row of Array.isArray(body)?body:[body])tasks.set(row.id,row);return new Response(null,{status:201})}
     let rows=[...tasks.values()]
     if(eq('id'))rows=rows.filter(r=>r.id===eq('id'))
     if(q.get('id')?.startsWith('in.'))rows=rows.filter(r=>inside('id').includes(r.id))
     if(eq('account'))rows=rows.filter(r=>r.account===eq('account'))
     return Response.json(rows)
   }
   return Response.json([])
 }}})
 assert.deepEqual([...await stockPieces(db)],[['3',['L']],['5',['XL']],['6',['']],['99',['L']]])
 // Le réglage : un vrai oui ou non, sur un compte de l'espace.
 await assert.rejects(saveAccountStock(db,{account:'compte-1'}),/stock seulement/)
 await assert.rejects(saveAccountStock(db,{account:'compte-1',only:'oui'}),/stock seulement/)
 await assert.rejects(saveAccountStock(db,{account:'',only:true}),/Compte invalide/)
 assert.equal(await accountStockOnly(db,'compte-1'),false)
 assert.deepEqual(await saveAccountStock(db,{account:'compte-1',only:true}),{account:'compte-1',stock_only:true})
 assert.equal(await accountStockOnly(db,'compte-1'),true);assert.equal(await accountStockOnly(db,'compte-2'),false)
 const plan=await dailyGoals(db)
 assert.deepEqual(plan.accounts.map(a=>[a.account,a.stock_only,a.needed]),[['compte-1',true,3],['compte-2',false,3]])
 const rows=names.map(account=>({account,request_id:plan.accounts.find(a=>a.account===account).request_id}))
 const skus=r=>(r.product_ids||r.items.map(i=>i.product_id)).map(id=>products.find(p=>p.id===id).supplier_sku)
 const preview=await previewToday(db,{day:plan.day,accounts:rows})
 assert.deepEqual(preview.map(r=>[r.account,r.stock_only,r.size,skus(r),r.missing]),[['compte-1',true,'Stock',['SZ3','SZ5'],1],['compte-2',false,'L',['SZ1','SZ2','SZ4'],0]])
 assert.deepEqual(preview[0].items.map(i=>i.size),['L','XL'])
 assert.equal(tasks.size,0,'l’aperçu n’écrit rien')
 const report=await distributeToday(db,owner,{day:plan.day,accounts:rows})
 // Le compte « stock seulement », sans taille, reçoit les deux robes en rayon, chacune dans la taille de sa pièce ; la 6 est expliquée.
 assert.deepEqual(skus(report[0]),['SZ3','SZ5']);assert.equal(report[0].missing,1);assert.deepEqual(report[0].skipped,{stock_size:1})
 // L'autre compte reçoit le catalogue comme avant ; la robe déjà donnée passe après les autres.
 assert.deepEqual(skus(report[1]),['SZ1','SZ2','SZ4']);assert.deepEqual(report[1].skipped,{})
 assert.deepEqual([...tasks.values()].filter(r=>r.account==='compte-1').map(r=>[r.sku,r.size_label]),[['SZ3','L'],['SZ5','XL']])
 // Décoché : le réglage disparaît et le compte reçoit de nouveau tout le catalogue.
 assert.deepEqual(await saveAccountStock(db,{account:'compte-1',only:false}),{account:'compte-1',stock_only:false})
 assert.equal(await accountStockOnly(db,'compte-1'),false)
 assert.equal((await dailyGoals(db)).accounts.find(a=>a.account==='compte-1').stock_only,false)
})

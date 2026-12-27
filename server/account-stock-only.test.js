import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {dailyGoals,distributeToday,previewToday,warmListings,listingSource,allocationPool,accountScope,allocationScope,stockPieces,stockShelf,stockFiches,stockSizeOf,stockSize,saveAccountStock,accountStockOnly} from './preparation-allocation.js'
import {noPriceFilters,preparationTerms} from './catalog-allocation-filters.js'
import {reasonLabels} from '../src/lib/sheinRules.js'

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
 // La pièce est en rayon : une taille épuisée chez SHEIN ou un prix au-dessus de la limite ne la retiennent pas.
 const dear={...makeProduct(2),category:'robe'},gone={...makeProduct(6),category:'robe',sizes:[{size:'M',availability:'unavailable',price:40,currency:'EUR',price_observed_at:now}]}
 const shelf=new Map([['2',['S']],['6',['M']]]),limits={maxPrice:10,maxRise:null},policy={rules:{},exclusions:[]}
 const owned=allocationPool([dear,gone],[],stockSize,limits,{scope:{stock:true},stock:shelf,policy})
 assert.deepEqual(owned.pool.map(p=>[p.product.supplier_sku,p.size]),[['SZ2','S'],['SZ6','M']]);assert.deepEqual(owned.skipped,{})
 // Les mêmes robes, pour un compte ordinaire, restent retenues comme avant.
 assert.deepEqual(allocationPool([dear,gone],[],'M',limits,{policy}).skipped,{max_price:1,size:1})
 // Une exclusion posée à la main compte toujours ; une fiche que le robot n'a pas lue jusqu'au bout est dite.
 const unread={...makeProduct(4),supplier_sku:null,collection_message:'Fiche retirée de SHEIN.'}
 const kept=allocationPool([dear,gone,unread],[],stockSize,limits,{scope:{stock:true},stock:new Map([...shelf,['4',['L']]]),policy:{rules:{},exclusions:[{sku:'SZ2'}]}})
 assert.deepEqual(kept.pool.map(p=>p.product.supplier_sku),['SZ6']);assert.deepEqual(kept.skipped,{excluded:1,stock_unread:1})
 assert.equal(kept.reasons.stock_unread[0].detail,'Fiche retirée de SHEIN.')
 for(const key of ['stock_reading','stock_unread','stock_link','stock_size'])assert.ok(reasonLabels[key],key)
})

test('fiches du rayon hors Catalogue : lues dans la bibliothèque, demandées au robot sans excès, et ce qui manque est dit',async()=>{
 const P=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0'),ago=h=>new Date(Date.now()-h*3600000).toISOString()
 const shelf={held:new Map([['1',['S']],['10',['M']],['11',['L']],['12',['S']],['13',['M']],['14',['S']]]),
   links:new Map(['1','10','11','12','13','14'].map(f=>[f,'https://fr.shein.com/Robe-p-'+f+'.html'])),
   labels:new Map([['10','A1 · M'],['11','A2 · L'],['12','A3 · S'],['13','A4 · M']]),loose:[{label:'B2 · L',linked:false},{label:'',linked:true}]}
 const catalog={products:[makeProduct(1)],filters:noPriceFilters}
 function base({fail=false}={}){
   const calls=[],seen=[]
   const rows=[{id:P(10),supplier_id:'10',supplier_sku:'SZ10'},{id:P(14),supplier_id:'14',supplier_sku:null}]
   // La 11 attend dans la file depuis huit heures (robot éteint) : elle n'est pas redemandée pour autant.
   const jobs=[{expected_supplier_id:'11',status:'queued',created_at:ago(8)},{expected_supplier_id:'12',status:'failed',message:'Fiche retirée de SHEIN.',created_at:ago(1)},
     {expected_supplier_id:'13',status:'failed',message:'Page illisible.',created_at:ago(7)},{expected_supplier_id:'13',status:'completed',created_at:ago(40)}]
   const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
     const u=new URL(url),q=u.searchParams,table=u.pathname.split('/').pop(),body=init.body?JSON.parse(init.body):null
     const inside=k=>(q.get(k)||'').slice(4,-1).split(',')
     seen.push(table)
     if(table==='catalog_products')return Response.json(rows.filter(r=>inside('supplier_id').includes(r.supplier_id)))
     if(table==='scalency_product_library')return Response.json([makeProduct(10)].filter(p=>inside('id').includes(p.id)))
     if(table==='catalog_collection_jobs'){assert.equal(q.get('order'),'created_at.desc');return Response.json(jobs.filter(j=>inside('expected_supplier_id').includes(j.expected_supplier_id)))}
     if(table==='library_add_references'){calls.push(body);return fail?Response.json({code:'XX000',message:'panne'},{status:500}):Response.json(body.p_refs.length)}
     return Response.json([])
   }}})
   return {db,calls,seen}
 }
 const details=(found,key)=>found.reasons[key].map(r=>[r.sku,r.detail])
 // La répartition : la 10, lue mais hors Catalogue, est rendue. La 13 (échec ancien) et la 14 (jamais lue jusqu'au bout) partent au robot ;
 // la 11 est déjà dans sa file et la 12 a échoué il y a une heure : pas de nouvelle demande.
 const run=base(),found=await stockFiches(run.db,catalog,shelf,{user:'u1',request:true})
 assert.deepEqual(found.products.map(p=>p.supplier_sku),['SZ10']);assert.equal(found.requested,2)
 assert.equal(run.calls.length,1);assert.equal(run.calls[0].p_source,'manual');assert.equal(run.calls[0].p_user,'u1')
 assert.deepEqual(run.calls[0].p_refs,[{reference_key:'product:13',input:'https://fr.shein.com/Robe-p-13.html',expected_supplier_id:'13',expected_sku:null},
   {reference_key:'product:14',input:'https://fr.shein.com/Robe-p-14.html',expected_supplier_id:'14',expected_sku:null}])
 assert.deepEqual(found.skipped,{stock_link:2,stock_reading:3,stock_unread:1})
 assert.deepEqual(details(found,'stock_reading'),[['A2 · L','Le robot SHEIN la lit.'],['A4 · M','Lecture demandée au robot SHEIN.'],['fiche 14','Lecture demandée au robot SHEIN.']])
 assert.deepEqual(details(found,'stock_unread'),[['A3 · S','Fiche retirée de SHEIN.']])
 assert.deepEqual(details(found,'stock_link'),[['B2 · L','Aucun lien SHEIN sur cette pièce.'],['Pièce sans emplacement','Ce lien ne mène pas à une fiche : colle le lien de la page de la robe sur SHEIN.']])
 // Rien n'entre au Catalogue : aucune écriture dans les réglages.
 assert.equal(run.seen.includes('scalency_settings'),false)
 // L'aperçu ne demande rien au robot : il dit seulement ce qui reste à lire.
 const look=base(),preview=await stockFiches(look.db,catalog,shelf)
 assert.equal(look.calls.length,0);assert.equal(preview.requested,0);assert.deepEqual(preview.products.map(p=>p.supplier_sku),['SZ10'])
 assert.deepEqual(preview.skipped,{stock_link:2,stock_reading:2,stock_unread:2})
 assert.deepEqual(details(preview,'stock_reading'),[['A2 · L','Le robot SHEIN la lit.'],['fiche 14','À lire par le robot SHEIN.']])
 // Une panne de la demande n'arrête pas la répartition : rien n'est annoncé comme demandé.
 const broken=base({fail:true}),after=await stockFiches(broken.db,catalog,shelf,{user:'u1',request:true})
 assert.equal(broken.calls.length,1);assert.equal(after.requested,0);assert.deepEqual(after.products.map(p=>p.supplier_sku),['SZ10'])
 assert.deepEqual(after.skipped,{stock_link:2,stock_reading:2,stock_unread:2})
 // Réglage du compte : seule la demande compte, les fiches ne sont pas chargées.
 const light=base(),only=await stockFiches(light.db,catalog,shelf,{user:'u1',request:true,load:false})
 assert.deepEqual(only.products,[]);assert.equal(only.requested,2);assert.equal(light.seen.includes('scalency_product_library'),false)
 // Tout le rayon est au Catalogue : aucune lecture de la base.
 const quiet=base(),none=await stockFiches(quiet.db,catalog,{...shelf,held:new Map([['1',['S']]]),loose:[]},{user:'u1',request:true})
 assert.deepEqual(none,{products:[],skipped:{},reasons:{},requested:0});assert.deepEqual(quiet.seen,[])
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
 // Le Catalogue : les fiches 1 à 6. La 7 est lue par le robot mais hors Catalogue (et sans taille S chez SHEIN) ; la 8 n'a pas été lue jusqu'au bout.
 const products=[1,2,3,4,5,6].map(makeProduct),settings=new Map(),tasks=new Map()
 // La 7 est la plus ancienne de toutes : si elle fuyait vers un compte ordinaire, il la recevrait en premier.
 const library=[...products,{...makeProduct(7),created_at:'2025-12-01T00:00:00Z'},{...makeProduct(8),supplier_sku:null}],requests=[]
 const jobs=[{expected_supplier_id:'98',status:'queued',created_at:now},{expected_supplier_id:'8',status:'failed',message:'Fiche retirée de SHEIN.',created_at:new Date(Date.now()-3600000).toISOString()}]
 // En rayon : la 3 en L, la 5 en XL, la 6 sans taille notée, la 99 jamais lue, la 7, la 8, la 98 (dans la file du robot), un lien de boutique, une pièce sans lien, une robe vendue.
 const items=[{id:'i1',size:'L',shein_url:link(3),status:'en_stock'},{id:'i2',size:'XL',shein_url:link(5),status:'en_stock'},{id:'i6',size:null,shein_url:link(6),status:'en_stock'},{id:'i3',size:'L',shein_url:link(99),status:'en_stock',emplacement:'C4'},
   {id:'i7',size:'S',shein_url:link(7),status:'en_stock'},{id:'i8',size:'M',shein_url:link(8),status:'en_stock',emplacement:'C5'},{id:'i9',size:'M',shein_url:link(98),status:'en_stock'},
   {id:'i4',size:'L',shein_url:'https://fr.shein.com/store/home?store_code=1',status:'en_stock'},{id:'ia',size:'M',shein_url:null,status:'en_stock',emplacement:'B2'},{id:'i5',size:'L',shein_url:link(1),status:'vendu'}]
 const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
   const u=new URL(url),q=u.searchParams,table=u.pathname.split('/').pop(),method=init.method,body=init.body?JSON.parse(init.body):null
   const eq=k=>q.get(k)?.startsWith('eq.')?q.get(k).slice(3):null,inside=k=>(q.get(k)||'').slice(4,-1).split(',')
   if(table==='vinted_accounts')return Response.json([],{headers:{'content-range':'*/0'}})
   if(table==='items'){
     assert.equal(q.get('deleted_at'),'is.null')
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
   if(table==='catalog_products'||table==='scalency_product_library')return Response.json(library.filter(p=>q.has('supplier_id')?inside('supplier_id').includes(p.supplier_id):inside('id').includes(p.id)))
   if(table==='catalog_collection_jobs')return Response.json(jobs.filter(j=>inside('expected_supplier_id').includes(j.expected_supplier_id)))
   // La demande au robot : la fiche entre dans sa file.
   if(table==='library_add_references'){requests.push(body);for(const ref of body.p_refs)jobs.unshift({expected_supplier_id:ref.expected_supplier_id,status:'queued',created_at:new Date().toISOString()});return Response.json(body.p_refs.length)}
   if(table==='scalency_daily_capacity')return Response.json({day:body.p_day,day_limit:4,posted:0,reserved:0,remaining:4})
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
 assert.deepEqual([...await stockPieces(db)],[['3',['L']],['5',['XL']],['6',['']],['99',['L']],['7',['S']],['8',['M']],['98',['M']]])
 assert.deepEqual((await stockShelf(db)).loose,[{label:'L',linked:true},{label:'B2 · M',linked:false}])
 // Le réglage : un vrai oui ou non, sur un compte de l'espace.
 await assert.rejects(saveAccountStock(db,{account:'compte-1'}),/stock seulement/)
 await assert.rejects(saveAccountStock(db,{account:'compte-1',only:'oui'}),/stock seulement/)
 await assert.rejects(saveAccountStock(db,{account:'',only:true}),/Compte invalide/)
 assert.equal(await accountStockOnly(db,'compte-1'),false)
 // Cocher « stock seulement » envoie tout de suite au robot la fiche jamais lue (la 99) : ni la 98, déjà dans sa file, ni la 8, en échec il y a une heure.
 assert.deepEqual(await saveAccountStock(db,{account:'compte-1',only:true},owner),{account:'compte-1',stock_only:true,reading:1})
 assert.deepEqual(requests.map(r=>[r.p_source,r.p_user,r.p_refs.map(x=>[x.reference_key,x.input])]),[['manual',owner.id,[['product:99','https://fr.shein.com/Robe-de-soiree-p-99.html']]]])
 assert.equal(await accountStockOnly(db,'compte-1'),true);assert.equal(await accountStockOnly(db,'compte-2'),false)
 // Un lien ajouté plus tard dans le Stock : cette fiche (la 97) n'a jamais été lue.
 items.push({id:'ib',size:'S',shein_url:link(97),status:'en_stock',emplacement:'C6'})
 const plan=await dailyGoals(db)
 assert.deepEqual(plan.accounts.map(a=>[a.account,a.stock_only,a.needed]),[['compte-1',true,4],['compte-2',false,4]])
 const rows=names.map(account=>({account,request_id:plan.accounts.find(a=>a.account===account).request_id}))
 const skus=r=>(r.product_ids||r.items.map(i=>i.product_id)).map(id=>library.find(p=>p.id===id).supplier_sku)
 const preview=await previewToday(db,{day:plan.day,accounts:rows})
 // Le compte « stock seulement » reçoit aussi la 7, hors Catalogue, dans la taille de la pièce (S) que SHEIN ne propose pas. L'autre compte ne la reçoit jamais.
 const missing={stock_size:1,stock_link:2,stock_reading:3,stock_unread:1}
 assert.deepEqual(preview.map(r=>[r.account,r.stock_only,r.size,skus(r),r.missing]),[['compte-1',true,'Stock',['SZ7','SZ3','SZ5'],1],['compte-2',false,'L',['SZ1','SZ2','SZ4','SZ6'],0]])
 assert.deepEqual(preview[0].items.map(i=>i.size),['S','L','XL']);assert.deepEqual(preview[0].skipped,missing);assert.deepEqual(preview[1].skipped,{})
 assert.deepEqual(preview[0].reasons.stock_reading.map(r=>[r.sku,r.detail]),[['C4 · L','Le robot SHEIN la lit.'],['M','Le robot SHEIN la lit.'],['C6 · S','À lire par le robot SHEIN.']])
 // Le compte ordinaire, vu seul : le Catalogue dans son ordre, jamais la robe réservée au stock.
 assert.deepEqual(skus((await previewToday(db,{day:plan.day,accounts:[rows[1]]}))[0]),['SZ1','SZ2','SZ3','SZ4'])
 assert.equal(tasks.size,0,'l’aperçu n’écrit rien');assert.equal(requests.length,1,'l’aperçu ne demande rien au robot')
 // La vraie répartition, le compte ordinaire en premier : il reçoit le Catalogue comme avant, sans la 7.
 const [other,report]=await distributeToday(db,owner,{day:plan.day,accounts:[rows[1],rows[0]]})
 assert.deepEqual(skus(other),['SZ1','SZ2','SZ3','SZ4']);assert.deepEqual(other.skipped,{})
 // Chaque robe du rayon part dans la taille de sa pièce (celle déjà donnée à l'autre compte en dernier) ; ce qui manque est expliqué :
 // taille à noter, liens, fiches que le robot lit, fiche illisible.
 assert.deepEqual(skus(report),['SZ7','SZ5','SZ3']);assert.equal(report.missing,1);assert.deepEqual(report.skipped,missing)
 assert.deepEqual(report.reasons.stock_reading.map(r=>[r.sku,r.detail]),[['C4 · L','Le robot SHEIN la lit.'],['M','Le robot SHEIN la lit.'],['C6 · S','Lecture demandée au robot SHEIN.']])
 assert.deepEqual(report.reasons.stock_unread.map(r=>[r.sku,r.detail]),[['C5 · M','Fiche retirée de SHEIN.']])
 const mine=[...tasks.values()].filter(r=>r.account==='compte-1')
 assert.deepEqual(mine.map(r=>[r.sku,r.size_label]),[['SZ7','S'],['SZ5','XL'],['SZ3','L']])
 // Seule la 97 part au robot : la 99 est déjà dans sa file. Et aucune fiche du rayon n'est entrée au Catalogue.
 assert.deepEqual(requests.slice(1).map(r=>r.p_refs.map(x=>x.reference_key)),[['product:97']]);assert.equal([...settings.keys()].some(id=>id.startsWith('supplier-catalog-entry:')),false)
 // Les pièces du rayon sont marquées, pas les robes de l'autre compte : la taille absente chez SHEIN ne retient pas la 7 dans la préparation.
 for(const task of tasks.values())assert.equal(settings.has('stock-piece:'+task.id),task.account==='compte-1',task.sku)
 const seventh=mine.find(r=>r.sku==='SZ7')
 assert.equal((await preparationTerms(db,seventh)).reason,null)
 assert.equal((await preparationTerms(db,{...seventh,id:'20000000-0000-4000-8000-000000000007'})).reason,'size')
 // Ouvrir la répartition suffit : un lien ajouté depuis (la 96) part au robot sans attendre un clic sur Répartir. Une deuxième ouverture ne redemande rien.
 items.push({id:'ic',size:'L',shein_url:link(96),status:'en_stock'})
 assert.deepEqual(await warmListings(db,owner),{ready:true,reading:1})
 assert.deepEqual(requests.at(-1).p_refs.map(x=>x.reference_key),['product:96']);assert.equal(requests.at(-1).p_user,owner.id)
 assert.deepEqual(await warmListings(db,owner),{ready:true});assert.equal(requests.length,3)
 // Décoché : le réglage disparaît et le compte reçoit de nouveau tout le catalogue.
 assert.deepEqual(await saveAccountStock(db,{account:'compte-1',only:false}),{account:'compte-1',stock_only:false})
 assert.equal(await accountStockOnly(db,'compte-1'),false)
 assert.equal((await dailyGoals(db)).accounts.find(a=>a.account==='compte-1').stock_only,false)
 // Plus aucun compte « stock seulement » : ouvrir la répartition ne demande plus rien au robot, même pour un lien neuf.
 items.push({id:'id',size:'L',shein_url:link(95),status:'en_stock'})
 assert.deepEqual(await warmListings(db,owner),{ready:true});assert.equal(requests.length,3)
})

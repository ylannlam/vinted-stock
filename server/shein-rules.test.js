import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {checkVariant,ruleDefaults} from '../src/lib/sheinRules.js'
import {recordCollection,attachObservations} from './shein-quotes.js'
import {normalizeRules,readRules,reserveTrial} from './shein-rule-store.js'
import {guardSupplierSend,inspectSupplier} from './shein-publication-guard.js'
import {runLotEntry} from './scalency-lots.js'
import {readSheinPage} from '../tools/shein-collector/extract.mjs'

const now=Date.now(),stamp=new Date(now).toISOString()
const size=(name,price,at=stamp)=>({size:name,availability:'available',price,currency:'EUR',price_observed_at:at})
const product=(sizes,extra={})=>({id:'10000000-0000-4000-8000-000000000001',supplier_id:'111',supplier_sku:'SZ-1',title:'Robe bleue',color:'Bleu',collection_status:'completed',price_scope:'product',last_checked_at:stamp,observed_at:stamp,sizes,...extra})
const record=(p,s)=>checkVariant(p,s,{now}).reason
test('la file XL distingue un prix manquant, une fiche vide et une taille réellement absente',()=>{
  const assess=p=>checkVariant(p,'XL',{now})
  const p=product([size('XL',20),size('L',21)])
  // Un prix unique pour la fiche ne dépend pas du coloris : une fiche sans coloris lu reste publiable.
  assert.equal(assess({...p,color:''}).reason,undefined)
  assert.equal(assess({...p,color:'',price_scope:'variant'}).detail,'Coloris de la fiche non identifié')
  assert.equal(assess({...p,sizes:[]}).reason,'unverified')
  assert.equal(assess({...p,color:'',sizes:[size('L',21)]}).reason,'size')
  assert.equal(assess({...p,sizes:[size('XL',null)]}).detail,'Prix en euros de XL non relevé')
  assert.equal(assess({...p,collection_status:'failed',collection_message:'Prix illisible sur la fiche.'}).detail,'Prix illisible sur la fiche.')
  assert.equal(assess({...p,sizes:[size('XL',20),size('L',null)]}).reason,'unverified')
})
function database(){
 const settings=new Map(),categories=new Map(),observations=[],tasks=[],drafts=[]
 const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
   const u=new URL(url),q=u.searchParams,table=u.pathname.split('/').pop(),method=init.method
   const eq=k=>q.get(k)?.slice(3),body=init.body?JSON.parse(init.body):null
   if(table==='catalog_observations')return Response.json(observations)
   if(table==='catalog_product_meta')return Response.json(categories.has(eq('product_id'))?{category:categories.get(eq('product_id'))}:null)
   if(table==='catalog_collection_jobs')return Response.json([{id:'recheck-already-queued'}])
   if(table==='shein_preparations'||table==='listing_drafts')return Response.json(table==='listing_drafts'?drafts:tasks)
   assert.equal(table,'scalency_settings')
   if(method==='POST'){
     for(const row of Array.isArray(body)?body:[body]){
       if(settings.has(row.id)){
         if((new Headers(init.headers).get('prefer')||'').includes('ignore-duplicates'))continue
         return Response.json({code:'23505',message:'duplicate'},{status:409})
       }
       settings.set(row.id,row)
     }
     return new Response(null,{status:201})
   }
   if(method==='PATCH'){
     const id=eq('id'),old=settings.get(id)
     if(old?.value.revision!==eq('value->>revision'))return Response.json(null)
     settings.set(id,{id,...body});return Response.json({id})
   }
   if(q.get('id')?.startsWith('eq.'))return Response.json(settings.get(eq('id'))||null)
   if(q.get('id')?.startsWith('in.'))return Response.json([...settings.values()].filter(r=>q.get('id').slice(4,-1).split(',').includes(r.id)))
   const prefix=q.get('id').slice(5,-1)
   return Response.json([...settings.values()].filter(r=>r.id.startsWith(prefix)))
 }}})
 return {db,settings,categories,observations,tasks,drafts}
}
test('une robe à 25 € passe, sa taille à 25,01 € reste exclue du catalogue à la publication',async()=>{
 const {db,settings,categories}=database(),p=product([size('M',25),size('40/42 (L)',25.01)],{price:9,title:'Modèle 102'})
 categories.set(p.id,'robe')
 const row={fields:{size_text:'L',sku:p.supplier_sku,price:'70.00'},photos:[]}
 for(const stage of ['allocation','publication']){
   assert.equal((await inspectSupplier(db,p,'M',70,stage)).price,25)
   assert.equal((await inspectSupplier(db,p,'L',70,stage)).reason,'ceiling')
 }
 await assert.rejects(guardSupplierSend(db,row,{product:p}),/25,01 € pour un plafond de 25,00 €/)
 settings.set('shein-distribution-rules-v1',{id:'shein-distribution-rules-v1',value:{allocationHours:10,publicationHours:8,maxCost:80,categories:{robe:{maxCost:40}}}})
 assert.equal((await inspectSupplier(db,p,'L',70,'allocation')).reason,'ceiling')
 const rules=(await readRules(db)).rules
 assert.equal(rules.allocationHours,4);assert.equal(rules.publicationHours,4)
 assert.equal(checkVariant({...p,category:'robe'},'M',{rules:{...rules,maxCost:24.50},now}).reason,'ceiling')
 assert.equal(checkVariant({...p,category:'robe'},'M',{rules:{...rules,categories:{robe:{maxCost:24}}},now}).reason,'ceiling')
 assert.equal(checkVariant({...p,title:'Robe du soir'},'L',{now}).reason,'ceiling')
 categories.set(p.id,'jupe');await guardSupplierSend(db,row,{product:p})
})
test('une sélection de taille doit disposer d’un relevé de quatre heures au plus même sous un ancien réglage',()=>{
 const before=hours=>new Date(now-hours*3600000).toISOString()
 const p=product([size('M',21,before(4)),size('L',25,before(4))],{last_checked_at:before(4)})
 const rules={...ruleDefaults,allocationHours:10,publicationHours:2}
 assert.equal(checkVariant(p,'L',{now,rules}).price,25)
 assert.equal(checkVariant(p,'L',{now,rules,stage:'publication'}).reason,'unverified')
 p.sizes[0].price_observed_at=new Date(now-4*3600000-1).toISOString()
 assert.equal(checkVariant(p,'L',{now,rules}).reason,'unverified')
 assert.equal(normalizeRules({}).allocationHours,4)
 assert.equal(normalizeRules({...ruleDefaults,allocationHours:10}).allocationHours,4)
 assert.throws(()=>normalizeRules({...ruleDefaults,allocationHours:25}),/Valeur de règle invalide/)
})
test('5 € exactement passe, un centime au-delà bloque indépendamment la hausse et le surcoût de taille',()=>{
 const l=size('40/42 (L)',23);l.price_record={first:1800,at:stamp}
 const p=product([size('M',18),l,size('Curvy',5),{...size('S',7),availability:'unavailable'}])
 assert.equal(record(p,'L'),undefined)
 l.price=23.01;assert.equal(record(p,'L'),'history')
 delete l.price_record;assert.equal(record(p,'L'),'spread');assert.equal(record(p,'M'),undefined)
 l.price=35;p.sizes[0].price=15;assert.equal(record(p,'L'),'spread');assert.equal(record(p,'M'),undefined)
 l.price=19;assert.equal(record(p,'L'),undefined)
})
test('un prix absent, périmé, d’un autre coloris ou une tranche personnalisée ne deviennent jamais un prix de taille',()=>{
 const m=size('M',18),p=product([m,size('L',17)],{price:6})
 m.price=null;assert.equal(record(p,'M'),'unverified');assert.equal(record(p,'L'),'unverified')
 m.price=18;m.price_observed_at=new Date(now-3*3600000).toISOString()
 assert.equal(record(p,'M'),undefined);assert.equal(checkVariant(p,'M',{now,stage:'publication'}).reason,'unverified')
 m.quote_color='Noir';assert.equal(record(p,'M'),'unverified')
 assert.equal(record(p,'L'),'unverified')
 m.quote_color='Bleu';m.quote_sku='autre-SKU';assert.equal(record(p,'L'),'unverified');delete m.quote_sku
 m.quote_color='Bleu';const rules=normalizeRules({...ruleDefaults,maxCost:20,minCoefficient:2,categories:{robe:{maxCost:17}}})
 assert.equal(checkVariant(p,'M',{now,rules,salePrice:50}).reason,'ceiling')
 delete rules.categories.robe;assert.equal(checkVariant(p,'M',{now,rules,salePrice:35.99}).reason,'margin')
 assert.equal(checkVariant(p,'M',{now,rules,salePrice:36}).reason,undefined)
 assert.equal(checkVariant(p,'L',{now,exclusions:[{sku:'sz-1',color:'bleu'}]}).reason,'excluded')
 assert.equal(checkVariant(p,'L',{now,exclusions:[{sku:'sz-1',color:'noir'}]}).reason,undefined)
 assert.equal(checkVariant(p,'L',{now,exclusions:[{sku:'sz-1',until:'2000-01-01'}]}).reason,undefined)
})
test('le coefficient exact passe au centime près à la répartition et avant publication',()=>{
 const rules=normalizeRules({...ruleDefaults,minCoefficient:'2,20'})
 const p=product([size('L',8)])
 for(const stage of ['allocation','publication']){
   assert.equal(checkVariant(p,'L',{now,stage,rules,salePrice:null}).reason,'margin')
   assert.equal(checkVariant(p,'L',{now,stage,rules,salePrice:17.60}).reason,undefined)
   assert.equal(checkVariant(p,'L',{now,stage,rules,salePrice:17.59}).reason,'margin')
   assert.equal(checkVariant(p,'L',{now,stage,rules,salePrice:17.61}).reason,undefined)
 }
 // 8,01 × 2,20 = 17,622 €. The first price high enough is 17,63 €.
 p.sizes[0].price=8.01
 assert.equal(checkVariant(p,'L',{now,rules,salePrice:17.62}).reason,'margin')
 assert.equal(checkVariant(p,'L',{now,rules,salePrice:17.63}).reason,undefined)
})
test('le premier prix survit aux hausses cumulées, tailles retirées, changements de coloris et relectures',async()=>{
 const {db}=database()
 const time=n=>new Date(now+n*3600000).toISOString()
 let prior=null
 async function capture(color,values,n){
   const t=time(n),p=product(values.map(([name,price])=>size(name,price,t)),{color,observed_at:t,last_checked_at:t})
   prior=await recordCollection(db,p,prior)
   return prior.sizes[0]
 }
 await capture('Bleu',[['L',18]],0)
 await capture('Bleu',[['40/42 (L)',20]],1)
 const high=await capture('Bleu',[['L',26]],2)
 assert.equal(high.price_record.first,1800);assert.equal(high.confirm_price,true)
 assert.equal((await capture('Bleu',[['L',26]],3)).confirm_price,false)
 await capture('Bleu',[['S',8]],4)
 assert.equal((await capture('Noir',[['L',40]],5)).price_record.first,4000)
 const low=await capture('Bleu',[['L',21]],6);assert.equal(low.price_record.first,1800);assert.equal(low.price_alert,undefined)
 const p=product([size('40/42 (L)',23.01)])
 const historic=attachObservations(p,[{product_id:p.id,color:'Noir',size:'L',price:5,observed_at:time(-3)},{product_id:p.id,color:'Bleu',size:'L',price:18,observed_at:time(-2)}])
 assert.equal(record(historic,'L'),'history')
})
test('deux comptes peuvent tester une nouveauté malgré les clics simultanés, puis la vente lève le plafond',async()=>{
 const {db,tasks}=database(),p=product([size('L',18)])
 const results=await Promise.all(['a','b','c','d'].map(account=>reserveTrial(db,p,account,2)))
 assert.equal(results.filter(Boolean).length,2)
 const winners=['a','b','c','d'].filter((_,i)=>results[i]);tasks.push(...winners.map(account=>({account})))
 assert.equal(await reserveTrial(db,p,winners[0],2),true)
 assert.equal(await reserveTrial(db,p,'z',2),false)
 assert.equal(await reserveTrial(db,{...p,sold:true},'z',2),true)
})
test('un envoi unitaire ou en lot est arrêté avant Scalency et conserve le brouillon',async()=>{
 const {db,settings}=database(),p=product([size('M',15),size('L',35)])
 const row={id:'draft',fields:{size_text:'L',sku:'SZ-1',price:'64.90',description:'Mesures : 98 cm'},photos:['cover']}
 const snapshot=structuredClone(row),guard=()=>guardSupplierSend(db,row,{product:p,stock:null})
 await assert.rejects(guard,/Envoi en pause.*35,00.*15,00/)
 let sent=false,finished
 await runLotEntry({prepare:guard,authorizeSend:()=>true,publish:()=>{sent=true},finish:(...args)=>{finished=args}})
 assert.equal(sent,false);assert.equal(finished[0],'failed');assert.match(finished[1],/Envoi en pause/)
 assert.deepEqual(row,snapshot)
 // Choisie à la main pour ce compte : le prix ne l'arrête plus.
 settings.set('hand-picked:draft',{id:'hand-picked:draft',value:true});await guard();settings.delete('hand-picked:draft')
 row.fields.size_text='M';await guard()
})

test('un montant numérique accompagné d’une condition promotionnelle reste illisible pour le robot',()=>{
 const oldDocument=Object.getOwnPropertyDescriptor(globalThis,'document'),oldLocation=Object.getOwnPropertyDescriptor(globalThis,'location')
 const box={innerText:''},node={innerText:'15,00 €',getAttribute:()=>'',parentElement:box}
 try{
   Object.defineProperty(globalThis,'location',{configurable:true,value:new URL('https://fr.shein.com/Robe-p-111.html')})
   Object.defineProperty(globalThis,'document',{configurable:true,value:{body:{innerText:'SKU: sz111'},title:'Robe',querySelector:()=>({innerText:'Robe'}),querySelectorAll:()=>[],getElementById:()=>node}})
   for(const badge of ['Après coupon','Prix membre','À partir de','Avec le code PERSONNEL']){
     box.innerText='15,00 € '+badge
     assert.deepEqual(readSheinPage(),{error:'price_unreadable'})
   }
 }finally{
   if(oldDocument)Object.defineProperty(globalThis,'document',oldDocument);else delete globalThis.document
   if(oldLocation)Object.defineProperty(globalThis,'location',oldLocation);else delete globalThis.location
 }
})

test('un relevé SHEIN demandé fait attendre le lot au lieu de renvoyer l annonce en brouillon',async()=>{
  const calls=[]
  const finish=(...args)=>{calls.push(args)}
  const stale=Object.assign(new Error('Envoi en pause'),{status:409,priceCheck:true})
  await runLotEntry({attempt:1,finish,prepare:async()=>{throw stale},authorizeSend:async()=>true,publish:async()=>null})
  assert.deepEqual(calls[0].slice(0,1),['pending'])
  assert.equal(calls[0][2],300)
  await runLotEntry({attempt:6,finish,prepare:async()=>{throw stale},authorizeSend:async()=>true,publish:async()=>null})
  assert.equal(calls[1][0],'failed')
  await runLotEntry({attempt:1,waitable:false,finish,prepare:async()=>{throw stale},authorizeSend:async()=>true,publish:async()=>null})
  assert.equal(calls[2][0],'failed')
})

test('une exclusion visant un coloris bloque la fiche à prix unique dont le coloris n’a pas été lu',async()=>{
  const {checkVariant}=await import('../src/lib/sheinRules.js')
  const now=Date.now(),at=new Date(now-60000).toISOString()
  const product={supplier_sku:'sz1',color:'',price_scope:'product',collection_status:'completed',last_checked_at:at,
    sizes:[{size:'L',availability:'available',price:'12.00',currency:'EUR',price_observed_at:at}]}
  assert.equal(checkVariant(product,'L',{now,stage:'publication'}).reason,undefined)
  assert.equal(checkVariant(product,'L',{now,stage:'publication',exclusions:[{sku:'sz1',color:'Bleu'}]}).reason,'unverified')
  assert.equal(checkVariant(product,'L',{now,stage:'publication',exclusions:[{sku:'sz1'}]}).reason,'excluded')
})

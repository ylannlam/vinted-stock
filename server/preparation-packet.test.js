import test from 'node:test'
import assert from 'node:assert/strict'
import {listingFacts,measurementAssessment,withMeasures} from '../src/lib/library.js'
import {accountGenerationPrompt,preparePhotoFolder} from '../src/lib/photoFolder.js'
import {collectionReceipt} from '../src/lib/collectionReceipt.js'
import {ruleDefaults} from '../src/lib/sheinRules.js'
import {lotRefreshCandidates,refreshPreparationLot} from './preparation-refresh.js'
import {allocationSlot} from './preparation-allocation.js'
import {readPreparationImage} from './preparation-image.js'

const now=Date.parse('2026-12-01T10:00:00Z'),time=(minutes=0)=>new Date(now-minutes*60000).toISOString()
const p={id:'p',supplier_id:'42',supplier_sku:'SZ42',color:'noir',last_checked_at:time(),collection_status:'completed',
 photo_url:'https://img.ltwebstatic.com/a.jpg',photos:['https://img.ltwebstatic.com/a_thumbnail_200x.jpg','https://img.ltwebstatic.com/b.jpg'],
 sizes:[{size:'L',availability:'available',price:18,currency:'EUR',price_observed_at:time(),
 measures:[{name:'Poitrine',value:'95 cm'},{name:'Demi-poitrine à plat',value:'47 cm'},{name:'Longueur',value:'131 cm'}]},
 {size:'M',availability:'available',price:18,currency:'EUR',price_observed_at:time()}],
 details:[{name:'Mesures produits',value:'cm'},{name:'Taille · Tour de poitrine · Longueur',value:'L · 93 · 131.0'},
 {name:'Taille · Tour de poitrine',value:'M · 90'},{name:'Mesures corps',value:'cm'},{name:'Taille · Hanches',value:'L · 99'}]}
test('seule la dimension contradictoire de la taille visée est écartée des faits et de la bio',()=>{
 const {conflicts,measures}=measurementAssessment(p,'L')
 assert.deepEqual(conflicts,[{name:'Poitrine',values:['95 cm','93 cm']}])
 assert.deepEqual(measures.map(m=>m.name),['Demi-poitrine à plat','Longueur'])
 const bio=withMeasures('Robe noire.',listingFacts(p,'L'))
 assert.doesNotMatch(bio,/93 cm|95 cm|99 cm/);assert.match(bio,/131 cm/)
 assert.deepEqual(listingFacts(p,'M').measures,[{name:'Tour de poitrine',value:'90 cm'}])
})
test('le relevé compte les photos distinctes, les tailles standard et les prix du dernier passage',()=>{
 const product={...p,sizes:[p.sizes[0],{...p.sizes[1],price_observed_at:time(80)},{size:'Tall',availability:'available'},{size:'XS',availability:'unavailable'}]}
 const r=collectionReceipt(product)
 assert.equal(r.photos,2);assert.equal(r.sizes,2);assert.deepEqual(r.missingPrice,['M']);assert.deepEqual(r.missingMeasures,[])
 assert.match(r.conflicts[0],/L · Poitrine/)
})
test('le lot cible seulement les produits bientôt périmés et les déduplique',()=>{
 const rows=[{product_id:'p',size_label:'L'},{product_id:'p',size_label:'M'}],policy={rules:ruleDefaults,exclusions:[]}
 const run=(product,settings=policy)=>lotRefreshCandidates(rows,[product],settings,now)
 assert.equal(run(p).length,0)
 const aging={...p,last_checked_at:time(100)}
 assert.equal(run(aging).length,1)
 assert.equal(run(aging,{...policy,rules:{...ruleDefaults,minCoefficient:2}}).length,1)
 assert.equal(run(aging,{...policy,exclusions:[{sku:'SZ42'}]}).length,0)
 assert.equal(run({...p,sizes:p.sizes.map(s=>({...s,price_observed_at:time(130)}))}).length,1)
})
test('la relecture anticipée cible le lot du compte et évite un doublon à la réouverture',async()=>{
 const lot='12345678-1234-4234-8234-123456789012',lotKey='shein-allocation:'+lot
 const task={id:allocationSlot(lotKey,0),product_id:'p',sku:'SZ42',size_label:'L'}
 const ancient={...p,last_checked_at:'2020-01-01T00:00:00Z'}
 let enqueues=0
 const db={from(table){
   let isOrder=false
   const response=()=>({data:table==='shein_preparations'?[task]:table==='catalog_product_summary'?[ancient]:table==='catalog_collection_jobs'?(enqueues?[{reference_key:'product:42'}]:[]):[]})
   const q={select(){return q},eq(k,v){if(v===lotKey)isOrder=true;return q},like(){return q},order(){return q},range(){return Promise.resolve(response())},in(){return q},is(){return q},gte(){return q},
     maybeSingle(){return Promise.resolve({data:isOrder?{value:{account:'a',quantity:1}}:null})},then(resolve,reject){return Promise.resolve(response()).then(resolve,reject)}}
   return q
 },async rpc(name,args){assert.equal(name,'library_add_references');assert.equal(args.p_refs.length,1);enqueues++;return {data:1}}}
 assert.deepEqual((await refreshPreparationLot(db,'a',lot,null)).watching,{[task.id]:ancient.last_checked_at})
 await refreshPreparationLot(db,'a',lot,null);assert.equal(enqueues,1)
 await assert.rejects(refreshPreparationLot(db,'other',lot,null),/introuvable/)
})
test('le relais image accepte exclusivement une photo de la robe attribuée',async()=>{
 const db={from(){return {select(){return this},eq(){return this},maybeSingle(){return {data:{product:p}}}}}}
 const id='12345678-1234-4234-8234-123456789012'
 let calls=0
 const mock=async(url,options)=>{calls++;assert.equal(options.redirect,'error');return new Response('abc',{headers:{'content-type':'image/jpeg'}})}
 assert.equal((await readPreparationImage(db,id,p.photo_url,mock)).data.toString(),'abc')
 await assert.rejects(readPreparationImage(db,id,'https://img.ltwebstatic.com/unrelated.jpg',mock),/galerie/)
 await assert.rejects(readPreparationImage(db,id,'https://example.com/a.jpg',mock),/invalide/)
 assert.equal(calls,1)
})
test('le texte contient les consignes exactes du compte et seulement les vues configurées',()=>{
 const front='Conserve le fond.\nPrends la robe de face.',back='Vue de dos trois quarts.'
 const text=accountGenerationPrompt({front,back})
 assert.ok(text.includes(front));assert.ok(text.indexOf(front)<text.indexOf(back));assert.match(text,/-fond/)
 assert.equal(accountGenerationPrompt({}), '');assert.doesNotMatch(accountGenerationPrompt({back}),/vue de face/i)
})
function memoryRoot(){
 const folders=new Map()
 const root={name:'Atelier',
   async getDirectoryHandle(name,opts){
     if(!folders.has(name)&&!opts?.create)throw new DOMException('absent','NotFoundError')
     if(!folders.has(name))folders.set(name,new Map())
     return {getFileHandle:async file=>({createWritable:async()=>({write:async data=>folders.get(name).set(file,data),close:async()=>{},abort:async()=>{}})})}
   },async removeEntry(name){folders.delete(name)}}
 return {folders,root}
}
test('le dossier contient le fond, toute la galerie numérotée puis le prompt exact, même si les lectures finissent dans le désordre',async()=>{
 const {folders,root}=memoryRoot()
 const args={root,login:'alice',sku:'SZ/42',size:'L',background:'fond',photos:['face','dos'],prompt:'Consigne du compte',
 loadPhoto:async(url,i)=>{if(!i)await new Promise(r=>setTimeout(r,10));return new Blob([url],{type:'image/png'})}}
 const saved=await preparePhotoFolder(args),dir=folders.get(saved.name)
 assert.equal(saved.count,3);assert.match(saved.name,/alice - SZ-42 - L/)
 assert.deepEqual([...dir.keys()].sort(),['01-fond.png','02-robe.png','03-robe.png','prompt.txt'])
 assert.deepEqual(await Promise.all([...dir.keys()].sort().map(f=>dir.get(f).text())),['fond','face','dos',args.prompt])
 await assert.rejects(preparePhotoFolder({...args,loadPhoto:async(url,i)=>{if(i===2)throw Error('refus');return args.loadPhoto(url,i)}}),/Photo de la robe 2/)
 assert.deepEqual([...folders.keys()],[saved.name])
 await assert.rejects(preparePhotoFolder({...args,background:null}),/fond photo/)
 const extra=await preparePhotoFolder({...args,prompt:''});assert.equal(folders.get(extra.name).has('prompt.txt'),false)
})

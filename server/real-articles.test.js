import test from 'node:test'
import assert from 'node:assert/strict'
import {readAccountHealth,requireListingAccount} from './scalency-account-health.js'
import {readStarts,saveStart} from './account-start.js'
import {draftPayload} from './scalency-api.js'
import {createReal,realFacts,removeReal,saveReal,sendReal} from './real-articles.js'
import {isRealSku,realIssues,realSku,realText,startProgress} from '../src/lib/realArticles.js'
import {scalencyPurchaseCart} from '../src/lib/scalencyPurchaseCart.js'
import {arrivalInfo} from '../src/lib/packing.js'

const uuid=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0')
const agent={paused:null,paused_until:null,publication_pause:null,paused_actions:[]}
// Petite base en mémoire : juste les filtres dont ces fonctions se servent.
function memory(tables){
  const at=(row,key)=>key.split(/->>?/).reduce((v,k)=>v?.[k],row)
  return {tables,from(name){
    let rows=tables[name]??=[],patch=null,gone=false,single=false,returning=false
    const all=rows,q={select(){returning=true;return q},order:()=>q,limit:()=>q,range:()=>q,
      eq(k,v){rows=rows.filter(r=>String(at(r,k))===String(v));return q},
      in(k,v){rows=rows.filter(r=>v.includes(at(r,k)));return q},
      is(k,v){rows=rows.filter(r=>(at(r,k)??null)===v);return q},
      not(k,_,v){rows=rows.filter(r=>(at(r,k)??null)!==v);return q},
      like(k,v){rows=rows.filter(r=>r[k].startsWith(v.slice(0,-1)));return q},
      upsert(list,{ignoreDuplicates}={}){for(const r of [].concat(list)){const old=all.find(x=>x.id===r.id);if(!old)all.push(structuredClone(r));else if(!ignoreDuplicates)Object.assign(old,structuredClone(r))}rows=[];return q},
      update(p){patch=p;return q},delete(){gone=true;return q},maybeSingle(){single=true;return q},single(){single=true;return q},
      then(ok,ko){
        if(patch)rows.forEach(r=>Object.assign(r,structuredClone(patch)))
        if(gone)rows.forEach(r=>all.splice(all.indexOf(r),1))
        const data=structuredClone(rows)
        return Promise.resolve({error:null,count:data.length,data:single?data[0]??null:data}).then(ok,ko)
      }}
    return q
  }}
}
const live=(...ids)=>async()=>({checkedAt:'2026-12-22T10:00:00Z',accounts:ids.map(id=>({id,login:id,linked:true,block:null}))})
const starterDb=(value={mode:'starter',target:2})=>memory({scalency_settings:[{id:'account-start:known',value:{accounts:['ancien']}},{id:'account-start:neuf',value}],vinted_accounts:[]})

test('à la première lecture, tous les comptes déjà là restent normaux ; un compte relié ensuite démarre tout seul',async()=>{
  const db=memory({scalency_settings:[],vinted_accounts:[]})
  const first=await readAccountHealth(db,live('a','b'))
  assert.deepEqual(first.accounts.map(a=>a.block),[null,null])
  assert.deepEqual(db.tables.scalency_settings[0].value.accounts,['a','b'])
  const next=await readAccountHealth(db,live('a','b','c'))
  assert.equal(next.accounts[2].block.kind,'starter')
  assert.equal(db.tables.scalency_settings.find(r=>r.id==='account-start:c').value.target,2)
  assert.deepEqual(next.accounts.slice(0,2).map(a=>a.block),[null,null])
})
test('un compte neuf refuse le catalogue et accepte un article réel ; repassé en normal, il accepte tout',async()=>{
  const db=starterDb(),read=()=>readAccountHealth(db,live('neuf','ancien'))
  await assert.rejects(requireListingAccount('neuf',read),e=>e.status===423&&/compte neuf/.test(e.message)&&e.keepReady)
  assert.equal((await requireListingAccount('neuf',read,{real:true})).start.target,2)
  assert.equal((await requireListingAccount('ancien',read)).start,undefined)
  db.tables.scalency_records=[{kind:'accounts',remote_id:'neuf',payload:{}}]
  await saveStart(db,{account:'neuf',mode:'normal'})
  await requireListingAccount('neuf',read)
  // Le retour en normal est retenu : la lecture suivante ne le remet pas en compte neuf.
  assert.equal((await read()).accounts[0].block,null)
})
test('un compte neuf banni reste banni, même pour un article réel',async()=>{
  const db=starterDb(),read=()=>readAccountHealth(db,async()=>({checkedAt:'2026-12-22T10:00:00Z',accounts:[{id:'neuf',login:'neuf',linked:true,block:{kind:'banned',label:'Compte banni',until:null}}]}),{record:false})
  await assert.rejects(requireListingAccount('neuf',read,{real:true}),{status:423})
})
test('l’objectif est 2 ou 3, et un compte non relié n’est pas créé',async()=>{
  const db=memory({scalency_settings:[],scalency_records:[{kind:'accounts',remote_id:'neuf',payload:{}}]})
  await assert.rejects(saveStart(db,{account:'neuf',mode:'starter',target:12}))
  await assert.rejects(saveStart(db,{account:'absent',mode:'starter',target:2}),{status:404})
  assert.equal((await saveStart(db,{account:'neuf',mode:'starter',target:3})).target,3)
  assert.deepEqual(readStarts([{id:'account-start:known',value:{accounts:[]}}],[{id:'x',linked:false}]).created,[])
})
const real={what:'robe longue fleurie',brand:'Zara',condition:'Bon état',parcel:'Petit',notes:'Petite trace à l’intérieur.',location:'B12'}
test('la vraie marque, le vrai état et les photos intactes partent à Scalency ; une robe du catalogue reste « Sans marque »',()=>{
  const fields={title:'Robe',description:'Texte',price:'12',catalog_id:1,status_id:3,sku:realSku(uuid(1)),real}
  const sent=draftPayload({fields},['https://x/1.jpg'],'vt-1')
  assert.equal(sent.brand,'Zara');assert.equal(sent.forge2,false);assert.equal(sent.location,'B12');assert.ok(isRealSku(sent.sku))
  const dress=draftPayload({fields:{...fields,sku:'sz123',brand_title:'Zara',real:undefined}},['https://x/1.jpg'],'vt-1')
  assert.equal(dress.brand,'Sans marque');assert.equal('forge2' in dress,false)
})
test('le texte dit la marque, l’état réel et le défaut, sans répéter la marque',()=>{
  const {title,description}=realText(real,{size:'M',color:'Bleu'})
  assert.equal(title,'Robe longue fleurie Zara taille M')
  assert.match(description,/Marque : Zara\nCouleur : Bleu\nÉtat : Bon état/);assert.match(description,/Petite trace/)
  assert.equal(realText({...real,what:'Robe Zara fleurie'},{size:'M'}).title,'Robe Zara fleurie taille M')
  assert.equal(/Marque/.test(realText({...real,brand:''},{size:'M'}).description),false)
  assert.throws(()=>realFacts({...real,condition:'Neuf'}));assert.throws(()=>realFacts({...real,what:'a'}))
})
const options={catalog:{id:1},conditions:[{id:3,title:'Bon état'},{id:2,title:'Très bon état'}],package_sizes:[{id:1,title:'Petit'}],size_groups:[{sizes:[{id:9,title:'M / 38 / 10'}]}],attributes:[]}
test('contrôle avant envoi : ni mesures ni « Très bon état » exigés, mais un état contredit est signalé',()=>{
  const fields={title:'Robe Zara',description:'Robe.\nÉtat : Bon état',price:'12',catalog_id:1,status_id:3,size_id:9,size_text:'M',package_size_id:1,color_ids:[9],real}
  assert.deepEqual(realIssues(fields,options),[])
  assert.match(realIssues({...fields,description:'Robe.\nÉtat : Neuf'},options)[0],/Bon état/)
  assert.ok(realIssues({...fields,size_id:null},options).includes('Taille Vinted'))
  assert.deepEqual(realIssues({...fields,catalog_id:null},null),['Catégorie Vinted'])
})
test('avancement : prêt seulement quand l’objectif est en ligne et que les 2 jours sont passés',()=>{
  const now=Date.parse('2026-12-24T10:00:00Z'),row=(state,day)=>({state,published_at:'2026-12-'+day+'T10:00:00Z'})
  assert.deepEqual(startProgress([row('published',22),row('published',23)],2,now),{sent:2,online:2,day:3,today:0,ready:true})
  assert.equal(startProgress([row('published',23),row('published',24)],2,now).ready,false)
  assert.equal(startProgress([row('published',22),row('scheduled',25)],2,now).ready,false)
  assert.equal(startProgress([row('attention',22),row('draft',22)],2,now).sent,0)
})
test('vendu, un article réel n’est jamais racheté sur SHEIN et s’affiche « déjà chez toi »',()=>{
  const sale=(id,sku)=>({id,account:'neuf',accountId:'neuf',date:'2026-12-22T08:00:00Z',state:'to_order',status:'',lines:[{id:'l',sku,size:'M',title:'Robe',state:'to_order'}]})
  const {groups,incomplete}=scalencyPurchaseCart([sale('1','REEL-ABC'),sale('2','sz25082280073064422')],'2026-12-22')
  assert.deepEqual(groups.map(g=>g.sku),['sz25082280073064422']);assert.equal(incomplete.length,0)
  assert.deepEqual(arrivalInfo(sale('1','REEL-ABC'),new Map()),{state:'arrived',label:'Article réel, déjà chez toi'})
  assert.equal(arrivalInfo(sale('2','sz1'),new Map()).state,'unknown')
})
const user={id:'u'},draft=(n,state,extra={})=>({id:uuid(n),version:1,state,owner_id:'u',photos:[{path:'p'}],fields:{account_id:'neuf',sku:realSku(uuid(n)),real,title:'Robe',...extra},payload:{}})
test('suppression et enregistrement refusés sur une fiche déjà partie ou changée',async()=>{
  const db=memory({listing_drafts:[draft(1,'scheduled'),draft(2,'draft')]})
  await assert.rejects(removeReal(db,user,{id:uuid(1),version:1}),{status:409})
  await assert.rejects(saveReal(db,user,{id:uuid(2),version:7,fields:{}}),{status:409})
  await assert.rejects(removeReal(db,{id:'autre'},{id:uuid(2),version:1}),{status:404})
  await removeReal(db,user,{id:uuid(2),version:1});assert.equal(db.tables.listing_drafts.length,1)
})
test('un clic répété rend la fiche déjà créée, sans en écrire une deuxième',async()=>{
  const db=memory({listing_drafts:[draft(3,'draft')]})
  assert.equal((await createReal(db,user,{id:uuid(3)})).id,uuid(3));assert.equal(db.tables.listing_drafts.length,1)
})
test('objectif atteint : la fiche suivante n’est pas envoyée à Scalency',async()=>{
  const db=starterDb();db.tables.listing_drafts=[draft(1,'published'),draft(2,'scheduled'),draft(3,'draft')]
  const before=globalThis.fetch,key=process.env.SCALENCY_API_KEY;let sent=0
  process.env.SCALENCY_API_KEY='essai'
  globalThis.fetch=async(url,o)=>{if(o.method!=='GET')sent++;return new Response(JSON.stringify({data:[{id:'neuf',login:'neuf',linked:true,agent}],has_more:false}),{headers:{'content-type':'application/json'}})}
  try{await assert.rejects(sendReal(db,user,{id:uuid(3),version:1},{photosFor:async()=>[],queueListing:async()=>{sent++}}),/Objectif atteint : 2 annonces sur 2/)}
  finally{globalThis.fetch=before;if(key===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=key}
  assert.equal(sent,0)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {readAccountHealth,requireListingAccount} from './scalency-account-health.js'
import {readStarts,saveStart} from './account-start.js'
import {draftPayload,ScalencyError} from './scalency-api.js'
import {saveKind} from './account-kind.js'
import {createDrop,createReal,dropArticles,dropPhotos,saveDropSource,moveReal,realArticles,realFacts,removeReal,returnReal,saveReal,sendPlanned,sendReal,starterSummary} from './real-articles.js'
import {claimPhotos,lookOf,photoUsed,sameLook} from './real-photos.js'
import {dropParcel,isDropSku,isRealSku,oneSize,realIssues,realSku,realText,spread,startProgress,startSlots,waitingText} from '../src/lib/realArticles.js'
import {scalencyPurchaseCart} from '../src/lib/scalencyPurchaseCart.js'
import {arrivalInfo} from '../src/lib/packing.js'

const uuid=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0')
const agent={paused:null,paused_until:null,publication_pause:null,paused_actions:[]}
// Petite base en mémoire : juste les filtres dont ces fonctions se servent.
function memory(tables){
  const at=(row,key)=>key.split(/->>?/).reduce((v,k)=>v?.[k],row)
  return {tables,from(name){
    let rows=tables[name]??=[],patch=null,gone=false,single=false,returning=false,alias=[],part=[0]
    const all=rows,q={select(c=''){returning=true;alias=[...c.matchAll(/(\w+):([\w>-]+)/g)];return q},gte(k,v){rows=rows.filter(r=>String(at(r,k)??'')>=v);return q},lte(k,v){rows=rows.filter(r=>String(at(r,k)??'')<=v);return q},order:()=>q,limit(n){part=[0,n];return q},range(a,b){part=[a,b+1];return q},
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
        const data=structuredClone(rows.slice(...part)).map(r=>({...r,...Object.fromEntries(alias.map(([,as,path])=>[as,at(r,path)??null]))}))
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
  assert.deepEqual(startProgress([row('published',22),row('published',23)],2,now),{sent:2,online:2,next:null,day:3,today:0,ready:true})
  assert.equal(startProgress([row('published',23),row('published',24)],2,now).ready,false)
  assert.equal(startProgress([row('published',22),row('scheduled',25)],2,now).ready,false)
  assert.equal(startProgress([row('attention',22),row('draft',22)],2,now).sent,0)
})
test('compteur : seules les annonces en ligne comptent, la programmée est dite à part avec son heure de Paris',()=>{
  const now=Date.parse('2026-12-24T13:52:00Z'),say=(rows,target=2)=>{const p=startProgress(rows,target,now);return [p.online,waitingText({...p,target},now)]}
  const up={state:'published',published_at:'2026-12-23T15:00:00Z'},due=at=>({state:'scheduled',scheduled_at:at})
  assert.deepEqual(say([up,due('2026-12-24T17:30:00Z')]),[1,'1 programmée aujourd’hui à 18 h 30'])
  assert.deepEqual(say([due('2026-12-25T17:30:00Z'),due('2026-12-24T23:10:00Z')],3),[0,'2 programmées, la prochaine demain à 00 h 10'])
  assert.deepEqual(say([up,due('2026-12-26T17:30:00Z')]),[1,'1 programmée le 26 déc. à 18 h 30'])
  assert.deepEqual(say([up,due('2026-12-24T13:00:00Z')]),[1,'1 en attente d’envoi'])
  assert.deepEqual(say([up]),[1,'1 à programmer']);assert.deepEqual(say([up,up]),[2,''])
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
  try{await assert.rejects(sendReal(db,user,{id:uuid(3),version:1,account:'neuf'},{photosFor:async()=>[],queueListing:async()=>{sent++}}),/Objectif atteint : 2 annonces sur 2/)}
  finally{globalThis.fetch=before;if(key===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=key}
  assert.equal(sent,0)
})

// Une vraie image dessinée : seed change le motif, quality et size imitent une photo réenregistrée ou réduite.
async function picture(seed,{size=600,quality=92,format='jpeg'}={}){
  const {createCanvas}=await import('@napi-rs/canvas'),c=createCanvas(size,size),x=c.getContext('2d'),u=size/600
  x.fillStyle='#ddd';x.fillRect(0,0,size,size)
  let n=seed*7919+13;const next=()=>(n=(n*48271)%2147483647)/2147483647
  for(let i=0;i<40;i++){x.fillStyle='hsl('+next()*360+' 60% '+(20+next()*60)+'%)';x.fillRect(next()*600*u,next()*600*u,(40+next()*160)*u,(40+next()*160)*u)}
  return c.encode(format,format==='png'?undefined:quality)
}
const withPhotos=(tables,files)=>Object.assign(memory({scalency_settings:[],...tables}),{storage:{from:()=>({
  download:async path=>({data:new Blob([files[path]]),error:null}),info:async path=>({data:files[path]?{contentType:'image/jpeg',size:files[path].length}:null,error:null})})}})
test('une photo ne sert qu’une fois : même fichier, réenregistrée ou réduite, elle est refusée ; une autre photo passe',async()=>{
  const files={a:await picture(1),copie:await picture(1),reduite:await picture(1,{size:380,quality:60}),b:await picture(2),c:await picture(3)}
  const db=withPhotos({},files)
  await claimPhotos(db,uuid(1),'Robe fleurie',[{path:'a'}])
  for(const path of ['copie','reduite']){
    await assert.rejects(claimPhotos(db,uuid(2),'Autre',[{path:'b'},{path}]),e=>e.status===409&&/Photo 2 déjà utilisée dans « Robe fleurie »/.test(e.message))
    assert.deepEqual(await photoUsed(db,{path},uuid(2)),{used:'Robe fleurie'})
  }
  await assert.rejects(claimPhotos(db,uuid(2),'Autre',[{path:'b'},{path:'c'},{path:'b'}]),/photos 1 et 3 sont les mêmes/)
  // Un refus ne réserve rien ; le même article peut être renvoyé sans se bloquer lui-même.
  assert.equal(db.tables.scalency_settings.length,1)
  await claimPhotos(db,uuid(2),'Autre',[{path:'b'},{path:'c'}]);await claimPhotos(db,uuid(2),'Autre',[{path:'b'},{path:'c'}])
  assert.equal(db.tables.scalency_settings.length,3)
})
test('deux images presque unies ne sont pas prises pour la même photo',async()=>{
  const {createCanvas}=await import('@napi-rs/canvas'),plain=color=>{const c=createCanvas(300,300),x=c.getContext('2d');x.fillStyle=color;x.fillRect(0,0,300,300);return c.encode('jpeg',90)}
  assert.equal(await lookOf(await plain('#fff')),null);assert.equal(sameLook(null,null),false)
  assert.equal(sameLook(await lookOf(await picture(4)),await lookOf(await picture(5))),false)
})
test('l’ajout ne demande aucun compte, réserve les photos, et la suppression les libère',async()=>{
  const owner='22222222-2222-4222-8222-222222222222',path=owner+'/33333333-3333-4333-8333-333333333333.jpg',me={id:owner}
  const db=withPhotos({listing_drafts:[]},{[path]:await picture(6)})
  db.tables.scalency_settings.push({id:'category-options-fr:1',value:{at:new Date().toISOString(),options}})
  const insert=db.from;db.from=name=>{const q=insert(name);if(name==='listing_drafts')q.insert=row=>{db.tables.listing_drafts.push({version:1,...structuredClone(row)});return db.from(name).eq('id',row.id)};return q}
  const before=globalThis.fetch;globalThis.fetch=async()=>{throw Error('hors ligne')}
  let row
  try{row=await createReal(db,me,{id:uuid(9),what:'souris sans fil',condition:'Bon état',price:'15',size:'',color_ids:[1],photos:[{path}]})}finally{globalThis.fetch=before}
  assert.equal(db.tables.listing_drafts[0].fields.account_id,'');assert.equal(row.state,'draft')
  assert.equal(row.ready,row.missing.length===0)
  const claims=()=>db.tables.scalency_settings.filter(r=>r.id.startsWith('real-photo:')).length
  assert.equal(claims(),1)
  await removeReal(db,me,{id:uuid(9),version:1});assert.equal(claims(),0)
})
test('photos d’un article préparé : ajouter, retirer et changer l’ordre ; la photo retirée redevient libre',async()=>{
  const owner='22222222-2222-4222-8222-222222222222',p=n=>owner+'/'+String(n).repeat(8)+'-3333-4333-8333-333333333333.jpg',me={id:owner},at=new Date().toISOString()
  const files={[p(1)]:await picture(11),[p(2)]:await picture(12),[p(3)]:await picture(13),[p(4)]:await picture(12,{size:380,quality:60})}
  const db=withPhotos({listing_drafts:[{...draft(12,'draft',{account_id:''}),owner_id:owner,photos:[{path:p(1)},{path:p(2)}]}]},files)
  db.tables.scalency_settings.push({id:'category-options-fr:1',value:{at,options}})
  await claimPhotos(db,uuid(12),'Robe',[{path:p(1)},{path:p(2)}])
  const fields=()=>structuredClone(db.tables.listing_drafts[0].fields),row=()=>db.tables.listing_drafts[0]
  const save=photos=>saveReal(db,me,{id:uuid(12),version:row().version,fields:fields(),photos})
  await save([{path:p(3)},{path:p(1)}])
  assert.deepEqual(row().photos.map(x=>x.path),[p(3),p(1)]);assert.deepEqual(await photoUsed(db,{path:p(2)},uuid(5)),{used:null},'retirée : libre')
  assert.notEqual((await photoUsed(db,{path:p(3)},uuid(5))).used,null)
  await save([{path:p(1)},{path:p(3)}]);assert.equal(row().photos[0].path,p(1))
  await saveReal(db,me,{id:uuid(12),version:row().version,fields:fields()});assert.equal(row().photos.length,2,'sans « photos », rien ne bouge')
  await assert.rejects(save([]),/au moins une photo/);await assert.rejects(save([{path:p(1)},{path:p(1)}]),/différentes/)
  await assert.rejects(save([{path:'autre/33333333-3333-4333-8333-333333333333.jpg'}]),/n’appartient pas/)
  await claimPhotos(db,uuid(5),'Autre robe',[{path:p(2)}])
  await assert.rejects(save([{path:p(1)},{path:p(4)}]),/déjà utilisée dans « Autre robe »/);assert.equal(row().photos.length,2)
})
const heavy={catalog:{id:5022,title:'boîtes à rythmes'},conditions:[{id:3,title:'Bon état'}],package_sizes:[{id:8,title:'5 kg'},{id:9,title:'10 kg'}],size_groups:[],attributes:[]}
test('le colis est toujours petit : une catégorie devinée qui le refuse est écartée, un ancien « Moyen » est corrigé',async()=>{
  const owner='22222222-2222-4222-8222-222222222222',path=owner+'/44444444-4444-4444-8444-444444444444.jpg',at=new Date().toISOString()
  const db=withPhotos({listing_drafts:[{...draft(12,'draft',{account_id:''}),owner_id:owner}]},{[path]:await picture(8)})
  const wide={...options,package_sizes:[{id:1,title:'Petit'},{id:2,title:'Moyen'}]}
  db.tables.scalency_settings.push({id:'category-options-fr:1',value:{at,options:wide}},{id:'category-options-fr:5022',value:{at,options:heavy}},
    {id:'listing-catalogs-fr',value:{at,rows:[{id:5022,title:'boîtes à rythmes',parent_id:null}]}})
  const base=db.from;db.from=name=>{const q=base(name);if(name==='listing_drafts')q.insert=row=>{db.tables.listing_drafts.push({version:1,...structuredClone(row)});return db.from(name).eq('id',row.id)};return q}
  const row=await createReal(db,{id:owner},{id:uuid(11),what:'Boîte GTA six sans le jeu',brand:'Sony',condition:'Bon état',parcel:'Moyen',price:'20',size:'',color_ids:[1],photos:[{path}]})
  assert.equal(row.fields.catalog_id,null);assert.deepEqual(row.missing,['Catégorie Vinted'])
  const old=db.tables.listing_drafts[0].fields
  const saved=await saveReal(db,{id:owner},{id:uuid(12),version:1,fields:{...old,price:'12',description:'Belle robe',catalog_id:1,size_id:9,size_text:'M',color_ids:[9],package_size_id:2,real:{...real,parcel:'Moyen'}}})
  assert.equal(saved.fields.package_size_id,1);assert.equal(saved.fields.real.parcel,'Petit');assert.ok(!saved.missing.some(m=>/colis/i.test(m)))
  assert.match(realIssues({...saved.fields,catalog_id:5022,size_id:null,size_text:''},heavy).join(),/boîtes à rythmes » n’accepte pas le petit colis/)
})
const job=(status,extra={})=>({id:'77',type:'publish',account_id:'neuf',status,...extra})
const waiting=state=>({...draft(4,state),payload:{scalency_job_id:'77'},scheduled_at:'2026-12-24T17:30:00Z'})
const back=(db,answers)=>{const calls=[];return {calls,deps:{saveRecords:async()=>{},sentKey:id=>'publish-'+id,request:async(path,o)=>{calls.push((o?.method||'GET')+' '+path);return answers.shift()}}}}
test('compte bloqué : l’annonce en attente est arrêtée puis revient dans la réserve, prête à repartir ailleurs',async()=>{
  const db=memory({listing_drafts:[waiting('scheduled')],scalency_settings:[],scalency_commands:[{id:'x',request_id:'publish-'+uuid(4),owner_id:'u'}]})
  const {calls,deps}=back(db,[job('scheduled'),job('scheduled'),{status:'cancelled'}])
  const row=await returnReal(db,user,{id:uuid(4)},deps)
  assert.deepEqual(calls,['GET jobs/77','GET jobs/77','POST jobs/77/cancel'])
  assert.equal(row.state,'draft');assert.equal(row.fields.account_id,'')
  // Le reçu du premier envoi est effacé, sinon le prochain envoi serait pris pour un doublon.
  assert.equal(db.tables.scalency_commands.length,0);assert.equal(db.tables.listing_drafts[0].payload.scalency_job_id,undefined)
})
test('reprogrammer : l’heure change chez Scalency, et la date gardée est celle qu’il confirme',async()=>{
  const db=memory({listing_drafts:[waiting('scheduled')]}),want=new Date(Date.now()+26*3600000).toISOString(),given=new Date(Date.now()+30*3600000).toISOString()
  const sent=[],saved=[],answers=[job('queued'),{status:'scheduled',job:job('queued',{not_before:given})}]
  const move=(b,list=answers)=>moveReal(db,user,{id:uuid(4),...b},{saveRecords:async(_,kind,rows)=>saved.push([kind,rows[0].not_before]),request:async(path,o)=>{sent.push([path,o?.body]);return list.shift()}})
  assert.equal((await move({schedule:want})).at,given)
  assert.deepEqual(sent,[['jobs/77',undefined],['jobs/77/schedule',{scheduled_at:want}]]);assert.deepEqual(saved,[['jobs',given]])
  assert.equal(db.tables.listing_drafts[0].scheduled_at,given);assert.equal(db.tables.listing_drafts[0].fields.account_id,'neuf')
  await move({schedule:null},[job('queued'),{status:'scheduled',job:job('queued',{not_before:want})}])
  assert.deepEqual(sent.at(-1),['jobs/77/schedule',{delay_minutes:1}])
})
test('reprogrammer est refusé sans rien changer : annonce partie, autre compte, date passée, heure non confirmée',async()=>{
  const soon=new Date(Date.now()+3600000).toISOString()
  for(const [answers,schedule,calls] of [[[job('running')],soon,1],[[job('queued',{sent_at:soon})],soon,1],[[job('done',{new_item_id:'9'})],soon,1],[[job('cancelled')],soon,1],
    [[job('queued',{account_id:'autre'})],soon,1],[[],'2020-01-01T10:00:00Z',0],[[],new Date(Date.now()+40*86400000).toISOString(),0],[[job('queued'),{status:'scheduled',job:job('queued')}],soon,2]]){
    const db=memory({listing_drafts:[waiting('scheduled')]});let n=0
    await assert.rejects(moveReal(db,user,{id:uuid(4),schedule},{saveRecords:async()=>{},request:async()=>{n++;return answers.shift()}}))
    assert.equal(n,calls);assert.equal(db.tables.listing_drafts[0].scheduled_at,'2026-12-24T17:30:00Z')
  }
  for(const state of ['draft','published'])await assert.rejects(moveReal(memory({listing_drafts:[waiting(state)]}),user,{id:uuid(4),schedule:soon},{request:assert.fail}),{status:409})
})
test('une annonce déjà en ligne, ou un arrêt non confirmé, ne revient jamais dans la réserve',async()=>{
  for(const answers of [[job('done',{new_item_id:'9'})],[job('failed',{new_item_id:'9'})],[job('scheduled'),job('scheduled'),{status:'sent'}],[job('running'),job('running')]]){
    const db=memory({listing_drafts:[waiting('scheduled')],scalency_settings:[],scalency_commands:[{id:'x',request_id:'publish-'+uuid(4),owner_id:'u'}]})
    await assert.rejects(returnReal(db,user,{id:uuid(4)},back(db,answers).deps),{status:409})
    assert.equal(db.tables.listing_drafts[0].state,'scheduled');assert.equal(db.tables.scalency_commands.length,1)
  }
})
test('heures proposées : 2 jours à partir d’aujourd’hui, jamais dans le passé, et la suite après la dernière annonce',()=>{
  const now=new Date(2026,11,23,15,0),show=(a,h,at=now,random=()=>0)=>startSlots(a,h,at,random).map(s=>s.at.getDate()+' '+s.at.getHours()+':'+String(s.at.getMinutes()).padStart(2,'0'))
  // La première part 5 à 30 min après, au hasard ; les suivantes gardent leur heure.
  assert.deepEqual(show({target:2,sent:0}),['23 15:05','24 18:30'])
  assert.deepEqual(show({target:2,sent:0},{},now,()=>.999999),['23 15:29','24 18:30'])
  assert.deepEqual(show({target:3,sent:0}),['23 15:05','23 18:30','24 18:30'])
  const late=new Date(2026,11,23,17,0)
  assert.deepEqual(show({target:3,sent:0},{},late),['23 17:05','24 12:30','24 18:30'])
  for(let i=0;i<200;i++){const at=new Date(2026,11,23,15,0,i%60),gap=(startSlots({target:2,sent:0},{},at)[0].at-at)/60000;assert.ok(gap>=5&&gap<=30)}
  assert.deepEqual(show({target:2,sent:1,last:new Date(2026,11,22,16).toISOString()}),['23 15:05'])
  assert.deepEqual(show({target:2,sent:1,last:new Date(2026,11,24,18,30).toISOString()}),['25 18:30'])
  assert.deepEqual(show({target:2,sent:1,last:new Date(2026,11,23,9).toISOString()}),['24 18:30'])
  assert.deepEqual(show({target:3,sent:1,last:new Date(2026,11,23,12,30).toISOString()}),['23 18:30','24 18:30'])
  assert.deepEqual(show({target:2,sent:0},{'2-0':'20:15','2-1':'19:00'}),['23 15:05','24 19:00'])
  assert.deepEqual(show({target:2,sent:2}),[])
})
test('un compte devenu normal ou choisi sans être neuf ne reçoit pas d’article de la réserve',async()=>{
  const db=starterDb({mode:'normal'});db.tables.listing_drafts=[draft(3,'draft')]
  const before=globalThis.fetch,key=process.env.SCALENCY_API_KEY;process.env.SCALENCY_API_KEY='essai'
  globalThis.fetch=async()=>new Response(JSON.stringify({data:[{id:'neuf',login:'neuf',linked:true,agent}],has_more:false}),{headers:{'content-type':'application/json'}})
  try{await assert.rejects(sendReal(db,user,{id:uuid(3),version:1,account:'neuf'},{photosFor:async()=>[],queueListing:async()=>assert.fail('envoyé')}),/plus un compte neuf/)}
  finally{globalThis.fetch=before;if(key===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=key}
})

// Réponse de Scalency perdue : l'article restait « À vérifier », bloqué pour toujours.
test('article réel jamais confirmé : retrouvé il reprend son suivi, jamais reçu il revient dans la réserve',async()=>{
  const {checkReal}=await import('./real-articles.js')
  const lost=()=>({...draft(4,'attention'),updated_at:new Date(Date.now()-3600000).toISOString()}),sku=lost().fields.sku||'REEL-4'
  const db=rows=>memory({listing_drafts:rows.map(r=>({...r,fields:{...r.fields,sku}})),scalency_settings:[],scalency_commands:[{id:'x',request_id:'publish-'+uuid(4),owner_id:'u'}]})
  const deps=data=>({saveRecords:async()=>{},sentKey:id=>'publish-'+id,request:async()=>({data,has_more:false})})
  const here=db([lost()])
  assert.deepEqual(await checkReal(here,user,{id:uuid(4)},deps([job('queued',{refs:{sku}})])),{found:true})
  assert.deepEqual([here.tables.listing_drafts[0].state,here.tables.listing_drafts[0].payload.scalency_job_id],['scheduled','77'])
  const away=db([lost()])
  assert.deepEqual(await checkReal(away,user,{id:uuid(4)},deps([])),{found:false})
  assert.deepEqual([away.tables.listing_drafts[0].state,away.tables.listing_drafts[0].fields.account_id,away.tables.scalency_commands.length],['draft','',0])
  await assert.rejects(checkReal(db([{...lost(),updated_at:new Date().toISOString()}]),user,{id:uuid(4)},deps([])),/trop récent/)
  await assert.rejects(checkReal(db([waiting('attention')]),user,{id:uuid(4)},deps([])),{status:409})
})

// Bouton « Poster » des Concurrents : un article Temu arrive dans la même réserve, mais ce n'est pas un article réel.
const lamp={catalog:{id:1960,title:'Luminaires'},conditions:[{id:6,title:'Neuf sans étiquette'},{id:1,title:'Neuf avec étiquette'}],package_sizes:[{id:3,title:'Grand'},{id:2,title:'Moyen'}],size_groups:[],attributes:[]}
async function dropDb(more={}){
  const owner='22222222-2222-4222-8222-222222222222',path=owner+'/55555555-5555-4555-8555-555555555555.jpg',at=new Date().toISOString()
  const db=withPhotos({listing_drafts:[]},{[path]:await picture(21),...more})
  db.tables.scalency_settings.push({id:'category-options-fr:1960',value:{at,options:lamp}},{id:'listing-catalogs-fr',value:{at,rows:[{id:1960,title:'Luminaires',parent_id:null}]}})
  const base=db.from;db.from=name=>{const q=base(name);if(name==='listing_drafts')q.insert=row=>{db.tables.listing_drafts.push({version:1,...structuredClone(row)});return db.from(name).eq('id',row.id)};return q}
  return {db,me:{id:owner},path}
}
const sheet={sale:'8123456789',title:'Lampe de chevet champignon',description:'Petite lampe d’ambiance.\nElle se pose sur une table de nuit.',price:'24,90',condition:'Neuf sans étiquette',catalog_id:'1960',color:'Blanc, Argenté',
  temu:'https://www.temu.com/fr/lampe-g-601099.html',cost:7.456}
test('article Temu : rubrique, couleur et état de l’annonce vendue, référence TEMU-, colis le plus petit de la rubrique',async()=>{
  const {db,me,path}=await dropDb()
  const row=await createDrop(db,me,{id:uuid(31),...sheet,photos:[{path}]})
  const f=row.fields
  assert.ok(isDropSku(f.sku)&&!isRealSku(f.sku));assert.match(f.sku,/^TEMU-[0-9A-F]{10}$/)
  assert.deepEqual(f.drop,{sale:'8123456789',kind:'articles',temu:sheet.temu,cost:7.46})
  assert.deepEqual([f.catalog_id,f.status_id,f.package_size_id,f.price,f.account_id],[1960,6,2,'24.90',''])
  assert.deepEqual(f.color_ids,[12,13]);assert.equal(f.title,sheet.title);assert.equal(f.description,sheet.description)
  assert.deepEqual(row.missing,[]);assert.equal(row.ready,true);assert.equal(row.category,'Luminaires')
  assert.equal(db.tables.scalency_settings.filter(r=>r.id.startsWith('real-photo:')).length,1,'la photo générée ne servira qu’une fois')
  // Clic répété : la même fiche, jamais une deuxième.
  assert.equal((await createDrop(db,me,{id:uuid(31)})).id,uuid(31));assert.equal(db.tables.listing_drafts.length,1)
  // À Scalency : « Sans marque », jamais la marque ni les réglages d'un article réel.
  const sent=draftPayload(db.tables.listing_drafts[0],['https://stock.example/a.jpg'],'ancien')
  assert.equal(sent.brand,'Sans marque');assert.ok(!('forge2' in sent)&&!('location' in sent));assert.equal(sent.package_size_id,2)
})
test('article Temu : un colis choisi est gardé, un colis hors rubrique est signalé, et la fiche reste un article Temu après correction',async()=>{
  const {db,me,path}=await dropDb()
  await createDrop(db,me,{id:uuid(32),...sheet,photos:[{path}]})
  const old=db.tables.listing_drafts[0].fields
  const saved=await saveReal(db,me,{id:uuid(32),version:1,fields:{...old,package_size_id:3,price:'30'}})
  assert.equal(saved.fields.package_size_id,3);assert.equal(saved.fields.drop.sale,'8123456789');assert.deepEqual(saved.missing,[])
  assert.deepEqual([dropParcel(lamp),dropParcel({package_sizes:[{id:8,title:'5 kg'},{id:9,title:'10 kg'}]}),dropParcel({})],[2,8,null])
  assert.deepEqual(realIssues({...saved.fields,package_size_id:99},lamp),['Format du colis'])
  // Un article réel garde sa règle : petit colis ou autre rubrique.
  assert.match(realIssues({...saved.fields,drop:undefined,package_size_id:2},lamp).join(),/n’accepte pas le petit colis/)
})
test('article Temu : taille demandée par la rubrique reprise de la vente, couleur lue dans le titre, titre calmé',async()=>{
  const {db,me,path}=await dropDb(),at=new Date().toISOString()
  const cushion={...lamp,catalog:{id:1974,title:'Coussins décoratifs'},size_groups:[{sizes:[{id:1366,title:'40 x 40 cm'},{id:1372,title:'Autre'}]}]}
  db.tables.scalency_settings.push({id:'category-options-fr:1974',value:{at,options:cushion}})
  const made=async(n,more)=>createDrop(db,me,{id:uuid(n),...sheet,sale:'90'+n,catalog_id:'1974',...more})
  const first=await made(71,{size:'Autre',color:'',title:'Coussin De Sol Rond Vert Style Bohème Patchwork',photos:[{path}]})
  assert.deepEqual([first.fields.size_id,first.fields.size_text,first.fields.color_ids],[1372,'',[10]]);assert.deepEqual(first.missing,[])
  assert.equal(first.fields.title,'Coussin de sol rond vert style bohème patchwork')
  assert.equal((await made(72,{size:'40 x 40 cm'})).fields.size_id,1366)
  // La couleur de la vente passe avant celle du titre ; une taille inconnue ou absente n'est jamais inventée.
  const other=await made(73,{size:'110 cm',color:'Rouge',title:'Coussin vert'})
  assert.deepEqual(other.fields.color_ids,[7]);assert.ok(other.missing.includes('Taille Vinted'));assert.ok((await made(74,{})).missing.includes('Taille Vinted'))
  // Rubrique sans taille : rien n'est ajouté.
  assert.equal((await createDrop(db,me,{id:uuid(75),...sheet,sale:'9075',size:'Autre'})).fields.size_id,null)
  // Fiche préparée avant la règle : son titre est corrigé au premier enregistrement.
  const old=db.tables.listing_drafts[0];old.fields.title='Coussin De Sol Rond Vert Style Bohème Patchwork'
  assert.equal((await saveReal(db,me,{id:old.id,version:old.version,fields:old.fields})).fields.title,'Coussin de sol rond vert style bohème patchwork')
})
test('article Temu : la couleur ne manque jamais — nom de Vinted, titres, texte, matière, sinon multicolore',async()=>{
  const {db,me}=await dropDb();let n=100
  const color=async more=>(await createDrop(db,me,{id:uuid(++n),...sheet,sale:'7'+n,color:'',...more})).fields.color_ids
  assert.deepEqual(await color({color:'Transparence'}),[32]);assert.deepEqual(await color({color:'Marine, Fuchsia'}),[27,5])
  assert.deepEqual(await color({title:'Lampe ronde de chevet',sold:'Lampe verte'}),[10],'le titre vendu nomme la couleur')
  assert.deepEqual(await color({title:'Lampe ronde de chevet',description:'Petite lampe rouge.'}),[7])
  assert.deepEqual(await color({title:'Figurines pour échiquier en bois clair',description:'Jeu complet.'}),[2])
  assert.deepEqual(await color({title:'Huit demi-sphères couleur argent',description:'Décoration en bois.'}),[13],'la matière du titre passe avant celle du texte')
  assert.deepEqual(await color({title:'Bol chantant et son coussin',description:'Pour méditer.'}),[15])
})
test('article Temu : une annonce qui attendait sa couleur est complétée à la lecture, une seule fois ; le reste ne bouge pas',async()=>{
  const {db,me,path}=await dropDb()
  await createDrop(db,me,{id:uuid(131),...sheet,title:'Trois lampes en bois clair',description:'Petites lampes.',photos:[{path}]})
  const row=db.tables.listing_drafts[0];Object.assign(row,{updated_at:new Date().toISOString(),payload:{...row.payload,missing:['Couleur']}});row.fields.color_ids=[]
  const read=async()=>({accounts:[]}),list=async()=>(await dropArticles(db,me,read)).articles[0],version=row.version
  const seen=await list()
  assert.deepEqual([seen.fields.color_ids,seen.missing,seen.ready,seen.version],[[2],[],true,version+1])
  assert.equal((await list()).version,version+1)
  // Rubrique inconnue ici, ou annonce déjà partie : rien n'est changé.
  const now=db.tables.listing_drafts[0];now.fields.color_ids=[];now.payload.missing=['Couleur'];now.fields.catalog_id=77;assert.deepEqual((await list()).fields.color_ids,[])
  now.fields.catalog_id=1960;now.state='attention';assert.deepEqual((await list()).fields.color_ids,[])
})
test('article Temu : un titre recopié du concurrent bloque l’annonce, réécrit il la libère',async()=>{
  const {db,me,path}=await dropDb(),copied='Titre trop proche de celui de l’annonce vendue'
  const row=await createDrop(db,me,{id:uuid(81),...sheet,sold:sheet.title,photos:[{path}]})
  assert.equal(row.fields.drop.sold,sheet.title);assert.deepEqual(row.missing,[copied]);assert.equal(row.ready,false)
  const saved=await saveReal(db,me,{id:uuid(81),version:1,fields:{...row.fields,title:'Veilleuse ronde pour table de nuit'},sold:'autre titre'})
  assert.equal(saved.fields.drop.sold,sheet.title,'le titre vendu est noté une fois pour toutes');assert.deepEqual(saved.missing,[])
  // Annonce préparée avant cette règle : le titre vendu peut être noté à l'enregistrement.
  const old=await createDrop(db,me,{id:uuid(82),...sheet,sale:'82'});assert.ok(!('sold' in old.fields.drop))
  assert.ok((await saveReal(db,me,{id:uuid(82),version:1,fields:old.fields,sold:sheet.title})).missing.includes(copied))
})
test('article Temu : sans photo il attend dans la réserve ; lien, coût, prix ou vente invalides ne passent pas',async()=>{
  const {db,me}=await dropDb()
  const row=await createDrop(db,me,{id:uuid(33),...sheet,temu:'https://www.temu.com.faux.fr/x',cost:-3,color:'Fluo',condition:'Comme neuf'})
  assert.deepEqual(row.fields.drop,{sale:'8123456789',kind:'articles'});assert.equal(row.fields.real.condition,'Neuf sans étiquette');assert.deepEqual(row.fields.color_ids,[15])
  assert.deepEqual(row.missing,['Photos']);assert.equal(row.ready,false)
  // Rubrique de l'annonce vendue illisible et rien à deviner : elle reste à choisir.
  const lost=await createDrop(db,me,{id:uuid(36),...sheet,catalog_id:'abc'})
  assert.equal(lost.fields.catalog_id,null);assert.ok(lost.missing.includes('Catégorie Vinted'))
  for(const [bad,message] of [[{price:'0'},/prix positif/],[{sale:'12 OR 1'},/Vente introuvable/],[{title:'abc'},/titre/],[{description:''},/description/]])
    await assert.rejects(createDrop(db,me,{id:uuid(34),...sheet,...bad}),message)
  assert.equal(db.tables.listing_drafts.length,2)
})
test('article Temu : les 3 photos de ChatGPT se déposent sur l’annonce, une seule fois ; « Refaire » les remplace et libère les anciennes',async()=>{
  const owner='22222222-2222-4222-8222-222222222222',file=n=>owner+'/66666666-6666-4666-8666-'+String(n).padStart(12,'0')+'.jpg'
  const {db,me}=await dropDb(Object.fromEntries(await Promise.all([1,2,3,4,5,6].map(async n=>[file(n),await picture(50+n)]))))
  const claims=()=>db.tables.scalency_settings.filter(r=>r.id.startsWith('real-photo:')),row=()=>db.tables.listing_drafts[0]
  const created=await createDrop(db,me,{id:uuid(37),...sheet})
  assert.deepEqual(created.missing,['Photos']);assert.equal(created.ready,false)
  const first=[1,2,3].map(n=>({path:file(n)}))
  assert.deepEqual(await dropPhotos(db,me,{id:uuid(37),photos:first}),{deposited:true,count:3})
  assert.deepEqual(row().photos.map(p=>p.path),first.map(p=>p.path));assert.deepEqual(row().payload.missing,[]);assert.equal(row().version,2)
  assert.equal(row().photos[0].type,'image/jpeg');assert.equal(claims().length,3);assert.equal(row().fields.drop.sale,'8123456789')
  // Accusé perdu : le même dépôt revient, rien ne bouge.
  assert.deepEqual(await dropPhotos(db,me,{id:uuid(37),photos:first}),{deposited:true,count:3});assert.equal(row().version,2);assert.equal(claims().length,3)
  // « Refaire les photos » : les nouvelles remplacent les anciennes, qui redeviennent libres.
  const again=[4,5,6].map(n=>({path:file(n)}))
  assert.deepEqual(await dropPhotos(db,me,{id:uuid(37),photos:again}),{deposited:true,count:3})
  assert.deepEqual(row().photos.map(p=>p.path),again.map(p=>p.path));assert.equal(row().version,3)
  assert.equal(claims().length,3);assert.ok(claims().every(c=>c.value.draft===uuid(37)))
  assert.deepEqual(await photoUsed(db,{path:file(1)},uuid(99)),{used:null},'une ancienne photo est libre')
  assert.equal((await photoUsed(db,{path:file(4)},uuid(99))).used,sheet.title)
})
test('article Temu : un dépôt de photos est refusé hors d’une annonce préparée en attente, et ne casse rien',async()=>{
  const owner='22222222-2222-4222-8222-222222222222',file=n=>owner+'/77777777-7777-4777-8777-'+String(n).padStart(12,'0')+'.jpg'
  const {db,me,path}=await dropDb({[file(1)]:await picture(61),[file(2)]:await picture(62),[file(3)]:await picture(61)})
  await createDrop(db,me,{id:uuid(38),...sheet,photos:[{path}]})
  const row=()=>db.tables.listing_drafts.find(r=>r.id===uuid(38)),photos=[{path:file(1)},{path:file(2)}]
  for(const bad of [undefined,[],Array.from({length:21},(_,i)=>({path:file(i)}))])await assert.rejects(dropPhotos(db,me,{id:uuid(38),photos:bad}),/incomplet/)
  await assert.rejects(dropPhotos(db,me,{id:'pas-un-id',photos}),/invalide/)
  await assert.rejects(dropPhotos(db,me,{id:uuid(39),photos}),{status:404})
  await assert.rejects(dropPhotos(db,{id:'33333333-3333-4333-8333-333333333333'},{id:uuid(38),photos}),{status:404},'jamais l’annonce d’un autre')
  await assert.rejects(dropPhotos(db,me,{id:uuid(38),photos:[{path:'autre/'+file(1)}]}),/n’appartient pas/)
  await assert.rejects(dropPhotos(db,me,{id:uuid(38),photos:[{path:file(1)},{path:file(1)}]}),/photos différentes/)
  assert.deepEqual(row().photos.map(p=>p.path),[path]);assert.equal(row().version,1)
  // Deux images identiques livrées par ChatGPT : une seule est gardée, et le même dépôt qui revient ne change rien.
  assert.deepEqual(await dropPhotos(db,me,{id:uuid(38),photos:[{path:file(1)},{path:file(3)},{path:file(2)}]}),{deposited:true,count:2})
  assert.deepEqual(row().photos.map(p=>p.path),[file(1),file(2)]);assert.equal(row().version,2);assert.deepEqual(row().payload.missing,[])
  assert.deepEqual(await dropPhotos(db,me,{id:uuid(38),photos:[{path:file(1)},{path:file(3)},{path:file(2)}]}),{deposited:true,count:2});assert.equal(row().version,2)
  await dropPhotos(db,me,{id:uuid(38),photos:[{path}]})
  assert.deepEqual(row().photos.map(p=>p.path),[path]);assert.equal(row().version,3)
  // Un article réel n'est pas un article Temu.
  db.tables.listing_drafts.push({...draft(40,'draft'),owner_id:me.id})
  await assert.rejects(dropPhotos(db,me,{id:uuid(40),photos}),e=>e.status===409&&/pas un article Temu/.test(e.message))
  // Annonce déjà partie : ses photos ne changent plus.
  row().state='scheduled'
  await assert.rejects(dropPhotos(db,me,{id:uuid(38),photos}),e=>e.status===409&&/déjà partie/.test(e.message))
  assert.deepEqual(row().photos.map(p=>p.path),[path])
  // …mais le même dépôt qui revient après le départ reste un succès, sans rien écrire.
  assert.deepEqual(await dropPhotos(db,me,{id:uuid(38),photos:[{path}]}),{deposited:true,count:1})
})
test('article Temu : les photos de départ (Temu et annonce vendue) sont gardées avec l’annonce ; la photo Temu se remplace avant de refaire les photos',async()=>{
  const {db,me}=await dropDb(),row=()=>db.tables.listing_drafts.find(r=>r.id===uuid(41))
  const temu='https://img.kwcdn.com/product/fancy/abcdef-123.jpg',sold=[1,2,3,4].map(n=>'https://images1.vinted.net/t/0'+n+'/f800/a.webp?s=x')
  // À la création : seulement des photos Vinted et Temu, 3 photos vendues au plus, sans doublon ni paramètre Temu.
  const made=await createDrop(db,me,{id:uuid(41),...sheet,source:{temu:temu+'?imageView2/2/w/800',sold:[sold[0],'https://evil.example/a.jpg',sold[0],...sold.slice(1)]}})
  assert.deepEqual(made.fields.drop.source,{temu,sold:sold.slice(0,3)});assert.equal(row().version,1)
  const other=await createDrop(db,me,{id:uuid(42),...sheet,sale:'8123456790',source:{temu:'https://evil.example/product/a/abcdef.jpg',sold:'x'}})
  assert.equal(other.fields.drop.source,undefined)
  // Autre photo Temu : gardée, les photos vendues ne bougent pas, le reste de la fiche non plus.
  const next='https://img.kwcdn.com/product/open/2024/xyz_987.png'
  const saved=await saveDropSource(db,me,{id:uuid(41),temu:' '+next+' '})
  assert.deepEqual(saved.fields.drop,{...made.fields.drop,source:{temu:next,sold:sold.slice(0,3)}});assert.equal(saved.version,2);assert.equal(saved.fields.title,made.fields.title)
  assert.deepEqual(row().fields.drop.source,{temu:next,sold:sold.slice(0,3)})
  // Vidée : le produit sera repris des photos vendues.
  assert.deepEqual((await saveDropSource(db,me,{id:uuid(41),temu:''})).fields.drop.source,{sold:sold.slice(0,3)});assert.equal(row().version,3)
  assert.deepEqual((await saveDropSource(db,me,{id:uuid(41)})).fields.drop.source,{sold:sold.slice(0,3)})
  // Sur une annonce créée sans photos de départ.
  assert.deepEqual((await saveDropSource(db,me,{id:uuid(42),temu})).fields.drop.source,{temu,sold:[]})
  // Refus : adresse qui n'est pas une photo Temu, annonce d'un autre, article réel, annonce déjà partie.
  for(const bad of ['https://www.temu.com/fr/lampe-g-601.html','https://evil.example/product/a/abcdef.jpg','http://img.kwcdn.com/product/a/abcdef.jpg','https://img.kwcdn.com/autre/abcdef.jpg','javascript:alert(1)'])
    await assert.rejects(saveDropSource(db,me,{id:uuid(41),temu:bad}),/Photo refusée/,bad)
  await assert.rejects(saveDropSource(db,{id:'33333333-3333-4333-8333-333333333333'},{id:uuid(41),temu}),{status:404})
  await assert.rejects(saveDropSource(db,me,{id:'pas-un-id',temu}),/invalide/)
  db.tables.listing_drafts.push({...draft(43,'draft'),owner_id:me.id})
  await assert.rejects(saveDropSource(db,me,{id:uuid(43),temu}),e=>e.status===409&&/pas un article Temu/.test(e.message))
  const before=structuredClone(row());row().state='scheduled';before.state='scheduled'
  await assert.rejects(saveDropSource(db,me,{id:uuid(41),temu}),e=>e.status===409&&/déjà partie/.test(e.message))
  assert.deepEqual(row(),before)
})
test('onglet Concurrents : seules les annonces préparées avec « Poster » sont listées, avec les comptes qui peuvent les recevoir, leur genre et leurs places du jour',async()=>{
  const db=memory({scalency_settings:[],listing_drafts:[
    {...draft(51,'draft',{account_id:'',sku:'TEMU-AAAAAAAAAA',drop:{sale:'701'},title:'Tapis léopard'}),photos:[],payload:{missing:['Photos'],category:'Tapis'}},
    {...draft(52,'scheduled',{account_id:'normal',sku:'TEMU-BBBBBBBBBB',drop:{sale:'702'},title:'Étagères'}),payload:{missing:[]},scheduled_at:'2026-12-30T10:00:00Z'},
    {...draft(53,'draft',{account_id:''}),payload:{missing:[]}},
    {...draft(54,'draft',{account_id:'',sku:'TEMU-CCCCCCCCCC',drop:{sale:'703'}}),owner_id:'autre'}]})
  const health=async()=>({accounts:[{id:'normal',login:'zoe',linked:true},{id:'neuf',login:'neuf',linked:true,start:{target:2},block:{kind:'starter'}},
    {id:'banni',login:'banni',linked:true,block:{kind:'banned'}},{id:'ancien',login:'anna',linked:true},{id:'delie',login:'delie',linked:false},
    {id:'objets',login:'deco',linked:true,kind:'articles',block:{kind:'articles'}}]})
  const {accounts,articles,day}=await dropArticles(db,user,health,{day:'2026-12-31',capacities:async(_db,owner,d)=>{assert.equal(owner,'u');assert.equal(d,'2026-12-31');return [{account:'objets',remaining:4,day_limit:10},{account:'normal',remaining:0}]}})
  assert.equal(day,'2026-12-31')
  assert.deepEqual(accounts,[{id:'ancien',login:'anna',kind:'clothes',free:null},{id:'objets',login:'deco',kind:'articles',free:4},{id:'normal',login:'zoe',kind:'clothes',free:0}])
  assert.deepEqual(articles.map(a=>[a.id,a.state,a.count,a.ready,a.login,a.fields.drop.sale]),[[uuid(51),'draft',0,false,'','701'],[uuid(52),'scheduled',1,false,'zoe','702']])
  assert.deepEqual(articles[0].missing,['Photos']);assert.equal(articles[0].category,'Tapis')
  // Relevé complet : le compte dit son nombre d'annonces par jour et de quoi le changer. Incomplet ou faux : rien à régler.
  const full={account:'objets',remaining:4,day_limit:10,mode:'starter',starter_limit:10,normal_limit:6}
  const capOf=async row=>(await dropArticles(db,user,health,{day:'2026-12-31',capacities:async()=>[row]})).accounts.find(a=>a.id==='objets').cap
  assert.deepEqual(await capOf(full),{limit:10,mode:'starter',starter:10,normal:6})
  assert.deepEqual(await capOf({...full,mode:'normal',day_limit:6}),{limit:6,mode:'normal',starter:10,normal:6})
  for(const bad of [{mode:'autre'},{mode:undefined},{normal_limit:undefined},{starter_limit:-1},{day_limit:'10'},{day_limit:2.5}])assert.equal(await capOf({...full,...bad}),undefined,JSON.stringify(bad))
})
test('plus de 300 annonces des Concurrents : rien n’est oublié, ni les anciennes en ligne, ni celles qui attendent, ni les articles réels',async()=>{
  const day=86400000,base=Date.parse('2026-12-31T10:00:00Z'),at=n=>new Date(base-n*day/10).toISOString()
  const drop=(n,state,more={})=>({...draft(n,state,{account_id:'objets',title:'Annonce '+n,price:'30',drop:{sale:String(7000+n),kind:'articles',cost:9}}),payload:{missing:[]},updated_at:at(n-1000),...more})
  const db=memory({vinted_accounts:[],scalency_settings:[{id:'account-start:known',value:{accounts:['objets']}},{id:'account-start:neuf',value:{mode:'starter',target:2}}],scalency_records:[{kind:'items',remote_id:'v1900',account:'objets',payload:{sold:true}}],listing_drafts:[
    ...Array.from({length:900},(_,i)=>drop(1001+i,'published',{published_at:at(1+i),vinted_id:'v'+(1001+i)})),
    drop(2000,'draft',{fields:{...drop(2000,'draft').fields,account_id:'',drop:{sale:'9000',kind:'articles',plan:{account:'objets',at:'2026-12-31T12:00:00Z'}}}}),
    {...draft(1,'published',{account_id:'neuf'}),published_at:at(950),updated_at:at(950)},{...draft(2,'draft',{account_id:''}),payload:{missing:[]},updated_at:at(960)}]})
  const health=async()=>({accounts:[{id:'objets',login:'deco',linked:true,kind:'articles',block:{kind:'articles'}},{id:'neuf',login:'neuf',linked:true,start:{target:2},block:{kind:'starter'}}]})
  const {articles,accounts}=await dropArticles(db,user,health,{day:'2026-12-31',capacities:async()=>[{account:'objets',remaining:4}]})
  assert.equal(articles.length,901);assert.equal(new Set(articles.map(a=>a.id)).size,901)
  // L'annonce qui attend ses photos garde sa place, même la plus ancienne de la liste.
  assert.equal(accounts[0].free,3)
  const old=articles.find(a=>a.id===uuid(1900))
  assert.deepEqual([old.state,old.login,old.sold,old.published_at,old.vinted_id],['published','deco',true,at(900),'v1900'])
  assert.deepEqual(old.fields,{account_id:'objets',title:'Annonce 1900',price:'30',drop:{sale:'8900',kind:'articles',cost:9}})
  const home=await starterSummary(db,user,base,health)
  assert.deepEqual([home.accounts[0].online,home.ready],[1,1])
})
test('onglet Concurrents : une annonce partie dit ce qu’on peut en faire, et montre ses 3 photos tant qu’elle n’est pas en ligne',async()=>{
  const owner='22222222-2222-4222-8222-222222222222',me={id:owner},file=n=>owner+'/'+uuid(900+n)+'.jpg',three=[1,2,3].map(n=>({path:file(n)}))
  const row=(n,state,more={})=>({...draft(n,state,{account_id:'objets',sku:'TEMU-'+String(n).padStart(10,'A'),drop:{sale:String(700+n)},title:'Annonce '+n}),owner_id:owner,photos:three,payload:{missing:[]},updated_at:new Date().toISOString(),...more})
  const signed=[],db=Object.assign(memory({scalency_settings:[],scalency_records:[],listing_drafts:[
    row(61,'draft',{fields:{...row(61,'draft').fields,account_id:''}}),
    row(62,'scheduled',{payload:{missing:[],scalency_job_id:'88'}}),
    row(63,'scheduled',{fields:{...row(63,'scheduled').fields,account_id:'banni'},payload:{missing:[],scalency_job_id:'89'}}),
    row(64,'attention',{payload:{missing:[],scalency_job_id:'90'}}),
    row(65,'attention',{updated_at:new Date(Date.now()-3600000).toISOString()}),
    row(66,'preparing',{updated_at:new Date(Date.now()-3600000).toISOString()}),
    row(67,'preparing'),
    row(68,'published',{vinted_id:'555'}),
    row(69,'draft',{photos:[{path:file(1)}],fields:{...row(69,'draft').fields,account_id:''}})]}),
    {storage:{from:()=>({createSignedUrls:async paths=>{signed.push(...paths);return {data:paths.map(path=>({path,signedUrl:'https://stock.example/'+path})),error:null}}})}})
  const health=async()=>({accounts:[{id:'objets',login:'deco',linked:true,kind:'articles',block:{kind:'articles'}},{id:'banni',login:'ex',linked:true,kind:'articles',block:{kind:'banned'}}]})
  const {articles}=await dropArticles(db,me,health,{day:'2026-12-31',capacities:async()=>[]}),of=n=>articles.find(a=>a.id===uuid(n))
  const flags=n=>['movable','returnable','checkable','lost'].filter(k=>of(n)[k]).join()
  assert.deepEqual([61,62,63,64,65,66,67,68].map(flags),['','movable','movable,lost','returnable','checkable','checkable','',''])
  // Les 3 photos, petites pour la liste et grandes au clic ; en ligne, seule la première sert encore.
  const small=n=>'https://stock.example/listing-thumbs/v1/'+file(n)+'.webp',full=n=>'https://stock.example/'+file(n)
  assert.deepEqual(of(61).shots,[1,2,3].map(n=>({small:small(n),full:full(n)})));assert.equal(of(61).photo,small(1));assert.equal(of(62).shots.length,3)
  assert.equal(of(68).shots,undefined);assert.equal(of(68).photo,small(1));assert.equal(of(68).vinted_id,'555')
  assert.equal(of(69).shots,undefined,'une seule photo : rien de plus à montrer')
  assert.equal(new Set(signed).size,signed.length,'chaque photo n’est signée qu’une fois')
})

test('onglet Concurrents : une annonce répartie retirée de la file ne repart pas d’elle-même ; programmée à la main, elle revient simplement',async()=>{
  const planned={account:'neuf',at:'2026-12-24T17:30:00Z'}
  const start=fields=>{const db=memory({listing_drafts:[{...waiting('scheduled'),fields:{...waiting('scheduled').fields,...fields}}],scalency_settings:[],scalency_commands:[{id:'x',request_id:'publish-'+uuid(4),owner_id:'u'}]});return {db,...back(db,[job('scheduled'),job('scheduled'),{status:'cancelled'}])}}
  const spread=start({drop:{sale:'701',kind:'articles',plan:planned}}),row=await returnReal(spread.db,user,{id:uuid(4)},spread.deps)
  assert.deepEqual([row.state,row.fields.account_id],['draft',''])
  assert.deepEqual(row.fields.drop,{sale:'701',kind:'articles',plan:{...planned,stopped:'Retirée de la file de ce compte.'}})
  // L'envoi automatique la laisse où elle est : son départ est arrêté.
  assert.equal((await sendPlanned(spread.db,user,{id:uuid(4)},{})).sent,false);assert.equal(spread.db.tables.listing_drafts[0].state,'draft')
  // Sans répartition (programmée à la main) : aucun plan n'est inventé. Un article réel n'a rien de tout cela.
  const manual=start({drop:{sale:'702',kind:'articles'}});assert.deepEqual((await returnReal(manual.db,user,{id:uuid(4)},manual.deps)).fields.drop,{sale:'702',kind:'articles'})
  const own=start({});assert.equal((await returnReal(own.db,user,{id:uuid(4)},own.deps)).fields.drop,undefined)
  // Un arrêt déjà écrit garde sa raison.
  const told=start({drop:{sale:'703',plan:{...planned,stopped:'Ce compte a déjà toutes ses annonces du jour.'}}})
  assert.equal((await returnReal(told.db,user,{id:uuid(4)},told.deps)).fields.drop.plan.stopped,'Ce compte a déjà toutes ses annonces du jour.')
})

test('article Temu : il part sur un compte Articles sans objectif à respecter, jamais sur un compte neuf ni sur un compte Vêtements',async()=>{
  const fill=db=>{db.tables.scalency_settings.push({id:'category-options-fr:1960',value:{at:new Date().toISOString(),options:lamp}},{id:'real-photo:x',value:{draft:uuid(35)}})
  db.tables.listing_drafts=[{id:uuid(35),version:1,state:'draft',owner_id:'u',photos:[{path:'p'}],payload:{},
    fields:{account_id:'',sku:'TEMU-ABCDEF0123',real:{what:'Lampe',brand:'',condition:'Neuf sans étiquette',parcel:'Petit',notes:'',location:''},drop:{sale:'8123456789',kind:'articles'},title:'Lampe de chevet',description:'Petite lampe.',price:'24.90',catalog_id:1960,status_id:6,package_size_id:2,color_ids:[12],item_attributes:[]}}];return db}
  // Le même compte : d'abord compte neuf, puis passé en normal.
  const starter=fill(starterDb()),normal=fill(starterDb({mode:'normal'}))
  const before=globalThis.fetch,key=process.env.SCALENCY_API_KEY;process.env.SCALENCY_API_KEY='essai'
  const posted=[],queued=[]
  globalThis.fetch=async(url,o={})=>{
    if(o.method==='POST'){posted.push(JSON.parse(o.body));return new Response(JSON.stringify({dry_run:true,would_queue:true}),{headers:{'content-type':'application/json'}})}
    return new Response(JSON.stringify({data:[{id:'neuf',login:'neuf',linked:true,agent}],has_more:false}),{headers:{'content-type':'application/json'}})
  }
  const deps={photosFor:async()=>['https://stock.example/a.jpg'],queueListing:async(_db,_user,row,payload)=>{queued.push({row,payload});return {job:{id:'9'}}}}
  try{
    await assert.rejects(sendReal(starter,user,{id:uuid(35),version:1,account:'neuf'},deps),e=>e.status===423&&/compte neuf/.test(e.message))
    assert.equal(queued.length,0);assert.equal(posted.length,0)
    await assert.rejects(sendReal(normal,user,{id:uuid(35),version:1,account:'neuf'},deps),e=>e.status===409&&/compte Vêtements/.test(e.message))
    assert.equal(queued.length,0);assert.equal(posted.length,0)
    normal.tables.scalency_settings.push({id:'account-kind:neuf',value:{kind:'articles'}})
    await sendReal(normal,user,{id:uuid(35),version:1,account:'neuf'},deps)
  }finally{globalThis.fetch=before;if(key===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=key}
  assert.equal(queued.length,1);assert.equal(queued[0].row.fields.account_id,'neuf');assert.equal(queued[0].row.fields.drop.sale,'8123456789')
  assert.deepEqual([queued[0].payload.account_id,queued[0].payload.brand,queued[0].payload.sku,queued[0].payload.package_size_id],['neuf','Sans marque','TEMU-ABCDEF0123',2])
  assert.equal(posted[0].dry_run,true)
})
test('vendu, un article Temu ne va jamais au panier SHEIN et dit qu’il se commande sur Temu',()=>{
  const sale=(id,sku)=>({id,account:'a',accountId:'a',date:'2026-12-22T08:00:00Z',state:'to_order',status:'',lines:[{id:'l',sku,size:'',title:'Lampe',state:'to_order'}]})
  const {groups,incomplete}=scalencyPurchaseCart([sale('1','TEMU-ABCDEF0123'),sale('2','sz25082280073064422')],'2026-12-22')
  assert.deepEqual(groups.map(g=>g.sku),['sz25082280073064422']);assert.equal(incomplete.length,0)
  assert.deepEqual(arrivalInfo(sale('1','TEMU-ABCDEF0123'),new Map()),{state:'unknown',label:'Article Temu : à commander sur Temu'})
  assert.equal(arrivalInfo(sale('2','sz1'),new Map()).label,'Achat SHEIN non retrouvé')
})
test('résumé de l’accueil et réserve : un article Temu ne compte pas dans les articles réels prêts',async()=>{
  const db=starterDb();db.tables.scalency_records=[]
  db.tables.listing_drafts=[{...draft(41,'draft',{account_id:''}),payload:{missing:[]}},{...draft(42,'draft',{account_id:'',sku:'TEMU-ABCDEF0123',drop:{sale:'1'}}),payload:{missing:[]}}]
  const {starterSummary}=await import('./real-articles.js')
  const summary=await starterSummary(db,user,Date.now(),async()=>({accounts:[{id:'neuf',login:'neuf',linked:true,start:{target:2},block:{kind:'starter'}}]}))
  assert.equal(summary.ready,1)
})

test('tous les comptes neufs d’un coup : chacun reçoit sa première annonce avant qu’un autre ait sa deuxième',()=>{
  const acc=(id,sent,target,more)=>({id,sent,target,blocked:null,...more}),ready=['a','b','c','d','e','f','g'].map(id=>({id}))
  const plan=(accounts,n=ready.length)=>spread(accounts,ready.slice(0,n)).map(x=>x.account.id+':'+x.articles.map(a=>a.id).join(''))
  const all=[acc('un',1,2),acc('deux',0,3),acc('banni',0,2,{blocked:'Compte banni'}),acc('fini',2,2),acc('trois',0,2)]
  // Assez d'articles : chaque compte va jusqu'à son objectif, banni et fini exclus, aucun article donné deux fois.
  assert.deepEqual(plan(all),['un:c','deux:adf','trois:be'])
  // Trop peu : les comptes sans aucune annonce passent d'abord, le plus ancien article part en premier.
  assert.deepEqual(plan(all,3),['un:c','deux:a','trois:b'])
  assert.deepEqual(plan(all,1),['un:','deux:a','trois:'])
  assert.deepEqual(plan(all,0),['un:','deux:','trois:'])
  assert.deepEqual(spread([],ready),[])
})

const toy={catalog:{id:9001,title:'Figurines'},ancestors:[{id:1193,title:'Enfants'},{id:1499,title:'Jeux et jouets'},{id:1730,title:'Figurines et accessoires'},{id:9001,title:'Figurines'}],conditions:[{id:3,title:'Bon état'}],package_sizes:[{id:1,title:'Petit'}],
  size_groups:[{title:'Taille',sizes:[{id:616,title:'6-9 mois / 68 cm'},{id:620,title:'Taille unique'},{id:1569,title:'S'}]}],attributes:[]}
test('figurine : « Taille unique » est choisie d’office, à l’ajout comme pour celles qui attendaient ; une robe sans taille reste à compléter',async()=>{
  const owner='22222222-2222-4222-8222-222222222222',path=n=>owner+'/'+String(n).repeat(8)+'-4444-4444-8444-444444444444.jpg',at=new Date().toISOString()
  const dress={...options,size_groups:[{sizes:[{id:9,title:'M / 38 / 10'},{id:1226,title:'Taille unique'}]}]}
  const db=withPhotos({listing_drafts:[]},{[path(1)]:await picture(21),[path(2)]:await picture(22),[path(3)]:await picture(23)})
  db.tables.scalency_settings.push({id:'category-options-fr:9001',value:{at,options:toy}},{id:'category-options-fr:1',value:{at,options:dress}},
    {id:'listing-catalogs-fr',value:{at,rows:[{id:9001,title:'Figurines',parent_id:null}]}})
  const base=db.from;db.from=name=>{const q=base(name);if(name==='listing_drafts')q.insert=row=>{db.tables.listing_drafts.push({version:1,...structuredClone(row)});return db.from(name).eq('id',row.id)};return q}
  const add=(n,size)=>createReal(db,{id:owner},{id:uuid(20+n),what:'Figurine Luke',condition:'Bon état',price:'8',size,color_ids:[1],photos:[{path:path(n)}]})
  const plain=await add(1,'')
  assert.deepEqual([plain.fields.catalog_id,plain.fields.size_id,plain.fields.title,plain.missing,plain.ready],[9001,620,'Figurine Luke',[],true])
  // Une hauteur tapée n'est pas perdue ; « Taille unique » tapée ne s'écrit pas dans le titre ; une vraie taille Vinted est gardée.
  const tall=await add(2,'16 cm');assert.deepEqual([tall.fields.size_id,tall.fields.title,tall.ready],[620,'Figurine Luke',true]);assert.match(tall.fields.description,/Dimensions : 16 cm/)
  const typed=await add(3,'Taille unique');assert.deepEqual([typed.fields.size_id,typed.fields.title,typed.ready],[620,'Figurine Luke',true]);assert.ok(!/taille/i.test(typed.fields.description))
  const kept=await saveReal(db,{id:owner},{id:uuid(21),version:1,fields:{...plain.fields,size_id:1569,size_text:'S'}});assert.equal(kept.fields.size_id,1569)
  // Fiche ajoutée avant la règle : l'ouverture de la page la complète, une seule fois, sans toucher à la robe.
  const rows=db.tables.listing_drafts,[old]=rows
  Object.assign(old,{version:5,updated_at:at,fields:{...old.fields,size_id:null,size_text:''},payload:{missing:['Taille Vinted'],category:'Figurines'}})
  rows.push({...structuredClone(old),id:uuid(30),fields:{...old.fields,catalog_id:1,real:{...old.fields.real,what:'Robe longue'}},payload:{missing:['Taille Vinted'],category:'Robes'}})
  db.tables.scalency_records=[]
  const page=async()=>(await realArticles(db,{id:owner})).articles,first=await page()
  assert.deepEqual([first.find(a=>a.id===old.id).ready,first.find(a=>a.id===old.id).fields.size_id,old.version],[true,620,6])
  assert.deepEqual([first.find(a=>a.id===uuid(30)).ready,first.find(a=>a.id===uuid(30)).fields.size_id],[false,null])
  await page();assert.equal(old.version,6)
  const ugly=await saveReal(db,{id:owner},{id:old.id,version:6,fields:{...old.fields,size_text:'Taille unique',title:'Figurine pop taille Taille unique'}});assert.equal(ugly.fields.title,'Figurine pop')
  // Par le rayon même sans le mot « figurine » ; jamais pour un déguisement d'enfant, rangé lui aussi dans « Jeux et jouets ».
  assert.equal(oneSize({real:{what:'Dark Vador'}},{...toy,catalog:{id:9002,title:'Personnages'}}),620)
  assert.equal(oneSize({real:{what:'Princesse'}},{...toy,catalog:{id:3329,title:'Déguisements et jeux de rôle'},ancestors:[{id:1499},{id:3329}]}),null)
})

// ——— Comptes Articles et répartition des Concurrents ———
test('compte Articles : il refuse les robes du Catalogue et accepte les articles des concurrents ; décoché, il redevient un compte Vêtements',async()=>{
  const db=memory({scalency_settings:[{id:'account-start:known',value:{accounts:['a','b','n','ban']}},{id:'account-start:n',value:{mode:'starter',target:2}}],vinted_accounts:[],
    scalency_records:['a','n','ban'].map(remote_id=>({kind:'accounts',remote_id,payload:{}}))})
  const read=async()=>readAccountHealth(db,async()=>({checkedAt:'2026-12-30T10:00:00Z',accounts:[...(await live('a','b','n')()).accounts,{id:'ban',login:'ban',linked:true,block:{kind:'banned',label:'Compte banni',until:null}}]}))
  for(const account of ['a','n','ban'])assert.deepEqual(await saveKind(db,{account,kind:'articles'}),{account,kind:'articles'})
  const health=await read()
  // Un compte neuf reste un compte neuf, un compte banni reste banni : le réglage ne débloque jamais rien.
  assert.deepEqual(health.accounts.map(a=>[a.id,a.block?.kind||null,a.kind||null]),[['a','articles','articles'],['b',null,null],['n','starter','articles'],['ban','banned','articles']])
  assert.match(health.accounts[0].block.label,/Compte Articles/)
  await assert.rejects(requireListingAccount('a',read),e=>e.status===423&&/compte Articles/.test(e.message)&&e.keepReady===true)
  assert.equal((await requireListingAccount('a',read,{articles:true})).kind,'articles')
  await assert.rejects(requireListingAccount('n',read,{articles:true}),e=>e.status===423&&/compte neuf/.test(e.message))
  await assert.rejects(requireListingAccount('ban',read,{articles:true}),e=>e.status===423&&/banni/.test(e.message))
  assert.equal((await requireListingAccount('b',read)).kind,undefined)
  await saveKind(db,{account:'a',kind:'clothes'})
  assert.equal((await read()).accounts[0].block,null);await requireListingAccount('a',read)
  assert.equal(db.tables.scalency_settings.some(r=>r.id==='account-kind:a'),false)
  await assert.rejects(saveKind(db,{account:'inconnu',kind:'articles'}),e=>e.status===404)
  await assert.rejects(saveKind(db,{account:'a',kind:'meubles'}),/Articles/)
  await assert.rejects(saveKind(db,{account:'a b',kind:'articles'}))
})
test('répartition : l’annonce garde son compte et son heure ; jamais deux fois la même vente sur le même compte',async()=>{
  const {db,me}=await dropDb(),at=new Date(Date.now()+3600000).toISOString()
  const row=await createDrop(db,me,{id:uuid(61),...sheet,plan:{account:'objets',at}})
  assert.deepEqual(row.fields.drop.plan,{account:'objets',at});assert.equal(row.fields.drop.kind,'articles');assert.equal(row.fields.account_id,'')
  await assert.rejects(createDrop(db,me,{id:uuid(62),...sheet,plan:{account:'objets',at}}),e=>e.status===409&&/déjà prévu sur ce compte/.test(e.message))
  // Le même clic reçu deux fois : la même fiche. Un autre compte : accepté.
  assert.equal((await createDrop(db,me,{id:uuid(61),...sheet,plan:{account:'objets',at}})).id,uuid(61))
  assert.equal((await createDrop(db,me,{id:uuid(63),...sheet,plan:{account:'autre',at}})).fields.drop.plan.account,'autre')
  // Déjà partie sur ce compte par le bouton « Programmer » : refusée aussi.
  db.tables.listing_drafts.find(d=>d.id===uuid(63)).fields.account_id='parti'
  await assert.rejects(createDrop(db,me,{id:uuid(66),...sheet,plan:{account:'parti',at}}),e=>e.status===409)
  for(const plan of [{account:'objets',at:'hier'},{account:'a b',at},{account:'objets',at:new Date(Date.now()+40*86400000).toISOString()},{at}])
    await assert.rejects(createDrop(db,me,{id:uuid(64),...sheet,sale:'77',plan}),'plan refusé : '+JSON.stringify(plan))
  assert.equal(db.tables.listing_drafts.length,2)
  assert.equal((await createDrop(db,me,{id:uuid(65),...sheet,sale:'78',clothes:true})).fields.drop.kind,'clothes')
  assert.equal((await createDrop(db,me,{id:uuid(67),...sheet,sale:'79',clothes:'oui'})).fields.drop.kind,'articles')
})
test('répartition : les annonces réparties qui attendent leurs photos occupent déjà une place du compte',async()=>{
  const plan=(account,more={})=>({account,at:'2026-12-31T10:00:00Z',...more})
  const db=memory({scalency_settings:[],listing_drafts:[
    {...draft(81,'draft',{account_id:'',sku:'TEMU-AAAAAAAAAA',drop:{sale:'701',plan:plan('objets')}}),photos:[],payload:{missing:['Photos']}},
    {...draft(82,'draft',{account_id:'',sku:'TEMU-BBBBBBBBBB',drop:{sale:'702',plan:plan('objets',{stopped:'Plafond atteint.'})}}),payload:{missing:[]}},
    {...draft(83,'scheduled',{account_id:'objets',sku:'TEMU-CCCCCCCCCC',drop:{sale:'703',plan:plan('objets')}}),payload:{missing:[]}},
    {...draft(84,'draft',{account_id:'',sku:'TEMU-DDDDDDDDDD',drop:{sale:'704',plan:plan('objets')}}),payload:{missing:[]}}]})
  const health=async()=>({accounts:[{id:'objets',login:'deco',linked:true,kind:'articles',block:{kind:'articles'}}]})
  const {accounts,articles}=await dropArticles(db,user,health,{day:'2026-12-31',capacities:async()=>[{account:'objets',remaining:3}]})
  // 3 places, 2 annonces réparties en attente (la partie et l'arrêtée ne comptent pas) : 1 place libre.
  assert.deepEqual(accounts,[{id:'objets',login:'deco',kind:'articles',free:1}])
  assert.deepEqual(articles.map(a=>a.plan_login),['deco','deco',undefined,'deco'])
  // Places illisibles : dit « inconnu », jamais un nombre inventé. Jour invalide : celui d'aujourd'hui.
  const blind=await dropArticles(db,user,health,{day:'demain',capacities:async()=>{throw Error('panne')}})
  assert.equal(blind.accounts[0].free,null);assert.match(blind.day,/^\d{4}-\d\d-\d\d$/)
  assert.equal((await dropArticles(db,user,health,{day:'2026-12-31',capacities:async()=>[{account:'objets',remaining:1}]})).accounts[0].free,0)
  // La veille, ces annonces n'occupent pas encore de place ; le lendemain, restées en retard, elles en occupent.
  assert.equal((await dropArticles(db,user,health,{day:'2026-12-30',capacities:async()=>[{account:'objets',remaining:3}]})).accounts[0].free,3)
  assert.equal((await dropArticles(db,user,health,{day:'2027-01-01',capacities:async()=>[{account:'objets',remaining:3}]})).accounts[0].free,1)
})
test('répartition : chaque compte dit toutes ses heures déjà prises, file de Scalency et robes du Catalogue comprises',async()=>{
  const min=60000,base=Math.ceil(Date.now()/min)*min,iso=m=>new Date(base+m*min).toISOString(),job=(id,account,payload)=>({kind:'jobs',account,remote_id:String(id),sort_at:iso(0),payload:{type:'publish',...payload}})
  const put=(n,state,fields,more={})=>({...draft(n,state,{sku:'S'+n,...fields}),payload:{missing:[]},updated_at:iso(0),...more}),plain=row=>{delete row.fields.drop;delete row.fields.real;return row}
  const db=memory({scalency_settings:[],scalency_records:[
      job(1,'objets',{status:'queued',not_before:iso(60)}),job(2,'objets',{status:'done',done_at:iso(-20)}),job(3,'objets',{status:'cancelled',not_before:iso(90)}),
      // Scalency a repoussé cette annonce : c'est son heure à lui qui compte, pas celle de notre fiche.
      job(4,'objets',{status:'scheduled',not_before:iso(300)}),job(5,'autre',{status:'queued',not_before:iso(61)}),{...job(6,'objets',{status:'queued',not_before:iso(62)}),payload:{type:'bump',status:'queued',not_before:iso(62)}}],
    listing_drafts:[put(1,'draft',{account_id:'',drop:{sale:'1',plan:{account:'objets',at:iso(120)}}}),put(2,'draft',{account_id:'',drop:{sale:'2',plan:{account:'objets',at:iso(125),stopped:'non'}}}),
      plain(put(3,'preparing',{account_id:'objets'},{scheduled_at:iso(180),owner_id:'collegue'})),put(4,'scheduled',{account_id:'objets',drop:{sale:'4'}},{scheduled_at:iso(240),payload:{missing:[],scalency_job_id:'4'}}),
      put(5,'published',{account_id:'objets',drop:{sale:'5'}},{published_at:iso(-10)}),put(6,'published',{account_id:'objets',drop:{sale:'6'}},{published_at:iso(-300)})]})
  const health=async()=>({accounts:[{id:'objets',login:'deco',linked:true,kind:'articles',block:{kind:'articles'}}]})
  const {accounts}=await dropArticles(db,user,health,{day:'2026-12-31',capacities:async()=>[]})
  assert.deepEqual(accounts[0].taken,[-20,-10,60,120,180,300].map(iso))
})
test('tes ventes : une annonce vendue est dite vendue, et l’article peut repartir sur le même compte ; pas vendue, elle le bloque toujours',async()=>{
  const {db,me}=await dropDb(),at=new Date(Date.now()+3600000).toISOString()
  await createDrop(db,me,{id:uuid(91),...sheet,plan:{account:'objets',at}})
  const first=db.tables.listing_drafts[0]
  Object.assign(first,{state:'published',vinted_id:'555',published_at:at});first.fields.account_id='objets'
  // En ligne sur « objets », pas vendue (ou inconnue de la copie locale) : toujours refusée.
  await assert.rejects(createDrop(db,me,{id:uuid(92),...sheet,plan:{account:'objets',at}}),e=>e.status===409)
  db.tables.scalency_records=[{kind:'items',account:'objets',remote_id:'555',payload:{sold:false}},{kind:'orders',account:'objets',remote_id:'555',payload:{sold:true}}]
  await assert.rejects(createDrop(db,me,{id:uuid(92),...sheet,plan:{account:'objets',at}}),e=>e.status===409)
  // Vendue : le même article repart sur le même compte. La nouvelle annonce, pas vendue, le bloque à son tour.
  db.tables.scalency_records[0].payload.sold=true
  assert.equal((await createDrop(db,me,{id:uuid(92),...sheet,plan:{account:'objets',at}})).fields.drop.plan.account,'objets')
  await assert.rejects(createDrop(db,me,{id:uuid(93),...sheet,plan:{account:'objets',at}}),e=>e.status===409)
  const health=async()=>({accounts:[{id:'objets',login:'deco',linked:true,kind:'articles',block:{kind:'articles'}}]})
  const {articles}=await dropArticles(db,me,health,{capacities:async()=>[]})
  assert.deepEqual(articles.map(a=>[a.id,a.sold===true]).sort(),[[uuid(91),true],[uuid(92),false]])
  // Une annonce encore en attente n'est jamais dite vendue, même si son numéro Vinted traîne.
  Object.assign(first,{state:'scheduled'})
  assert.equal((await dropArticles(db,me,health,{capacities:async()=>[]})).articles.some(a=>a.sold),false)
})
test('un vêtement des concurrents garde la taille de l’annonce vendue ; un article n’en reçoit jamais',async()=>{
  const {db,me}=await dropDb(),stamp=new Date().toISOString()
  db.tables.scalency_settings.push({id:'category-options-fr:1',value:{at:stamp,options}})
  db.tables.scalency_settings.find(r=>r.id==='listing-catalogs-fr').value.rows.push({id:1,title:'Robes',parent_id:null})
  const dress=await createDrop(db,me,{id:uuid(94),...sheet,sale:'81',catalog_id:'1',clothes:true,size:' M '})
  assert.deepEqual([dress.fields.size_text,dress.fields.size_id,dress.fields.drop.kind],['M',9,'clothes'])
  assert.equal(dress.missing.includes('Taille Vinted'),false)
  // Taille inconnue de la rubrique : l'annonce le dit, elle ne part pas sans.
  const odd=await createDrop(db,me,{id:uuid(95),...sheet,sale:'82',catalog_id:'1',clothes:true,size:'Géante'})
  assert.ok(odd.missing.includes('Taille Vinted'))
  assert.equal((await createDrop(db,me,{id:uuid(96),...sheet,sale:'83',size:'M'})).fields.size_text,'')
  await assert.rejects(createDrop(db,me,{id:uuid(97),...sheet,sale:'84',clothes:true,size:'x'.repeat(41)}),/Taille/)
})
// Une annonce répartie, prête, sur un compte Articles (« neuf », repassé en normal puis coché Articles).
function plannedDb(plan,{payload={missing:[]},clothes=false,articles=true,old=false}={}){
  const db=starterDb({mode:'normal'})
  db.tables.scalency_settings.push({id:'category-options-fr:1960',value:{at:new Date().toISOString(),options:lamp}},{id:'real-photo:x',value:{draft:uuid(70)}},...(articles?[{id:'account-kind:neuf',value:{kind:'articles'}}]:[]))
  db.tables.listing_drafts=[{id:uuid(70),version:1,state:'draft',owner_id:'u',photos:[{path:'p'}],payload,
    fields:{account_id:'',sku:'TEMU-ABCDEF0123',real:{what:'Lampe',brand:'',condition:'Neuf sans étiquette',parcel:'Petit',notes:'',location:''},drop:{sale:'8123456789',...(old?{}:{kind:clothes?'clothes':'articles'}),...(plan?{plan}:{})},
      title:'Lampe de chevet',description:'Petite lampe.',price:'24.90',catalog_id:1960,status_id:6,package_size_id:2,color_ids:[12],item_attributes:[]}}]
  return db
}
// Scalency répond à l'essai d'envoi ; la mise en file est celle que le test fournit.
async function withScalency(run){
  const before=globalThis.fetch,key=process.env.SCALENCY_API_KEY;process.env.SCALENCY_API_KEY='essai'
  const calls={posted:0,read:0}
  globalThis.fetch=async(url,o={})=>{
    if(o.method==='POST'){calls.posted++;return new Response(JSON.stringify({dry_run:true,would_queue:true}),{headers:{'content-type':'application/json'}})}
    calls.read++
    return new Response(JSON.stringify({data:[{id:'neuf',login:'neuf',linked:true,agent}],has_more:false}),{headers:{'content-type':'application/json'}})
  }
  try{return await run(calls)}finally{globalThis.fetch=before;if(key===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=key}
}
const row70=db=>db.tables.listing_drafts[0]
test('répartition : photos arrivées, l’annonce part seule sur son compte à l’heure prévue ; heure passée, dans la demi-heure',async()=>{
  const clock=Date.parse('2026-12-30T10:00:00Z'),queued=[]
  const tools={photosFor:async()=>['https://stock.example/a.jpg'],queueListing:async(_db,_user,row,payload,at)=>{queued.push({row,payload,at});return {job:{id:'9'}}}}
  await withScalency(async()=>{
    const later=new Date(Date.now()+2*3600000).toISOString(),db=plannedDb({account:'neuf',at:later})
    assert.deepEqual(await sendPlanned(db,user,{id:uuid(70)},tools),{sent:true,account:'neuf',at:later})
    assert.equal(queued.length,1);assert.equal(queued[0].at.toISOString(),later);assert.equal(queued[0].row.fields.account_id,'neuf');assert.equal(queued[0].payload.account_id,'neuf')
    // L'heure prévue est passée pendant la création des photos : départ 5 à 30 minutes plus tard, jamais dans le passé.
    const late=plannedDb({account:'neuf',at:new Date(Date.now()-3600000).toISOString()})
    const sent=await sendPlanned(late,user,{id:uuid(70)},tools),wait=Date.parse(sent.at)-Date.now()
    assert.equal(sent.sent,true);assert.ok(wait>=4*60000&&wait<=31*60000,'départ dans '+Math.round(wait/60000)+' min')
    // Moins de 2 minutes avant l'heure : trop juste, elle part aussi dans la demi-heure.
    const tight=plannedDb({account:'neuf',at:new Date(Date.now()+60000).toISOString()})
    assert.ok(Date.parse((await sendPlanned(tight,user,{id:uuid(70)},tools)).at)-Date.now()>=4*60000)
  })
  assert.equal(queued.length,3);assert.ok(clock)
  // Le même article sur deux comptes : ses deux départs gardent 45 minutes d'écart, même quand les photos arrivent en retard.
  await withScalency(async()=>{
    const m=60000,iso=t=>new Date(t).toISOString(),base=Date.now(),go=async(at,others)=>{
      const db=plannedDb({account:'neuf',at:iso(at)}),sale=row70(db).fields.drop.sale
      others.forEach((o,i)=>db.tables.listing_drafts.push({id:uuid(80+i),owner_id:'u',version:1,state:'scheduled',photos:[],payload:{},...o,fields:{account_id:'autre',drop:{sale:o.sale||sale}}}))
      return Date.parse((await sendPlanned(db,user,{id:uuid(70)},tools)).at)
    }
    // Les deux en retard : la première part dans 10 minutes, celle-ci 45 minutes après elle.
    assert.equal(await go(base-60*m,[{scheduled_at:iso(base+10*m)}]),base+55*m)
    assert.equal(await go(base-60*m,[{state:'published',scheduled_at:null,published_at:iso(base+5*m)}]),base+50*m)
    // Troisième annonce juste après : l'heure saute aussi celle-là.
    assert.equal(await go(base-60*m,[{scheduled_at:iso(base+60*m)},{scheduled_at:iso(base+10*m)}]),base+105*m)
    // Assez loin, autre article, ou annonce encore en préparation : l'heure prévue reste.
    for(const o of [{scheduled_at:iso(base+60*m)},{scheduled_at:iso(base+120*m),sale:'999999'},{state:'draft',scheduled_at:iso(base+120*m)}])assert.equal(await go(base+120*m,[o]),base+120*m)
  })
})
test('répartition : photos en retard, l’annonce garde 45 minutes avec tout ce qui est prévu sur son compte ; deux départs demandés ensemble aussi',async()=>{
  const m=60000,base=Date.now(),iso=t=>new Date(t).toISOString(),tools=db=>({photosFor:async()=>['https://stock.example/a.jpg'],queueListing:async(_db,_u,row,_p,at)=>{Object.assign(db.tables.listing_drafts.find(d=>d.id===row.id),{state:'scheduled',scheduled_at:at.toISOString()});return {job:{id:'9'}}}})
  await withScalency(async()=>{
    // Une robe du Catalogue dans la file de Scalency, et une annonce en préparation, sur le même compte.
    const db=plannedDb({account:'neuf',at:iso(base-60*m)})
    db.tables.scalency_records=[{kind:'jobs',account:'neuf',remote_id:'1',sort_at:iso(base),payload:{type:'publish',status:'queued',not_before:iso(base+20*m)}},{kind:'jobs',account:'autre',remote_id:'2',sort_at:iso(base),payload:{type:'publish',status:'queued',not_before:iso(base+70*m)}}]
    db.tables.listing_drafts.push({id:uuid(85),owner_id:'collegue',version:1,state:'preparing',photos:[],payload:{},scheduled_at:iso(base+90*m),updated_at:iso(base),fields:{account_id:'neuf'}})
    const at=Date.parse((await sendPlanned(db,user,{id:uuid(70)},tools(db))).at)
    assert.ok([20,90].every(n=>Math.abs(at-base-n*m)>=45*m)&&at>=base+135*m,iso(at))
    // Une heure prévue et libre n'est pas changée.
    const calm=plannedDb({account:'neuf',at:iso(base+200*m)});calm.tables.scalency_records=structuredClone(db.tables.scalency_records)
    assert.equal(Date.parse((await sendPlanned(calm,user,{id:uuid(70)},tools(calm))).at),base+200*m)
    // Deux annonces en retard dont les photos arrivent au même instant : jamais la même heure.
    const two=plannedDb({account:'neuf',at:iso(base-60*m)}),twin=structuredClone(row70(two));twin.id=uuid(71);twin.fields.drop.sale='99';two.tables.listing_drafts.push(twin)
    two.tables.scalency_settings.push({id:'real-photo:y',value:{draft:uuid(71)}})
    const [a,b]=await Promise.all([70,71].map(n=>sendPlanned(two,user,{id:uuid(n)},tools(two))))
    assert.ok(Math.abs(Date.parse(a.at)-Date.parse(b.at))>=45*m,a.at+' et '+b.at)
  })
})
test('répartition : rien ne part tant que la fiche est incomplète, sans plan, ou déjà partie',async()=>{
  const tools={photosFor:async()=>assert.fail('photos lues'),queueListing:async()=>assert.fail('envoyé')},at=new Date(Date.now()+3600000).toISOString()
  await withScalency(async calls=>{
    assert.deepEqual(await sendPlanned(plannedDb({account:'neuf',at},{payload:{missing:['Photos']}}),user,{id:uuid(70)},tools),{sent:false,waiting:true})
    assert.deepEqual(await sendPlanned(plannedDb({account:'neuf',at},{payload:{}}),user,{id:uuid(70)},tools),{sent:false,waiting:true})
    assert.deepEqual(await sendPlanned(plannedDb(null),user,{id:uuid(70)},tools),{sent:false})
    const gone=plannedDb({account:'neuf',at});row70(gone).state='scheduled'
    assert.deepEqual(await sendPlanned(gone,user,{id:uuid(70)},tools),{sent:false})
    assert.deepEqual(await sendPlanned(plannedDb({account:'neuf',at,stopped:'Plafond atteint.'}),user,{id:uuid(70)},tools),{sent:false})
    await assert.rejects(sendPlanned(plannedDb({account:'neuf',at}),{id:'autre'},{id:uuid(70)},tools),e=>e.status===404)
    assert.deepEqual(calls,{posted:0,read:0},'Scalency n’est jamais interrogé')
  })
})
test('répartition : un refus net arrête l’annonce, qui reste à programmer à la main ; une panne passagère ne change rien',async()=>{
  const at=new Date(Date.now()+3600000).toISOString(),photosFor=async()=>['https://stock.example/a.jpg']
  await withScalency(async()=>{
    // Plus de place ce jour-là : la mise en file est refusée après que la fiche a reçu son compte.
    const full=plannedDb({account:'neuf',at});let tries=0
    const refuse=async()=>{tries++;throw new ScalencyError('Plafond atteint pour cette sélection. Places disponibles pour ce jour : 0.',409)}
    const first=await sendPlanned(full,user,{id:uuid(70)},{photosFor,queueListing:refuse})
    assert.equal(first.sent,false);assert.match(first.stopped,/Plafond atteint/)
    assert.match(row70(full).fields.drop.plan.stopped,/Plafond atteint/);assert.equal(row70(full).fields.account_id,'');assert.equal(row70(full).state,'draft')
    // Elle ne retente plus toute seule.
    assert.deepEqual(await sendPlanned(full,user,{id:uuid(70)},{photosFor,queueListing:refuse}),{sent:false});assert.equal(tries,1)
    // Compte décoché entre-temps (redevenu Vêtements) : refus net aussi, rien n'est envoyé.
    const wrong=plannedDb({account:'neuf',at},{articles:false})
    const stopped=await sendPlanned(wrong,user,{id:uuid(70)},{photosFor,queueListing:async()=>assert.fail('envoyé')})
    assert.match(stopped.stopped,/compte Vêtements/);assert.match(row70(wrong).fields.drop.plan.stopped,/compte Vêtements/)
    // Panne de Scalency (502) ou erreur inconnue : l'erreur remonte, le plan reste intact pour le prochain essai.
    for(const error of [new ScalencyError('Scalency ne répond pas.',502),new ScalencyError('Trop long.',408),Error('réseau')]){
      const down=plannedDb({account:'neuf',at})
      await assert.rejects(sendPlanned(down,user,{id:uuid(70)},{photosFor,queueListing:async()=>{throw error}}),e=>e===error)
      assert.equal(row70(down).fields.drop.plan.stopped,undefined)
    }
  })
})
test('répartition : le site ouvert sur deux écrans ne fait partir l’annonce qu’une fois, et une fiche qui bouge n’arrête rien',async()=>{
  const at=new Date(Date.now()+3600000).toISOString(),photosFor=async()=>['https://stock.example/a.jpg']
  await withScalency(async()=>{
    const db=plannedDb({account:'neuf',at});let sent=0,release
    const slow=()=>{sent++;return new Promise(ok=>{release=()=>ok({job:{id:'9'}})})}
    const first=sendPlanned(db,user,{id:uuid(70)},{photosFor,queueListing:slow}),second=sendPlanned(db,user,{id:uuid(70)},{photosFor,queueListing:slow})
    assert.equal(first,second,'la même exécution pour les deux demandes')
    while(!release)await new Promise(r=>setTimeout(r,2))
    release();assert.equal((await first).sent,true);assert.equal(sent,1)
    // Un autre clic a pris la fiche pendant l'envoi : pas de refus noté, le plan reste intact.
    for(const error of [Object.assign(new ScalencyError('Le brouillon a changé. Rouvre-le.',409),{moved:true}),new ScalencyError('Trop de demandes.',429)]){
      const busy=plannedDb({account:'neuf',at}),run=sendPlanned(busy,user,{id:uuid(70)},{photosFor,queueListing:async()=>{throw error}})
      if(error.moved)assert.deepEqual(await run,{sent:false});else await assert.rejects(run,e=>e===error)
      assert.equal(row70(busy).fields.drop.plan.stopped,undefined)
    }
    // La fiche a changé de version entre la lecture et l'envoi : même chose.
    const raced=plannedDb({account:'neuf',at}),base=raced.from
    let bumped=false;raced.from=name=>{const q=base(name);if(name==='scalency_settings'&&!bumped){bumped=true;row70(raced).version=7}return q}
    assert.deepEqual(await sendPlanned(raced,user,{id:uuid(70)},{photosFor,queueListing:async()=>assert.fail('envoyé')}),{sent:false})
    assert.equal(row70(raced).fields.drop.plan.stopped,undefined)
  })
})
test('un vêtement des concurrents part sur un compte Vêtements, jamais sur un compte Articles',async()=>{
  const tools={photosFor:async()=>['https://stock.example/a.jpg'],queueListing:async()=>({job:{id:'9'}})}
  await withScalency(async()=>{
    await assert.rejects(sendReal(plannedDb(null,{clothes:true}),user,{id:uuid(70),version:1,account:'neuf'},tools),e=>e.status===423&&/compte Articles/.test(e.message))
    assert.deepEqual(await sendReal(plannedDb(null,{clothes:true,articles:false}),user,{id:uuid(70),version:1,account:'neuf'},tools),{job:{id:'9'}})
    // Annonce préparée avant la séparation (genre inconnu) : elle garde le choix du compte.
    for(const articles of [true,false])assert.deepEqual(await sendReal(plannedDb(null,{old:true,articles}),user,{id:uuid(70),version:1,account:'neuf'},tools),{job:{id:'9'}})
  })
})

test('article repris : le nombre d’images à créer (1 à 3) est gardé avec l’annonce, même quand la photo du fournisseur change',async()=>{
  const {db,me}=await dropDb()
  const temu='https://img.kwcdn.com/product/fancy/abcdef-123.jpg',sold=[1,2].map(n=>'https://images1.vinted.net/t/0'+n+'/f800/a.webp?s=x')
  const made=await createDrop(db,me,{id:uuid(81),...sheet,source:{temu,sold,shots:2}})
  assert.deepEqual(made.fields.drop.source,{temu,sold,shots:2})
  const next='https://img.kwcdn.com/product/open/2024/xyz_987.png'
  assert.deepEqual((await saveDropSource(db,me,{id:uuid(81),temu:next})).fields.drop.source,{temu:next,sold,shots:2})
  assert.deepEqual((await saveDropSource(db,me,{id:uuid(81),temu:''})).fields.drop.source,{sold,shots:2})
  // Un nombre hors de 1 à 3 n'est pas gardé : l'annonce en demandera trois, comme avant.
  const other=await createDrop(db,me,{id:uuid(82),...sheet,sale:'8123456791',source:{temu,sold,shots:7}})
  assert.deepEqual(other.fields.drop.source,{temu,sold})
})

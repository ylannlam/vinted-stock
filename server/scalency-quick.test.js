import test from 'node:test'
import assert from 'node:assert/strict'
import {quickIssues} from '../src/lib/scalencyQuick.js'
import {accountBrand,completeDraftOptions,needsCatalogRetry,prepareQuickDraft,quickProfiles,saveQuickBrand,saveQuickSize,verifyQuickFields} from './scalency-quick.js'
import {listingFields} from './listing-studio-core.js'
import {CatalogTemporarilyUnavailable,readCategoryOptions,workspaceCategoryOptions} from './scalency-catalogs.js'
import {listingAiDb} from './test-support/listing-ai-db.js'
import {reviewMetadata} from './scalency-batch.js'
import {draftPayload} from './scalency-api.js'
const options={catalog:{id:10},conditions:[{id:2}],size_groups:[{sizes:[{id:3,title:'S'}]}],package_sizes:[{id:1,title:'Petit'}]}
const fields={account_id:'account1',sku:'piece',price:'25',title:'Robe rouge',size_text:'S',description:'Robe rouge cintrée.\n\nMesures (taille S) :\n– Poitrine : 88 cm',status_id:2,catalog_id:10,size_id:3,color_ids:[7],package_size_id:1,brand_id:null,brand_title:'Marque du compte'}

test('un référentiel en chargement utilise uniquement le secours de la même catégorie',async()=>{
  const warming=Object.assign(Error('Le référentiel Vinted se charge'),{status:409})
  const primary=async()=>{throw warming}
  const secondary=async path=>{assert.equal(path,'catalogs/10/options?country=FR&locale=fr');return options}
  assert.equal(await readCategoryOptions(10,primary,secondary),options)
  let reads=0
  const retry=async()=>{if(++reads===1)throw warming;return options}
  assert.equal(await readCategoryOptions(10,retry,async()=>({...options,catalog:{id:99}}),async()=>{}),options)
  await assert.rejects(readCategoryOptions(10,primary,async()=>null,async()=>{}),CatalogTemporarilyUnavailable)
  const retired=Object.assign(Error('Catégorie retirée'),{status:404})
  await assert.rejects(readCategoryOptions(10,async()=>{throw retired},secondary),e=>e===retired)
})

test('le texte et les photos du brouillon sont conservés puis la catégorie seule est reprise',async t=>{
  const previous={...process.env}
  Object.assign(process.env,{SCALENCY_API_KEY:'test',DOTB_API_TOKEN:'test'})
  t.after(()=>{for(const k of ['SCALENCY_API_KEY','DOTB_API_TOKEN']){
    if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k]
  }})
  const row={id:'brouillon',version:2,fields:{account_id:'vt-3',price:'39.90',title:'Body noir',sku:'article',size_text:'L'},photos:[{path:'photo'}],payload:{batch:{status:'running'}}}
  const ai=listingAiDb({settings:[['listing-brand:vt-3',{name:'Marque du compte'}]]})
  const db={from(name){
    if(['ai_prices','ai_usage','scalency_settings'].includes(name))return ai.from(name)
    let key,patch
    const q={select:()=>q,eq(k,v){if(k==='id')key=v;return q},in:async()=>({data:[]}),update(value){patch=value;return q},
      async maybeSingle(){
        if(name==='listing_drafts'){Object.assign(row,patch);return {data:{id:row.id,version:row.version,fields:row.fields}}}
        if(name==='scalency_records')return {data:{payload:{linked:true}}}
        if(key==='listing-brand:vt-3')return {data:{value:{name:'Marque du compte'}}}
        return {data:null}
      }}
    return q
  }}
  let aiCalls=0,down=true
  t.mock.method(globalThis,'fetch',async url=>{
    const path=new URL(url).pathname
    if(path.endsWith('/messages')||path.endsWith('/chat/completions')){aiCalls++;throw Error('Appel de rédaction inattendu.')}
    if(path.endsWith('/catalogs/1835/options'))return Response.json({}, {status:503})
    assert.ok(path.endsWith('/catalogs/1835'))
    if(down)return Response.json({error:{message:'Le référentiel Vinted se charge'}},{status:429})
    return Response.json({...options,catalog:{id:1835,title:'Bodies'},conditions:[{id:2,title:'Très bon état'}],
      size_groups:[{sizes:[{id:3,title:'L'}]}]})
  })
  const run=()=>prepareQuickDraft(db,{id:'vendeur'},{headers:{}},row,async()=>['data:image/png;base64,dGVzdA=='],reviewMetadata)
  await run()
  assert.equal(row.payload.batch.status,'review')
  assert.equal(row.payload.batch.catalog_pending,true)
  const {description,title}=row.fields
  assert.match(title,/Body noir taille L/)
  down=false
  await run()
  assert.equal(aiCalls,0)
  // Sans fiche SHEIN, aucune mesure : la fiche reste à vérifier.
  assert.equal(row.payload.batch.status,'review');assert.deepEqual(row.payload.batch.missing,['Mesures de la taille dans la bio'])
  assert.equal(row.fields.title,title)
  assert.equal(row.fields.description,description)
  assert.deepEqual(row.photos,[{path:'photo'}])
  assert.equal(row.fields.sku,'article')
  assert.equal(row.fields.price,'39.90')
})

test('seules les combinaisons confirmées pour les bodies en France sont proposées pendant le chargement',async()=>{
  const loading=Object.assign(Error('Le référentiel Vinted se charge : réessaie dans quelques secondes.'),{status:503})
  const wait=async()=>{}
  const read=async()=>{throw loading}
  const secondary=async()=>null
  const observed=await readCategoryOptions(1835,read,secondary,wait)
  assert.deepEqual(observed.size_groups[0].sizes,[{id:1739,title:'M'},{id:1741,title:'XL'}])
  const body={...fields,size_text:'M',description:'Robe rouge cintrée.\n\nMesures (taille M) :\n– Poitrine : 88 cm',catalog_id:1835,size_id:1739,status_id:2,package_size_id:1}
  assert.deepEqual(quickIssues(body,observed),[])
  assert.deepEqual(quickIssues({...body,size_id:4},observed),['Taille sur l’étiquette'])
  await assert.rejects(readCategoryOptions(999,read,secondary,wait),CatalogTemporarilyUnavailable)
  const forbidden=Object.assign(Error('Accès refusé'),{status:403})
  await assert.rejects(readCategoryOptions(1835,async()=>{throw forbidden},secondary,wait),e=>e===forbidden)
  const current={...options,catalog:{id:1835},conditions:[{id:6,title:'Neuf avec étiquette'}]}
  assert.equal(await readCategoryOptions(1835,async()=>current,secondary,wait),current)
  assert.equal(await readCategoryOptions(1835,read,async()=>current,wait),current)
})
test('le catalogue indisponible conserve les options effectivement publiées pour chaque type de robe',async()=>{
  const unavailable=async()=>{throw Object.assign(Error('Référentiel indisponible'),{status:503})}
  for(const [id,title,labels] of [[1777,"Robes de bal de fin d'année",['M','L','XL']],[1778,'Robes de soirée',['S','M','L','XL']]]){
    const options=await readCategoryOptions(id,unavailable,unavailable,async()=>{})
    assert.equal(options.catalog.title,title)
    assert.deepEqual(options.size_groups[0].sizes.map(s=>s.title),labels)
    assert.deepEqual(quickIssues({...fields,size_text:'XL',description:'Robe rouge cintrée.\n\nMesures (taille XL) :\n– Poitrine : 88 cm',catalog_id:id,size_id:1741,status_id:2,package_size_id:1},options),[])
    assert.deepEqual(quickIssues({...fields,catalog_id:id,size_id:999},options),['Taille sur l’étiquette'])
  }
})
test('les options complètes d’une catégorie restent utilisables en cas de panne et isolées des autres catégories',async()=>{
  const rows=new Map(),db={from(){let key;return {select(){return this},eq(_,id){key=id;return this},
    async maybeSingle(){return {data:rows.has(key)?{value:rows.get(key)}:null}},
    async upsert(row){rows.set(row.id,row.value);return {data:null}}}}}
  const full={...options,catalog:{id:10},attributes:[{code:'style',required:true}]}
  const down=async()=>{throw new CatalogTemporarilyUnavailable()}
  assert.equal(await workspaceCategoryOptions(db,10,async()=>full),full)
  const saved=rows.get('category-options-fr:10')
  saved.at=new Date(Date.now()-3600000).toISOString()
  assert.equal(await workspaceCategoryOptions(db,10,down),full)
  await assert.rejects(workspaceCategoryOptions(db,11,down),CatalogTemporarilyUnavailable)
  await assert.rejects(workspaceCategoryOptions(db,10,async()=>{throw Object.assign(Error('retirée'),{status:404})}),/retirée/)
  saved.at=new Date(Date.now()-8*86400000).toISOString()
  await assert.rejects(workspaceCategoryOptions(db,10,down),CatalogTemporarilyUnavailable)
})
test('Vinted : tout compte publie en « Sans marque », même avec une marque enregistrée ou restée sur un ancien brouillon',async()=>{
  const db={from(table){
    return {select(){return this},eq(){return this},maybeSingle(){return {data:table==='scalency_records'?{payload:{linked:true}}:{value:{name:'Maison A'}}}}}
  }}
  assert.equal(await accountBrand(db,fields.account_id),'Sans marque')
  // Every saved listing (studio, YlaVint, Scalency) is stored as « Sans marque ».
  const typed=listingFields({brand_id:99,brand_title:'Zara'})
  assert.deepEqual([typed.brand_id,typed.brand_title],[1,'Sans marque'])
  const quick=listingFields({brand_id:99,brand_title:'Zara'},{scalency:true})
  assert.deepEqual([quick.brand_id,quick.brand_title],[null,'Sans marque'])
  // Older drafts keep their brand text but are no longer blocked: the payload sends « Sans marque ».
  await verifyQuickFields(db,{...fields,brand_title:'Maison B'},options)
  await verifyQuickFields(db,{...fields,brand_title:'Maison A',brand_id:1},options)
  await verifyQuickFields(db,{...fields,brand_title:''},options)
  for(const f of [{...fields,brand_title:''},{...fields,brand_title:'Maison A'},{...fields,brand_id:99,brand_title:'Zara'}]){
    const payload=draftPayload({fields:f},['https://example.org/image.jpg'],fields.account_id)
    assert.equal(payload.brand,'Sans marque');assert.equal(payload.brand_id,undefined)
  }
})
test('Une annonce complète transmet « Sans marque », les couleurs, le SKU et le petit colis',()=>{
  assert.deepEqual(quickIssues(fields,options),[])
  const payload=draftPayload({fields},['https://example.org/image.jpg'],fields.account_id)
  assert.equal(payload.brand,'Sans marque')
  assert.equal(payload.package_size_id,1)
  assert.equal(payload.sku,'piece')
  assert.deepEqual(payload.color_ids,[7])
})
test('Une taille incertaine, une palette invalide et un colis indisponible interrompent le parcours automatique',()=>{
  assert.deepEqual(quickIssues({...fields,size_id:null,color_ids:[999],package_size_id:2},options),['Taille sur l’étiquette','Couleur','Petit colis indisponible pour cette catégorie'])
})
test('La taille facultative ne bloque pas une catégorie sans tailles',()=>{
  assert.deepEqual(quickIssues({...fields,size_id:null},{...options,size_groups:[]}),[])
})
test('Une catégorie hors ligne ou une caractéristique obligatoire manquante doit être corrigée',()=>{
  assert.ok(quickIssues(fields,{...options,offline:true}).includes('Catégorie Vinted'))
  const attr={code:'type',title:'Type',required:true,options:[{id:8}]}
  assert.ok(quickIssues(fields,{...options,attributes:[attr]}).includes('Type'))
})

test('la taille par compte se relit et se retire ; une marque saisie n’est plus gardée (Sans marque imposé)',async()=>{
  const profiles=[{remote_id:'compte-a',payload:{linked:true,login:'A'}},{remote_id:'compte-b',payload:{linked:true,login:'B'}}]
  const settings=new Map([['listing-brand:compte-a',{name:'Maison A'}]])
  const db={from(table){
    let selected
    const q={
      select(){return q},
      eq(key,value){if(key==='remote_id')selected=value;return q},
      order:async()=>({data:profiles.map(({remote_id,payload})=>({remote_id,login:payload.login}))}),
      maybeSingle:async()=>({data:profiles.find(p=>p.remote_id===selected)}),
      like:async(key,pattern)=>({data:[...settings].filter(([id])=>id.startsWith(pattern.slice(0,-1))).map(([id,value])=>({id,value}))}),
      upsert:async({id,value})=>{settings.set(id,value);return {data:null}},
      delete:()=>({eq:async(key,id)=>{settings.delete(id);return {data:null}}})
    }
    assert.ok(['scalency_records','scalency_settings'].includes(table))
    return q
  }}
  const read=async()=>(await quickProfiles(db,{id:'vendeur'})).accounts
  await saveQuickSize(db,'compte-a',' xl ')
  await saveQuickSize(db,'compte-b','38')
  assert.deepEqual(await saveQuickBrand(db,'compte-a','Atelier A'),{brand:'Sans marque'})
  assert.equal(settings.has('listing-brand:compte-a'),false)
  assert.deepEqual(await read(),[
    {id:'compte-a',login:'A',brand:'Sans marque',default_size:'XL'},
    {id:'compte-b',login:'B',brand:'Sans marque',default_size:'38'}
  ])
  await assert.rejects(saveQuickSize(db,'compte-inconnu','L'),/relié/)
  await assert.rejects(saveQuickSize(db,'compte-a','X'.repeat(81)),/taille/)
  await saveQuickSize(db,'compte-a','')
  assert.deepEqual((await read()).map(a=>[a.brand,a.default_size]),[['Sans marque',''],['Sans marque','38']])
})

test('les robes de soirée et de bal en L se remplissent depuis le format public Scalency',async()=>{
  for(const [id,title] of [[1778,'Robes de soirée'],[1777,"Robes de bal de fin d'année"]]){
    const raw={id:String(id),ancestors:[{id:4,title:'Vêtements'},{id,title}],
      conditions:[{id:'2',name:'Très bon état'}],size_groups:[{sizes:[{id:'1740',title:'L / 40 / 12'}]}],
      package_sizes:[{id:'1',title:'Petit'}],attributes:[]}
    const options=await readCategoryOptions(id,async()=>raw,()=>assert.fail('référentiel déjà complet'))
    const draft=completeDraftOptions({...fields,catalog_id:id,size_text:'L',description:'Robe rouge cintrée.\n\nMesures (taille L) :\n– Poitrine : 88 cm',size_id:null,status_id:null,package_size_id:null},options)
    assert.deepEqual(reviewMetadata(options,quickIssues(draft,options),draft),{status:'ready',missing:[],category:title,condition:'Très bon état'})
    const outgoing=draftPayload({fields:draft},['https://example.org/photo'],fields.account_id)
    assert.deepEqual([outgoing.catalog_id,outgoing.size_id,outgoing.package_size_id],[id,1740,1])
    assert.deepEqual(completeDraftOptions(draft,options),draft)
    assert.equal(completeDraftOptions({...draft,package_size_id:2},options).package_size_id,2)
  }
})
test('un chemin seul ou des options d’une autre catégorie ne suffisent pas pour remplir une annonce',async()=>{
  const full={...options,catalog:{id:1778,title:'Robes de soirée'}}
  for(const raw of [{id:1778,ancestors:[{id:1778,title:'Robes de soirée'}]},{...full,catalog:{id:1777}},
    {id:1778,conditions:[],size_groups:[],package_sizes:[]}]){
    assert.equal(await readCategoryOptions(1778,async()=>raw,async()=>full),full)
  }
  assert.equal(needsCatalogRetry({missing:['Catégorie Vinted','Taille sur l’étiquette']}),true)
  assert.equal(needsCatalogRetry({missing:['Couleur']}),false)
})

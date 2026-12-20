import test from 'node:test'
import assert from 'node:assert/strict'
import {scalencyHandler} from './scalency-workspace.js'
import {batchImages,reviewMetadata} from './scalency-batch.js'

test('la génération transmet les octets des photos privées de leur propriétaire',async()=>{
  const owner='79eafe37-47f9-42eb-835b-de39800f5288',path=owner+'/d130e154-92e7-4bd9-92e4-2f38db67d3a7.png'
  const db={storage:{from:()=>({download:async p=>{assert.equal(p,path);return {data:new Blob(['photo'])}}})}}
  const preview=async(bytes,side)=>{assert.equal(side,896);assert.equal(bytes.toString(),'photo');return Buffer.from('preview')}
  assert.deepEqual(await batchImages(db,owner,[{path,type:'image/png',size:5}],preview),['data:image/webp;base64,cHJldmlldw=='])
  await assert.rejects(batchImages(db,'8bfada63-c207-4c9d-bf8b-b66c11d70391',[{path}]),/photo/)
})

// Exercise the normal route, including validation, reservation and queue receipts,
// without creating any jobs on a seller account.
function database(tables){
  return {storage:{from:()=>({info:async()=>({data:{contentType:'image/png',size:1024}}),
    createSignedUrls:async paths=>({data:paths.map(()=>({signedUrl:'https://example.test/photo.jpg'}))})})},
    rpc(name,p){
      assert.equal(name,'scalency_reserve_single')
      const row=tables.listing_drafts.find(r=>r.id===p.p_draft&&r.owner_id===p.p_owner&&r.version===p.p_version&&r.state==='draft'&&r.fields.account_id===p.p_account)
      if(row)Object.assign(row,{state:'preparing',fields:p.p_fields,scheduled_at:p.p_due})
      return {data:!!row}
    },
    from(name){
      const table=tables[name];assert.ok(table,name)
      const filters=[];let patch
      const execute=()=>{
        const matches=table.filter(r=>filters.every(matches=>matches(r)))
        if(patch)matches.forEach(r=>Object.assign(r,patch))
        return {data:structuredClone(matches)}
      }
      const query={select(){return query},in(k,values){filters.push(r=>values.includes(r[k]));return query},is(k,v){return query.eq(k,v)},order(){return query},
        range(from,to){const {data}=execute();return {data:data.slice(from,to+1),count:data.length}},eq(k,v){filters.push(r=>r[k]===v);return query},like(k,v){filters.push(r=>r[k].startsWith(v.slice(0,-1)));return query},update(v){patch=v;return query},
        insert(v){if(table.some(r=>r.request_id===v.request_id))return {error:{code:'23505'}};table.push({...v});return {data:v}},
        upsert(v){table.push(...v);return {data:v}},maybeSingle(){return {data:execute().data[0]||null}},
        single(){return query.maybeSingle()},then(resolve,reject){return Promise.resolve(execute()).then(resolve,reject)}}
      return query
    }}
}
test('le lot envoie une seule fois les versions relues du même compte',async t=>{
  const account='vt-28',user={id:'proprietaire'}
  const options={catalog:{id:10,title:'Robes de soirée'},conditions:[{id:2,title:'Très bon état'},{id:6,title:'Neuf sans étiquette'}],size_groups:[{sizes:[{id:3,title:'S'}]}],package_sizes:[{id:1,title:'Petit'}]}
  const fields={account_id:account,brand_title:'Maison',sku:'ref',price:'25',size_text:'S',title:'Robe noire S',description:'Robe noire à sequins.\n\nMesures (taille S) :\n– Poitrine : 88 cm',catalog_id:10,status_id:6,size_id:3,color_ids:[1],package_size_id:1}
  const drafts=Array.from({length:10},(_,i)=>({id:'draft-'+i,owner_id:user.id,version:3,state:'draft',fields:{...fields,sku:'ref-'+i},photos:[{path:'photo'}],payload:{batch:reviewMetadata(options,[])}}))
  const db=database({vinted_accounts:[],listing_drafts:drafts,scalency_settings:[{id:'profile-ban:restreint',value:{status:'banned',checked_at:'2026-11-23T22:50:57Z'}},{id:'listing-brand:'+account,value:{name:'Maison'}}],
    scalency_records:[{kind:'accounts',remote_id:account,payload:{linked:true}}],scalency_product_keys:[],scalency_commands:[]})
  const previous=process.env.SCALENCY_API_KEY;process.env.SCALENCY_API_KEY='test-fixture'
  t.after(()=>{if(previous===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=previous})
  let posts=0
  t.mock.method(globalThis,'fetch',async(url,request)=>{
    if(url.pathname.endsWith('/accounts'))return Response.json({data:[
      {id:account,linked:true,agent:{publication_pause:null}},
      {id:'restreint',linked:true,agent:{publication_pause:null}}
    ]})
    if(url.pathname.endsWith('/catalogs/10'))return Response.json(options)
    assert.ok(url.pathname.endsWith('/items'));const body=JSON.parse(request.body)
    assert.equal(body.status_id,2)
    assert.match(body.description,/État : Neuf/)
    if(body.dry_run)return Response.json({dry_run:true,would_queue:true})
    posts++;return Response.json({job:{id:posts,status:'queued',type:'publish',account_id:account}})
  })
  const send=(id,overrides={})=>scalencyHandler({method:'POST',query:{},body:{action:'batch-submit',id,version:3,account,...overrides}},{json:r=>r},{db,user,role:'admin'})
  await assert.rejects(send('draft-0',{account:'autre'}),/autre compte/)
  await assert.rejects(send('draft-0',{version:2}),/changé/)
  drafts[0].payload.batch=reviewMetadata(options,['Taille'])
  await assert.rejects(send('draft-0'),/Vérifie/);assert.equal(posts,0)
  drafts[0].payload.batch=reviewMetadata(options,[])
  drafts[0].fields.account_id='restreint'
  for(const action of ['batch-generate','generate','autofill','autopost','validate','publish','batch-submit']){
    await assert.rejects(send(drafts[0].id,{action,account:'restreint'}),{status:423})
  }
  assert.equal(drafts[0].state,'draft');assert.equal(drafts[0].version,3);assert.equal(posts,0)
  drafts[0].fields.account_id=account
  for(const row of drafts){const result=await send(row.id);assert.ok(result.job.id)}
  assert.ok(drafts.every(r=>r.state==='scheduled'))
  await assert.rejects(send('draft-0'),/changé/)
  assert.equal(posts,10)
})

test('enregistrer puis vérifier une fiche prête conserve son statut et simule sans mise en file',async t=>{
  const user={id:'79eafe37-47f9-42eb-835b-de39800f5288'},account='vt-28'
  const fields={account_id:account,brand_title:'Maison',catalog_id:1835,size_id:1739,size_text:'M',status_id:2,
    package_size_id:1,color_ids:[1],price:'39.90',title:'Body noir taille M',description:'Body noir brodé.\n\nMesures (taille M) :\n– Poitrine : 88 cm',sku:'article'}
  const photos=[{path:user.id+'/d130e154-92e7-4bd9-92e4-2f38db67d3a7.png',type:'image/png',size:1024}]
  const row={id:'7980482e-d558-456d-95e6-837f37472e29',owner_id:user.id,version:8,state:'draft',fields,photos,
    payload:{scalency_source:'stock-vinted',batch:{status:'ready',missing:[],ai_model:'fixture'}}}
  const db=database({vinted_accounts:[],listing_drafts:[row],scalency_settings:[{id:'listing-brand:'+account,value:{name:'Maison'}}],
    scalency_records:[{kind:'accounts',remote_id:account,payload:{linked:true}}],scalency_product_keys:[]})
  const key=process.env.SCALENCY_API_KEY
  process.env.SCALENCY_API_KEY='fixture'
  t.after(()=>{if(key===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=key})
  let simulations=0,valid=true
  t.mock.method(globalThis,'fetch',async (url,request)=>{
    const path=new URL(url).pathname
    if(path.endsWith('/accounts'))return Response.json({data:[{id:account,linked:true,agent:{publication_pause:null}}]})
    if(path.endsWith('/options'))return Response.json({}, {status:503})
    if(path.includes('/catalogs/'))return Response.json({error:{message:'Le référentiel Vinted se charge'}},{status:429})
    assert.ok(path.endsWith('/items'))
    const body=JSON.parse(request.body)
    assert.equal(body.dry_run,true)
    assert.equal(body.size_id,1739)
    assert.equal(body.catalog_id,1835)
    simulations++
    return Response.json({dry_run:true,would_queue:valid,reason:valid?null:'Simulation refusée'})
  })
  const send=(action,extra={})=>scalencyHandler({method:'POST',query:{},body:{action,id:row.id,version:row.version,...extra}},{json:value=>value},{db,user,role:'admin'})
  const saved=await send('save',{fields,photos})
  assert.equal(saved.batch.status,'ready')
  assert.equal(saved.batch.ai_model,'fixture')
  assert.equal((await send('validate')).would_queue,true)
  valid=false
  await assert.rejects(send('validate'),/Simulation refusée/)
  assert.equal(simulations,2)
  assert.equal(row.state,'draft')
  assert.equal(row.version,9)
  assert.equal(row.payload.batch.status,'ready')
  await send('save',{fields:{...fields,color_ids:[]},photos})
  assert.deepEqual(row.payload.batch.missing,['Couleur'])
  assert.equal(row.payload.batch.status,'review')
  await send('save',{fields:{...fields,catalog_id:98765},photos})
  assert.equal(row.payload.batch.catalog_pending,true)
  assert.equal(row.payload.batch.catalog_issue,'Texte enregistré. Options de la catégorie Vinted en attente.')
  assert.equal(row.fields.description.includes('Body noir brodé.'),true)
  assert.equal(row.fields.status_id,2)
  assert.deepEqual(row.photos,photos)
})

test('Remplir avec Gemini sauvegarde une robe violette et laisse les autres utilisateurs en rédaction locale',async t=>{
  const owner='79eafe37-47f9-42eb-835b-de39800f5288',account='vt-28'
  const old={...process.env}
  Object.assign(process.env,{gemini_vinted:'fixture',STOCK_VINTED_GEMINI_TESTER_ID:owner,SCALENCY_API_KEY:'fixture'})
  t.after(()=>{for(const key of ['gemini_vinted','STOCK_VINTED_GEMINI_TESTER_ID','SCALENCY_API_KEY']){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key]}})
  const cover=owner+'/d130e154-92e7-4bd9-92e4-2f38db67d3a7.png',photos=[{path:cover},{path:owner+'/dos.png'}]
  const row={id:'draft-violette',owner_id:owner,state:'draft',version:3,photos,fields:{account_id:account,size_text:'L',price:'74.90',title:'Article taille L',catalog_id:999,sku:'violette'},
    payload:{batch:{status:'review',missing:['Couleur'],writing:{local:true}}}}
  const options={catalog:{id:1777,title:'Robes de bal'},conditions:[{id:2,title:'Très bon état'}],size_groups:[{sizes:[{id:1740,title:'L'}]}],package_sizes:[{id:1,title:'Petit'}],attributes:[]}
  // The SHEIN sheet gives the measurements of size L: without them the draft could not be « ready ».
  const db=database({listing_drafts:[row],listing_settings:[],vinted_accounts:[],scalency_product_keys:[{sku:'violette',product_id:'p-violette'}],
    scalency_product_library:[{id:'p-violette',title:'Robe de bal violette',sizes:[{size:'L',availability:'available',measures:[{name:'Poitrine',value:'92 cm'}]}]}],scalency_records:[{kind:'accounts',remote_id:account,payload:{linked:true}}],
    scalency_settings:[{id:'listing-brand:'+account,value:{name:'Maison'}},{id:'category-options-fr:1777',value:{options,at:new Date().toISOString()}}]})
  const {createCanvas}=await import('@napi-rs/canvas')
  const png=await createCanvas(8,8).encode('png')
  let reads=0,requests=0,quota=false
  db.storage.from=()=>({download:async path=>{reads++;assert.equal(path,cover);return {data:new Blob([png])}}})
  t.mock.method(globalThis,'fetch',async(url,request)=>{
    if(new URL(url).pathname.endsWith('/accounts'))return Response.json({data:[{id:account,linked:true,agent:{publication_pause:null}}]})
    assert.equal(new URL(url).hostname,'generativelanguage.googleapis.com');requests++
    const parts=JSON.parse(request.body).messages[0].content
    if(typeof parts==='string'){
      assert.match(parts,/larges plis/);assert.match(parts,/Violet/);assert.doesNotMatch(parts,/base64|#robe/)
      if(quota)return new Response('',{status:429})
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({title:['Robe de bal longue','violette','à bustier','et jupe à larges plis']})}}]})
    }
    assert.deepEqual(parts.filter(p=>p.type==='image_url').map(p=>p.image_url.url.split(';')[0]),['data:image/webp'])
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({title:['Robe de bal','violette'],sentences:['Le bustier souligne la taille.','La jupe longue forme de larges plis.'],color:'Violet',catalog_id:1777})}}]})
  })
  const run=()=>scalencyHandler({method:'POST',query:{},body:{action:'batch-generate',id:row.id,version:row.version,writer:'gemini-free-test'}},{json:r=>r},{db,user:{id:owner},role:'admin'})
  process.env.STOCK_VINTED_GEMINI_TESTER_ID='autre'
  await assert.rejects(run(),{status:403});assert.equal(row.version,3)
  process.env.STOCK_VINTED_GEMINI_TESTER_ID=owner
  await run();await run()
  assert.equal(row.fields.title,'Robe de bal violette taille L');assert.match(row.fields.description,/larges plis/)
  assert.equal(row.fields.catalog_id,1777);assert.deepEqual(row.fields.color_ids,[6])
  assert.equal(row.payload.batch.status,'ready');assert.equal(row.payload.batch.writing.cached,true)
  assert.equal(row.photos.length,2);assert.equal(reads,1);assert.equal(requests,1)
  delete row.payload.batch.writing.title_version
  row.fields.description+='\n\nPrécision ajoutée à la main.'
  row.fields.item_attributes=[{id:42,value:'personnalisé'}]
  const before=structuredClone(row.fields)
  quota=true
  await assert.rejects(run(),{status:429})
  assert.equal(row.payload.batch.status,'ready');assert.deepEqual(row.fields,before)
  quota=false
  await run()
  assert.equal(row.payload.batch.status,'ready')
  assert.equal(row.payload.batch.title_error,undefined)
  assert.deepEqual(row.fields,{...before,title:'Robe de bal longue violette à bustier et jupe à larges plis taille L'})
  assert.equal(reads,1);assert.equal(requests,3)

})

test('remplissage automatique : l’IA écrit le titre ; quota atteint, le site prend le relais et l’annonce est prête quand même',async t=>{
  const owner='79eafe37-47f9-42eb-835b-de39800f5288',account='vt-28',keys=['gemini_vinted','SCALENCY_API_KEY'],old={...process.env}
  Object.assign(process.env,{gemini_vinted:'fixture',SCALENCY_API_KEY:'fixture'})
  t.after(()=>{for(const key of keys){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key]}})
  const row={id:'draft-auto',owner_id:owner,state:'draft',version:1,photos:[{path:owner+'/d130e154-92e7-4bd9-92e4-2f38db67d3a7.png'}],
    fields:{account_id:account,size_text:'L',price:'74.90',title:'',sku:'violette'},payload:{batch:{status:'draft'}}}
  const options={catalog:{id:1778,title:'Robes de soirée'},conditions:[{id:2,title:'Très bon état'}],size_groups:[{sizes:[{id:1740,title:'L'}]}],package_sizes:[{id:1,title:'Petit'}],attributes:[]}
  const db=database({listing_drafts:[row],listing_settings:[],vinted_accounts:[],scalency_product_keys:[{sku:'violette',product_id:'p-violette'}],
    scalency_product_library:[{id:'p-violette',title:'Robe de soirée longue à col en V',color:'Violet',sizes:[{size:'L',availability:'available',measures:[{name:'Poitrine',value:'92 cm'}]}]}],
    scalency_records:[{kind:'accounts',remote_id:account,payload:{linked:true}}],scalency_settings:[{id:'category-options-fr:1778',value:{options,at:new Date().toISOString()}}]})
  const {createCanvas}=await import('@napi-rs/canvas'),png=await createCanvas(8,8).encode('png')
  db.storage.from=()=>({download:async()=>({data:new Blob([png])})})
  let quota=false,asked=0
  t.mock.method(globalThis,'fetch',async url=>{
    if(new URL(url).pathname.endsWith('/accounts'))return Response.json({data:[{id:account,linked:true,agent:{publication_pause:null}}]})
    asked++
    return quota?new Response('PerDay',{status:429}):Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({title:['Robe de soirée longue','violette','à col en V plongeant','et dos nu'],color:'Violet'})}}]})
  })
  const run=()=>scalencyHandler({method:'POST',query:{},body:{action:'batch-generate',id:row.id,version:row.version}},{json:r=>r},{db,user:{id:owner},role:'admin'})
  await run()
  assert.equal(row.fields.title,'Robe de soirée longue violette à col en V plongeant et dos nu taille L')
  assert.equal(row.payload.batch.writing.title_by,'ai');assert.equal(row.payload.batch.status,'ready')
  quota=true
  await run()
  assert.equal(row.fields.title,'Robe de soirée longue violette à col en V taille L')
  assert.deepEqual([row.payload.batch.writing.title_by,row.payload.batch.writing.title_reason,row.payload.batch.status],['site','quota','ready'])
  // A title typed by hand is neither sent nor replaced.
  row.fields.title='Ma robe préférée taille L';asked=0;quota=false
  await run()
  assert.equal(row.fields.title,'Ma robe préférée taille L');assert.equal(asked,0)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {createCanvas} from '@napi-rs/canvas'
import {createClient} from '@supabase/supabase-js'
import {taskAction,taskDetails} from './shein-preparations.js'

test('la tâche utilise les données déjà enregistrées et réserve la relecture SHEIN à une demande explicite',async()=>{
  const task={id:'11111111-2222-4333-8444-555555555555',product_id:'22222222-2222-4333-8444-555555555555',size_label:'L',sku:'sz-4321'}
  const at=new Date().toISOString()
  const variant=(size,price)=>({size,availability:'available',price,currency:'EUR',price_observed_at:at})
  const product={id:task.product_id,supplier_id:'4321',supplier_sku:task.sku,color:'Bleu',collection_status:'completed',last_checked_at:at,
    price:9,sizes:[variant('38 (M)',18),variant('40/42 (L)',null)]}
  const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
    const u=new URL(url),table=u.pathname.split('/').pop()
    if(table==='shein_preparations')return Response.json(u.searchParams.get('id')?.startsWith('eq.')?task:[])
    if(table==='catalog_product_summary')return Response.json(product)
    if(table==='catalog_products'||table==='scalency_product_library')return Response.json([product])
    if(table==='catalog_sku_links')return Response.json([])
    if(table==='catalog_product_meta'||table==='catalog_settings')return Response.json(null)
    if(table==='scalency_settings'&&u.searchParams.get('id')==='like.supplier-catalog-entry:%')return Response.json([{id:'supplier-catalog-entry:product:'+product.supplier_id}])
    if(table==='catalog_observations'||table==='scalency_settings')return Response.json(u.searchParams.get('id')?.startsWith('eq.')?null:[])
    assert.equal(table,'library_add_references')
    const [ref]=JSON.parse(init.body).p_refs
    assert.equal(ref.expected_supplier_id,'4321');assert.equal(ref.expected_sku,task.sku)
    return Response.json(1)
  }}})
  const read=()=>taskDetails(db,task.id,false)
  let d=await read();assert.equal(d.rule_reason,null);assert.equal(d.recorded_purchase_price,null)
  assert.deepEqual(await taskAction(db,{}, {action:'task-recheck',id:task.id}),{queued:true,reference:'https://fr.shein.com/product-p-4321.html'})
  product.sizes[1].price=23
  d=await read();assert.equal(d.rule_reason,null);assert.equal(d.recorded_purchase_price,23)
  product.sizes[1].price=23.01
  d=await read();assert.equal(d.rule_reason,null);assert.equal(d.recorded_purchase_price,23.01)
  product.supplier_sku='sz-other'
  assert.equal((await read()).rule_reason,'identity')
})

for(const aged of [false,true])test('du dépôt au brouillon, attributs et mesures de L avec un relevé '+(aged?'ancien':'récent'),async t=>{
  const vars=['ONEPROVIDER_API_KEY','SCALENCY_API_KEY','DOTB_API_TOKEN']
  const old=vars.map(k=>process.env[k]);vars.forEach(k=>{process.env[k]='fixture'})
  t.after(()=>vars.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i]}))
  const id='22222222-2222-4222-8222-222222222222',owner='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'
  const at=new Date().toISOString()
  const observed={availability:'available',currency:'EUR',price:24,price_observed_at:at}
  const product={id:'11111111-1111-4111-8111-111111111111',supplier_id:'4321',color:'Noir',title:'Body noir',category:'body',supplier_sku:'SZFIXTURE',collection_status:'completed',last_checked_at:at,sizes:[
    {...observed,size:'36 (S)',measures:[{name:'Buste',value:'81 cm'}]},{...observed,size:'40/42 (L)',measures:[{name:'Buste',value:'98 cm'}]}],
    details:[{name:'Mesures du vêtement',value:'cm'},{name:'Taille (FR) · Taille · Longueur',value:'40/42 · L · 74 cm'}]}
  const task={id,owner_id:owner,account:'vt-3',sku:product.supplier_sku,size_label:'L',product_id:product.id}
  const path=owner+'/'+id+'.png',photo={path,type:'image/png',size:4}
  const stored=new Map(),fixtureImage=await createCanvas(4,4).encode('png')
  let draft=null,staging=null,ai=0,submits=0,interrupt=aged
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const endpoint=new URL(url).pathname
    if(endpoint.endsWith('/accounts'))return Response.json({data:[{id:task.account,login:'Bobby Alicia',linked:true,agent:{paused:false}}]})
    assert.match(endpoint,/\/messages$/);ai++
    const input=JSON.parse(JSON.parse(init.body).messages.at(-1).content.find(b=>b.type==='text').text).fiche_fournisseur
    assert.equal(input.mesures_produit,undefined);assert.equal(input.coloris,'Noir');assert.equal(input.taille,undefined)
    return Response.json({model:'fixture',usage:{input_tokens:512,output_tokens:95},content:[{type:'tool_use',name:'vinted_listing',input:{title:'Body noir',sentences:['Body noir avec bretelles fines.','Le dos présente un détail brodé.'],
      hashtags:['body','noir','brodé','lingerie','bretelles','dentelle','mode','élégant','femme','soirée','tenue','dos','chic','ajusté','haut'],catalog_id:1835,color_ids:[1],is_dress:false,is_ball_gown:false,mesures_bio:[]}}]})
  })
  const json=Response.json.bind(Response)
  const client=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
    const u=new URL(url),q=u.searchParams,table=u.pathname.split('/').pop(),method=init.method
    if(table==='vinted_accounts')return json([],{headers:{'content-range':'*/0'}})
    if(table==='shein_preparations'&&method==='PATCH'){
      if(interrupt){interrupt=false;return json({code:'TEMP',message:'réessayer'},{status:503})}
      task.submitted_at=JSON.parse(init.body).submitted_at
      return new Response(null,{status:204})
    }
    if(table==='shein_preparations')return json(q.has('id')&&q.get('id').startsWith('eq.')?task:[])
    if(table==='catalog_products'||table==='scalency_product_library')return json([product])
    if(table==='catalog_sku_links')return json([])
    if(table==='catalog_product_summary'){assert.equal(q.get('id'),'eq.'+task.product_id);return json(product)}
    if(table==='catalog_settings'||table==='catalog_product_meta')return json(null)
    if(table==='shein_preparation_uploads')return json([{path}])
    if(table==='catalog_observations')return json([])
    if(table==='listing_settings'||table==='ai_prices')return json([])
    if(table==='ai_usage'){const event=JSON.parse(init.body);assert.equal(event.listing_id,task.id);assert.equal(event.input_tokens,512);return new Response(null,{status:201})}
    if(table==='scalency_settings'){
      const id=q.get('id')||''
      const key=id.replace(/^eq\./,'')||((method==='POST')?JSON.parse(init.body).id:'')
      if(key.startsWith('listing-ai:')){
        if(method==='GET')return json(stored.has(key)?[{value:stored.get(key)}]:[])
        const {value}=JSON.parse(init.body)
        if(method==='PATCH')assert.equal(q.get('value->>revision'),'eq.'+stored.get(key).revision)
        stored.set(key,value)
        return json({id:key})
      }
      if(method==='POST'&&JSON.parse(init.body).id?.startsWith('preparation-photos:')){staging??=JSON.parse(init.body);return new Response(null,{status:201})}
      if(id==='eq.preparation-photos:'+task.id)return json(staging)
      if(id==='like.supplier-catalog-entry:%')return json([{id:'supplier-catalog-entry:product:'+product.supplier_id}])
      if(id==='eq.catalog-allocation-filters-v1')return json({value:{maxPrice:24,maxRise:null}})
      if(id==='eq.category-options-fr:1835')return json({value:{at:new Date().toISOString(),options:{catalog:{id:1835,title:'Bodies'},conditions:[{id:2,title:'Très bon état'}],size_groups:[{sizes:[{id:5,title:'L'}]}],package_sizes:[{id:1,title:'Petit'}],attributes:[]}}})
      return json(id.startsWith('eq.')?null:[])
    }
    if(table==='shein_submit_task'){
      const body=JSON.parse(init.body);submits++
      if(aged)return json({code:'P0001',message:'size_unconfirmed'},{status:400})
      task.submitted_at=new Date().toISOString()
      draft={id:task.id,owner_id:owner,photos:body.p_photos,state:'draft',version:1,fields:{sku:task.sku,account_id:task.account,size_text:task.size_label,price:body.p_price},catalog_product_id:task.product_id,payload:{}}
      return json(id)
    }
    if(table==='listing_drafts'){
      if(method==='POST'){
        assert.equal(q.get('on_conflict'),'id')
        draft??={...JSON.parse(init.body),state:'draft',version:1}
        return new Response(null,{status:201})
      }
      if(method==='PATCH'){assert.equal(q.get('version'),'eq.'+draft.version);Object.assign(draft,JSON.parse(init.body))}
      return json(draft)
    }
    if(table==='scalency_records')return json([])
    throw Error('Unexpected collection '+table)
  }}})
  const db={from:client.from.bind(client),rpc:client.rpc.bind(client),storage:{from:()=>({createSignedUrls:async paths=>({data:paths.map(path=>({path,signedUrl:'https://fixture.test/image.png'}))}),info:async()=>({data:{contentType:photo.type,size:photo.size}}),download:async()=>({data:new Blob([fixtureImage],{type:photo.type})})})}}
  const submit=()=>taskAction(db,{headers:{}},{action:'task-submit',id,price:'42.90',photos:[photo],sku:'OTHER',size:'S',measures:[{name:'Fausse',value:'500 cm'}]})
  const expected={sku:task.sku,size:task.size_label,account:task.account,productId:task.product_id}
  const stage=()=>taskAction(db,{headers:{}},{action:'task-stage-photos',id,expected,photos:[photo]})
  assert.deepEqual(await stage(),{saved:true,status:'staged'})
  assert.deepEqual(await stage(),{saved:true,status:'staged'})
  assert.equal(submits,0);assert.equal(ai,0)
  assert.deepEqual((await taskDetails(db,id,false,true)).stagedPhotos,[{photo,url:'https://fixture.test/image.png'}])
  const originalPrice=product.sizes[1].price
  product.category='robe';product.sizes[1].price=25.01
  await assert.rejects(submit(),/25,01.*plafond.*24,00/)
  assert.equal(submits,0);assert.equal(ai,0)
  product.category='body';product.sizes[1].price=originalPrice
  if(aged){
    product.last_checked_at='2001-01-01'
    await assert.rejects(submit(),e=>e.code==='TEMP')
    assert.ok(draft);assert.equal(task.submitted_at,undefined)
  }
  const result=await submit()
  assert.equal(result.status,'review',JSON.stringify(result));assert.ok(result.missing.includes('Marque du compte'))
  assert.match(result.description,/Buste 98 cm, Longueur 74 cm/);assert.doesNotMatch(result.description,/81 cm|500 cm/)
  assert.equal(result.writing.input,512);assert.equal(result.writing.cached,false)
  assert.equal(result.description,draft.fields.description);assert.equal(draft.catalog_product_id,product.id);assert.equal(draft.fields.sku,task.sku)
  assert.deepEqual((await taskDetails(db,id,false,true)).draft.previews,[{photo,url:'https://fixture.test/image.png'}])
  const detail=await taskDetails(db,id,false);assert.deepEqual(detail.draft,result);assert.deepEqual(detail.measures.map(x=>x.value),['98 cm','74 cm'])
  assert.deepEqual(await submit(),result);assert.equal(ai,1);assert.equal(submits,aged?2:1)
  draft.payload.batch={status:'running',started:'2000-01-01T00:00:00Z'}
  assert.equal((await taskDetails(db,id,false)).draft.status,'interrupted')
  const resumed=await submit();assert.equal(resumed.status,'review');assert.equal(resumed.writing.cached,true);assert.equal(ai,1);assert.equal(submits,aged?2:1)
})

test('un dépôt automatique ne peut pas cibler une autre annonce du même SKU',async()=>{
  const task={id:'11111111-2222-4333-8444-555555555555',product_id:'22222222-2222-4333-8444-555555555555',account:'compte-b',size_label:'L',sku:'SKU-COMMUN'}
  const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url)=>{
    assert.equal(new URL(url).pathname.split('/').pop(),'shein_preparations')
    return Response.json(task)
  }}})
  for(const action of ['task-upload','task-submit','task-stage-photos']){
    for(const different of [{account:'compte-a'},{sku:'AUTRE'},{size:'XL'},{productId:'autre-produit'}]){
      await assert.rejects(taskAction(db,{}, {action,id:task.id,expected:{sku:task.sku,size:task.size_label,account:task.account,productId:task.product_id,...different}}),/ne correspond plus/)
    }
  }
})

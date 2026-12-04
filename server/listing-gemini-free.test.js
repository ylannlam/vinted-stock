import test from 'node:test'
import assert from 'node:assert/strict'
import {privateGeminiAvailable,writePrivateGemini} from './listing-gemini-free.js'

const row={photos:[{path:'owner/face'},{path:'owner/dos'}],fields:{title:'Article taille L',color_ids:[],catalog_id:999,size_text:'L',seo_condition:'Neuf'}}
const facts={title:'Robe de cérémonie',size:'L',measures:[{name:'Buste',value:'92 cm'}]}
const body={title:'Robe de bal violette à jupe ample',sentences:['La robe violette présente un bustier ajusté.','La jupe longue forme de larges plis.'],color:'Violet',catalog_id:1777}

test('la rédaction gratuite est réservée au compte configuré et à sa clé existante',()=>{
  const env={STOCK_VINTED_GEMINI_TESTER_ID:'owner',gemini_vinted:'fixture'}
  assert.equal(privateGeminiAvailable({id:'owner'},env),true)
  assert.equal(privateGeminiAvailable({id:'other'},env),false)
  assert.equal(privateGeminiAvailable({id:'owner'},{...env,gemini_vinted:'',GEMINI_API_KEY:'other'}),false)
})

test('une couverture en un appel, couleur et catégorie Vinted dans le brouillon, relance gratuite',async()=>{
  let reads=0,calls=0
  const args={row,fields:row.fields,facts,key:'fixture',loadCover:async()=>{reads++;return 'data:image/webp;base64,ZmFjZQ=='},
    fetcher:async(url,request)=>{
      calls++;assert.equal(new URL(url).hostname,'generativelanguage.googleapis.com');assert.ok(url.endsWith(':generateContent'))
      const {parts}=JSON.parse(request.body).contents[0]
      assert.deepEqual(parts.filter(p=>p.inlineData).map(p=>p.inlineData.data),['ZmFjZQ=='])
      assert.ok(parts[0].text.length<4000)
      return Response.json({usageMetadata:{promptTokenCount:1100,totalTokenCount:1300},candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(body)}]}}]})
    }}
  const generated=await writePrivateGemini(args)
  assert.equal(generated.title,body.title+' taille L');assert.match(generated.description,/92 cm/);assert.equal(generated.description.match(/#/g).length,16)
  assert.equal(generated.catalog_id,1777);assert.deepEqual(generated.color_ids,[6])
  const edited={...row.fields,...generated,description:generated.description+'\nCorrection manuelle.'}
  const cached=await writePrivateGemini({...args,fields:edited,row:{...row,payload:{batch:{writing:generated.writing}}}})
  assert.equal(cached.description,edited.description);assert.equal(cached.writing.cached,true);assert.equal(reads,1);assert.equal(calls,1)
  await writePrivateGemini({...args,row:{photos:[{path:'owner/new-face'}],payload:{batch:{writing:generated.writing}}}})
  assert.equal(calls,2)
})
test('un quota gratuit épuisé arrête la rédaction dès le premier refus Google',async()=>{
  let calls=0
  const args={row,fields:row.fields,facts,key:'fixture',loadCover:async()=>'data:image/webp;base64,QQ==',fetcher:async()=>{calls++;return new Response('',{status:429})}}
  await assert.rejects(writePrivateGemini(args),{status:429});assert.equal(calls,1)
})

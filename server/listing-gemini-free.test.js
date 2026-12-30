import test from 'node:test'
import assert from 'node:assert/strict'
import {searchTitleWords,sizedTitle} from '../src/lib/vintedSeo.js'
import {privateGeminiAvailable,writePrivateGemini} from './listing-gemini-free.js'

const row={photos:[{path:'owner/face'},{path:'owner/dos'}],fields:{title:'Article taille L',color_ids:[],catalog_id:999,size_text:'L',seo_condition:'Neuf'}}
const facts={title:'Robe de cérémonie',size:'L',measures:[{name:'Buste',value:'92 cm'}]}
const body={title:['Robe de bal longue','violette','à bustier ajusté','et jupe plissée'],sentences:['La robe violette présente un bustier ajusté.','La jupe longue forme de larges plis.'],color:'Violet',catalog_id:1777}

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
      calls++;assert.equal(new URL(url).hostname,'generativelanguage.googleapis.com');assert.ok(url.endsWith('/openai/chat/completions'))
      const payload=JSON.parse(request.body),parts=payload.messages[0].content
      assert.equal(payload.model,'gemini-3.5-flash-lite')
      assert.deepEqual(parts.filter(p=>p.type==='image_url').map(p=>p.image_url.url),['data:image/webp;base64,ZmFjZQ=='])
      assert.ok(parts[0].text.length<4000)
      assert.match(parts[0].text,/91 caractères disponibles/)
      assert.equal(payload.response_format.json_schema.schema.properties.title.type,'array')
      return Response.json({usage:{prompt_tokens:1100,completion_tokens:200},choices:[{finish_reason:'stop',message:{content:JSON.stringify(body)}}]})
    }}
  const generated=await writePrivateGemini(args)
  assert.equal(generated.title,'Robe de bal longue violette à bustier ajusté et jupe plissée taille L');assert.match(generated.description,/92 cm/);assert.equal(generated.description.match(/#/g).length,16)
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

test('un 503 temporaire est repris sans recharger la photo, avec un deuxième modèle gratuit si nécessaire',async()=>{
  for(const failures of [1,2,3]){
    const models=[],pauses=[];let reads=0
    const args={row,fields:row.fields,facts,key:'fixture',loadCover:async()=>{reads++;return 'data:image/webp;base64,QQ=='},wait:async ms=>pauses.push(ms),fetcher:async(url,request)=>{
      models.push(JSON.parse(request.body).model)
      if(models.length<=failures)return new Response('',{status:503,headers:{'retry-after':'1'}})
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(body)}}]})
    }}
    if(failures===3)await assert.rejects(writePrivateGemini(args),{status:503})
    else{const result=await writePrivateGemini(args);assert.equal(result.ai_model,models.at(-1));assert.deepEqual(result.color_ids,[6])}
    assert.deepEqual(models,['gemini-3.5-flash-lite','gemini-3.5-flash-lite','gemini-3.1-flash-lite'].slice(0,failures+1))
    assert.equal(reads,1);assert.equal(pauses.length,models.length-1)
  }
})

test('un titre précis peut occuper exactement 100 caractères, taille et espaces compris',()=>{
  const parts=['Robe de soirée midi','bleu marine','à décolleté en V','et fines bretelles','avec fente sur le côté']
  const render=(pieces,size)=>sizedTitle(searchTitleWords(pieces,size),size)
  const title=render(parts,'XL')
  assert.equal(title,'Robe de soirée midi bleu marine à décolleté en V et fines bretelles avec fente sur le côté taille XL')
  assert.equal(title.length,100)
  assert.equal(render(parts,'XXXL'),'Robe de soirée midi bleu marine à décolleté en V et fines bretelles taille XXXL')
  assert.equal(render(['Body','noir','NOIR','à manches longues taille XL'],'XL'),'Body noir à manches longues taille XL')
  assert.equal(render(['Jupe','noire','taille haute'],'S'),'Jupe noire taille haute taille S')
  assert.equal(render(['Blouse'],'M'),'Blouse taille M')
  assert.throws(()=>render(['Article','violet'],'L'))
})

test('couleur jamais vide : réponse « Noire » lue, sinon texte, sinon question sur la photo seule',async()=>{
  const answer=(content)=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]})
  const plain={title:['Robe longue','à manches courtes'],sentences:['La robe est longue.','Les manches sont courtes.'],catalog_id:1777}
  const base={row,fields:row.fields,facts,key:'fixture',loadCover:async()=>'data:image/webp;base64,QQ=='}
  // « Noire » n'est pas un nom de la palette : il est lu quand même.
  assert.deepEqual((await writePrivateGemini({...base,fetcher:async()=>answer({...plain,color:'Noire'})})).color_ids,[1])
  // Aucune couleur rendue, mais le lien fournisseur dit « Burgundy ».
  assert.deepEqual((await writePrivateGemini({...base,facts:{...facts,color:'Burgundy'},fetcher:async()=>answer({...plain,color:null})})).color_ids,[23])
  // Rien nulle part : une seconde question, sur la photo seule.
  let calls=0
  const asked=await writePrivateGemini({...base,fetcher:async(url,request)=>{calls++
    const payload=JSON.parse(request.body)
    return payload.response_format.json_schema.name==='vinted_color'?answer({color:'Vert'}):answer({...plain,color:null})}})
  assert.deepEqual(asked.color_ids,[10]);assert.equal(calls,2)
})

test('couleur : la première nommée gagne, « or » donne Doré, « bleu marine » reste entier',async()=>{
  const {colorsInText}=await import('./listing-local-copy.js')
  const {listingColors}=await import('../src/lib/scalencyQuick.js')
  const first=t=>colorsInText(listingColors,t)[0]?.title
  assert.equal(first('Robe noire à ceinture blanche'),'Noir')
  assert.equal(first('Robe bleu marine longue'),'Bleu marine')
  const answer=c=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(c)}}]})
  const r=await writePrivateGemini({row,fields:row.fields,facts,key:'fixture',loadCover:async()=>'data:image/webp;base64,QQ==',
    fetcher:async()=>answer({title:['Robe longue'],sentences:['Une rose brodée orne le col.','La jupe est longue.'],color:'or',catalog_id:1777})})
  assert.deepEqual(r.color_ids,[14])
})

test('13/12/2026 : jamais de composition dans la description, ni demandée à Gemini ni recopiée',async()=>{
  const withFabric={...facts,details:[{name:'Composition',value:'95% Polyester, 5% Élasthanne'},{name:'Matière',value:'Polyester'},{name:'Longueur',value:'Long'}]}
  const reply={...body,sentences:['La robe violette présente un bustier ajusté.','Sa composition est de 95% Polyester, 5% Élasthanne.']}
  let prompt=''
  const generated=await writePrivateGemini({row,fields:row.fields,facts:withFabric,key:'fixture',loadCover:async()=>'data:image/webp;base64,ZmFjZQ==',
    fetcher:async(url,request)=>{prompt=JSON.parse(request.body).messages[0].content[0].text
      return Response.json({usage:{prompt_tokens:1,completion_tokens:1},choices:[{finish_reason:'stop',message:{content:JSON.stringify(reply)}}]})}})
  assert.doesNotMatch(prompt,/Polyester|Élasthanne|95%/)
  assert.match(prompt,/Longueur/)
  assert.match(prompt,/Ne mentionne jamais la composition/)
  assert.doesNotMatch(generated.description,/composition|polyester|élasthanne|%/i)
  assert.match(generated.description,/bustier ajusté/)
})

test('14/12/2026 : un cardigan reste en Cardigans même si Gemini propose une robe de bal',async()=>{
  let prompt=''
  const generated=await writePrivateGemini({row,fields:row.fields,facts:{...facts,title:'Cardigan en maille côtelé'},key:'fixture',loadCover:async()=>'data:image/webp;base64,ZmFjZQ==',
    fetcher:async(url,request)=>{prompt=JSON.parse(request.body).messages[0].content[0].text
      return Response.json({usage:{prompt_tokens:1,completion_tokens:1},choices:[{finish_reason:'stop',message:{content:JSON.stringify({...body,catalog_id:1777})}}]})}})
  assert.match(prompt,/194 Cardigans/)
  assert.equal(generated.catalog_id,194)
})
test('annonce d’un concurrent : quota du premier modèle atteint, le second écrit ; les titres interdits et les mesures sont demandés',async()=>{
  const {rewriteSoldListing,primaryModel,secondaryModel}=await import('./listing-gemini-free.js'),asked=[]
  const answer=ok=>async(url,options)=>{const body=JSON.parse(options.body);asked.push(body);return ok(body)?new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({title:'Veilleuse ronde',description:'Douce lumière.'})}}]})):new Response('{}',{status:429})}
  const sold={title:'Lampe champignon',description:'20 cm',facts:['Hauteur : 20 cm'],avoid:['Lampe ronde'],key:'cle',wait:async()=>{}}
  assert.equal((await rewriteSoldListing({...sold,fetcher:answer(b=>b.model===secondaryModel)})).title,'Veilleuse ronde')
  assert.deepEqual(asked.map(b=>b.model),[primaryModel,secondaryModel])
  const text=asked[0].messages[0].content;for(const part of ['"titres_interdits":["Lampe champignon","Lampe ronde"]','"a_reprendre":["Hauteur : 20 cm"]'])assert.ok(text.includes(part),part)
  asked.length=0;await assert.rejects(rewriteSoldListing({...sold,fetcher:answer(()=>false)}),e=>e.status===429);assert.equal(asked.length,2)
})

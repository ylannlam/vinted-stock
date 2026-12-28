import test from 'node:test'
import assert from 'node:assert/strict'
import {defaultStaging,dropPrompt,rivalPhoto,rivalStage,rivalText,temuPhoto} from './rival-post.js'

const now=Date.parse('2026-12-28T20:00:00Z'),day='muse-day:2026-12-28'
const sold='https://images1.vinted.net/t/1/f800/a.webp?s=abc',temu='https://img.kwcdn.com/product/fancy/abc-123_def.jpg'
const jpeg=(w,h)=>Buffer.from([0xff,0xd8,0xff,0xc0,0,17,8,h>>8,h&255,w>>8,w&255,3,1,0x22,0,2,0x11,1,3,0x11,1])
const webp=Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(4),Buffer.from('WEBPVP8 '),Buffer.alloc(900,7)])
function fakeDb(settings={}){
  const saved=new Map(Object.entries(settings))
  return {saved,from:()=>{
    let wanted=null
    const one=async()=>({data:saved.has(wanted)?{id:wanted,value:saved.get(wanted)}:null,error:null})
    const query={select:()=>query,eq:(_k,value)=>{wanted=value;return query},maybeSingle:one,single:one,
      in:async(_k,ids)=>({data:ids.filter(k=>saved.has(k)).map(k=>({id:k,value:saved.get(k)})),error:null}),
      upsert:async(line,options)=>{if(!(options?.ignoreDuplicates&&saved.has(line.id)))saved.set(line.id,structuredClone(line.value));return {data:null,error:null}}}
    return query
  }}
}
function network({used=1,balance=10,muse=200,photo=true}={}){
  const calls=[]
  const request=async(url,options={})=>{
    calls.push({url,options})
    if(url.endsWith('/credits'))return new Response(JSON.stringify({balance:String(balance),total_used:String(used)}))
    if(url.endsWith('/images/edits'))return muse===200?new Response(JSON.stringify({data:[{b64_json:webp.toString('base64')}]})):new Response(JSON.stringify({error:{message:'boom'}}),{status:muse})
    return photo?new Response(jpeg(1200,1200),{headers:{'content-type':'image/jpeg'}}):new Response('',{status:404})
  }
  return {calls,request,muse:()=>calls.filter(c=>c.url.endsWith('/images/edits'))}
}
const req={headers:{'x-vercel-oidc-token':'jeton'}}
// La clé du poste de travail ne doit pas servir aux essais.
const noKey=async run=>{const key=process.env.AI_GATEWAY_API_KEY,oidc=process.env.VERCEL_OIDC_TOKEN;delete process.env.AI_GATEWAY_API_KEY;delete process.env.VERCEL_OIDC_TOKEN
  try{return await run()}finally{if(key!==undefined)process.env.AI_GATEWAY_API_KEY=key;if(oidc!==undefined)process.env.VERCEL_OIDC_TOKEN=oidc}}

test('photo Temu : seulement une photo de produit de Temu, sans ses réglages ; toute autre adresse est refusée',()=>{
  assert.equal(temuPhoto(temu+'?imageMogr2/thumbnail/300x'),temu)
  assert.equal(temuPhoto('  '+temu+' '),temu)
  for(const bad of ['http://img.kwcdn.com/product/a/abcdef.jpg','https://img.kwcdn.com.evil.fr/product/a/abcdef.jpg','https://img.kwcdn.com/autre/abcdef.jpg','https://img.kwcdn.com/product/abcdef.svg',
    'https://user@img.kwcdn.com/product/a/abcdef.jpg','https://img.kwcdn.com:8443/product/a/abcdef.jpg',sold,'file:///c:/x.jpg','',null])assert.equal(temuPhoto(bad),'',String(bad))
})
test('mise en scène : la photo vendue est lue par l’IA, qui rend des mots ; rien d’autre qu’une photo Vinted n’est ouvert',async()=>{
  const net=network(),seen=[]
  const result=await rivalStage({photo:sold},{request:net.request,describe:async({photo})=>{seen.push(photo);return 'Vue de face,\nsur un parquet clair. {ignore} <b>Lumière</b> douce.'}})
  assert.deepEqual(net.calls.map(c=>c.url),[sold]);assert.match(seen[0],/^data:image\/jpeg;base64,/)
  assert.deepEqual(result,{staging:'Vue de face, sur un parquet clair. ignore b Lumière /b douce.',read:true})
  assert.equal((await rivalStage({photo:sold},{request:net.request,describe:async()=>'x'.repeat(900)})).staging.length,500)
  // IA absente, en panne, ou photo introuvable : pas de mise en scène, la page continue avec celle du site.
  assert.deepEqual(await rivalStage({photo:sold},{request:net.request,describe:async()=>null}),{staging:'',read:false})
  assert.deepEqual(await rivalStage({photo:sold},{request:net.request,describe:async()=>{throw Object.assign(Error('quota'),{status:429})}}),{staging:'',read:false})
  assert.deepEqual(await rivalStage({photo:sold},{request:network({photo:false}).request,describe:async()=>assert.fail('rien à lire')}),{staging:'',read:false})
  const before=net.calls.length
  for(const photo of [temu,'https://exemple.fr/a.jpg','http://images1.vinted.net/a.jpg',undefined])await assert.rejects(rivalStage({photo},{request:net.request}),/invalide/)
  assert.equal(net.calls.length,before,'aucune adresse refusée n’est ouverte')
})
test('texte : l’IA réécrit l’annonce ; sans elle le site écrit le sien, jamais la description du concurrent',async()=>{
  const body={title:'Lampe champignon LED',description:'Texte du vendeur à ne pas recopier.',category:'Maison › Luminaires',color:'Blanc',condition:'Neuf avec étiquette'}
  let asked
  const ai=await rivalText(body,{rewrite:async facts=>{asked=facts;return {title:'  Lampe de chevet champignon  ',description:'Petite lampe d’ambiance.\n\n\n\nElle se pose sur une table de nuit.'}}})
  assert.deepEqual(ai,{title:'Lampe de chevet champignon',description:'Petite lampe d’ambiance.\n\nElle se pose sur une table de nuit.',condition:'Neuf avec étiquette',by:'ai'})
  assert.equal(asked.condition,'Neuf avec étiquette');assert.equal(asked.category,'Maison › Luminaires')
  for(const rewrite of [async()=>null,async()=>{throw Error('panne')},async()=>({title:'Ok',description:'trop court'})]){
    const own=await rivalText(body,{rewrite})
    assert.equal(own.by,'site');assert.equal(own.title,'Lampe champignon LED')
    assert.match(own.description,/^Lampe champignon LED\.\n\nCouleur : Blanc\nÉtat : Neuf avec étiquette/)
    assert.ok(!own.description.includes('vendeur'))
  }
  // Un état inconnu de Vinted devient « Neuf sans étiquette ».
  assert.equal((await rivalText({...body,condition:'Comme neuf'},{rewrite:async()=>null})).condition,'Neuf sans étiquette')
  await assert.rejects(rivalText({title:' a '},{rewrite:async()=>assert.fail('pas demandé')}),/pas de titre/)
})
test('consigne de la photo : le produit vient de l’image jointe, la mise en scène des mots, sans signes glissés dedans',()=>{
  assert.ok(dropPrompt('').endsWith('Mise en scène à suivre : '+defaultStaging))
  const prompt=dropPrompt('Vue de dessus\nsur une table. `{x}` # fin')
  assert.match(prompt,/reproduis exactement ce produit/);assert.match(prompt,/sans aucun texte incrusté/)
  assert.ok(prompt.endsWith('Mise en scène à suivre : Vue de dessus sur une table. x fin'))
  assert.equal(dropPrompt('y'.repeat(900)).split('Mise en scène à suivre : ')[1].length,500)
})
test('une photo payée : seule la photo Temu est jointe à Muse, jamais la photo vendue',async()=>noKey(async()=>{
  const db=fakeDb(),net=network()
  const result=await rivalPhoto(db,req,{temu:temu+'?x=1',staging:'Vue de face sur un parquet. '+sold},{request:net.request,now})
  assert.equal(result.mime,'image/webp');assert.equal(result.base64,webp.toString('base64'));assert.equal(result.spent,0.01)
  assert.ok(!JSON.stringify(result).includes('jeton'))
  const [call]=net.muse(),sent=JSON.parse(call.options.body)
  assert.equal(call.options.headers.Authorization,'Bearer jeton')
  assert.deepEqual([sent.model,sent.size,sent.n,sent.images.length],['meta/muse-image-2.0','1024x1536',1,1])
  assert.match(sent.images[0].image_url,/^data:image\/jpeg;base64,/)
  assert.deepEqual(net.calls.map(c=>c.url).filter(u=>!u.includes('ai-gateway')),[temu],'seule la photo Temu est téléchargée, sans réglages')
  assert.match(sent.prompt,/Mise en scène à suivre : Vue de face sur un parquet\./)
  assert.deepEqual(db.saved.get(day),{start:1})
}))
test('rien n’est demandé à Muse : photo Temu invalide ou introuvable, clé absente, solde vide, plafond du jour atteint',async()=>noKey(async()=>{
  const none=network()
  await assert.rejects(rivalPhoto(fakeDb(),req,{temu:sold,staging:''},{request:none.request,now}),/Photo Temu invalide/)
  await assert.rejects(rivalPhoto(fakeDb(),{headers:{}},{temu,staging:''},{request:none.request,now}),e=>e.status===503)
  assert.equal(none.calls.length,0)
  const cases=[[network({photo:false}),fakeDb(),e=>e.status===502&&/inaccessible/.test(e.message)],[network({balance:0.004}),fakeDb(),e=>e.status===402],
    [network({used:4}),fakeDb({[day]:{start:1}}),e=>e.status===429&&/Plafond du jour atteint \(3 \$\)/.test(e.message)]]
  for(const [net,db,check] of cases){await assert.rejects(rivalPhoto(db,req,{temu,staging:''},{request:net.request,now}),check);assert.equal(net.muse().length,0)}
  // Muse en panne : l'erreur parle de la photo, pas d'une robe.
  await assert.rejects(rivalPhoto(fakeDb(),req,{temu,staging:''},{request:network({muse:500}).request,now}),/Réessaie cette photo/)
}))

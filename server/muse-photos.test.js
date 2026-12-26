import test from 'node:test'
import assert from 'node:assert/strict'
import {imageKind,imageSide,musePhoto,museStatus,parisDay,MUSE_DAILY_CAP} from './muse-photos.js'
import {musePrompt,museWorn} from '../src/lib/musePrompt.js'

const id='11111111-1111-4111-8111-111111111111',shein=n=>'https://img.ltwebstatic.com/images/'+n+'_thumbnail_405x552.webp'
const task={id,account:'acc',owner_id:'u1',product_id:'p1',sku:'SKU1',size_label:'M',submitted_at:null}
const expected={sku:'SKU1',size:'M',account:'acc',productId:'p1'}
const now=Date.parse('2026-12-26T20:00:00Z'),day='muse-day:2026-12-26'
// En-tête JPEG minimal, avec ses dimensions.
const jpeg=(w,h)=>Buffer.from([0xff,0xd8,0xff,0xc0,0,17,8,h>>8,h&255,w>>8,w&255,3,1,0x22,0,2,0x11,1,3,0x11,1])
const webp=Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(4),Buffer.from('WEBPVP8 '),Buffer.alloc(900,7)])
function fakeDb({row=task,settings={}}={}){
  const saved=new Map(Object.entries(settings))
  return {saved,from:table=>{
    let wanted=null
    const one=async()=>({data:table==='shein_preparations'?(wanted===row?.id?row:null):saved.has(wanted)?{id:wanted,value:saved.get(wanted)}:null,error:null})
    const query={select:()=>query,eq:(_k,value)=>{wanted=value;return query},maybeSingle:one,single:one,
      in:async(_k,ids)=>({data:ids.filter(k=>saved.has(k)).map(k=>({id:k,value:saved.get(k)})),error:null}),
      upsert:async(line,options)=>{if(!(options?.ignoreDuplicates&&saved.has(line.id)))saved.set(line.id,structuredClone(line.value));return {data:null,error:null}}}
    return query
  }}
}
// Faux réseau : solde, images sources et réponses de Muse dans l'ordre donné.
function network({used=1,balance=10,muse=[200],small=false}={}){
  const calls=[],answers=[...muse]
  const request=async(url,options={})=>{
    calls.push({url,options})
    if(url.endsWith('/credits'))return new Response(JSON.stringify({balance:String(balance),total_used:String(used)}))
    if(url.endsWith('/images/edits')){
      const status=answers.shift()??200
      return status===200?new Response(JSON.stringify({data:[{b64_json:webp.toString('base64')}]}))
        :new Response(JSON.stringify({error:{message:status===400?'The response was filtered due to the prompt triggering our content management policy.':'boom'}}),{status})
    }
    return new Response(small?jpeg(220,293):jpeg(1340,1785),{headers:{'content-type':'image/jpeg'}})
  }
  return {calls,request,muse:()=>calls.filter(c=>c.url.endsWith('/images/edits'))}
}
const account={account:{original:'https://stock.example/fond.jpg',front:'Génère exactement 2 images. Selfie au miroir, téléphone devant le visage.',back:''}}
const options=(net,extra={})=>({request:net.request,now,views:async()=>({front:shein('face'),back:shein('dos'),by:'gemini'}),resources:async()=>account,active:async(_db,rows)=>rows,...extra})
const req={headers:{'x-vercel-oidc-token':'jeton'}}
const ask=(db,net,body={},extra={})=>musePhoto(db,req,{id,view:'back',expected,...body},options(net,extra))

test('une image de dos : fond, face et dos joints dans cet ordre, photos d’origine, jeton jamais renvoyé',async()=>{
  const db=fakeDb(),net=network()
  const result=await ask(db,net)
  assert.equal(result.mime,'image/webp');assert.equal(result.base64,webp.toString('base64'));assert.equal(result.attempt,1)
  assert.ok(!JSON.stringify(result).includes('jeton'))
  const [call]=net.muse(),sent=JSON.parse(call.options.body)
  assert.equal(call.options.headers.Authorization,'Bearer jeton')
  assert.deepEqual([sent.model,sent.size,sent.n,sent.images.length],['meta/muse-image-2.0','1024x1536',1,3])
  assert.match(sent.prompt,/^IMPORTANT : dans cette demande, livre UNE SEULE image : la vue de DOS/)
  const fetched=net.calls.map(c=>c.url).filter(u=>!u.includes('ai-gateway'))
  assert.deepEqual(fetched.sort(),['https://img.ltwebstatic.com/images/dos.webp','https://img.ltwebstatic.com/images/face.webp','https://stock.example/fond.jpg'].sort(),'photos d’origine, sans le suffixe de miniature')
  assert.deepEqual(db.saved.get(day),{start:1},'relevé du jour posé à la première demande')
  assert.equal(result.spent,0.01)
})
test('robe sans photo de dos sur SHEIN : le fond et la face seulement sont joints, et le dos est déduit de la face',async()=>{
  const net=network(),noBack={views:async()=>({front:shein('face'),back:null,by:'gemini'})}
  const result=await ask(fakeDb(),net,{},noBack)
  assert.equal(result.guessed,true)
  const sent=JSON.parse(net.muse()[0].options.body)
  assert.equal(sent.images.length,2)
  assert.match(sent.prompt,/2 = vêtement de face\. Aucune photo de dos n’est disponible\./);assert.doesNotMatch(sent.prompt,/3 = /)
  assert.match(sent.prompt,/RAPPEL FINAL[^]*le dos le plus simple et le plus probable/)
  assert.ok(!net.calls.some(c=>c.url.includes('dos')))
  // La face ne reçoit pas la consigne du dos déduit ; une robe avec sa photo de dos non plus.
  const face=network();await ask(fakeDb(),face,{view:'front'},noBack)
  assert.doesNotMatch(JSON.parse(face.muse()[0].options.body).prompt,/le plus probable/)
  const full=network();assert.equal((await ask(fakeDb(),full)).guessed,false)
  assert.doesNotMatch(JSON.parse(full.muse()[0].options.body).prompt,/le plus probable|Aucune photo de dos/)
})
test('rien n’est demandé à Muse sans photo de face, sans fond, sans prompt, ou avec une miniature',async()=>{
  for(const [extra,message] of [
    [{views:async()=>({front:null,back:null,by:'gemini'})},/Aucune photo SHEIN/],
    [{resources:async()=>({account:{...account.account,original:''}})},/fond de ce compte/],
    [{resources:async()=>({account:{original:'https://stock.example/fond.jpg',front:'',back:''}})},/prompt de ce compte/],
  ]){
    const net=network()
    await assert.rejects(ask(fakeDb(),net,{},extra),message);assert.equal(net.muse().length,0)
  }
  const net=network({small:true})
  await assert.rejects(ask(fakeDb(),net),/miniature/);assert.equal(net.muse().length,0)
})
test('robe changée, déjà déposée, remplacée ou photos déjà mises de côté : refus avant toute dépense',async()=>{
  const cases=[
    [fakeDb(),{expected:{...expected,size:'L'}},{},/ne correspond plus/],
    [fakeDb({row:{...task,submitted_at:'2026-12-26T10:00:00Z'}}),{},{},/déjà enregistrées/],
    [fakeDb(),{},{active:async()=>[]},/autre robe/],
    [fakeDb({settings:{['preparation-photos:'+id]:{photos:[]}}}),{},{},/déjà déposées/],
    [fakeDb({row:null}),{},{},/plus dans la file/],
    [fakeDb(),{view:'profil'},{},/Vue inconnue/],
  ]
  for(const [db,body,extra,message] of cases){
    const net=network()
    await assert.rejects(ask(db,net,body,extra),message);assert.equal(net.calls.length,0,'aucun appel réseau')
  }
})
test('plafond du jour : dépense réelle depuis le premier relevé, Muse n’est plus appelé une fois atteint',async()=>{
  const db=fakeDb({settings:{[day]:{start:1}}})
  let net=network({used:1+MUSE_DAILY_CAP-0.01})
  assert.equal((await ask(db,net)).spent,MUSE_DAILY_CAP,'dernière image permise')
  net=network({used:1+MUSE_DAILY_CAP})
  await assert.rejects(ask(db,net),e=>e.status===429&&/Plafond du jour atteint \(3 \$\)/.test(e.message));assert.equal(net.muse().length,0)
  // Plafond réglé à la main dans les réglages.
  db.saved.set('muse-settings',{dailyCap:5});net=network({used:1+MUSE_DAILY_CAP})
  assert.equal((await ask(db,net)).cap,5)
  net=network({balance:0})
  await assert.rejects(ask(fakeDb(),net),e=>e.status===402&&/crédit Muse est épuisé/.test(e.message));assert.equal(net.muse().length,0)
})
test('image refusée par le filtre : un second essai, puis un refus clair ; les autres pannes ne sont pas rejouées',async()=>{
  let net=network({muse:[400,200]})
  assert.equal((await ask(fakeDb(),net)).attempt,2);assert.equal(net.muse().length,2)
  net=network({muse:[400,400]})
  await assert.rejects(ask(fakeDb(),net),e=>e.status===422&&/refusé cette image deux fois/.test(e.message));assert.equal(net.muse().length,2)
  net=network({muse:[500]})
  await assert.rejects(ask(fakeDb(),net),e=>e.status===502);assert.equal(net.muse().length,1)
  net=network({muse:[429]})
  await assert.rejects(ask(fakeDb(),net),e=>e.status===429&&/trop de demandes/.test(e.message))
})
test('sans clé ni jeton : rien ne part ; l’état dit pourquoi et donne le solde quand tout est prêt',async()=>{
  const net=network(),saved=process.env.AI_GATEWAY_API_KEY,oidc=process.env.VERCEL_OIDC_TOKEN
  delete process.env.AI_GATEWAY_API_KEY;delete process.env.VERCEL_OIDC_TOKEN
  try{
    await assert.rejects(musePhoto(fakeDb(),{headers:{}},{id,view:'front',expected},options(net)),e=>e.status===503);assert.equal(net.calls.length,0)
    assert.deepEqual(await museStatus(fakeDb(),{headers:{}},{request:net.request,now}),{ready:false,reason:'key',price:0.01})
  }finally{if(saved)process.env.AI_GATEWAY_API_KEY=saved;if(oidc)process.env.VERCEL_OIDC_TOKEN=oidc}
  const db=fakeDb({settings:{[day]:{start:0.8}}})
  assert.deepEqual(await museStatus(db,req,{request:network({used:1,balance:14.79}).request,now}),{ready:true,price:0.01,balance:14.79,spent:0.2,cap:3})
  const down=await museStatus(fakeDb(),req,{request:async()=>new Response('{}',{status:401}),now})
  assert.deepEqual([down.ready,down.reason],[false,'gateway']);assert.match(down.error,/refuse la clé/)
})
test('dimensions lues dans l’en-tête ; jour compté à l’heure de Paris',()=>{
  assert.equal(imageSide(jpeg(1340,1785)),1785);assert.equal(imageKind(webp),'webp');assert.equal(imageKind(Buffer.from('pas une image, du texte')),null)
  const png=Buffer.alloc(40);png.writeUInt32BE(0x89504e47,0);png.writeUInt32BE(300,16);png.writeUInt32BE(450,20)
  assert.equal(imageSide(png),450);assert.equal(imageSide(Buffer.from('court')),0)
  assert.equal(parisDay(Date.parse('2026-12-26T23:30:00Z')),'2026-12-27')
})
test('prompt : la vue demandée en tête, la consigne du compte entière, le rappel à la fin pour les selfies seulement',()=>{
  const miroir={front:'Génère exactement 2 images. Selfie au miroir, le téléphone devant le visage.',back:'Dos trois quarts.'}
  const dos=musePrompt(miroir,'back'),face=musePrompt(miroir,'front')
  assert.match(dos,/la vue de DOS \(image 2\)/);assert.match(face,/la vue de FACE \(image 1\)/)
  assert.ok(dos.includes(miroir.front)&&dos.includes(miroir.back))
  assert.ok(dos.indexOf('RAPPEL FINAL')>dos.indexOf(miroir.back),'le rappel vient après la consigne du compte')
  assert.match(dos,/Une vue de profil est une erreur/);assert.match(dos,/cheveux sont ramenés devant une épaule/)
  assert.match(face,/ni œil, ni joue, ni oreille/);assert.doesNotMatch(face,/vue de profil/)
  const sol={front:'Génère EXACTEMENT 2 photographies. Le vêtement est posé à plat sur le sol, photographié avec un smartphone. Aucun mannequin.'}
  assert.equal(museWorn(sol.front),false);assert.doesNotMatch(musePrompt(sol,'back'),/RAPPEL FINAL|mannequin tourne/)
  // À plat et sans photo de dos : seule la consigne du dos déduit s'ajoute, à la fin.
  const solSansDos=musePrompt(sol,'back',{back:false})
  assert.match(solSansDos,/RAPPEL FINAL[^]*le plus probable/);assert.doesNotMatch(solSansDos,/mannequin tourne/);assert.doesNotMatch(musePrompt(sol,'front',{back:false}),/RAPPEL FINAL/)
  assert.match(musePrompt(miroir,'back',{checked:false}),/vue n’a pas été vérifiée/)
  assert.equal(musePrompt({front:'',back:''},'front'),'');assert.equal(musePrompt(miroir,'profil'),'')
})

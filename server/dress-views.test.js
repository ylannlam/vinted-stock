import test from 'node:test'
import assert from 'node:assert/strict'
import {chooseDressViews,readDressViews} from './dress-views.js'
import {pickDressViews} from './listing-gemini-free.js'
import {samePhoto,savedViews,usualViews,viewFiles} from '../src/lib/dressViews.js'
import {accountGenerationPrompt} from '../src/lib/photoRobot.js'

const id='11111111-1111-4111-8111-111111111111',url=n=>'https://img.ltwebstatic.com/images/'+n+'_thumbnail_900x.webp'
const gallery=['face','detail','dos','bandeau'].map(url)
function fake(photos=gallery){
  const saved=new Map()
  return {saved,photos,from:table=>({select:()=>({eq:(_k,key)=>({maybeSingle:async()=>({data:table==='shein_preparations'?key===id?{product_id:'p1',product:{photo_url:photos[0],photos}}:null:saved.has(key)?{value:saved.get(key)}:null})})}),
    upsert:async row=>{saved.set(row.id,structuredClone(row.value));return {}}})}
}
const image=async()=>new Response(Buffer.from('image'),{headers:{'content-type':'image/webp'}})

test('le dos est celui reconnu, pas toujours la deuxième photo, et n’est demandé qu’une fois par robe',async()=>{
  const db=fake(),asked=[],fetched=[]
  const options={pick:async({photos})=>{asked.push(photos.map(p=>p.n));return {front:1,back:3}},request:async u=>{fetched.push(u);return image()}}
  const views=await readDressViews(db,id,options)
  assert.deepEqual([views.front,views.back,views.by],[gallery[0],gallery[2],'gemini'])
  assert.ok(fetched.every(u=>u.endsWith('_thumbnail_220x293.webp')),'petites images seulement')
  await readDressViews(db,id,options);assert.deepEqual(asked,[[1,2,3,4]])
  db.photos.length&&db.saved.set('dress-views:p1',{...db.saved.get('dress-views:p1'),back:url('retiree')})
  await readDressViews(db,id,options);assert.equal(asked.length,2,'photo retirée par SHEIN : choix refait')
})
test('Gemini en panne : ordre habituel, sans l’enregistrer ; l’aperçu ne l’appelle jamais',async()=>{
  const db=fake(),fail=async()=>{throw Object.assign(Error('quota'),{status:429})}
  assert.deepEqual(await readDressViews(db,id,{pick:fail,request:image}),{front:gallery[0],back:gallery[1],by:'usual'});assert.equal(db.saved.size,0)
  await readDressViews(db,id,{peek:true,pick:()=>assert.fail('appel inutile')})
  assert.equal((await readDressViews(fake([gallery[0]]),id,{pick:()=>assert.fail('une seule photo')})).back,null)
})
test('le choix fait à la main passe avant Gemini, même pendant sa lecture ; une photo étrangère est refusée',async()=>{
  const db=fake()
  const views=await readDressViews(db,id,{request:image,pick:async()=>{await chooseDressViews(db,{id,front:gallery[0],back:gallery[1]});return {front:1,back:3}}})
  assert.deepEqual([views.back,views.by],[gallery[1],'user'])
  await chooseDressViews(db,{id,front:gallery[2],back:null});assert.equal((await readDressViews(db,id,{pick:()=>assert.fail()})).back,null)
  await assert.rejects(chooseDressViews(db,{id,front:'https://pirate.test/a.webp'}),/ne figure plus/)
  await assert.rejects(readDressViews(db,'22222222-2222-4222-8222-222222222222'),/plus dans la file/)
})
test('une réponse impossible de Gemini n’est jamais suivie',async()=>{
  const photos=[1,2,3].map(n=>({n,image:'data:image/webp;base64,AA'}))
  const ask=content=>pickDressViews({photos,key:'cle',fetcher:async(_u,o)=>{assert.equal(JSON.parse(o.body).messages[0].content.filter(c=>c.type==='image_url').length,3)
    return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]}))}})
  assert.deepEqual(await ask({front:1,back:3}),{front:1,back:3});assert.deepEqual(await ask({front:2,back:null}),{front:2,back:null})
  assert.equal(await ask({front:9,back:1}),null);assert.equal(await ask({front:1,back:1}),null)
  assert.equal(await pickDressViews({photos,key:''}),null)
})
test('jamais plus de deux photos de robe, jamais deux fois la même',()=>{
  const thumb='https://img.ltwebstatic.com/images/face.webp'
  assert.ok(samePhoto(gallery[0],thumb));assert.deepEqual(viewFiles({front:gallery[0],back:thumb}),[gallery[0]])
  assert.deepEqual(viewFiles(usualViews(gallery)),gallery.slice(0,2));assert.deepEqual(viewFiles(usualViews([])),[])
  assert.equal(savedViews({front:gallery[0],back:null,by:'gemini',photos:3,version:2},gallery),null,'galerie agrandie : dos recherché à nouveau')
  assert.equal(savedViews({front:gallery[0],back:gallery[2],by:'gemini',photos:4},gallery),null,'ancienne consigne : repérage refait');assert.equal(savedViews({front:gallery[0],back:gallery[2],by:'user'},gallery).back,gallery[2])
  assert.match(accountGenerationPrompt({front:'x'},2),/« 02-robe » est sa vue de face, « 03-robe » sa vue de dos/);assert.match(accountGenerationPrompt({front:'x'},1),/aucune photo de dos/)
  // Sans repérage, le texte n'affirme pas que la deuxième photo est le dos.
  const unsure=accountGenerationPrompt({front:'x'},2,{checked:false})
  assert.doesNotMatch(unsure,/« 03-robe » sa vue de dos/);assert.match(unsure,/« 02-robe » est sa vue de face\. « 03-robe » est une autre photo du même vêtement, dont la vue n’a pas été vérifiée : sers-t’en pour le dos seulement si elle montre vraiment le dos\./)
  assert.equal(accountGenerationPrompt({front:'x'},1,{checked:false}),accountGenerationPrompt({front:'x'},1),'une seule photo : même texte')
})

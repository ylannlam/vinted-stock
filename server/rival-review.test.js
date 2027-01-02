import test from 'node:test'
import assert from 'node:assert/strict'
import {forgetPace,lookAt,readReviews,reviewNext,reviewPace,reviewVerdict,sampleAds,selfieCloset} from './rival-review.js'
import {judgeCloset} from './listing-gemini-free.js'

function base(){
  const rows=new Map()
  return {rows,db:{from:()=>({select:()=>({eq:(_,id)=>({maybeSingle:async()=>({data:rows.has(id)?{value:structuredClone(rows.get(id))}:null})})}),upsert:async r=>{rows.set(r.id,structuredClone(r.value));return {}}})}}
}
const ad=(k,more={})=>({id:String(k),title:'Objet '+k,brand:'',price:30,image:'https://images1.vinted.net/t/'+k+'.jpeg',...more}),ads=n=>Array.from({length:n},(_,k)=>ad(k))
const request=async()=>new Response(Buffer.from('photo'),{headers:{'content-type':'image/jpeg'}})
const say=(other,worn=0)=>async({photos})=>photos.map((p,k)=>({n:p.n,other:k<other,worn:k>=photos.length-worn}))
const t0=Date.parse('2026-12-29T18:00:00Z')

test('photos prises d’un bout à l’autre du dressing, jamais deux fois le même article',()=>{
  assert.deepEqual(sampleAds(ads(80)).map(a=>a.id),['0','10','20','30','40','50','60','70'])
  assert.equal(sampleAds([ad(1),ad(2,{title:'Objet 1'}),ad(3),ad(4,{image:''})]).length,2)
})
test('avis : moitié d’articles de marque, anciens ou d’occasion, le compte n’est pas du drop ; un quart, il est mélangé',()=>{
  assert.deepEqual([[8,0],[8,1],[8,2],[8,3],[8,4],[8,8],[3,3]].map(([n,other])=>reviewVerdict({n,other})),['drop','drop','doubt','doubt','out','out','unknown'])
})
test('nouveau vendeur : regardé avant d’être suivi ; mélangé, il faut une très bonne note ; sans réponse de l’IA, aussi',async()=>{
  const look=(judge,note,more)=>lookAt(ads(20),note,{key:'',tools:{judge,request},...more}),down=async()=>{throw Object.assign(Error('quota'),{status:429})},slow=()=>new Promise(()=>{})
  assert.deepEqual([await look(say(0),7),await look(say(8),14),await look(say(3),8),await look(say(3),9)].map(r=>r.answer),['follow','out','out','follow'])
  assert.deepEqual([await look(down,8),await look(down,9),await look(slow,9,{limit:20})],[{answer:'later'},{answer:'follow',waiting:true},{answer:'follow',waiting:true}])
  assert.deepEqual(await lookAt(ads(20),7,{key:''}),{answer:'later'})
  // « Femme selfie » : l'habit porté sur la moitié des photos ou plus. Jamais pour un compte que l'IA écarte (marques, occasion).
  assert.deepEqual([await look(say(0,4),7),await look(say(0,3),7),await look(say(8,8),14),await look(say(3,8),8)],[{answer:'follow',selfie:true},{answer:'follow'},{answer:'out'},{answer:'out',selfie:true}])
  assert.deepEqual([{n:8,worn:4},{n:8,worn:3},{n:3,worn:3},{n:8},null].map(selfieCloset),[true,false,false,false,false])
})
test('comptes de vêtements regardés avant la question « habit porté ? » : ils repassent une fois, après les jamais vus ; les autres, jamais',async()=>{
  const {db,rows}=base(),accounts=[{id:'1'},{id:'2'},{id:'3'},{id:'4'}],asked=[];forgetPace()
  rows.set('rival-review',{accounts:{'1':{at:'x',n:8,other:0},'2':{at:'x',n:8,other:0},'3':{at:'x',n:8,other:0,worn:0}}})
  const go=now=>reviewNext(db,{accounts,adsOf:async id=>{asked.push(id);return ads(20)},now,tools:{judge:say(0,5),request},again:a=>a.id!=='2'})
  assert.deepEqual([(await go(t0)).id,(await go(t0+60000)).id,await go(t0+120000),asked],['4','1',null,['4','1']])
  const {accounts:done}=await readReviews(db);assert.deepEqual([done[1].worn,done[4].worn,done[2].worn,selfieCloset(done[1])],[5,5,undefined,true])
})
test('les moins bien notés d’abord, un seul à la fois ; quota atteint : tout attend une heure, puis reprend',async()=>{
  const {db}=base(),accounts=[{id:'1',found:{note:12}},{id:'2',found:{note:7}},{id:'3'},{id:'4',found:{note:7}}],asked=[]
  let judge=say(6)
  const go=now=>{return reviewNext(db,{accounts,adsOf:async id=>{asked.push(id);return id==='2'?[]:ads(20)},now,tools:{judge:a=>judge(a),request}})}
  forgetPace()
  // 2 n'a pas encore été lu : 4 passe, 2 garde son tour.
  assert.deepEqual([(await go(t0)).id,asked],['4',['2','4']])
  assert.equal(await go(t0+1000),null,'pas deux de suite')
  judge=async()=>{throw Object.assign(Error('quota'),{status:429})}
  assert.equal(await go(t0+60000),null);judge=say(0)
  assert.equal(await go(t0+120000),null,'le quota laisse tout en attente')
  assert.equal(await go(t0+60000+reviewPace.retry+30000),null,'quota : une heure d’attente, pas dix minutes')
  const next=await go(t0+60000+reviewPace.stop)
  assert.deepEqual([next.id,next.verdict],['3','drop'])
  // Une réponse illisible ne bloque pas les autres comptes.
  judge=async()=>{throw Object.assign(Error('illisible'),{status:422})}
  assert.deepEqual([(await go(t0+3*3600000)).verdict,(await readReviews(db)).until],['unknown',null])
  const {accounts:done}=await readReviews(db)
  assert.deepEqual(Object.keys(done).sort(),['1','3','4']);assert.deepEqual([done[4].other,done[4].shown.length],[6,8])
  // Google saturé ou en panne (503) : dix minutes d'attente, pas une heure (02/01/2027 au soir).
  const t4=t0+4*3600000;accounts.push({id:'5',found:{note:3}});judge=async()=>{throw Object.assign(Error('saturé'),{status:503})}
  assert.deepEqual([reviewPace.retry,reviewPace.stop],[600000,3600000])
  assert.equal(await go(t4),null);assert.equal((await readReviews(db)).until,new Date(t4+reviewPace.retry).toISOString());judge=say(0)
  assert.equal(await go(t4+reviewPace.retry-1000),null,'encore en attente');assert.equal((await go(t4+reviewPace.retry+30000)).id,'5')
})
test('photos illisibles : pas d’avis au hasard',async()=>{
  const {db}=base();forgetPace()
  const r=await reviewNext(db,{accounts:[{id:'1'}],adsOf:async()=>ads(9),now:t0,tools:{judge:()=>assert.fail('rien à montrer'),request:async()=>new Response('',{status:404})}})
  assert.equal(r.verdict,'unknown')
})
test('la question posée à l’IA : chaque photo avec son titre, réponses remises dans l’ordre',async()=>{
  let sent
  const fetcher=async(_,init)=>{sent=JSON.parse(init.body);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({photos:[{n:2,other:false},{n:1,other:true,worn:true},{n:9,other:true}]})}}]}))}
  assert.deepEqual(await judgeCloset({photos:[{n:1,title:'Vase',image:'data:image/png;base64,a'},{n:2,title:'Lampe',brand:'Nike',image:'data:image/png;base64,b'}],key:'x',fetcher}),[{n:1,other:true,worn:true},{n:2,other:false,worn:false}])
  assert.equal(sent.messages[0].content.filter(c=>c.type==='image_url').length,2);assert.match(JSON.stringify(sent),/marque : Nike/)
  assert.match(sent.messages[0].content[0].text,/« worn »/);assert.deepEqual(sent.response_format.json_schema.schema.properties.photos.items.required,['n','other','worn'])
  assert.equal(await judgeCloset({photos:[],key:''}),null)
})

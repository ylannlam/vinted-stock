import test from 'node:test'
import assert from 'node:assert/strict'
import {forgetPace,readReviews,reviewNext,reviewPace,reviewVerdict,sampleAds} from './rival-review.js'
import {judgeCloset} from './listing-gemini-free.js'

function base(){
  const rows=new Map()
  return {rows,db:{from:()=>({select:()=>({eq:(_,id)=>({maybeSingle:async()=>({data:rows.has(id)?{value:structuredClone(rows.get(id))}:null})})}),upsert:async r=>{rows.set(r.id,structuredClone(r.value));return {}}})}}
}
const ad=(k,more={})=>({id:String(k),title:'Objet '+k,brand:'',price:30,image:'https://images1.vinted.net/t/'+k+'.jpeg',...more}),ads=n=>Array.from({length:n},(_,k)=>ad(k))
const request=async()=>new Response(Buffer.from('photo'),{headers:{'content-type':'image/jpeg'}})
const say=(home,other)=>async({photos})=>photos.map((p,k)=>({n:p.n,home:k<home,other:k<other}))
const t0=Date.parse('2026-12-29T18:00:00Z')

test('photos prises d’un bout à l’autre du dressing, jamais deux fois le même article',()=>{
  assert.deepEqual(sampleAds(ads(80)).map(a=>a.id),['0','10','20','30','40','50','60','70'])
  assert.equal(sampleAds([ad(1),ad(2,{title:'Objet 1'}),ad(3),ad(4,{image:''})]).length,2)
})
test('avis : vraies photos ou articles d’occasion en majorité, le compte n’est pas du drop',()=>{
  const v=(home,other,n=8)=>reviewVerdict(Array.from({length:n},(_,k)=>({home:k<home,other:k<other}))).verdict
  assert.deepEqual([v(0,0),v(3,1),v(4,0),v(5,0),v(0,5),v(8,8,3)],['drop','drop','doubt','out','out','unknown'])
})
test('les moins bien notés d’abord, un seul à la fois ; quota atteint : tout attend une heure, puis reprend',async()=>{
  const {db}=base(),accounts=[{id:'1',found:{note:12}},{id:'2',found:{note:7}},{id:'3'},{id:'4',found:{note:7}}],asked=[]
  let judge=say(6,6)
  const go=now=>{return reviewNext(db,{accounts,adsOf:async id=>{asked.push(id);return id==='2'?[]:ads(20)},now,tools:{judge:a=>judge(a),request}})}
  forgetPace()
  // 2 n'a pas encore été lu : 4 passe, 2 garde son tour.
  assert.deepEqual([(await go(t0)).id,asked],['4',['2','4']])
  assert.equal(await go(t0+1000),null,'pas deux de suite')
  judge=async()=>{throw Object.assign(Error('quota'),{status:429})}
  assert.equal(await go(t0+60000),null);judge=say(0,0)
  assert.equal(await go(t0+120000),null,'le quota laisse tout en attente')
  const next=await go(t0+60000+reviewPace.stop)
  assert.deepEqual([next.id,next.verdict],['3','drop'])
  // Une réponse illisible ne bloque pas les autres comptes.
  judge=async()=>{throw Object.assign(Error('illisible'),{status:422})}
  assert.deepEqual([(await go(t0+3*3600000)).verdict,(await readReviews(db)).until],['unknown',null])
  const {accounts:done}=await readReviews(db)
  assert.deepEqual(Object.keys(done).sort(),['1','3','4']);assert.deepEqual([done[4].verdict,done[4].shown.length],['out',8])
})
test('photos illisibles : pas d’avis au hasard',async()=>{
  const {db}=base();forgetPace()
  const r=await reviewNext(db,{accounts:[{id:'1'}],adsOf:async()=>ads(9),now:t0,tools:{judge:()=>assert.fail('rien à montrer'),request:async()=>new Response('',{status:404})}})
  assert.equal(r.verdict,'unknown')
})
test('la question posée à l’IA : chaque photo avec son titre, réponses remises dans l’ordre',async()=>{
  let sent
  const fetcher=async(_,init)=>{sent=JSON.parse(init.body);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({photos:[{n:2,home:true,other:false},{n:1,home:false,other:true},{n:9,home:true,other:true}]})}}]}))}
  assert.deepEqual(await judgeCloset({photos:[{n:1,title:'Vase',image:'data:image/png;base64,a'},{n:2,title:'Lampe',brand:'Nike',image:'data:image/png;base64,b'}],key:'x',fetcher}),[{n:1,home:false,other:true},{n:2,home:true,other:false}])
  assert.equal(sent.messages[0].content.filter(c=>c.type==='image_url').length,2);assert.match(JSON.stringify(sent),/marque : Nike/)
  assert.equal(await judgeCloset({photos:[],key:''}),null)
})

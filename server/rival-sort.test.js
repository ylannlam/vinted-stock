import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createClient} from '@supabase/supabase-js'
import {listRivals,listSort,rivalReview,saveRivals} from './rivals.js'
import {forgetPace} from './rival-review.js'

// Fausse base : une seule table, avec les filtres « eq » et « in » de la vraie.
function base(){
  const rows=new Map()
  const fetch=async(url,init={})=>{
    const u=new URL(url),headers=new Headers(init.headers),answer=(data,status=200)=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
    if(/(catalog_collectors|scalency_records)$/.test(u.pathname))return answer([])
    if((init.method||'GET')==='POST'){for(const r of [].concat(JSON.parse(init.body)))rows.set(r.id,r.value);return answer(null,201)}
    const filter=u.searchParams.get('id'),ids=filter.startsWith('eq.')?[filter.slice(3)]:filter.slice(4,-1).split(',').map(s=>s.replace(/^"|"$/g,''))
    const found=ids.filter(id=>rows.has(id)).map(id=>({id,value:structuredClone(rows.get(id))}))
    if((headers.get('accept')||'').includes('vnd.pgrst.object'))return found.length?answer(found[0]):answer({code:'PGRST116',details:'The result contains 0 rows',message:'no row'},406)
    return answer(found)
  }
  return {db:createClient('https://fixture.test','fixture',{global:{fetch}}),rows}
}
const t0=Date.parse('2026-12-30T09:00:00Z'),picture=n=>'https://images1.vinted.net/t/'+n+'.jpeg?s=1'
const ads=(from,n=10)=>Object.fromEntries(Array.from({length:n},(_,k)=>[String(from+k),{id:String(from+k),title:'Lampe n°'+(from+k),price:20+k,image:picture(from+k)}]))
const shown=(from,n=8)=>Array.from({length:n},(_,k)=>({title:'Vu n°'+(from+k),brand:'',price:15,image:picture(from+k)}))
// Cinq comptes suivis : 10 jugé hors sujet, 20 douteux, 30 pas encore regardé (trouvé par le robot), 40 jugé drop, 50 ajouté à la main.
function closet(){
  const {db,rows}=base(),found=note=>({found:{note,at:'2026-12-29T08:00:00Z'}})
  rows.set('rival-config',{on:true,accounts:[{id:'40',login:'drop',added_at:'2026-12-28T08:00:00Z',...found(9)},{id:'30',login:'neuf',added_at:'2026-12-28T08:00:00Z',...found(7)},
    {id:'10',login:'friperie',added_at:'2026-12-28T08:00:00Z',...found(6)},{id:'50',login:'main',added_at:'2026-12-28T08:00:00Z'},{id:'20',login:'melange',added_at:'2026-12-28T08:00:00Z',...found(8)}],rejected:[],retired:[]})
  rows.set('rival-review',{until:null,accounts:{'10':{at:'2026-12-29T10:00:00Z',n:8,other:6,shown:shown(100)},'20':{at:'2026-12-29T10:00:00Z',n:8,other:2,shown:shown(200)},'40':{at:'2026-12-29T10:00:00Z',n:8,other:0,shown:shown(400)}}})
  rows.set('rival:30',{ads:ads(300,20)});rows.set('rival:50',{ads:{}})
  rows.set('rival-state:'+30%64,{accounts:{'30':{login:'neuf-vinted',online:20}}})
  return {db,rows}
}

test('tri des comptes : les hors sujet d’abord, puis les douteux, les pas encore regardés, et les drop en dernier ; chacun avec ses photos',async()=>{
  const {db}=closet(),first=await listSort(db,{limit:12})
  assert.deepEqual([first.left,first.kept,first.accounts.map(a=>[a.id,a.verdict])],[5,0,[['10','out'],['20','doubt'],['30','unknown'],['50','unknown'],['40','drop']]])
  const [out,,fresh,hand]=first.accounts
  assert.deepEqual([out.login,out.url,out.n,out.other,out.found,out.photos.length,out.photos[0]],['friperie','https://www.vinted.fr/member/10',8,6,true,8,{title:'Vu n°100',price:15,image:picture(100)}])
  // Pas encore regardé par l'IA : des annonces prises d'un bout à l'autre de son dressing. Aucune annonce lue : aucune photo.
  assert.deepEqual([fresh.login,fresh.online,fresh.photos.length,fresh.photos[0].title,fresh.photos.at(-1).title],['neuf-vinted',20,8,'Lampe n°300','Lampe n°317'])
  assert.deepEqual([hand.found,hand.photos],[false,[]])
  // Quelques comptes à la fois, et ceux remis à plus tard ne reviennent pas dans ce tri.
  assert.deepEqual((await listSort(db,{limit:2})).accounts.map(a=>a.id),['10','20'])
  const later=await listSort(db,{limit:2,skip:'10,30,pas-un-compte'})
  assert.deepEqual([later.left,later.accounts.map(a=>a.id)],[5,['20','50']])
  assert.equal((await listSort(db,{limit:99})).accounts.length,5);assert.equal((await listSort(db,{})).accounts.length,5)
})
test('tri des comptes : « Drop : je garde » ne remontre plus le compte et le laisse suivi ; « Pas du drop » le sort du suivi',async()=>{
  const {db,rows}=closet()
  assert.equal((await listRivals(db,'today',t0)).unsorted,5)
  assert.deepEqual(await saveRivals(db,{action:'rival-keep',id:'10'},t0),{kept:1})
  // Le même clic reçu deux fois : une seule fois dans la liste.
  await saveRivals(db,{action:'rival-keep',id:'10'},t0)
  assert.deepEqual(rows.get('rival-config').kept,['10'])
  const after=await listSort(db,{limit:12}),page=await listRivals(db,'today',t0)
  assert.deepEqual([after.left,after.kept,after.accounts.map(a=>a.id),page.unsorted,page.accounts.length],[4,1,['20','30','50','40'],4,5])
  assert.deepEqual(await saveRivals(db,{action:'rival-reject',id:'20'},t0),{removed:1})
  const last=await listSort(db,{limit:12}),then=await listRivals(db,'today',t0)
  assert.deepEqual([last.left,last.kept,last.accounts.map(a=>a.id),then.unsorted,then.accounts.map(a=>a.id).sort()],[3,1,['30','50','40'],3,['10','30','40','50']])
  assert.deepEqual(rows.get('rival-config').rejected,['20'])
  // Un compte qui n'est pas suivi, ou un identifiant faux : refusé, rien n'est écrit.
  for(const id of ['20','999','abc',undefined])await assert.rejects(saveRivals(db,{action:'rival-keep',id},t0),{status:409})
  assert.deepEqual(rows.get('rival-config').kept,['10'])
  // Les autres réglages gardent la liste des comptes validés : ajout, retrait, interrupteur.
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/60-nouveau'},t0,async()=>{})
  await saveRivals(db,{action:'rival-remove',id:'50'},t0)
  await saveRivals(db,{action:'rival-config',on:false},t0,async()=>{})
  assert.deepEqual([rows.get('rival-config').kept,rows.get('rival-config').on,(await listSort(db,{limit:12})).accounts.map(a=>a.id)],[['10'],false,['30','60','40']])
})
test('tri des comptes : un compte validé par l’utilisateur n’est jamais retiré par l’IA, même suivi sans avoir été regardé',async()=>{
  const tools={request:async()=>new Response(Buffer.from('x'),{headers:{'content-type':'image/jpeg'}}),judge:async({photos})=>photos.map(p=>({n:p.n,other:true}))}
  const waiting=kept=>{
    const {db,rows}=base()
    rows.set('rival-config',{on:true,accounts:[{id:'70',login:'attente',added_at:'2026-12-28T08:00:00Z',found:{note:7,waiting:true}}],rejected:[],retired:[],...(kept&&{kept:['70']})})
    rows.set('rival:70',{ads:ads(700,12)})
    return {db,rows}
  }
  forgetPace()
  const plain=waiting(false);assert.equal((await rivalReview(plain.db,t0,tools)).verdict,'out')
  assert.deepEqual([plain.rows.get('rival-config').accounts.length,plain.rows.get('rival-config').rejected],[0,['70']])
  forgetPace()
  const mine=waiting(true);assert.equal((await rivalReview(mine.db,t0,tools)).verdict,'out')
  assert.deepEqual([mine.rows.get('rival-config').accounts.map(a=>a.id),mine.rows.get('rival-config').rejected,mine.rows.get('rival-config').kept],[['70'],[],['70']])
})
test('accès au tri : l’administrateur seul, pour la liste comme pour le bouton',async()=>{
  const catalog=await readFile(new URL('../api/catalog.js',import.meta.url),'utf8'),route=catalog.slice(catalog.indexOf("['rivals','rival-reviews','rival-sort','rival-train','rival-photo-trial']"))
  assert.ok(route.indexOf("if(role!=='admin')throw")>0&&route.indexOf("if(role!=='admin')throw")<Math.min(route.indexOf('rivals.listSort'),route.indexOf('rivals.listTrain'),route.indexOf('rivals.saveRivals')))
  assert.ok(route.slice(0,320).includes("'rival-keep','rival-train','rival-train-add'"))
})

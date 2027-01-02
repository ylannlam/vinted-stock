import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {listRivals,phoneNext,phoneReport,rivalReport,saveRivals,temuNext,temuReport} from './rivals.js'
import {isClothing,phonePace,readShare,shopOrder} from './rival-phone.js'
import {temuPace} from './rival-temu.js'
import {copyKey,keyOf,piecesOf} from './rival-log.js'
import {musePace,museSecond} from './photo-muse.js'
import {pickTemuMatch} from './listing-gemini-free.js'
import {matchOf,temuLine,temuNote,whyNoLink} from '../src/lib/rivalTemu.js'
import {dropSource,sheinPhoto} from '../src/lib/realArticles.js'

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
const pc={id:'pc',enabled:true},m=60000,h=60*m,t0=Date.parse('2026-12-28T08:00:00Z'),day='2026-12-28',log='rival-temu-log:'+day
const titles={1:'Tapis de couloir tigres verts',2:'Robe longue satin bordeaux',3:'Miroir mural dauphin bleu'}
const ad=(id,sold)=>({id:String(id),title:titles[id],brand:'',size:'',price:30,image:'https://images1.vinted.net/t/'+id+'/310x430/a.jpeg?s=1',likes:2,sold})
async function sales(db,ids){
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/77-vendeuse'},t0)
  await rivalReport(db,pc,{id:'77',login:'v',count:3,items:[1,2,3].map(i=>ad(i,false))},t0)
  await rivalReport(db,pc,{id:'77',login:'v',count:3,items:[1,2,3].map(i=>ad(i,ids.includes(i)))},t0+h)
}
const png='data:image/png;base64,iVBORw0KGgo=',card=(title,price=12.5,more={})=>({title,price,from:false,image:png,...more})
const links={temu:'https://share.temu.com/u8nH1ZngUMB',shein:'https://onelink.shein.com/65/6creux46rj8c?shc=2_RzjxtVnPnPL'}
const official={temu:'https://img.kwcdn.com/product/fancy/0bc195f9.jpg',shein:'https://img.ltwebstatic.com/v4/j/spmp/2026/04/26/0c/17_square.jpg'}
function tools(answers){
  const asked=[],opened=[]
  return {asked,opened,pick:async q=>{asked.push(q);const a=answers.shift();if(a instanceof Error)throw a;return a},
    request:async(url,init)=>{
      opened.push(url)
      if(url===links.temu){assert.equal(init.redirect,'manual');return new Response(null,{status:307,headers:{location:'https://eu.temu.com/goods.html?goods_id=601101023605980&thumb_url='+encodeURIComponent(official.temu)}})}
      if(url===links.shein)return new Response('<meta property="og:image" content="'+official.shein+'"/><input id="deeplink" value="sheinlink://applink/goods?data=%7B%22goods_id%22%3A%22452652038%22%7D"/>')
      return new Response(Buffer.from('image'),{headers:{'content-type':'image/jpeg'}})
    }}
}
const seen=async(db,now)=>{const v=await listRivals(db,'today',now);return {...Object.fromEntries(v.accounts[0].sold.map(i=>[i.id,i.temu])),status:v.temu}}
const yes={match:2,sure:true,words:''},no={match:0,sure:false,words:'tapis tigre vert'},perhaps={match:1,sure:false,words:''}
// La seconde passe d'un article resté sans produit sûr : les deux applis encore, 16 produits demandés. Rend les deux demandes.
async function again(db,ai,id,now){
  const jobs=[]
  for(const k of [0,1]){
    const {job}=await phoneNext(db,pc,{},now+k*m);jobs.push(job)
    assert.deepEqual([job.id,job.cards],[id,16])
    await phoneReport(db,pc,{id,shop:job.shop,cards:[card('Rien à voir '+k)]},now+k*m+1000,ai)
  }
  return jobs
}
// La première passe d'une vente jamais cherchée, sans succès : les deux applis, 8 produits.
async function firstPass(db,ai,id,now){
  for(const k of [0,1]){
    const {job}=await phoneNext(db,pc,{},now+k*m)
    assert.deepEqual([job.id,job.cards],[id,undefined])
    await phoneReport(db,pc,{id,shop:job.shop,cards:[card('Sans rapport '+k)]},now+k*m+1000,ai)
  }
}
// Les autres photos de l'annonce vendue, comme le robot les lit sur sa fiche.
const otherPhoto=id=>'https://images1.vinted.net/t/'+id+'/f800/b.jpeg?s=2'
const withPhotos=rows=>{for(const [k,v] of rows)if(Array.isArray(v?.sold))rows.set(k,{...v,sold:v.sold.map(i=>({...i,photos:[i.image.replace('310x430','f800'),otherPhoto(i.id)]}))})}

test('vêtement ou objet : la rubrique décide, sinon les mots du titre ; l’ordre des applis suit',()=>{
  const sale=(title,category)=>({title,category})
  for(const s of [sale('Truc',['Femmes','Vêtements','Robes']),sale('Tapis',['Enfants','Vêtements pour filles']),sale('Robe longue satin'),sale('Sweat à capuche ailes'),sale('T-shirt loup')])assert.deepEqual(shopOrder(s),['shein'],s.title)
  for(const s of [sale('Robe',['Maison','Décoration']),sale('Sac turquoise',['Femmes','Sacs']),sale('Tapis de couloir'),sale('Porte-manteau mural'),sale('Housse pour robe'),sale('Robe de poupée Barbie'),sale(''),sale(null)])assert.deepEqual(shopOrder(s),['temu','shein'],String(s.title))
  assert.equal(isClothing(),false)
})

test('objet vendu : Temu d’abord ; le site choisit le produit, le robot rend le lien, la photo officielle vient du lien',async()=>{
  const {db,rows}=base(),ai=tools([yes])
  await sales(db,[1])
  assert.deepEqual(await phoneNext(db,pc,{},t0+h),{job:{id:'1',shop:'temu',image:'https://images1.vinted.net/t/1/310x430/a.jpeg?s=1'}})
  assert.deepEqual((await seen(db,t0+h))['1'],{state:'waiting'})
  assert.deepEqual(await phoneReport(db,pc,{id:'1',shop:'temu',cards:[card('Tapis rond'),card('Tapis deux tigres',12.51,{from:true})]},t0+h+m,ai),{saved:true,open:'Tapis deux tigres'})
  assert.equal(ai.asked[0].shop,'Temu');assert.deepEqual(ai.asked[0].candidates.map(c=>[c.n,c.title,c.image]),[[1,'Tapis rond',png],[2,'Tapis deux tigres',png]])
  assert.deepEqual(await phoneReport(db,pc,{id:'1',shop:'temu',link:links.temu},t0+h+2*m,ai),{saved:true})
  const after=await seen(db,t0+h+3*m)
  assert.deepEqual(after['1'],{state:'found',shop:'temu',from:true,sure:true,title:'Tapis deux tigres',price:12.51,image:official.temu,url:links.temu,goods:'601101023605980',times:1})
  assert.deepEqual([after.status.found,after.status.none,after.status.queue],[1,0,0])
  assert.equal(rows.get(log).items['1'].goods,'601101023605980')
  assert.deepEqual(await phoneNext(db,pc,{},t0+h+3*m),{wait:300});assert.equal(rows.get(log).items['1'].web,undefined)
})

// Consigne du 02/01/2027 : « pour les vêtements c'est exclusivement de la recherche shein ».
test('vêtement : SHEIN seulement ; rien de sûr, une seconde passe sur SHEIN, et jamais Temu',async()=>{
  const {db,rows}=base(),ai=tools([no,no])
  await sales(db,[2])
  assert.equal((await phoneNext(db,pc,{},t0+h)).job.shop,'shein')
  assert.deepEqual(await phoneReport(db,pc,{id:'2',shop:'shein',cards:[card('Robe courte')]},t0+h+m,ai),{saved:true})
  assert.deepEqual((await seen(db,t0+h+m))['2'],{state:'waiting'})
  const {job}=await phoneNext(db,pc,{},t0+h+2*m);assert.deepEqual([job.id,job.shop,job.cards],['2','shein',16])
  await phoneReport(db,pc,{id:'2',shop:'shein',cards:[card('Robe courte')]},t0+h+3*m,ai)
  assert.deepEqual(await phoneNext(db,pc,{},t0+h+4*m),{wait:300})
  assert.deepEqual([(await seen(db,t0+h+5*m))['2'].state,rows.get('rival-phone').queue.length,ai.asked.map(q=>q.shop)],['none',0,['SHEIN','SHEIN']])
})

const onTemu={state:'found',phone:true,key:'bordeaux longue robe satin',at:new Date(t0).toISOString(),shop:'temu',sure:true,title:'Robe satin',price:9,image:official.temu,url:links.temu}
test('vêtement trouvé sur Temu avant la consigne : il redevient « en recherche », et SHEIN le cherche en seconde passe',async()=>{
  const {db,rows}=base(),ai=tools([yes])
  await sales(db,[1,2])
  rows.set(log,{items:{'1':{...onTemu,title:'Tapis tigres'},'2':onTemu}})
  const before=await seen(db,t0+h);assert.deepEqual([before['1'].shop,before['2']],['temu',{state:'waiting'}],'l’objet trouvé sur Temu ne change pas')
  const {job}=await phoneNext(db,pc,{},t0+h);assert.deepEqual([job.id,job.shop,job.cards],['2','shein',16])
  const moved=rows.get(log).items['2'];assert.deepEqual([moved.state,moved.moved,moved.url,moved.shop,rows.get(log).items['1'].state],['none','shein',undefined,undefined,'found'])
  assert.equal((await phoneReport(db,pc,{id:'2',shop:'shein',cards:[card('A'),card('Robe satin')]},t0+h+m,ai)).open,'Robe satin')
  await phoneReport(db,pc,{id:'2',shop:'shein',link:links.shein},t0+h+2*m,ai)
  const after=(await seen(db,t0+h+3*m))['2'];assert.deepEqual([after.state,after.shop,after.url],['found','shein',links.shein])
  assert.deepEqual(await phoneNext(db,pc,{},t0+h+3*m),{wait:300},'rien d’autre à chercher : ni Temu, ni l’objet')
})
test('vêtement trouvé sur Temu et vendu il y a plus de sept jours : « pas trouvé », plus « en recherche »',async()=>{
  const {db,rows}=base()
  await sales(db,[2]);rows.set(log,{items:{'2':onTemu}})
  const old=await listRivals(db,'month',t0+9*24*h)
  assert.deepEqual(old.accounts[0].sold.map(i=>i.temu),[{state:'none'}])
  assert.deepEqual([whyNoLink({temu:{state:'none'},clothes:true}),whyNoLink({temu:{state:'none'}})],['Pas trouvé sur SHEIN','Pas trouvé sur Temu ni SHEIN'])
})
test('vêtement resté en file avec Temu dans son ordre : Temu en sort, et ce que Temu avait trouvé aussi',async()=>{
  const row=more=>({id:'2',day,title:titles[2],image:ad(2).image,n:1,order:['shein','temu'],done:[],...more}),best={title:'Robe satin',price:9,shop:'temu',sure:false}
  const start=async queue=>{const b=base();await sales(b.db,[2]);b.rows.set('rival-phone',{queue});return b}
  // Jamais commencé : une première passe, sur SHEIN.
  let b=await start([row()]);assert.deepEqual((await phoneNext(b.db,pc,{},t0+h)).job,{id:'2',shop:'shein',image:ad(2).image})
  assert.deepEqual(b.rows.get('rival-phone').queue.map(q=>[q.order,q.done,q.pass]),[[['shein'],[],undefined]])
  // SHEIN fait sans produit sûr, Temu à moitié : SHEIN en seconde passe, le produit de Temu oublié.
  b=await start([row({done:['shein'],best})]);const {job}=await phoneNext(b.db,pc,{},t0+h);assert.deepEqual([job.shop,job.cards],['shein',16])
  assert.deepEqual(b.rows.get('rival-phone').queue.map(q=>[q.order,q.done,q.pass,q.best]),[[['shein'],[],2,undefined]])
  // Ses deux passes SHEIN faites, il n'attendait plus que Temu : classé avec ce que SHEIN a donné.
  for(const [kept,state] of [[best,'none'],[{...best,shop:'shein'},'found']]){
    b=await start([row({pass:2,done:['shein'],best:kept})]);assert.deepEqual(await phoneNext(b.db,pc,{},t0+h),{wait:300})
    const e=b.rows.get(log).items['2'];assert.deepEqual([e.state,e.deep,e.shop],[state,true,state==='found'?'shein':undefined])
  }
  // Il ne lui manquait que son lien Temu : recherché sur SHEIN comme un nouveau.
  b=await start([row({order:['temu'],relink:true,want:{shop:'temu',title:'Robe satin',price:9,sure:true},best})]);b.rows.set(log,{items:{'2':{...onTemu,url:'https://www.temu.com/fr/search_result.html?search_key=robe'}}})
  const again=(await phoneNext(b.db,pc,{},t0+h)).job;assert.deepEqual([again.shop,again.cards],['shein',16])
  assert.deepEqual(b.rows.get('rival-phone').queue.map(q=>[q.order,q.relink,q.want]),[[['shein'],undefined,undefined]])
})
test('un vêtement qui plaît passe devant : 20 favoris avant un objet plus aimé, 40 favoris même vendu avant-hier',async()=>{
  const {db,rows}=base(),liked=n=>{const v=rows.get('rival-log:77:'+day);rows.set('rival-log:77:'+day,{...v,sold:v.sold.map(i=>({...i,likes:n[i.id]}))})}
  await sales(db,[1,2]);liked({1:90,2:19})
  await phoneNext(db,pc,{},t0+h);assert.deepEqual(rows.get('rival-phone').queue.map(q=>[q.id,q.hot]),[['1',undefined],['2',undefined]])
  liked({1:90,2:20});await phoneNext(db,pc,{},t0+h+phonePace.fill)
  assert.deepEqual(rows.get('rival-phone').queue.map(q=>[q.id,q.hot]),[['2',1],['1',undefined]])
  // Trois jours plus tard, les deux sont du rattrapage : le quota du jour atteint, seul le vêtement à 40 favoris est encore cherché.
  const late=t0+3*24*h,full=()=>rows.set('rival-phone',{...rows.get('rival-phone'),current:null,today:{day:'2026-12-31',extra:phonePace.extra}})
  full();assert.deepEqual(await phoneNext(db,pc,{},late),{wait:300},'20 favoris : rattrapage comme les autres')
  liked({1:90,2:40});full();rows.get('rival-phone').filled_at=null
  assert.equal((await phoneNext(db,pc,{},late)).job.id,'2')
  assert.equal(rows.get('rival-phone').queue[0].hot,2)
})

test('produit seulement probable : l’autre appli est essayée ; le sûr gagne, sinon le premier est gardé',async()=>{
  for(const [second,shop,sure] of [[yes,'shein',true],[no,'temu',false],[perhaps,'temu',false]]){
    const {db,rows}=base(),ai=tools([perhaps,second,no,no])
    await sales(db,[1])
    await phoneNext(db,pc,{},t0+h);await phoneReport(db,pc,{id:'1',shop:'temu',cards:[card('Tapis proche')]},t0+h+m,ai);await phoneReport(db,pc,{id:'1',shop:'temu',link:links.temu},t0+h+m,ai)
    assert.deepEqual((await phoneNext(db,pc,{},t0+h+2*m)).job.shop,'shein')
    const more=await phoneReport(db,pc,{id:'1',shop:'shein',cards:[card('X'),card('Tapis exact')]},t0+h+3*m,ai)
    if(more.open)await phoneReport(db,pc,{id:'1',shop:'shein',link:links.shein},t0+h+4*m,ai)
    // Rien de sûr : la seconde passe a lieu, et le produit probable de la première est gardé si elle ne trouve pas mieux.
    if(!sure){assert.deepEqual((await seen(db,t0+h+4*m))['1'],{state:'waiting'});await again(db,ai,'1',t0+h+4*m)}
    const r=(await seen(db,t0+h+7*m))['1']
    assert.deepEqual([r.shop,r.sure,r.image],[shop,sure,official[shop]])
    assert.deepEqual([ai.asked.length,rows.get(log).items['1'].deep],sure?[2,undefined]:[4,true])
    assert.deepEqual(await phoneNext(db,pc,{},t0+h+8*m),{wait:300})
  }
})

test('rien dans les deux applis : l’ancienne recherche par mots prend la suite, et seulement pour ceux-là',async t=>{
  temuPace.words=true;t.after(()=>{temuPace.words=false})
  const {db,rows}=base(),ai=tools([no,no,no,no,no,no,{match:1,sure:true,words:''}])
  await sales(db,[1,3])
  const job=(await phoneNext(db,pc,{},t0+h)).job
  assert.deepEqual(await temuNext(db,pc,{},t0+h,ai),{wait:600},'pendant la recherche par photo, les mots attendent')
  await phoneReport(db,pc,{id:job.id,shop:'temu',cards:[card('A')]},t0+h+m,ai)
  assert.deepEqual([(await phoneNext(db,pc,{},t0+h+2*m)).job.id,(await phoneNext(db,pc,{},t0+h+2*m)).job.shop],[job.id,'shein'],'l’article commencé est fini d’abord')
  await phoneReport(db,pc,{id:job.id,shop:'shein',cards:[card('B')]},t0+h+3*m,ai)
  assert.equal(rows.get(log)?.items?.[job.id],undefined,'pas encore classé : la seconde passe d’abord')
  // L'autre vente, jamais cherchée, passe avant cette seconde passe.
  await firstPass(db,ai,job.id==='1'?'3':'1',t0+h+3*m+2000)
  await again(db,ai,job.id,t0+h+6*m)
  assert.deepEqual([rows.get(log).items[job.id].state,rows.get(log).items[job.id].deep],['none',true])
  const now=t0+h+temuPace.fill+m,words=await temuNext(db,pc,{},now,ai)
  assert.equal(words.job.id,job.id)
  assert.deepEqual((await seen(db,now))[job.id],{state:'waiting'})
  await temuReport(db,pc,{id:job.id,items:[{id:'600000000001',title:'Trouvé par mots',price:9,image:'https://img.kwcdn.com/product/open/a-goods.jpeg',path:'/fr/a-g-600000000001.html'}]},now+m,ai)
  const end=await seen(db,now+m)
  assert.equal(end[job.id].title,'Trouvé par mots');assert.deepEqual([end.status.found,end.status.none],[1,0])
  // Cherché partout : ni la photo ni les mots n'y reviennent.
  assert.notEqual((await phoneNext(db,pc,{},now+20*m)).job?.id,job.id)
  assert.deepEqual(await temuNext(db,pc,{},now+temuPace.fill+m,ai),{wait:600})
})

test('recherche par mots coupée : plus de page Temu, l’article non reconnu est classé ; téléphone éteint, les autres attendent',async()=>{
  const {db,rows}=base(),ai=tools([no,no,no,no,no,no])
  await sales(db,[1,3])
  // Ce que la recherche par mots avait en file, en cours et en pause ne compte plus.
  rows.set('rival-temu',{on:true,queue:[{id:'9',day,title:'Vieux titre',image:'https://images1.vinted.net/t/9/a.jpeg'}],current:{id:'9'},paused_until:new Date(t0+9*h).toISOString(),reason:'login'})
  const job=(await phoneNext(db,pc,{},t0+h)).job
  await phoneReport(db,pc,{id:job.id,shop:'temu',cards:[card('A')]},t0+h+m,ai)
  await phoneNext(db,pc,{},t0+h+2*m);await phoneReport(db,pc,{id:job.id,shop:'shein',cards:[card('B')]},t0+h+3*m,ai)
  await firstPass(db,ai,job.id==='1'?'3':'1',t0+h+3*m+2000)
  await again(db,ai,job.id,t0+h+6*m)
  for(const now of [t0+h+8*m,t0+h+temuPace.fill+9*m,t0+9*h])assert.deepEqual(await temuNext(db,pc,{},now,ai),{wait:600})
  const other=job.id==='1'?'3':'1',end=await seen(db,t0+h+8*m)
  assert.deepEqual([end[job.id],end[other]],[{state:'none'},{state:'waiting'}])
  assert.deepEqual([end.status.queue,end.status.none,end.status.paused_until,end.status.phone],[1,1,null,{paused:[]}])
  const later=await seen(db,t0+9*h)
  assert.deepEqual([later[other],later.status.phone],[{state:'waiting'},{paused:[],off:true}])
  assert.match(temuLine(later.status,()=>''),/1 en attente\. Le téléphone du robot ne répond pas/)
})

test('ni en photo, ni par mots : l’article est classé et n’est plus cherché ; un article commencé passe avant les nouveaux',async t=>{
  temuPace.words=true;t.after(()=>{temuPace.words=false})
  const {db,rows}=base(),ai=tools([])
  await sales(db,[1,3])
  await phoneNext(db,pc,{},t0+h)
  const q=rows.get('rival-phone');q.queue=q.queue.reverse().map((i,k)=>({...i,done:k===0?['temu']:[]}));const started=q.queue[0].id
  q.queue.reverse();rows.set('rival-phone',q)
  assert.deepEqual((await phoneNext(db,pc,{},t0+h+phonePace.fill+m)).job.id,started)
  rows.set(log,{items:{1:{state:'none',phone:true,web:true,key:'a'},3:{state:'none',phone:true,web:true,key:'b'}}})
  rows.delete('rival-temu')
  const now=t0+3*h;assert.deepEqual(await phoneNext(db,pc,{},now),{wait:300});assert.deepEqual(await temuNext(db,pc,{},now,ai),{wait:600})
  assert.deepEqual((await seen(db,now))['1'],{state:'none'})
})

test('sans téléphone, la recherche par mots fait tout, comme avant ; le téléphone reprend ensuite ce qu’elle n’a pas trouvé',async t=>{
  temuPace.words=true;t.after(()=>{temuPace.words=false})
  const {db,rows}=base(),ai=tools([])
  await sales(db,[1,3])
  assert.ok((await temuNext(db,pc,{},t0+h,ai)).job)
  rows.set('rival-temu',{...rows.get('rival-temu'),current:null,queue:[]})
  rows.set(log,{items:{1:{state:'none',key:'x1'},3:{state:'found',sure:true,key:'x3',title:'ok',price:3}}})
  assert.equal((await phoneNext(db,pc,{},t0+2*h)).job.id,'1');assert.equal(rows.get('rival-phone').queue.length,1)
  // Des articles attendaient déjà la recherche par mots : elle les laisse à la recherche par photo.
  rows.set('rival-temu',{...rows.get('rival-temu'),queue:[{id:'1',day,title:titles[1],image:'https://images1.vinted.net/t/1/a.jpeg'}]})
  assert.deepEqual(await temuNext(db,pc,{},t0+2*h+1000,ai),{wait:600})
  // Le robot dit que le téléphone est éteint : la recherche par mots repart sans attendre.
  await phoneReport(db,pc,{id:'1',shop:'temu',problem:'phone_off'},t0+2*h+m,ai)
  assert.equal((await listRivals(db,'today',t0+2*h+m)).temu.phone,undefined)
})

test('connexion ou vérification dans une appli : elle se met en pause, l’autre continue, rien n’est perdu',async()=>{
  for(const [problem,time] of [['login',phonePace.login],['human_check',phonePace.check]]){
    const {db}=base(),ai=tools([no])
    await sales(db,[1])
    await phoneNext(db,pc,{},t0+h)
    assert.deepEqual(await phoneReport(db,pc,{id:'1',shop:'temu',problem},t0+h,ai),{saved:true,paused:true})
    assert.equal((await phoneNext(db,pc,{},t0+h+m)).job.shop,'shein')
    await phoneReport(db,pc,{id:'1',shop:'shein',cards:[card('A')]},t0+h+m,ai)
    assert.deepEqual(await phoneNext(db,pc,{},t0+h+2*m),{wait:300})
    const line=temuLine((await seen(db,t0+h+2*m)).status,String)
    assert.match(line,/L’appli Temu demande une/);assert.match(line,/1 en attente/)
    assert.equal((await phoneNext(db,pc,{},t0+h+time+m)).job.shop,'temu')
    await phoneReport(db,pc,{id:'1',shop:'temu',problem},t0+h+time+m,ai)
    await saveRivals(db,{action:'rival-config',temu_resume:true},t0+h+time+2*m,async()=>{})
    assert.equal((await phoneNext(db,pc,{},t0+h+time+3*m)).job.shop,'temu','« Réessayer maintenant » lève la pause')
  }
})

test('quota de l’IA atteint : une heure d’attente, l’article garde sa place',async()=>{
  const {db}=base(),ai=tools([Object.assign(Error('quota'),{status:429}),yes])
  await sales(db,[1])
  await phoneNext(db,pc,{},t0+h);assert.deepEqual(await phoneReport(db,pc,{id:'1',shop:'temu',cards:[card('A'),card('B')]},t0+h,ai),{saved:true})
  assert.deepEqual(await phoneNext(db,pc,{},t0+h+m),{wait:600});assert.equal((await seen(db,t0+h+m)).status.ai_late,true)
  assert.equal((await phoneNext(db,pc,{},t0+2*h+m)).job.shop,'temu')
  assert.equal((await phoneReport(db,pc,{id:'1',shop:'temu',cards:[card('A'),card('B')]},t0+2*h+m,ai)).open,'B')
})

test('écran illisible : trois essais puis l’autre appli ; lien non copié : le produit est gardé avec sa page de recherche',async()=>{
  const {db}=base(),ai=tools([yes])
  await sales(db,[1])
  for(let k=0;k<3;k++){assert.equal((await phoneNext(db,pc,{},t0+h+k*m)).job.shop,'temu');await phoneReport(db,pc,{id:'1',shop:'temu',problem:'page_unavailable'},t0+h+k*m,ai)}
  for(let k=0;k<2;k++){
    if(k)ai.pick=async()=>yes
    assert.equal((await phoneNext(db,pc,{},t0+h+(5+k)*m)).job.shop,'shein')
    await phoneReport(db,pc,{id:'1',shop:'shein',cards:[card('A'),card('Tapis')]},t0+h+(5+k)*m,ai);await phoneReport(db,pc,{id:'1',shop:'shein',problem:'page_unavailable'},t0+h+(5+k)*m,ai)
  }
  const r=(await seen(db,t0+h+9*m))['1']
  assert.deepEqual([r.shop,r.title,r.url,r.image],['shein','Tapis','https://fr.shein.com/pdsearch/Tapis/',''])
})

test('réponse inattendue, lien étranger, fausse photo : rien n’est écrit ni ouvert',async()=>{
  const {db,rows}=base(),ai=tools([yes])
  await sales(db,[1]);await phoneNext(db,pc,{},t0+h)
  for(const body of [{id:'2',shop:'temu',cards:[]},{id:'1',shop:'shein',cards:[]},{id:'1',shop:'temu2',cards:[]},{}])assert.deepEqual(await phoneReport(db,pc,body,t0+h,ai),{saved:false})
  await phoneReport(db,pc,{id:'1',shop:'temu',cards:[card('A'),card('B'),card('C',1,{image:'https://pirate.example/x.png'}),card('')]},t0+h,ai)
  assert.equal(ai.asked[0].candidates.length,2)
  const before=ai.opened.length
  for(const link of ['https://pirate.example/a','https://share.temu.com.pirate.example/abcd','http://share.temu.com/abcd',links.shein,''])assert.deepEqual(await phoneReport(db,pc,{id:'1',shop:'temu',link},t0+h,ai),{saved:false})
  assert.equal(ai.opened.length,before);assert.equal(rows.get(log),undefined)
  assert.deepEqual(await phoneNext(db,{id:'pc',enabled:false},{},t0+h),{wait:1800})
  assert.deepEqual(await phoneReport(db,{enabled:false},{id:'1',shop:'temu',cards:[]},t0+h,ai),{saved:false})
  await saveRivals(db,{action:'rival-config',temu:false},t0+h,async()=>{});assert.deepEqual(await phoneNext(db,pc,{},t0+h),{wait:600})
})

test('lien de partage : numéro et photo officielle, ou le lien seul si la page ne répond pas',async()=>{
  const {request}=tools([])
  assert.deepEqual(await readShare('shein',links.shein,request),{url:links.shein,goods:'452652038',image:official.shein})
  assert.deepEqual(await readShare('temu',links.temu,async()=>{throw Error('réseau')}),{url:links.temu,goods:'',image:''})
  assert.deepEqual(await readShare('temu',links.temu,async()=>new Response(null,{status:307,headers:{location:'https://pirate.example/?goods_id=601101023605980&thumb_url=https%3A%2F%2Fpirate.example%2Fa.jpg'}})),{url:links.temu,goods:'',image:''})
})

test('affichage : le nom de l’appli, « dès » pour un prix de départ ; « Poster » accepte la photo SHEIN',()=>{
  assert.equal(temuNote({price:30,temu:{state:'found',sure:true,shop:'shein',from:true,price:15.9,url:'u'}}).link,'SHEIN : dès 15,90 €')
  assert.equal(temuNote({price:30,temu:{state:'found',sure:false,shop:'shein',price:15.9,url:'u'}}).link,'SHEIN, probable : 15,90 €')
  assert.equal(temuNote({price:30,temu:{state:'found',sure:true,price:9,url:'u'}}).link,'Temu : 9,00 €')
  assert.equal(dropSource({temu:official.shein}).temu,official.shein)
  for(const bad of ['http://img.ltwebstatic.com/v4/j/spmp/aaaa.jpg','https://img.ltwebstatic.com.pirate.example/v4/j/aaaa.jpg','https://img.ltwebstatic.com/v4/aaaaa.svg',''])assert.equal(sheinPhoto(bad),'')
})

test('seconde passe : rien de sûr dans les deux applis, l’article est recherché avec une autre photo de l’annonce et 16 produits lus',async()=>{
  const {db,rows}=base(),ai=tools([no,no,{match:14,sure:true,words:''}])
  await sales(db,[1]);withPhotos(rows)
  const first=await phoneNext(db,pc,{},t0+h)
  assert.deepEqual(first,{job:{id:'1',shop:'temu',image:'https://images1.vinted.net/t/1/310x430/a.jpeg?s=1'}},'première passe : la photo de la liste, 8 produits')
  // Le robot en envoie trop : 8 seulement sont regardés à la première passe.
  await phoneReport(db,pc,{id:'1',shop:'temu',cards:Array.from({length:12},(_,k)=>card('Tapis '+k))},t0+h+m,ai)
  assert.equal(ai.asked[0].candidates.length,8)
  await phoneNext(db,pc,{},t0+h+2*m);await phoneReport(db,pc,{id:'1',shop:'shein',cards:[card('Autre')]},t0+h+3*m,ai)
  assert.equal(rows.get(log)?.items?.['1'],undefined);assert.deepEqual((await seen(db,t0+h+3*m))['1'],{state:'waiting'})
  // Seconde passe : l'autre photo, 16 produits, la même appli d'abord.
  assert.deepEqual(await phoneNext(db,pc,{},t0+h+4*m),{job:{id:'1',shop:'temu',image:otherPhoto(1),cards:16}})
  const more=await phoneReport(db,pc,{id:'1',shop:'temu',cards:Array.from({length:20},(_,k)=>card('Tapis n°'+(k+1),9+k))},t0+h+5*m,ai)
  assert.deepEqual(more,{saved:true,open:'Tapis n°14'})
  assert.equal(ai.asked[2].candidates.length,16,'16 produits montrés à l’IA, pas plus')
  assert.ok(ai.opened.includes(otherPhoto(1)),'l’IA compare avec la photo qui a été cherchée')
  await phoneReport(db,pc,{id:'1',shop:'temu',link:links.temu},t0+h+6*m,ai)
  const end=await seen(db,t0+h+7*m)
  assert.deepEqual([end['1'].state,end['1'].sure,end['1'].title,end['1'].price,end.status.found,end.status.none,end.status.queue],['found',true,'Tapis n°14',22,1,0,0])
  assert.equal(rows.get(log).items['1'].deep,true)
  assert.deepEqual(await phoneNext(db,pc,{},t0+h+phonePace.fill+8*m),{wait:300},'trouvé : plus jamais cherché')
})

test('seconde passe sans autre photo : la même photo, 16 produits ; toujours rien, l’article est classé et n’est plus cherché',async()=>{
  const {db,rows}=base(),ai=tools([no,no,no,no])
  await sales(db,[1])
  await phoneNext(db,pc,{},t0+h);await phoneReport(db,pc,{id:'1',shop:'temu',cards:[card('A')]},t0+h+m,ai)
  await phoneNext(db,pc,{},t0+h+2*m);await phoneReport(db,pc,{id:'1',shop:'shein',cards:[card('B')]},t0+h+3*m,ai)
  const jobs=await again(db,ai,'1',t0+h+4*m)
  assert.deepEqual(jobs.map(j=>[j.shop,j.image]),[['temu','https://images1.vinted.net/t/1/310x430/a.jpeg?s=1'],['shein','https://images1.vinted.net/t/1/310x430/a.jpeg?s=1']])
  const end=await seen(db,t0+h+6*m)
  assert.deepEqual([end['1'],end.status.none,end.status.queue],[{state:'none'},1,0])
  assert.deepEqual([rows.get(log).items['1'].deep,ai.asked.length],[true,4])
  for(const now of [t0+h+7*m,t0+h+phonePace.fill+8*m,t0+30*h])assert.deepEqual(await phoneNext(db,pc,{},now),{wait:300})
  assert.equal(ai.asked.length,4)
})

test('photo de l’annonce introuvable à la seconde passe : l’article est classé avec ce qu’il a, sans tourner en rond',async()=>{
  const {db,rows}=base(),ai=tools([no,no])
  await sales(db,[1]);withPhotos(rows)
  await phoneNext(db,pc,{},t0+h);await phoneReport(db,pc,{id:'1',shop:'temu',cards:[card('A')]},t0+h+m,ai)
  await phoneNext(db,pc,{},t0+h+2*m);await phoneReport(db,pc,{id:'1',shop:'shein',cards:[card('B')]},t0+h+3*m,ai)
  assert.equal((await phoneNext(db,pc,{},t0+h+4*m)).job.cards,16)
  // L'autre photo ne s'ouvre plus : la première la remplace, toujours 16 produits. Elle non plus : l'article est classé.
  await phoneReport(db,pc,{id:'1',shop:'temu',problem:'no_photo'},t0+h+5*m,ai)
  assert.deepEqual((await phoneNext(db,pc,{},t0+h+phonePace.fill+5*m)).job,{id:'1',shop:'temu',image:ad(1).image,cards:16})
  await phoneReport(db,pc,{id:'1',shop:'temu',problem:'no_photo'},t0+h+phonePace.fill+5*m,ai)
  assert.equal(rows.get(log).items['1'].why,'photo')
  assert.deepEqual([rows.get(log).items['1'].state,rows.get(log).items['1'].deep],['none',true])
  assert.deepEqual(await phoneNext(db,pc,{},t0+h+phonePace.fill+6*m),{wait:300})
})

test('article resté introuvable avant la seconde passe : il y a droit une fois ; classé par les mots ou déjà revu : jamais',async()=>{
  const {db,rows}=base(),ai=tools([no,no])
  await sales(db,[1,3])
  rows.set(log,{items:{1:{state:'none',phone:true,key:'ancien',at:'2026-12-28T09:00:00.000Z'},3:{state:'none',phone:true,web:true,key:'mots'}}})
  const jobs=await again(db,ai,'1',t0+2*h)
  assert.deepEqual(jobs.map(j=>j.shop),['temu','shein'],'directement la seconde passe, dans le même ordre d’applis')
  assert.deepEqual((await seen(db,t0+2*h))['3'],{state:'none'})
  assert.equal(rows.get(log).items['1'].deep,true)
  for(const now of [t0+2*h+5*m,t0+2*h+phonePace.fill+5*m])assert.deepEqual(await phoneNext(db,pc,{},now),{wait:300})
  assert.equal(ai.asked.length,2)
})

test('même article vendu deux fois : une seule recherche, seconde passe comprise ; le résultat est recopié sur l’autre',async()=>{
  const {db,rows}=base(),ai=tools([no,no,no,no])
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/77-vendeuse'},t0)
  const twin=(id,sold)=>({...ad(1,sold),id:String(id),image:'https://images1.vinted.net/t/'+id+'/310x430/a.jpeg?s=1'})
  await rivalReport(db,pc,{id:'77',login:'v',count:2,items:[twin(1,false),twin(4,false)]},t0)
  await rivalReport(db,pc,{id:'77',login:'v',count:2,items:[twin(1,true),twin(4,true)]},t0+h)
  const {job}=await phoneNext(db,pc,{},t0+h),twinId=job.id==='1'?'4':'1'
  await phoneReport(db,pc,{id:job.id,shop:'temu',cards:[card('A')]},t0+h+m,ai)
  await phoneNext(db,pc,{},t0+h+2*m);await phoneReport(db,pc,{id:job.id,shop:'shein',cards:[card('B')]},t0+h+3*m,ai)
  await again(db,ai,job.id,t0+h+4*m)
  assert.deepEqual(await phoneNext(db,pc,{},t0+h+phonePace.fill+6*m),{wait:300})
  const items=rows.get(log).items
  assert.deepEqual([items[job.id].state,items[job.id].deep,items[twinId].state,items[twinId].deep,items[twinId].copy],['none',true,'none',true,true])
  assert.equal(ai.asked.length,4,'le jumeau n’a rien coûté')
})

test('ventes des sept derniers jours : une vente de cinq jours est encore cherchée, une de huit jours ne l’est plus',async()=>{
  for(const [days,job] of [[1,true],[5,true],[6,true],[7,false],[8,false]]){
    const {db}=base()
    await sales(db,[1])
    const plan=await phoneNext(db,pc,{},t0+h+days*24*h)
    assert.equal(!!plan.job,job,days+' jour(s)');if(job)assert.equal(plan.job.id,'1')
  }
})

test('article vendu plusieurs fois dans la semaine : il est cherché avant ceux vendus une seule fois ; un article commencé garde sa place',async()=>{
  const {db,rows}=base(),ai=tools([no])
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/77-vendeuse'},t0)
  const one=(id,title)=>sold=>({...ad(1,sold),id:String(id),title,image:'https://images1.vinted.net/t/'+id+'/310x430/a.jpeg?s=1'})
  // Trois objets vendus une fois, et le miroir vendu trois fois (trois annonces au même titre), rangé au milieu.
  const all=[one(11,'Lampe champignon chromée'),one(12,titles[3]),one(13,'Vase strié terracotta'),one(14,titles[3]),one(15,'Plateau doré martelé'),one(16,titles[3])]
  await rivalReport(db,pc,{id:'77',login:'v',count:6,items:all.map(f=>f(false))},t0)
  await rivalReport(db,pc,{id:'77',login:'v',count:6,items:all.map(f=>f(true))},t0+h)
  const first=await phoneNext(db,pc,{},t0+h)
  assert.ok(['12','14','16'].includes(first.job.id),'le miroir vendu trois fois passe en premier')
  const queue=rows.get('rival-phone').queue.map(q=>q.title)
  assert.deepEqual([queue.length,queue[0],queue.filter(t=>t===titles[3]).length],[4,titles[3],1],'une seule recherche pour les trois ventes')
  assert.deepEqual(queue.slice(1),['Lampe champignon chromée','Vase strié terracotta','Plateau doré martelé'],'les autres gardent leur ordre')
  // Le miroir est commencé (Temu ne l'a pas) ; une lampe vendue quatre fois arrive : le miroir finit d'abord.
  await phoneReport(db,pc,{id:first.job.id,shop:'temu',cards:[card('Autre')]},t0+h+m,ai)
  const lamps=[21,22,23].map(id=>one(id,'Lampe champignon chromée'))
  await rivalReport(db,pc,{id:'77',login:'v',count:9,items:[...all.map(f=>f(true)),...lamps.map(f=>f(false))]},t0+h+2*m)
  await rivalReport(db,pc,{id:'77',login:'v',count:9,items:[...all.map(f=>f(true)),...lamps.map(f=>f(true))]},t0+h+3*m)
  const next=await phoneNext(db,pc,{},t0+h+phonePace.fill+4*m)
  assert.deepEqual([next.job.id,next.job.shop],[first.job.id,'shein'])
  assert.deepEqual(rows.get('rival-phone').queue.slice(0,2).map(q=>q.title),[titles[3],'Lampe champignon chromée'])
})

test('file très longue : les plus récentes d’abord, 300 à la fois, les suivantes entrent ensuite',async()=>{
  const {db,rows}=base()
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/77-vendeuse'},t0)
  const word=k=>'bcdfglmnprst'[k%12]+'aeiou'[k%5]+'bcdfglmnprst'[Math.floor(k/12)%12]+'aeiou'[Math.floor(k/60)%5]+'r'
  const many=sold=>Array.from({length:320},(_,k)=>({...ad(1,sold),id:String(1000+k),title:'Objet '+word(k)+' '+word(k+7),image:'https://images1.vinted.net/t/'+(1000+k)+'/310x430/a.jpeg?s=1'}))
  await rivalReport(db,pc,{id:'77',login:'v',count:320,items:many(false)},t0)
  await rivalReport(db,pc,{id:'77',login:'v',count:320,items:many(true)},t0+h)
  assert.ok((await phoneNext(db,pc,{},t0+h)).job)
  assert.equal(rows.get('rival-phone').queue.length,phonePace.queue)
  assert.equal((await seen(db,t0+h)).status.queue,300)
})

test('rattrapage compté par jour : au-delà, les ventes anciennes et les secondes passes attendent demain, pas celles du jour',async t=>{
  const usual=phonePace.extra;phonePace.extra=2;t.after(()=>{phonePace.extra=usual})
  // Une vente de cinq jours : deux recherches aujourd'hui (les deux applis), la seconde passe demain.
  const old=base(),ai=tools([no,no,no,no]),d=24*h,now=t0+h+5*d
  await sales(old.db,[1])
  for(const k of [0,1]){const {job}=await phoneNext(old.db,pc,{},now+k*m);await phoneReport(old.db,pc,{id:'1',shop:job.shop,cards:[card('A')]},now+k*m+1000,ai)}
  assert.deepEqual(await phoneNext(old.db,pc,{},now+3*m),{wait:300},'compte du jour atteint')
  assert.deepEqual((await phoneNext(old.db,pc,{},now+d)).job.cards,16,'le lendemain, la seconde passe reprend')
  // Une vente du jour passe toujours, même le compte atteint ; sa seconde passe, elle, attend.
  const fresh=base(),ai2=tools([no,no,no,no])
  await sales(fresh.db,[1])
  fresh.rows.set('rival-phone',{queue:[],today:{day,extra:2}})
  for(const k of [0,1]){const {job}=await phoneNext(fresh.db,pc,{},t0+h+k*m);assert.equal(job.cards,undefined);await phoneReport(fresh.db,pc,{id:'1',shop:job.shop,cards:[card('A')]},t0+h+k*m+1000,ai2)}
  assert.deepEqual(await phoneNext(fresh.db,pc,{},t0+h+3*m),{wait:300})
  assert.equal(fresh.rows.get(log)?.items?.['1'],undefined,'pas classé introuvable avant sa seconde passe')
  // Le lendemain matin, compte du jour déjà atteint : une vente de la veille n'est pas du rattrapage, elle passe.
  const eve=base();await sales(eve.db,[1])
  eve.rows.set('rival-phone',{queue:[],today:{day:'2026-12-29',extra:2}})
  assert.equal((await phoneNext(eve.db,pc,{},t0+d)).job.id,'1')
  assert.deepEqual((await seen(fresh.db,t0+h+3*m))['1'],{state:'waiting'})
})

test('seconde passe en attente : une vente plus récente jamais cherchée passe avant elle ; un article en cours finit d’abord',async()=>{
  const {db}=base(),ai=tools([no,no,no,no,no])
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/77-vendeuse'},t0)
  await rivalReport(db,pc,{id:'77',login:'v',count:3,items:[1,2,3].map(i=>ad(i,false))},t0)
  await rivalReport(db,pc,{id:'77',login:'v',count:3,items:[ad(1,true),ad(2,false),ad(3,false)]},t0+h)
  for(const k of [0,1]){const {job}=await phoneNext(db,pc,{},t0+h+k*m);await phoneReport(db,pc,{id:'1',shop:job.shop,cards:[card('A')]},t0+h+k*m+1000,ai)}
  // Une autre vente arrive ensuite : elle est cherchée avant la seconde passe du premier article, même sans attendre le
  // prochain remplissage de la file, et ses deux applis se suivent.
  await rivalReport(db,pc,{id:'77',login:'v',count:2,items:[ad(2,false),ad(3,true)]},t0+2*h)
  const first=(await phoneNext(db,pc,{},t0+2*h+phonePace.fill)).job
  assert.deepEqual(first,{id:'3',shop:'temu',image:ad(3).image})
  await phoneReport(db,pc,{id:'3',shop:'temu',cards:[card('B')]},t0+2*h+phonePace.fill+m,ai)
  assert.deepEqual((await phoneNext(db,pc,{},t0+2*h+phonePace.fill+2*m)).job,{id:'3',shop:'shein',image:ad(3).image})
  await phoneReport(db,pc,{id:'3',shop:'shein',cards:[card('B')]},t0+2*h+phonePace.fill+3*m,ai)
  // Plus rien de neuf : les secondes passes, la vente la plus récente d'abord, chacune finie avant la suivante.
  const order=[]
  for(let k=0;k<4;k++){const {job}=await phoneNext(db,pc,{},t0+3*h+k*m);order.push(job.id+job.shop+job.cards);if(k<3)await phoneReport(db,pc,{id:job.id,shop:job.shop,cards:k===0?[card('C')]:[]},t0+3*h+k*m+1000,ai)}
  assert.deepEqual(order,['3temu16','3shein16','1temu16','1shein16'])
})

test('même article déjà cherché une fois sans succès sous un autre numéro : la nouvelle vente va droit à la seconde passe',async()=>{
  const {db,rows}=base(),ai=tools([no,no])
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/77-vendeuse'},t0)
  const twin=(id,sold)=>({...ad(1,sold),id:String(id),image:'https://images1.vinted.net/t/'+id+'/310x430/a.jpeg?s=1'})
  await rivalReport(db,pc,{id:'77',login:'v',count:2,items:[twin(1,false),twin(4,false)]},t0)
  await rivalReport(db,pc,{id:'77',login:'v',count:2,items:[twin(1,true),twin(4,false)]},t0+h)
  await phoneNext(db,pc,{},t0+h)
  // Le premier avait été classé introuvable avant la seconde passe (ancienne version) ; son jumeau se vend ensuite.
  rows.set('rival-phone',{queue:[]});rows.set(log,{items:{1:{state:'none',phone:true,key:keyOf(titles[1])}}})
  await rivalReport(db,pc,{id:'77',login:'v',count:1,items:[twin(4,true)]},t0+2*h)
  const {job}=await phoneNext(db,pc,{},t0+2*h)
  assert.equal(job.cards,16,'pas de première passe refaite')
  await phoneReport(db,pc,{id:job.id,shop:job.shop,cards:[card('A')]},t0+2*h+m,ai)
  const next=(await phoneNext(db,pc,{},t0+2*h+2*m)).job;assert.deepEqual([next.id,next.cards],[job.id,16])
  await phoneReport(db,pc,{id:job.id,shop:next.shop,cards:[card('B')]},t0+2*h+3*m,ai)
  assert.deepEqual(await phoneNext(db,pc,{},t0+2*h+phonePace.fill+4*m),{wait:300})
  const items=rows.get(log).items;assert.deepEqual([items['1'].deep,items['4'].deep,ai.asked.length],[true,true,2])
})

const sales2=db=>rivalReport(db,pc,{id:'77',login:'v',count:3,items:[1,2,3].map(i=>ad(i,true))},t0+2*h+30*m)
// 31/12/2026, « go compare » : Haiku et Muse répondent en double de l'IA gratuite (photo-trial.js).
test('essai en double : il reçoit la photo vendue, les vignettes et la réponse gratuite ; il ne change rien, même en panne, et se tait quand l’IA gratuite ne répond pas',async()=>{
  const {db,rows}=base(),ai=tools([yes,Object.assign(Error('quota'),{status:429}),yes,null]),seenBy=[]
  await sales(db,[1,3])
  const job=(await phoneNext(db,pc,{},t0+h)).job
  const plain=await phoneReport(db,pc,{id:job.id,shop:job.shop,cards:[card('A'),card('B')]},t0+h,{...ai,trial:async(...a)=>{seenBy.push(a)}})
  assert.deepEqual(plain,{saved:true,open:'B'})
  const [base1,q,now]=seenBy[0]
  assert.equal(base1,db);assert.equal(now,t0+h)
  assert.deepEqual([q.id,q.shop,q.deep,q.title,q.free,q.candidates],[job.id,'temu',false,titles[job.id],yes,[{n:1,title:'A',image:png},{n:2,title:'B',image:png}]])
  assert.match(q.sold,/^data:image\/jpeg;base64,/)
  await phoneReport(db,pc,{id:job.id,shop:'temu',link:links.temu},t0+h+1000,ai)
  // L'IA gratuite au quota : pas d'essai. Puis un essai qui casse : le résultat est le même.
  const next=(await phoneNext(db,pc,{},t0+h+m)).job
  await phoneReport(db,pc,{id:next.id,shop:next.shop,cards:[card('A'),card('B')]},t0+h+m,{...ai,trial:async(...a)=>{seenBy.push(a)}})
  assert.equal(seenBy.length,1,'pas d’essai sans réponse gratuite')
  const again=(await phoneNext(db,pc,{},t0+2*h+2*m)).job
  assert.deepEqual(await phoneReport(db,pc,{id:again.id,shop:again.shop,cards:[card('A'),card('B')]},t0+2*h+2*m,{...ai,trial:()=>{throw Error('essai en panne')}}),{saved:true,open:'B'})
  await phoneReport(db,pc,{id:again.id,shop:'temu',link:links.temu},t0+2*h+3*m,ai)
  // L'IA gratuite sans clé (réponse vide) : pas d'essai non plus.
  await sales2(db)
  const last=(await phoneNext(db,pc,{},t0+3*h)).job
  await phoneReport(db,pc,{id:last.id,shop:last.shop,cards:[card('A'),card('B')]},t0+3*h,{...ai,trial:async(...a)=>{seenBy.push(a)}})
  assert.equal(seenBy.length,1,'pas d’essai quand l’IA gratuite n’a rien répondu')
  assert.equal(rows.has('rival-photo-trial'),false,'sans clé, l’essai par défaut n’écrit rien')
})

// 31/12/2026, « Ok branche l'ia de meta » : Muse compare les photos quand l'IA gratuite est au quota ou en panne.
const museTools=(answers,rows)=>{const asked=[];return {asked,second:(db,q,now)=>museSecond(db,q,now,{key:'k',ask:async x=>{asked.push(x);const a=answers.shift();if(a instanceof Error)throw a;return a}})}}
test('IA gratuite au quota : Muse compare à sa place, tout de suite ; l’IA gratuite se repose une heure puis reprend',async()=>{
  const {db,rows}=base(),ai=tools([Object.assign(Error('quota'),{status:429}),yes]),muse=museTools([{match:2,sure:true,usd:.0002},{match:1,sure:false,usd:.0002},{match:0,sure:false,usd:.0002}]),seenBy=[]
  const all={...ai,second:muse.second,trial:async(...a)=>{seenBy.push(a)}}
  await sales(db,[1,3])
  const job=(await phoneNext(db,pc,{},t0+h)).job
  assert.deepEqual(await phoneReport(db,pc,{id:job.id,shop:job.shop,cards:[card('A'),card('B')]},t0+h,all),{saved:true,open:'B'})
  assert.equal(ai.asked.length,1)
  const q=muse.asked[0]
  assert.deepEqual([q.title,q.shop,q.rule,q.candidates],[titles[job.id],'Temu','soft',[{n:1,title:'A',image:png},{n:2,title:'B',image:png}]]);assert.match(q.sold,/^data:image\/jpeg;base64,/)
  assert.equal(seenBy.length,0,'pas d’essai en double quand c’est Muse qui a répondu')
  await phoneReport(db,pc,{id:job.id,shop:'temu',link:links.temu},t0+h+1000,all)
  const saved=rows.get(log).items[job.id]
  assert.deepEqual([saved.state,saved.sure,saved.title,saved.ai],['found',true,'B','muse'])
  const view=await seen(db,t0+h+m)
  assert.equal(view.status.ai_late,false,'plus d’attente du quota : la recherche continue')
  assert.deepEqual(view.status.paid,{usd:.0002,n:1,cap:musePace.cap})
  assert.match(temuLine(view.status,()=>''),/L’IA de Meta a comparé 1 photo ce mois-ci \(0,00 \$\)\./)
  // 02/01/2027 : Muse regarde aussi les photos des comptes quand Gemini est au quota. Sans regard, la phrase n'y est pas.
  assert.doesNotMatch(temuLine(view.status,()=>''),/à la place de Gemini/)
  const looked=more=>temuLine({...view.status,paid:{...view.status.paid,looks:3,looks_usd:.25,looks_cap:2,...more}},()=>'')
  assert.match(looked(),/ce mois-ci \(0,00 \$\)\. Elle a aussi regardé les photos de 3 comptes à la place de Gemini \(0,25 \$ sur 2,00 \$\)\.$/)
  assert.match(looked({looks:1,looks_usd:2,looks_full:true}),/les photos de 1 compte à la place de Gemini \(2,00 \$ sur 2,00 \$, plafond atteint\)\.$/)
  // Dans l'heure : l'IA gratuite n'est pas redemandée, Muse répond directement.
  const next=(await phoneNext(db,pc,{},t0+h+2*m)).job
  assert.ok(next,'pas de pause : un autre article est donné');assert.notEqual(next.id,job.id)
  assert.equal((await phoneReport(db,pc,{id:next.id,shop:next.shop,cards:[card('A'),card('B')]},t0+h+2*m,all)).open,'A')
  assert.deepEqual([ai.asked.length,muse.asked.length],[1,2])
  // Une heure après : l'IA gratuite est redemandée (réponse « yes »), et l'essai en double reprend.
  await phoneReport(db,pc,{id:next.id,shop:next.shop,link:links[next.shop]},t0+h+3*m,all)
  const later=(await phoneNext(db,pc,{},t0+2*h+5*m)).job
  assert.equal((await phoneReport(db,pc,{id:later.id,shop:later.shop,cards:[card('A'),card('B')]},t0+2*h+5*m,all)).open,'B')
  assert.deepEqual([ai.asked.length,muse.asked.length,seenBy.length],[2,3,1],'le produit « sûr » de l’IA gratuite est revérifié par Muse')
  await phoneReport(db,pc,{id:later.id,shop:later.shop,link:links[later.shop]},t0+2*h+6*m,all)
  assert.deepEqual([rows.get(log).items[later.id].state,rows.get(log).items[later.id].ai],['found',undefined],'réponse de l’IA gratuite : pas de marque Muse')
})

test('IA gratuite au quota et Muse en panne, absente ou au plafond : comme avant, une heure d’attente et l’article garde sa place',async()=>{
  for(const second of [museTools([Object.assign(Error('muse_refus'),{status:402})]).second,async()=>null,undefined]){
    const {db,rows}=base(),ai=tools([Object.assign(Error('quota'),{status:429}),yes])
    const all={...ai,...(second&&{second})}
    await sales(db,[1])
    await phoneNext(db,pc,{},t0+h);assert.deepEqual(await phoneReport(db,pc,{id:'1',shop:'temu',cards:[card('A'),card('B')]},t0+h,all),{saved:true})
    assert.deepEqual(await phoneNext(db,pc,{},t0+h+m),{wait:600});assert.equal((await seen(db,t0+h+m)).status.ai_late,true)
    assert.equal((await seen(db,t0+h+m)).status.paid,undefined)
    assert.equal((await phoneNext(db,pc,{},t0+2*h+m)).job.shop,'temu')
    assert.equal((await phoneReport(db,pc,{id:'1',shop:'temu',cards:[card('A'),card('B')]},t0+2*h+m,all)).open,'B')
    assert.equal(rows.get(log)?.items?.['1']?.ai,undefined)
  }
})

test('IA gratuite en panne (pas le quota) : Muse répond aussi ; l’IA gratuite est redemandée dix minutes après',async()=>{
  const {db}=base(),ai=tools([Error('panne'),yes]),muse=museTools([{match:1,sure:true,usd:.0002}]),all={...ai,second:muse.second}
  await sales(db,[1,3])
  const job=(await phoneNext(db,pc,{},t0+h)).job
  assert.equal((await phoneReport(db,pc,{id:job.id,shop:job.shop,cards:[card('A'),card('B')]},t0+h,all)).open,'A')
  await phoneReport(db,pc,{id:job.id,shop:'temu',link:links.temu},t0+h+1000,all)
  const next=(await phoneNext(db,pc,{},t0+h+phonePace.aiShort)).job
  assert.equal((await phoneReport(db,pc,{id:next.id,shop:next.shop,cards:[card('A'),card('B')]},t0+h+phonePace.aiShort,all)).open,'B')
  assert.deepEqual([ai.asked.length,muse.asked.length],[2,2],'Muse a remplacé l’IA gratuite, puis revérifié sa réponse')
})

// 01/01/2027, « qu'il améliore sa recherche » : ce qui faisait perdre un produit ou en donnait un mauvais.
// Plusieurs ventes d'un coup : [numéro, titre, champs en plus].
async function many(db,list,now=t0){
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/77-vendeuse'},now).catch(()=>{})
  const items=sold=>list.map(([id,title,more])=>({...ad(1,sold),id:String(id),title,image:'https://images1.vinted.net/t/'+id+'/310x430/a.jpeg?s=1',...more}))
  await rivalReport(db,pc,{id:'77',login:'v',count:list.length,items:items(false)},now)
  await rivalReport(db,pc,{id:'77',login:'v',count:list.length,items:items(true)},now+h)
}
// Une recherche entière : produits lus, puis le lien s'il est demandé (link : false, le lien ne se copie pas).
async function search(db,ai,now,cards,link=true){
  const {job}=await phoneNext(db,pc,{},now)
  if(!job)return null
  const r=await phoneReport(db,pc,{id:job.id,shop:job.shop,cards:cards||[card('A'),card('Le bon produit')]},now+1000,ai)
  if(r.open)await phoneReport(db,pc,{id:job.id,shop:job.shop,...(link?{link:links[job.shop]}:{problem:'page_unavailable',step:'bulle'})},now+2000,ai)
  return {...job,open:r.open}
}

test('lien pas copié : le produit est gardé, puis son lien repris six heures après, sans redemander à l’IA ; deux reprises au plus',async()=>{
  const {db,rows}=base(),ai=tools([yes])
  await sales(db,[1])
  await search(db,ai,t0+h,null,false)
  assert.deepEqual((await search(db,ai,t0+h+m,null,false)).open,'Le bon produit')
  assert.equal(ai.asked.length,1,'le second essai reconnaît le produit à son titre')
  const first=(await seen(db,t0+h+2*m))['1']
  assert.deepEqual([first.state,first.sure,first.nolink,rows.get(log).items['1'].step],['found',true,true,'bulle'])
  assert.match(temuNote({price:30,temu:first}).title,/lien direct pas encore copié/);assert.equal(whyNoLink({temu:first}),'Produit trouvé, lien direct pas encore copié')
  assert.deepEqual(await phoneNext(db,pc,{},t0+2*h),{wait:300},'pas avant six heures')
  // Une autre vente attend : le lien manquant d'un produit sûr passe devant.
  await rivalReport(db,pc,{id:'77',login:'v',count:2,items:[ad(2,false),ad(3,true)]},t0+6*h)
  const next=await search(db,ai,t0+7*h+5*m)
  assert.deepEqual([next.id,next.shop,next.open],['1','temu','Le bon produit'])
  const end=(await seen(db,t0+7*h+6*m))['1']
  assert.deepEqual([end.url,end.image,end.sure,end.nolink],[links.temu,official.temu,true,undefined]);assert.equal(ai.asked.length,1)
  assert.equal((await seen(db,t0+7*h+6*m)).status.found,1,'compté une seule fois')
  // Un lien qui ne se copie jamais : deux reprises, puis l'article garde son produit et n'est plus cherché.
  const stuck=base(),ai2=tools([yes]);await sales(stuck.db,[1]);let n=0
  for(let k=0;k<40;k++)if(await search(stuck.db,ai2,t0+h+k*2*h,null,false))n++
  assert.deepEqual([n,ai2.asked.length,(await listRivals(stuck.db,'week',t0+90*h)).accounts[0].sold[0].temu.state],[4,1,'found'])
})

test('article trouvé sans lien par une ancienne version : il est repris aussi, et son jumeau reçoit le lien',async()=>{
  const {db,rows}=base(),ai=tools([])
  await many(db,[[1,titles[1]],[4,titles[1]]])
  const old={state:'found',phone:true,sure:true,shop:'temu',title:'Le bon produit',price:9,url:'https://www.temu.com/fr/search_result.html?search_key=x',image:'',at:'2026-12-28T09:10:00.000Z',key:keyOf(titles[1])}
  rows.set(log,{items:{1:old,4:{...old,copy:true}}})
  assert.ok((await search(db,ai,t0+2*h)).open);await phoneNext(db,pc,{},t0+2*h+phonePace.fill+m)
  const v=await seen(db,t0+3*h);assert.deepEqual([v['1'].url,v['4'].url,ai.asked.length],[links.temu,links.temu,0])
})

test('titres courts, autre couleur, autre nombre de pièces : chaque article est cherché pour lui-même, jamais recopié du voisin',async()=>{
  assert.equal(copyKey('Lampe de table'),'');assert.equal(copyKey('Robe longue satin noire',true),'')
  assert.notEqual(copyKey('Lot de 2 étagères murales bois'),copyKey('Lot de 5 étagères murales bois'));assert.notEqual(copyKey('Tapis rond tressé noir'),copyKey('Tapis rond tressé blanc'))
  assert.equal(copyKey('Tapis de couloir, tigres verts'),copyKey('tapis couloir TIGRE vert'))
  const {db}=base(),ai=tools([]),list=[[11,'Lampe de table'],[12,'Lampe de table'],[13,'Tapis rond tressé noir'],[14,'Tapis rond tressé blanc'],[15,'Lot de 2 étagères murales bois'],[16,'Lot de 5 étagères murales bois']]
  await many(db,list);ai.pick=async()=>yes
  const done=[];for(let k=0;k<8;k++){const r=await search(db,ai,t0+h+k*m,[card('A'),card('Produit '+k)]);if(r)done.push(r.id)}
  assert.deepEqual(done.sort(),['11','12','13','14','15','16'])
})

test('résultat recopié à tort par une ancienne version : montré « pas sûr », puis cherché pour lui-même',async()=>{
  const {db,rows}=base(),ai=tools([yes])
  await many(db,[[11,'Lampe de table'],[12,'Lampe de table']])
  const e={state:'found',phone:true,sure:true,shop:'temu',title:'Lampe du voisin',price:9,url:links.temu,image:official.temu,at:'2026-12-28T09:10:00.000Z',key:'lampe table'}
  rows.set(log,{items:{11:e,12:{...e,copy:true}}})
  const {job}=await phoneNext(db,pc,{},t0+2*h)
  assert.equal(job.id,'12');const v=await seen(db,t0+2*h);assert.deepEqual([v['11'].sure,v['12'].sure],[true,false])
  await search(db,ai,t0+2*h+m);assert.equal((await seen(db,t0+2*h+2*m))['12'].title,'Le bon produit')
})

test('nombre de pièces différent dans les deux titres : jamais « sûr »',async()=>{
  assert.deepEqual(['Lot de 5 étagères','Étagère 2 pièces','Cadre photo 30x40 cm','Set de 4 mugs, 4 pcs','Organiseur 1/2/3 pièces'].map(piecesOf),[[5],[2],[],[4],[1,2,3]])
  for(const [title,product,sure] of [['Lot de 5 étagères murales noires','Étagères murales 2 pièces',false],['Lot de 2 étagères murales noires','Étagères murales 1/2/3 pièces',true],['Étagères murales noires design','Étagères murales 2 pièces',true]]){
    const {db,rows}=base(),ai=tools([]);ai.pick=async()=>({match:1,sure:true,words:''})
    await many(db,[[11,title,bag]]);for(let k=0;k<4;k++)await search(db,ai,t0+h+k*m,[card(product)])
    assert.equal(rows.get(log).items['11'].sure,sure,title)
  }
})

test('panne de l’appli, de la photo ou de l’IA : jamais « pas trouvé » ; la raison est dite et l’article repris plus tard',async()=>{
  for(const [why,words] of [['unread',/appli n’a pas répondu/],['photo',/photo de l’annonce/],['ai',/pas encore comparées/]]){
    const {db,rows}=base(),ai=tools([]),bad=phonePace.fill
    await sales(db,[1])
    ai.pick=async()=>{throw Object.assign(Error('panne'),{status:500})}
    let now=t0+h
    for(let k=0;k<40&&!rows.get(log)?.items?.['1'];k++,now+=bad+m){
      const {job}=await phoneNext(db,pc,{},now);if(!job)continue
      await phoneReport(db,pc,{id:job.id,shop:job.shop,...(why==='unread'?{problem:'page_unavailable'}:why==='photo'?{problem:'no_photo'}:{cards:[card('A')]})},now,ai)
    }
    const e=rows.get(log).items['1'],shown=(await seen(db,now))['1'];assert.deepEqual([e.state,e.why],['none',why])
    assert.match(temuNote({temu:{state:'none',why}}).text,words)
    // Six heures après, tout remarche : le produit est trouvé.
    const ok=tools([]);ok.pick=async()=>yes;let found=null
    for(let k=0;k<3&&!found?.open;k++)found=await search(db,ok,now+7*h+k*m)
    const sold=(await listRivals(db,'week',now+8*h)).accounts[0].sold.find(i=>i.id==='1')
    assert.deepEqual([shown.state==='none'||shown.state==='waiting',sold.temu.state,sold.temu.sure],[true,'found',true],why)
  }
  assert.equal(whyNoLink({temu:{state:'none'}}),'Pas trouvé sur Temu ni SHEIN');assert.equal(whyNoLink({}),'Pas encore cherché');assert.equal(whyNoLink({temu:{state:'found'}}),'')
  assert.equal(matchOf({temu:{state:'none',why:'ai'}}),'none')
})

test('ordre : les plus vendus d’abord même écrits autrement par chaque vendeur, puis les plus aimés ; un article très vendu n’attend pas le rattrapage',async()=>{
  const {db,rows}=base()
  await many(db,[[11,'Vase strié terracotta',{likes:1}],[12,'Miroir soleil doré mural rotin',{likes:3}],[13,'Plateau martelé rond',{likes:40}],[14,'Grand miroir mural soleil en rotin',{likes:0}],[15,'Miroir en rotin forme soleil mural bohème',{likes:0}]])
  await phoneNext(db,pc,{},t0+h)
  assert.deepEqual(rows.get('rival-phone').queue.map(q=>q.id),['12','14','15','13','11'])
  // Quatre jours plus tard, compte de rattrapage atteint : seul l'article vendu trois fois est encore cherché.
  const late=base(),now=t0+h+4*24*h
  await many(late.db,[[11,'Vase strié terracotta'],[12,'Miroir soleil doré mural rotin'],[14,'Grand miroir mural soleil en rotin'],[15,'Miroir en rotin forme soleil mural bohème']])
  late.rows.set('rival-phone',{queue:[],today:{day:'2027-01-01',extra:phonePace.extra}})
  assert.ok(['12','14','15'].includes((await phoneNext(late.db,pc,{},now)).job.id))
})

test('une seule photo dans l’annonce : la seconde passe la reprend en grand, pas la petite déjà essayée',async()=>{
  const {db,rows}=base(),ai=tools([no,no]),big='https://images1.vinted.net/t/1/f800/a.jpeg?s=9'
  await sales(db,[1]);for(const [k,v] of rows)if(Array.isArray(v?.sold))rows.set(k,{...v,sold:v.sold.map(i=>({...i,photos:[big]}))})
  await search(db,ai,t0+h,[card('A')]);await search(db,ai,t0+h+m,[card('B')])
  assert.equal((await phoneNext(db,pc,{},t0+h+2*m)).job.image,big)
})

// ——— Le bon produit, au meilleur prix. ———
// Les produits lus par le téléphone, la réponse de l'IA, et ce que le site demande d'ouvrir puis garde.
// Le sac vendu des essais est sans marque et a 40 favoris : depuis le 01/01/2027, un sac à moins de 30 favoris n'est plus cherché (rival-wanted.js).
const bag={likes:40}
async function choice(cards,verdict,title='Sac bandouliere noir multipoches tendance'){
  const {db,rows}=base(),ai=tools([verdict]);await many(db,[[11,title,bag]])
  const {open}=await search(db,ai,t0+h,cards);return {open,item:rows.get(log).items['11'],asked:ai.asked.length}
}
test('même produit vendu par plusieurs boutiques : le moins cher est pris, avec son lien et son prix, sans question de plus à l’IA',async()=>{
  const {open,item,asked}=await choice([card('Sac noir A',18.9),card('Sac noir B',12.4),card('Sac noir C',14),card('Sac ressemblant',6)],{match:1,sure:true,same:[1,2,3]})
  assert.deepEqual([open,item.title,item.price,item.sure,item.url,asked],['Sac noir B','Sac noir B',12.4,true,links.temu,1])
  // À prix égal, ou sans prix lu, celui que l'IA trouve le plus proche reste.
  assert.equal((await choice([card('Sac noir A',12.4),card('Sac noir B',12.4),card('Sac noir C',null)],{match:1,sure:true,same:[2,3]})).open,'Sac noir A')
})
test('moins cher mais pas comparable : autre nombre de pièces, autres mesures, prix de départ ou prix deux fois plus bas',async()=>{
  const main=card('Étagères murales noires 2 pièces 40x15 cm',20)
  for(const other of [card('Étagère murale noire 1 pièce 40x15 cm',12),card('Étagère murale noire',12),card('Étagères murales noires 2 pièces 20x10 cm',12),card('Étagères murales noires 2 pièces',12,{from:true}),card('Étagères murales noires 2 pièces',9)])
    assert.equal((await choice([main,other],{match:1,sure:true,same:[1,2]},'Lot de 2 étagères murales noires')).open,main.title,other.title+' '+other.price)
  assert.equal((await choice([main,card('Étagères murales noires, 2 pcs, 40 x 15 cm',12)],{match:1,sure:true,same:[1,2]},'Lot de 2 étagères murales noires')).item.price,12)
})
test('produit pas sûr : jamais échangé contre un moins cher, et jamais montré comme sûr',async()=>{
  const {db,rows}=base(),ai=tools([]);ai.pick=async()=>({match:1,sure:false,same:[1,2]})
  await many(db,[[11,'Sac bandouliere noir multipoches tendance',bag]]);for(let k=0;k<4;k++)await search(db,ai,t0+h+k*m,[card('Sac A',20),card('Sac B',12)])
  const item=rows.get(log).items['11'];assert.deepEqual([item.title,item.price,item.sure],['Sac A',20,false])
})
test('réponse de l’IA abîmée (numéros inconnus, pas une liste) : le produit reconnu est gardé',async()=>{
  for(const same of [[9,-1,'2',null],'2',undefined])assert.equal((await choice([card('Sac A',20),card('Sac B',12)],{match:1,sure:true,same})).open,'Sac A')
})
test('deux boutiques, le même titre : le prix dit au robot laquelle ouvrir',async()=>{
  const {db,rows}=base(),ai=tools([{match:1,sure:true,same:[1,2]}]);await sales(db,[1]);await phoneNext(db,pc,{},t0+h)
  assert.deepEqual(await phoneReport(db,pc,{id:'1',shop:'temu',cards:[card('Tapis tigre',15),card('Tapis tigre',11)]},t0+h+m,ai),{saved:true,open:'Tapis tigre',price:11})
  await phoneReport(db,pc,{id:'1',shop:'temu',link:links.temu},t0+h+2*m,ai);assert.equal(rows.get(log).items['1'].price,11)
})
// 01/01/2027 : 34 des 41 articles sans lien avaient un titre de 199 lettres. Coupé à 200, il finissait par un espace.
test('titre coupé à 200 lettres sur un espace : il est rendu au robot tel qu’il l’a lu, à la reprise du lien aussi',async()=>{
  const long='Étagère murale flottante en bois '.repeat(7).slice(0,199).trim().padEnd(199,'s')+' ',{db}=base(),ai=tools([{match:1,sure:true,same:[1]}])
  assert.deepEqual([long.length,long.trim().length],[200,199]);await sales(db,[1])
  for(const k of [0,1]){
    const {job}=await phoneNext(db,pc,{},t0+h+k*m)
    assert.equal((await phoneReport(db,pc,{id:job.id,shop:job.shop,cards:[card(long)]},t0+h+k*m+1000,ai)).open,long)
    await phoneReport(db,pc,{id:job.id,shop:job.shop,problem:'page_unavailable',step:'produit'},t0+h+k*m+2000,ai)
  }
})
test('lien du moins cher pas copié : un autre exemplaire au même prix est essayé, sinon le même',async()=>{
  for(const [price,next] of [[12,'Sac B'],[13,'Sac A']]){
    const {db,rows}=base(),ai=tools([{match:1,sure:true,same:[1,2]}]),cards=[card('Sac A',12),card('Sac B',price)];await sales(db,[1])
    assert.equal((await search(db,ai,t0+h,cards,false)).open,'Sac A');assert.equal((await search(db,ai,t0+h+m,cards)).open,next)
    assert.deepEqual([rows.get(log).items['1'].title,rows.get(log).items['1'].url,ai.asked.length],[next,links.temu,1])
  }
})

test('de la réponse de l’IA au lien : le moins cher des mêmes produits est gardé ; un sac d’une autre forme n’est plus « sûr »',async()=>{
  const answer=reply=>async q=>pickTemuMatch({...q,key:'k',wait:async()=>{},fetcher:async()=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(reply)}}]}),{headers:{'content-type':'application/json'}})})
  for(const [reply,title,price,sure] of [[{match:1,diff:'couleur',sure:true,same:[1,2],words:''},'Sac B',12,true],[{match:1,diff:'forme',sure:true,same:[1,2],words:''},'Sac A',20,false],[{match:1,sure:true,words:''},'Sac A',20,true]]){
    const {db,rows}=base(),ai={...tools([]),pick:answer(reply)};await many(db,[[11,'Sac bandouliere noir multipoches tendance',bag]])
    for(let k=0;k<4;k++)await search(db,ai,t0+h+k*m,[card('Sac A',20),card('Sac B',12)])
    const item=rows.get(log).items['11'];assert.deepEqual([item.title,item.price,item.sure],[title,price,sure])
  }
})

// ——— 01/01/2027, « Oui, branche-la » : Muse revérifie chaque produit que l'IA gratuite dit « sûr ». ———
const paid=(match,sure)=>({match,sure,usd:.0001}),spent=rows=>rows.get('rival-photo-muse')
// Une vente, des réponses de Muse, et l'IA gratuite sûre du premier produit. Rend tout ce que le téléphone a cherché.
async function checked(answers,{cards=[card('Sac A',20)],verdict={match:1,sure:true},link=true,prepare,turns=6}={}){
  const {db,rows}=base(),ai=tools([]),muse=museTools(answers),all={...ai,pick:async()=>verdict,second:muse.second},jobs=[]
  prepare?.(rows);await many(db,[[11,'Sac bandouliere noir multipoches tendance',bag]])
  for(let k=0;k<turns;k++){const job=await search(db,all,t0+h+k*m,cards,link);if(job)jobs.push(job)}
  return {db,rows,jobs,asked:muse.asked,item:rows.get(log).items['11']}
}
test('Muse confirme un produit « sûr » : il le reste ; une seule comparaison, lui seul, comptée dans le total du mois',async()=>{
  const {db,rows,jobs,asked,item}=await checked([paid(1,true)])
  assert.deepEqual([item.sure,item.muse,item.title,item.url],[true,true,'Sac A',links.temu])
  assert.deepEqual([jobs.length,asked.length,asked[0].rule,asked[0].shop,asked[0].candidates],[1,1,'soft','Temu',[{n:1,title:'Sac A',image:png}]])
  assert.deepEqual([spent(rows).usd,spent(rows).n],[.0001,1]);assert.deepEqual((await seen(db,t0+h+9*m)).status.paid,{usd:.0001,n:1,cap:musePace.cap})
})
test('Muse refuse : le produit reste montré avec son lien, mais n’est plus « sûr » ; aucune recherche ni comparaison de plus',async()=>{
  for(const answer of [paid(0,false),paid(1,false)]){
    const {db,jobs,asked,item}=await checked([answer,paid(1,true)])
    assert.deepEqual([item.state,item.sure,item.muse,item.title,item.price,item.url],['found',false,false,'Sac A',20,links.temu])
    assert.deepEqual([jobs.length,asked.length],[1,1]);assert.equal((await seen(db,t0+h+9*m))['11'].sure,false)
  }
})
test('plafond du mois, panne ou réponse illisible : le produit reste « sûr » comme avant, sans nouvel essai',async()=>{
  const full=rows=>rows.set('rival-photo-muse',{month:'2026-12',usd:musePace.cap,n:9,rest_until:null})
  for(const [name,answers,prepare,calls] of [['plafond',[paid(0,false)],full,0],['panne',[Object.assign(Error('muse_refus'),{status:500}),paid(0,false)],undefined,1],['illisible',[{usd:.0001},paid(0,false)],undefined,1]]){
    // Le premier lien ne se copie pas : l'article revient, et Muse n'est pas redemandée.
    const {jobs,asked,item}=await checked(answers,{prepare,link:false})
    assert.deepEqual([item.state,item.sure,item.muse,asked.length,jobs.length],['found',true,undefined,calls,2],name)
  }
})
test('produit pas sûr pour l’IA gratuite, ou choisi par Muse elle-même : rien n’est revérifié',async()=>{
  assert.equal((await checked([paid(1,true)],{verdict:{match:1,sure:false}})).asked.length,0)
  const {db,rows}=base(),muse=museTools([paid(1,true),paid(0,false)]),all={...tools([]),pick:async()=>{throw Object.assign(Error('quota'),{status:429})},second:muse.second}
  await many(db,[[11,'Sac bandouliere noir multipoches tendance',bag]]);await search(db,all,t0+h,[card('Sac A',20)])
  assert.deepEqual([muse.asked.length,rows.get(log).items['11'].sure,rows.get(log).items['11'].ai],[1,true,'muse'])
})
test('moins cher refusé par Muse : le produit le plus proche est vérifié à son tour ; deux comparaisons au plus',async()=>{
  const cards=[card('Sac A',20),card('Sac B',12),card('Sac C',12)],verdict={match:1,sure:true,same:[1,2,3]}
  for(const [answers,title,sure] of [[[paid(0,false),paid(1,true)],'Sac A',true],[[paid(0,false),paid(0,false)],'Sac A',false],[[paid(1,true),paid(1,true)],'Sac B',true]]){
    const {asked,item,jobs}=await checked([...answers,paid(1,true)],{cards,verdict})
    assert.deepEqual([item.title,item.sure,asked.length,jobs.length],[title,sure,2,1])
  }
})
test('lien pas copié : l’autre exemplaire au même prix n’est essayé que si Muse ne l’a pas refusé',async()=>{
  for(const [answer,opens] of [[paid(1,true),['Sac A','Sac B']],[paid(0,false),['Sac A','Sac A']]]){
    const {jobs,asked}=await checked([paid(1,true),answer],{cards:[card('Sac A',12),card('Sac B',12)],verdict:{match:1,sure:true,same:[1,2]},link:false,turns:2})
    assert.deepEqual([jobs.map(j=>j.open),asked.length],[opens,2])
  }
})
test('lien repris plus tard : l’article refusé reste « pas sûr », et un article déjà trouvé n’est jamais revérifié',async()=>{
  for(const [first,sure] of [[paid(0,false),false],[paid(1,true),true]]){
    const {db,rows}=base(),muse=museTools([first]),all={...tools([]),pick:async()=>({match:1,sure:true}),second:muse.second}
    await many(db,[[11,'Sac bandouliere noir multipoches tendance',bag]])
    for(let k=0;k<2;k++)await search(db,all,t0+h+k*m,[card('Sac A',20)],false)
    // À la reprise, le titre a changé dans l'appli : l'IA gratuite choisit de nouveau.
    const again=await search(db,all,t0+8*h,[card('Sac A nouveau titre',20)]),item=rows.get(log).items['11']
    assert.deepEqual([again?.id,muse.asked.length,item.sure,item.url],['11',1,sure,links.temu])
  }
  const old=base(),ai=tools([yes]);await sales(old.db,[1]);for(let k=0;k<2;k++)await search(old.db,ai,t0+h+k*m,null,false)
  const muse=museTools([paid(0,false)]);await search(old.db,{...tools([]),pick:async()=>({match:1,sure:true}),second:muse.second},t0+8*h,[card('Autre titre')])
  assert.deepEqual([muse.asked.length,old.rows.get(log).items['1'].sure],[0,true])
})

test('combien de fois le même produit s’est vendu : compté sur trente jours, même si la page ne montre qu’aujourd’hui',async()=>{
  const {db,rows}=base(),found=(shop,goods)=>({state:'found',phone:true,sure:true,shop,goods,title:'Robe satin',price:9,image:official.shein,url:links.shein,at:new Date(t0).toISOString()})
  await sales(db,[2])
  rows.set(log,{items:{'2':found('shein','452652038')}})
  rows.set('rival-temu-log:2026-12-20',{items:{a:found('shein','452652038'),b:found('temu','452652038'),c:{...found('shein','452652038'),state:'none'}}})
  rows.set('rival-temu-log:2026-12-05',{items:{d:found('shein','452652038')}})
  rows.set('rival-temu-log:2026-11-20',{items:{e:found('shein','452652038')}})
  const r=(await seen(db,t0+h))['2']
  assert.deepEqual([r.goods,r.times],['452652038',3],'le même numéro chez Temu, un « pas trouvé » et une vente de plus de trente jours ne comptent pas')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {listRivals,phoneNext,phoneReport,rivalReport,saveRivals,temuNext,temuReport} from './rivals.js'
import {isClothing,phonePace,readShare,shopOrder} from './rival-phone.js'
import {temuPace} from './rival-temu.js'
import {temuLine,temuNote} from '../src/lib/rivalTemu.js'
import {dropSource,sheinPhoto} from '../src/lib/realArticles.js'

function base(){
  const rows=new Map()
  const fetch=async(url,init={})=>{
    const u=new URL(url),headers=new Headers(init.headers),answer=(data,status=200)=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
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

test('vêtement ou objet : la rubrique décide, sinon les mots du titre ; l’ordre des applis suit',()=>{
  const sale=(title,category)=>({title,category})
  for(const s of [sale('Truc',['Femmes','Vêtements','Robes']),sale('Tapis',['Enfants','Vêtements pour filles']),sale('Robe longue satin'),sale('Sweat à capuche ailes'),sale('T-shirt loup')])assert.deepEqual(shopOrder(s),['shein','temu'],s.title)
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
  assert.deepEqual(after['1'],{state:'found',shop:'temu',from:true,sure:true,title:'Tapis deux tigres',price:12.51,image:official.temu,url:links.temu})
  assert.deepEqual([after.status.found,after.status.none,after.status.queue],[1,0,0])
  assert.equal(rows.get(log).items['1'].goods,'601101023605980')
  assert.deepEqual(await phoneNext(db,pc,{},t0+h+3*m),{wait:300});assert.equal(rows.get(log).items['1'].web,undefined)
})

test('vêtement : SHEIN d’abord, puis Temu quand SHEIN ne l’a pas',async()=>{
  const {db}=base(),ai=tools([no,yes])
  await sales(db,[2])
  assert.equal((await phoneNext(db,pc,{},t0+h)).job.shop,'shein')
  assert.deepEqual(await phoneReport(db,pc,{id:'2',shop:'shein',cards:[card('Robe courte')]},t0+h+m,ai),{saved:true})
  assert.deepEqual((await seen(db,t0+h+m))['2'],{state:'waiting'})
  assert.equal((await phoneNext(db,pc,{},t0+h+2*m)).job.shop,'temu')
  assert.equal((await phoneReport(db,pc,{id:'2',shop:'temu',cards:[card('A'),card('Robe satin')]},t0+h+3*m,ai)).open,'Robe satin')
  await phoneReport(db,pc,{id:'2',shop:'temu',link:links.temu},t0+h+4*m,ai)
  assert.equal((await seen(db,t0+h+5*m))['2'].shop,'temu')
})

test('produit seulement probable : l’autre appli est essayée ; le sûr gagne, sinon le premier est gardé',async()=>{
  for(const [second,shop,sure] of [[yes,'shein',true],[no,'temu',false],[perhaps,'temu',false]]){
    const {db}=base(),ai=tools([perhaps,second])
    await sales(db,[1])
    await phoneNext(db,pc,{},t0+h);await phoneReport(db,pc,{id:'1',shop:'temu',cards:[card('Tapis proche')]},t0+h+m,ai);await phoneReport(db,pc,{id:'1',shop:'temu',link:links.temu},t0+h+m,ai)
    assert.deepEqual((await phoneNext(db,pc,{},t0+h+2*m)).job.shop,'shein')
    const more=await phoneReport(db,pc,{id:'1',shop:'shein',cards:[card('X'),card('Tapis exact')]},t0+h+3*m,ai)
    if(more.open)await phoneReport(db,pc,{id:'1',shop:'shein',link:links.shein},t0+h+4*m,ai)
    const r=(await seen(db,t0+h+5*m))['1']
    assert.deepEqual([r.shop,r.sure,r.image],[shop,sure,official[shop]])
  }
})

test('rien dans les deux applis : l’ancienne recherche par mots prend la suite, et seulement pour ceux-là',async t=>{
  temuPace.words=true;t.after(()=>{temuPace.words=false})
  const {db,rows}=base(),ai=tools([no,no,{match:1,sure:true,words:''}])
  await sales(db,[1,3])
  const job=(await phoneNext(db,pc,{},t0+h)).job
  assert.deepEqual(await temuNext(db,pc,{},t0+h,ai),{wait:600},'pendant la recherche par photo, les mots attendent')
  await phoneReport(db,pc,{id:job.id,shop:'temu',cards:[card('A')]},t0+h+m,ai)
  assert.deepEqual([(await phoneNext(db,pc,{},t0+h+2*m)).job.id,(await phoneNext(db,pc,{},t0+h+2*m)).job.shop],[job.id,'shein'],'l’article commencé est fini d’abord')
  await phoneReport(db,pc,{id:job.id,shop:'shein',cards:[card('B')]},t0+h+3*m,ai)
  assert.equal(rows.get(log).items[job.id].state,'none')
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
  const {db,rows}=base(),ai=tools([no,no])
  await sales(db,[1,3])
  // Ce que la recherche par mots avait en file, en cours et en pause ne compte plus.
  rows.set('rival-temu',{on:true,queue:[{id:'9',day,title:'Vieux titre',image:'https://images1.vinted.net/t/9/a.jpeg'}],current:{id:'9'},paused_until:new Date(t0+9*h).toISOString(),reason:'login'})
  const job=(await phoneNext(db,pc,{},t0+h)).job
  await phoneReport(db,pc,{id:job.id,shop:'temu',cards:[card('A')]},t0+h+m,ai)
  await phoneNext(db,pc,{},t0+h+2*m);await phoneReport(db,pc,{id:job.id,shop:'shein',cards:[card('B')]},t0+h+3*m,ai)
  for(const now of [t0+h+4*m,t0+h+temuPace.fill+5*m,t0+9*h])assert.deepEqual(await temuNext(db,pc,{},now,ai),{wait:600})
  const other=job.id==='1'?'3':'1',end=await seen(db,t0+h+4*m)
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

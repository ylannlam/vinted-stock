import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {listRivals,pace,phoneNext,phoneReport,rivalChecked,rivalNext,rivalReport,rivalScout,rivalStatus,saveRivals} from './rivals.js'
import {isClothing} from './rival-phone.js'
import {clothesRobotName,isClothesRobot} from '../src/lib/collector.js'

function base(slow=0){
  const rows=new Map()
  const fetch=async(url,init={})=>{
    const u=new URL(url),headers=new Headers(init.headers),answer=(data,status=200)=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
    if(/(catalog_collectors|scalency_records)$/.test(u.pathname))return answer([])
    if(slow)await new Promise(r=>setTimeout(r,Math.random()*slow))
    if((init.method||'GET')==='POST'){for(const r of [].concat(JSON.parse(init.body)))rows.set(r.id,r.value);return answer(null,201)}
    const filter=u.searchParams.get('id'),ids=filter.startsWith('eq.')?[filter.slice(3)]:filter.slice(4,-1).split(',').map(s=>s.replace(/^"|"$/g,''))
    const found=ids.filter(id=>rows.has(id)).map(id=>({id,value:structuredClone(rows.get(id))}))
    if((headers.get('accept')||'').includes('vnd.pgrst.object'))return found.length?answer(found[0]):answer({code:'PGRST116',details:'The result contains 0 rows',message:'no row'},406)
    return answer(found)
  }
  return {db:createClient('https://fixture.test','fixture',{global:{fetch}}),rows}
}
const pc={id:'pc',name:'Robot Windows SHEIN · Portable',enabled:true},vps={id:'vps',name:clothesRobotName+' · VPS',enabled:true}
const m=60000,h=60*m,t0=Date.parse('2026-12-28T08:00:00Z'),can={scout:true},link=id=>'https://www.vinted.fr/member/'+id
const lamp=(id,more={})=>({id:String(id),title:'Lampe champignon chromée rechargeable design rétro n°'+id,brand:'Lumio Home '+id,size:'Très bon état',price:34.99,image:'https://images1.vinted.net/t/'+id+'.jpeg?s=1',likes:12,sold:false,...more})
const dress=(id,more={})=>({...lamp(id),title:'Robe longue satinée dos nu fendue élégante n°'+id,brand:'Maison Rosa '+id,size:'M / 38 / 10',...more})
const reviews=['il y a 2 jours','il y a 1 semaine','il y a 3 semaines','il y a 5 jours','il y a 6 jours'].flatMap(l=>[l,l])
const many=(make,from)=>Array.from({length:12},(_,k)=>make(from+k)),yes=async()=>({answer:'follow'})
const read=(db,robot,id,items,now)=>rivalReport(db,robot,{id,login:'v'+id,count:items.length,items},now)
// Deux comptes suivis et déjà lus : 77 vend des objets, 78 des robes.
async function two(slow){
  const b=base(slow)
  await saveRivals(b.db,{action:'rival-add',links:link(77)+'\n'+link(78)},t0)
  await saveRivals(b.db,{scout:false},t0)
  for(let k=0;k<2;k++){const {closet}=await rivalNext(b.db,pc,{},t0+k*m);await read(b.db,pc,closet.id,many(closet.id==='77'?lamp:dress,closet.id*100),t0+k*m)}
  return b
}

test('le nom du robot dit son travail ; la taille aide à reconnaître un vêtement sans rubrique',()=>{
  assert.deepEqual([vps,{name:clothesRobotName},pc,{name:'Robot vêtementsX'},{},null].map(isClothesRobot),[true,true,false,false,false,false])
  for(const size of ['M / 38 / 10','XS','3XL / 46','XXL','8 ans / 128 cm'])assert.equal(isClothing({title:'Ensemble satin',size}),true,size)
  for(const size of ['38','Taille unique','','Mini'])assert.equal(isClothing({title:'Ensemble satin',size}),false,size)
  assert.equal(isClothing({title:'Housse de coussin',size:'M'}),false);assert.equal(isClothing({title:'Robe',size:'M',category:['Maison']}),false)
})

test('chacun lit ses comptes ; le robot des vêtements arrêté une heure, l’autre reprend tout',async()=>{
  const {db,rows}=await two(),later=t0+3*h
  assert.deepEqual(rows.get('rival-state').due['78'].slice(2),[1]);assert.equal(rows.get('rival-state').due['77'].length,2)
  assert.equal((await rivalNext(db,vps,{},later)).closet.id,'78')
  assert.deepEqual(Object.keys(await rivalNext(db,vps,{},later+m)),['wait'])
  assert.equal((await rivalNext(db,pc,{},later)).closet.id,'77')
  assert.deepEqual(Object.keys(await rivalNext(db,pc,{},later+m)),['wait'])
  // Le VPS s'arrête : une heure plus tard, le portable relit les robes aussi.
  const after=later+4*h,ids=[]
  for(let k=0;k<2;k++)ids.push((await rivalNext(db,pc,{},after+k*m)).closet.id)
  assert.deepEqual(ids.sort(),['77','78'])
})

test('contrôle de démarrage : le site dit à chaque robot ce qu’il a pour lui, sans lui donner de compte ni rien marquer',async()=>{
  const {db,rows}=await two(),later=t0+3*h,photo=()=>JSON.stringify([...rows].sort())
  const before=photo()
  assert.deepEqual(await rivalStatus(db,vps,{},later),{enabled:true,on:true,accounts:1,due:1})
  // Le robot des vêtements n'a rien demandé depuis une heure : l'autre a les deux comptes à lire.
  assert.deepEqual(await rivalStatus(db,pc,{},later),{enabled:true,on:true,accounts:2,due:2})
  assert.equal(photo(),before,'rien n’est écrit : aucun compte marqué, le robot des vêtements n’est pas compté comme présent')
  // Dès qu'il travaille, chacun ses comptes ; un compte lu n'est plus « à lire maintenant ».
  assert.equal((await rivalNext(db,vps,{},later)).closet.id,'78')
  assert.deepEqual(await rivalStatus(db,pc,{},later+m),{enabled:true,on:true,accounts:1,due:1})
  assert.deepEqual(await rivalStatus(db,vps,{},later+m),{enabled:true,on:true,accounts:1,due:0})
  // Vinted refuse : la pause est dite avec sa raison, pour les deux robots.
  await rivalReport(db,vps,{id:'78',problem:'human_check'},later+m)
  assert.deepEqual(await rivalStatus(db,vps,{},later+2*m),{enabled:true,on:true,accounts:1,due:0,paused:540,reason:'human_check'})
  assert.equal((await rivalStatus(db,pc,{},later+2*m)).paused,540)
  assert.equal((await rivalStatus(db,pc,{},later+12*m)).paused,undefined,'dix minutes plus tard : plus de pause')
  // Repos du robot des vêtements : lui seul est en pause.
  rows.set('rival-state',{...rows.get('rival-state'),clothes_rest:new Date(later+6*h).toISOString()})
  assert.deepEqual([(await rivalStatus(db,vps,{},later+h)).reason,(await rivalStatus(db,vps,{},later+h)).paused,(await rivalStatus(db,pc,{},later+h)).paused],['rest',5*3600,undefined])
  // Suivi éteint, robot coupé sur le site.
  await saveRivals(db,{action:'rival-config',on:false},later+h)
  assert.equal((await rivalStatus(db,pc,{},later+h)).on,false)
  assert.deepEqual(await rivalStatus(db,{...vps,enabled:false},{},later+h),{enabled:false})
})
test('Vinted refuse un robot : les deux s’arrêtent ; refusé trois fois de suite, celui des vêtements se repose et l’autre reprend tout',async()=>{
  const {db,rows}=await two();let now=t0+3*h
  for(let k=1;k<=3;k++){
    // Le compte n'est à relire que deux heures plus tard : l'essai suivant est donc fait à ce moment-là.
    assert.equal((await rivalNext(db,vps,{},now)).closet.id,'78','essai '+k)
    await rivalReport(db,vps,{id:'78',problem:'refused'},now)
    assert.deepEqual(await rivalNext(db,pc,{},now+m),{wait:540,paused:true})
    assert.deepEqual(await rivalNext(db,vps,{},now+m),{wait:540,paused:true})
    now+=2*h+m
  }
  assert.ok(Date.parse(rows.get('rival-state').clothes_rest)>now)
  assert.equal((await rivalNext(db,vps,{},now)).paused,true)
  const ids=[];for(let k=0;k<2;k++)ids.push((await rivalNext(db,pc,{},now+k*m)).closet.id)
  assert.deepEqual(ids.sort(),['77','78'])
  await saveRivals(db,{resume:true},now+3*m,async()=>{})
  assert.equal((await rivalNext(db,vps,{},now+3*h)).closet.id,'78','« Reprendre maintenant » finit aussi ce repos')
})

test('une page lue entre deux refus remet le compte à zéro ; un refus du portable ne met jamais le VPS au repos',async()=>{
  const {db,rows}=await two();let now=t0+3*h
  for(const problem of ['refused','refused','','refused','refused']){
    const {closet}=await rivalNext(db,vps,{},now)
    if(problem)await rivalReport(db,vps,{id:closet.id,problem},now);else await read(db,vps,closet.id,many(dress,7800),now)
    now+=2*h+m
  }
  assert.equal(rows.get('rival-state').clothes_rest,undefined);assert.equal(rows.get('rival-state').clothes_refused,2)
  for(let k=0;k<4;k++){await rivalNext(db,pc,{},now);await rivalReport(db,pc,{id:'77',problem:'refused'},now);now+=2*h+m}
  assert.equal(rows.get('rival-state').clothes_rest,undefined)
})

test('recherche de comptes : chacun la sienne ; un vendeur de robes écarté par l’un est jugé et suivi par l’autre, une seule fois',async()=>{
  const {db,rows}=base()
  assert.equal((await rivalNext(db,pc,can,t0)).scout.text,'lampe champignon')
  await rivalScout(db,pc,{kind:'search',items:[lamp(1)]},t0)
  await rivalNext(db,pc,can,t0+m);await rivalScout(db,pc,{kind:'ad',seller:'600',text:''},t0+m)
  assert.equal((await rivalNext(db,pc,can,t0+2*m)).scout.id,'600')
  await rivalScout(db,pc,{kind:'seller',login:'robes',items:many(dress,6000),reviews},t0+2*m,yes)
  assert.deepEqual(rows.get('rival-scout-seen').sellers,[['600','clothes']])
  assert.deepEqual((await rivalNext(db,vps,can,t0+3*m)).scout,{kind:'seller',id:'600',url:link(600),limit:120})
  await rivalScout(db,vps,{kind:'seller',login:'robes',items:many(dress,6000),reviews},t0+3*m,yes)
  // Un vendeur de robes n'est plus suivi sans son avis : il attend dans l'entraînement, « Bon compte » le suit.
  assert.deepEqual([(await listRivals(db,'today',t0+4*m)).accounts,rows.get('rival-scout-seen-clothes').sellers],[[],[['600','ask']]])
  await saveRivals(db,{action:'rival-train',id:'600',good:true},t0+3*m)
  const [account]=(await listRivals(db,'today',t0+4*m)).accounts
  assert.equal(account.id,'600')
  assert.equal((await rivalNext(db,vps,can,t0+3*m+3000)).closet.id,'600')
  // Suivi par le robot des vêtements dès le départ : le portable ne le lit pas.
  assert.equal((await rivalNext(db,pc,can,t0+4*m)).closet,undefined)
  await rivalScout(db,pc,{kind:'search',items:[]},t0+4*m)
  // Puis sa propre recherche : des vêtements seulement.
  const {scout}=await rivalNext(db,vps,can,t0+6*m)
  assert.deepEqual(scout,{kind:'search',text:'robe longue satinée dos'},'le bon compte donne ses recherches')
  await rivalScout(db,vps,{kind:'search',items:[lamp(20,{likes:99}),dress(21),dress(22,{price:12}),dress(23,{likes:40})]},t0+6*m)
  assert.deepEqual(rows.get('rival-scout-clothes').ads.map(a=>a.id),['23','21'])
  // L'autre sens : un vendeur d'objets trouvé par le robot des vêtements.
  await rivalNext(db,vps,can,t0+7*m);await rivalScout(db,vps,{kind:'ad',seller:'601',text:''},t0+7*m)
  await rivalNext(db,vps,can,t0+8*m);await rivalScout(db,vps,{kind:'seller',login:'lampes',items:many(lamp,6100),reviews},t0+8*m,yes)
  assert.deepEqual(rows.get('rival-scout-seen').sellers,[['600','clothes']])
  assert.deepEqual(rows.get('rival-scout-seen-clothes').sellers,[['600','ask'],['601','objects']])
  assert.equal((await rivalNext(db,pc,can,t0+9*m)).scout.id,'601')
  await rivalScout(db,pc,{kind:'seller',items:[],problem:'account_missing'},t0+9*m)
  assert.equal((await rivalNext(db,pc,can,t0+10*m)).scout.kind,'search','compte introuvable : jamais redonné')
})

test('ventes et articles aimés : les vêtements nourrissent la recherche de vêtements, les objets l’autre',async()=>{
  const {db,rows}=base()
  await saveRivals(db,{action:'rival-add',links:link(77)},t0)
  await read(db,pc,'77',[lamp(1,{likes:50}),dress(2,{likes:60})],t0)
  const fresh=k=>rows.get(k).ideas.filter(i=>!i.seed).map(i=>i.q)
  assert.deepEqual(fresh('rival-scout-ideas'),['lampe champignon chromée rechargeable'])
  assert.deepEqual(fresh('rival-scout-ideas-clothes'),['robe longue satinée dos'])
})

test('téléphones : seul, le portable cherche tout ; dès que celui du VPS tourne, chacun ses articles et aucun doublon',async()=>{
  const {db,rows}=await two(),now=t0+3*h
  for(const id of ['77','78']){const all=many(id==='77'?lamp:dress,id*100);all[0].sold=true;await read(db,pc,id,all,now)}
  assert.equal((await phoneNext(db,pc,{},now)).job.id.length,4)
  assert.deepEqual(rows.get('rival-phone').queue.map(q=>q.id).sort(),['7700','7800'],'VPS sans téléphone : rien n’est perdu')
  assert.deepEqual((await phoneNext(db,vps,{},now+m)).job,{id:'7800',shop:'shein',image:dress(7800).image})
  assert.deepEqual(rows.get('rival-phone-clothes').queue.map(q=>q.id),['7800'])
  await phoneNext(db,pc,{},now+11*m)
  assert.deepEqual(rows.get('rival-phone').queue.map(q=>q.id),['7700'])
  assert.equal((await listRivals(db,'today',now+11*m)).temu.queue,2)
  // Chacun rend son propre résultat.
  assert.deepEqual(await phoneReport(db,pc,{id:'7800',shop:'shein',cards:[]},now+12*m),{saved:false})
  // Rien sur SHEIN (un vêtement n'est cherché que là) : la seconde passe (16 produits demandés) se fait sur le même téléphone, puis l'article est classé.
  for(const cards of [undefined,16])for(const shop of ['shein']){
    const {job}=await phoneNext(db,vps,{},now+12*m);assert.deepEqual([job.shop,job.cards],[shop,cards])
    await phoneReport(db,vps,{id:'7800',shop,cards:[]},now+12*m)
  }
  const page=await listRivals(db,'today',now+13*m),state=id=>page.accounts.flatMap(a=>a.sold).find(i=>i.id===id).temu.state
  assert.deepEqual([state('7800'),state('7700'),page.temu.none],['none','waiting',1])
  // Le téléphone du VPS s'arrête : le portable reprend les vêtements.
  await read(db,pc,'78',[...many(dress,7800).slice(2),dress(7801,{sold:true,title:'Jupe longue tulle noire'})],now+3*h)
  await phoneNext(db,pc,{},now+3*h)
  assert.ok(rows.get('rival-phone').queue.some(q=>q.id==='7801'))
})

test('seconde fenêtre du portable : elle fait les vêtements, l’autre les articles ; jamais deux robots des vêtements à la fois',async()=>{
  const {db,rows}=await two(),later=t0+3*h,lane={lane:'clothes'}
  assert.equal((await rivalNext(db,pc,lane,later)).closet.id,'78');assert.equal((await rivalNext(db,pc,{},later)).closet.id,'77')
  assert.equal(rows.get('rival-state').clothes_by,'pc')
  assert.deepEqual([(await rivalStatus(db,pc,lane,later)).accounts,(await rivalStatus(db,pc,{},later)).accounts],[1,1])
  // Le VPS rallumé pendant ce temps attend ; la fenêtre muette depuis un quart d'heure, il prend la suite, et elle attend à son tour.
  assert.deepEqual(await rivalNext(db,vps,{},later+5*m),{wait:600})
  assert.equal((await rivalNext(db,vps,{},later+3*h)).closet.id,'78');assert.deepEqual(await rivalNext(db,pc,lane,later+3*h+m),{wait:600})
  assert.equal(rows.get('rival-state').clothes_by,'vps')
})
test('Vinted refuse une page : les deux fenêtres s’arrêtent, puis une seule réessaie ; la fenêtre des vêtements refusée trois fois se repose',async()=>{
  const {db,rows}=await two(),lane={lane:'clothes'};let now=t0+3*h
  await rivalNext(db,pc,lane,now);await rivalReport(db,pc,{id:'78',problem:'refused',...lane},now)
  assert.equal(rows.get('rival-state').clothes_refused,1)
  assert.equal((await rivalNext(db,pc,{},now+m)).paused,true);assert.equal((await rivalNext(db,pc,lane,now+m)).paused,true)
  now+=11*m
  assert.deepEqual(await rivalNext(db,pc,lane,now),{wait:60},'elle laisse la première essayer')
  assert.equal((await rivalNext(db,pc,{},now)).closet.id,'77');await read(db,pc,'77',many(lamp,7700),now)
  assert.equal((await rivalNext(db,pc,lane,now+m)).paused,undefined)
  for(let k=0;k<2;k++){now+=3*h;assert.equal((await rivalNext(db,pc,lane,now)).closet.id,'78');await rivalReport(db,pc,{id:'78',problem:'refused',...lane},now)}
  assert.ok(Date.parse(rows.get('rival-state').clothes_rest)>now+5*h)
  // Pendant ce repos, la première fenêtre lit aussi les vêtements.
  const ids=[];for(let k=0;k<2;k++)ids.push((await rivalNext(db,pc,{},now+3*h+k*m)).closet.id)
  assert.deepEqual(ids.sort(),['77','78'])
})

test('les deux robots parlent en même temps : aucune écriture ne se perd, chaque compte est lu une seule fois',async()=>{
  const b=base(4),ids=Array.from({length:30},(_,k)=>String(700+k)),odd=id=>Number(id)%2===1,later=t0+3*h
  await saveRivals(b.db,{action:'rival-add',links:ids.map(link).join('\n')},t0)
  await saveRivals(b.db,{scout:false},t0)
  for(const id of ids){await rivalNext(b.db,pc,{},t0);await read(b.db,pc,id,many(odd(id)?dress:lamp,id*100),t0)}
  const given=[]
  await Promise.all([pc,vps].map(async robot=>{
    for(let k=0;k<40;k++){
      const {closet}=await rivalNext(b.db,robot,{},later)
      if(!closet){if(robot===vps||given.length>=ids.length)break;continue}
      given.push(robot.id+closet.id)
      await read(b.db,robot,closet.id,many(odd(closet.id)?dress:lamp,closet.id*100),later)
    }
  }))
  assert.deepEqual(given.sort(),ids.map(id=>(odd(id)?'vps':'pc')+id).sort())
  const {accounts}=await listRivals(b.db,'today',later+m)
  assert.deepEqual(accounts.filter(a=>a.read_at!==new Date(later).toISOString()).map(a=>a.id),[])
  assert.equal(pace.helper,h)
})

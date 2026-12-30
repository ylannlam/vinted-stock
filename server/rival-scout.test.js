import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {rivalNext,rivalReport,rivalChecked,rivalReview,rivalScout,listRivals,listReviews,saveRivals,pace} from './rivals.js'
import {forgetPace} from './rival-review.js'
import {scoutPace,queryOf} from './rival-scout.js'

// Fausse base : une seule table, avec les filtres « eq » et « in » de la vraie.
function base(){
  const rows=new Map(),asked=[]
  const fetch=async(url,init={})=>{
    const u=new URL(url),headers=new Headers(init.headers),answer=(data,status=200)=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
    if(/(catalog_collectors|scalency_records)$/.test(u.pathname))return answer([])
    assert.match(u.pathname,/scalency_settings$/)
    if((init.method||'GET')==='POST'){for(const r of [].concat(JSON.parse(init.body)))rows.set(r.id,r.value);return answer(null,201)}
    const filter=u.searchParams.get('id'),ids=filter.startsWith('eq.')?[filter.slice(3)]:filter.slice(4,-1).split(',').map(s=>s.replace(/^"|"$/g,''))
    asked.push(...ids)
    const found=ids.filter(id=>rows.has(id)).map(id=>({id,value:structuredClone(rows.get(id))}))
    if((headers.get('accept')||'').includes('vnd.pgrst.object'))return found.length?answer(found[0]):answer({code:'PGRST116',details:'The result contains 0 rows',message:'no row'},406)
    return answer(found)
  }
  return {db:createClient('https://fixture.test','fixture',{global:{fetch}}),rows,asked}
}
const pc={id:'pc',enabled:true},h=3600000,t0=Date.parse('2026-12-28T08:00:00Z'),can={scout:true}
// Annonce d'objet comme Vinted l'affiche : l'état à la place de la taille.
const lamp=(id,more={})=>({id:String(id),title:'Lampe champignon chromée rechargeable design rétro n°'+id,brand:'Lumio Home '+id,size:'Très bon état',price:34.99,image:'https://images1.vinted.net/t/'+id+'.jpeg?s=1',likes:12,sold:false,...more})
const dress=(id,more={})=>({...lamp(id),title:'Robe longue satinée dos nu fendue élégante n°'+id,size:'M',...more})
const recent=['il y a 2 jours','il y a 1 semaine','il y a 3 semaines','il y a 5 jours','il y a 6 jours']
const drop=(from,more)=>({kind:'seller',login:'vendeur'+from,count:12,items:Array.from({length:12},(_,k)=>lamp(from+k,more)),reviews:recent})
const next=(db,now)=>rivalNext(db,pc,can,now)
const followed=async(db,now=t0)=>(await listRivals(db,'today',now)).accounts.map(a=>a.id)
test('du début à la fin : une recherche, l’annonce d’un vendeur inconnu, son dressing, et le compte drop est suivi tout seul',async()=>{
  const {db,rows}=base()
  // Un robot d'avant (1.11) ne dit pas qu'il sait chercher : il ne reçoit jamais de recherche.
  assert.deepEqual(await rivalNext(db,pc,{},t0),{wait:600})
  assert.deepEqual(await next(db,t0),{scout:{kind:'search',text:'lampe champignon'}},'sans aucun compte suivi, une recherche de départ')
  // Résultats : pas sous 25 €, pas les vendues ; les objets d'abord, les plus aimés en tête ; dix annonces au plus.
  const found=[lamp(1,{likes:3}),lamp(2,{likes:30}),lamp(3,{price:12}),lamp(4,{sold:true}),dress(5,{likes:99}),lamp(6),lamp(7),lamp(8),lamp(9),lamp(10),lamp(11),lamp(12),lamp(13)]
  assert.deepEqual(await rivalScout(db,pc,{kind:'search',items:found},t0+5000),{saved:true})
  assert.deepEqual(rows.get('rival-scout').ads.map(a=>a.id),['2','6','7','8','9','10','11','12','13','1'])
  assert.deepEqual(await next(db,t0+10000),{scout:{kind:'ad',id:'2',url:'https://www.vinted.fr/items/2'}})
  await rivalScout(db,pc,{kind:'ad',seller:'500',text:'Envoi rapide et soigné, idée cadeau ✨'},t0+15000)
  assert.deepEqual(await next(db,t0+20000),{scout:{kind:'seller',id:'500',url:'https://www.vinted.fr/member/500',limit:scoutPace.read}},'le vendeur passe avant les autres annonces')
  assert.deepEqual(await followed(db),[])
  assert.deepEqual(await rivalScout(db,pc,drop(100),t0+25000,async()=>({answer:'follow'})),{saved:true})
  const page=await listRivals(db,'today',t0+26000),[account]=page.accounts
  assert.deepEqual([account.id,account.login,account.url],['500','vendeur100','https://www.vinted.fr/member/500'])
  assert.deepEqual(account.found,{at:new Date(t0+25000).toISOString(),note:10,sales:5,likes:12,objects:1,q:'lampe champignon',
    why:['100 % des articles à 25 € ou plus','titres longs et détaillés','prix en ,99','description toute faite','marques inventées (12 différentes)']})
  assert.deepEqual(page.scout,{on:true,searches:1,sellers:1,added:1,retired:0,waiting:9,recent:[{id:'500',login:'vendeur100',verdict:'followed',note:10,sales:5,likes:12,at:new Date(t0+25000).toISOString()}]})
  // Le nouveau compte attend sa première lecture : elle passe avant la recherche, qui reprend juste après.
  assert.deepEqual(await next(db,t0+28000),{closet:{id:'500',url:'https://www.vinted.fr/member/500'}})
  assert.equal((await next(db,t0+35000)).scout.id,'6')
  // La même annonce mène à un compte déjà suivi : il n'est pas relu. Cinq vendeurs par recherche, les annonces restantes sont lâchées.
  await rivalScout(db,pc,{kind:'ad',seller:'500',text:''},t0+36000)
  assert.equal((await next(db,t0+37000)).scout.id,'7')
  await rivalScout(db,pc,{kind:'ad',seller:'501',text:''},t0+38000)
  assert.equal((await next(db,t0+39000)).scout.id,'501')
  await rivalScout(db,pc,{kind:'seller',login:'x',count:0,items:[],problem:'account_missing'},t0+40000)
  assert.equal((await next(db,t0+41000)).scout.id,'8')
  await rivalScout(db,pc,{kind:'ad',seller:'502',text:''},t0+42000)
  const missing={kind:'seller',login:'x',count:0,items:[],problem:'account_missing'}
  assert.equal((await next(db,t0+43000)).scout.id,'502');await rivalScout(db,pc,missing,t0+44000)
  assert.equal((await next(db,t0+45000)).scout.id,'9');await rivalScout(db,pc,{kind:'ad',seller:'503',text:''},t0+46000)
  assert.equal((await next(db,t0+47000)).scout.id,'503');await rivalScout(db,pc,missing,t0+48000)
  assert.equal((await next(db,t0+49000)).scout.id,'10')
  assert.equal(rows.get('rival-scout').ads.length,4)
  await rivalScout(db,pc,{kind:'ad',seller:'504',text:''},t0+50000)
  assert.deepEqual(rows.get('rival-scout').ads,[],'cinq vendeurs trouvés : les annonces 11, 12, 13 et 1 ne sont pas ouvertes')
  assert.equal((await next(db,t0+51000)).scout.id,'504')
})

test('photos d’un vrai vide-dressing : bien noté mais pas suivi, et jamais relu ; suivi sans avoir été regardé, il ressort',async()=>{
  const {db,rows}=base(),job=id=>rows.set('rival-scout',{...rows.get('rival-scout'),job:{kind:'seller',id,q:'lampe',ready:true}})
  job('600');let shown
  await rivalScout(db,pc,drop(100),t0,async(items,note)=>{shown=[items.length,note];return {answer:'out'}})
  assert.deepEqual([shown,await followed(db),(await listRivals(db,'today',t0)).scout.recent[0].verdict,rows.get('rival-scout-seen').sellers],[[12,10],[],'photos',[['600','photos']]])
  // À revoir : ni suivi, ni noté comme vu, une autre recherche le retrouvera.
  job('601');await rivalScout(db,pc,drop(200),t0,async()=>({answer:'later'}))
  assert.deepEqual([await followed(db),rows.get('rival-scout-seen').sellers.length],[[],1])
  // L'IA ne répondait pas : suivi quand même, puis regardé après sa première lecture.
  job('602');await rivalScout(db,pc,drop(300),t0,async()=>({answer:'follow',waiting:true}))
  job('603');await rivalScout(db,pc,drop(400),t0,async()=>({answer:'follow'}))
  assert.deepEqual(await followed(db),['602','603'])
  for(const id of ['602','603'])await rivalReport(db,pc,{id,...drop(Number(id)*10)},t0+h)
  const tools={request:async()=>new Response(Buffer.from('x'),{headers:{'content-type':'image/jpeg'}}),judge:async({photos})=>photos.map(p=>({n:p.n,other:true}))}
  forgetPace()
  assert.equal((await rivalReview(db,t0+h,tools)).id,'602')
  assert.deepEqual([await followed(db),rows.get('rival-config').rejected],[['603'],['602']])
  // Un compte déjà accepté n'est jamais retiré tout seul : son avis est seulement affiché.
  assert.equal((await rivalReview(db,t0+2*h,tools)).id,'603')
  const [seen]=(await listReviews(db)).accounts
  assert.deepEqual([await followed(db),seen.id,seen.verdict,seen.other,seen.n],[['603'],'603','out',8,8])
})

test('vendeurs écartés : trop peu cher, surtout des vêtements, trop peu d’annonces ; un vendeur déjà vu n’est jamais relu',async()=>{
  const {db,rows}=base()
  const judge=async(id,report,now)=>{
    rows.set('rival-scout',{...rows.get('rival-scout'),job:{kind:'seller',id,q:'lampe',ready:false}})
    await rivalScout(db,pc,report,now)
    return rows.get('rival-scout').recent[0].verdict
  }
  assert.equal(await judge('600',drop(1,{price:12.99}),t0),'cheap')
  assert.equal(await judge('601',{...drop(1),items:Array.from({length:12},(_,k)=>dress(k+1,{brand:'Maison Rosa '+k}))},t0),'clothes','du drop, mais des robes')
  assert.equal(await judge('602',{...drop(1),items:[lamp(1),lamp(2),lamp(3)]},t0),'small')
  assert.equal(await judge('603',{...drop(1,{likes:0}),reviews:[]},t0),'dead')
  assert.deepEqual(await followed(db),[])
  assert.deepEqual(rows.get('rival-scout-seen').sellers,[['600','cheap'],['601','clothes'],['602','small'],['603','dead']])
  // Une autre annonce du vendeur 600, puis celle d'un compte déjà suivi : ils n'entrent pas dans la file. Un inconnu, si.
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/77'},t0)
  for(const id of ['600','77','604']){
    rows.set('rival-scout',{...rows.get('rival-scout'),job:{kind:'ad',id:'9',q:'lampe'}})
    await rivalScout(db,pc,{kind:'ad',seller:id,text:''},t0)
  }
  assert.deepEqual(rows.get('rival-scout').sellers,[{id:'604',q:'lampe',ready:false}])
})

test('un relevé que le site n’a pas demandé ne fait suivre personne',async()=>{
  const {db,rows}=base()
  assert.deepEqual(await rivalScout(db,pc,drop(1),t0),{saved:false},'aucune recherche en cours')
  await next(db,t0)
  assert.deepEqual(await rivalScout(db,pc,drop(1),t0),{saved:false},'le site attendait une recherche, pas un vendeur')
  assert.deepEqual(await followed(db),[])
  assert.equal(rows.get('rival-scout').job.kind,'search')
})

test('« Pas du drop » : le compte sort du suivi et la recherche ne le reprend plus',async()=>{
  const {db,rows}=base()
  rows.set('rival-scout',{job:{kind:'seller',id:'500',q:'lampe'}})
  await rivalScout(db,pc,drop(1),t0)
  assert.deepEqual(await followed(db),['500'])
  assert.deepEqual(await saveRivals(db,{action:'rival-reject',id:'500'},t0),{removed:1})
  await assert.rejects(saveRivals(db,{action:'rival-reject',id:'500'},t0),{status:409})
  assert.deepEqual([await followed(db),rows.get('rival-config').rejected],[[],['500']])
  // Retrouvé par une autre annonce, puis par un relevé de son dressing : rien n'y fait.
  rows.set('rival-scout',{...rows.get('rival-scout'),job:{kind:'ad',id:'9',q:'lampe'}})
  await rivalScout(db,pc,{kind:'ad',seller:'500',text:''},t0)
  assert.deepEqual(rows.get('rival-scout').sellers,[])
  rows.set('rival-scout-seen',{ads:[],sellers:[]});rows.set('rival-scout',{...rows.get('rival-scout'),job:{kind:'seller',id:'500',q:'lampe'}})
  await rivalScout(db,pc,drop(1),t0)
  assert.deepEqual(await followed(db),[])
  assert.deepEqual([(await listRivals(db,'today',t0)).scout.added,rows.get('rival-scout').recent.map(r=>r.verdict)],[1,['followed']],'ni compté ni listé une seconde fois')
  // Remis à la main par l'utilisateur : c'est lui qui décide.
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/500'},t0)
  assert.deepEqual(await followed(db),['500'])
})

test('rythme : pas d’autre limite que le garde-fou d’une heure ; quand des comptes attendent, une page toutes les 10 secondes ; recherche éteinte, plus rien',async()=>{
  const {db,rows}=base();let pages=0,now=t0
  // Assez de recherches en réserve pour remplir l'heure.
  rows.set('rival-scout-ideas',{ideas:Array.from({length:150},(_,k)=>({q:'objet déco modèle'+k,key:'deco modele'+k+' objet'})),known:[]})
  for(;;now+=1000){
    const {scout}=await next(db,now)
    if(!scout)break
    pages++
    // Chaque recherche rend dix annonces neuves, chaque annonce un vendeur illisible : il y a toujours une page à ouvrir.
    await rivalScout(db,pc,scout.kind==='search'?{kind:'search',items:Array.from({length:10},(_,k)=>lamp(pages*10+k))}:{kind:'ad',seller:'',text:''},now)
  }
  assert.deepEqual([pages,scoutPace.hour],[1500,1500])
  assert.deepEqual(await next(db,now),{wait:600})
  assert.ok((await next(db,t0+h)).scout,'l’heure suivante, la recherche reprend')
  // Deux comptes suivis attendent leur lecture.
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/77 https://www.vinted.fr/member/78'},t0)
  assert.equal((await next(db,t0+h+5000)).closet.id,'77','moins de 10 secondes après une page de recherche')
  assert.ok((await next(db,t0+h+11000)).scout,'une page de recherche entre deux dressings')
  assert.equal((await next(db,t0+h+13000)).closet.id,'78')
  await saveRivals(db,{action:'rival-config',scout:false},t0)
  assert.deepEqual([(await listRivals(db,'today',t0)).scout.on,(await listRivals(db,'today',t0)).on],[false,true],'le suivi reste allumé')
  assert.deepEqual(await next(db,t0+3*h),{closet:{id:'77',url:'https://www.vinted.fr/member/77'}})
  assert.deepEqual(await next(db,t0+3*h+1000),{closet:{id:'78',url:'https://www.vinted.fr/member/78'}})
  assert.deepEqual(await next(db,t0+3*h+2000),{wait:600})
  await assert.rejects(saveRivals(db,{action:'rival-config',scout:'oui'},t0),/invalide/)
})

test('les articles qui marchent chez les comptes suivis deviennent les prochaines recherches',async()=>{
  const {db,rows}=base()
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/77'},t0)
  assert.equal(queryOf('Lot de 8 demi-sphères disco à facettes, 15 cm'),'demi sphères disco facettes')
  assert.equal(queryOf('Lampe'),'')
  await next(db,t0)
  // Un objet très aimé, un objet peu aimé, une robe très aimée, un objet à petit prix.
  const ads=[lamp(1,{title:'Organiseur de bureau 3 étages effet cuir camel',likes:296,price:49.99}),lamp(2,{title:'Miroir soleil doré bohème',likes:4}),dress(3,{likes:500}),lamp(4,{title:'Bougie parfumée vanille',likes:80,price:9})]
  await rivalReport(db,pc,{id:'77',login:'vendeuse',count:4,items:ads},t0)
  const ideas=()=>rows.get('rival-scout-ideas').ideas.filter(i=>!i.seed).map(i=>i.q)
  assert.deepEqual(ideas(),['organiseur bureau étages cuir'])
  // Une heure après, le miroir a quitté le dressing et sa page dit « Vendu » : il devient une recherche, et passe en premier.
  await rivalNext(db,pc,{},t0+h)
  const {check}=await rivalReport(db,pc,{id:'77',login:'vendeuse',count:3,items:[ads[0],ads[2],ads[3]]},t0+h)
  await rivalChecked(db,pc,{id:'77',results:check.map(c=>({id:c.id,state:'sold'}))},t0+h)
  assert.deepEqual(ideas(),['organiseur bureau étages cuir','miroir soleil bohème'],'vente confirmée sur la page de l’annonce')
  // Le même miroir remis en ligne et très aimé, une bougie à 9 € vendue : pas de recherche en double, rien sous 25 €.
  await rivalNext(db,pc,{},t0+2*h)
  await rivalReport(db,pc,{id:'77',login:'vendeuse',count:3,items:[ads[0],ads[2],{...ads[3],sold:true},{...ads[1],id:'9',likes:20}]},t0+2*h)
  assert.deepEqual(ideas(),['organiseur bureau étages cuir','miroir soleil bohème'])
  assert.deepEqual((await next(db,t0+2*h+100000)).scout,{kind:'search',text:'miroir soleil bohème'},'la plus récente d’abord, avant les recherches de départ')
  // Un vendeur qui a les mêmes articles que le compte suivi : c'est dit dans les raisons.
  rows.set('rival-scout',{...rows.get('rival-scout'),job:{kind:'seller',id:'500',q:'miroir'}})
  await rivalScout(db,pc,{...drop(1),items:Array.from({length:12},(_,k)=>lamp(k+1,k<2?{title:'Organiseur de bureau 3 étages effet cuir camel '+k}:{}))},t0+2*h+200000)
  const account=(await listRivals(db,'today',t0+3*h)).accounts.find(a=>a.id==='500')
  assert.ok(account.found.why.includes('2 articles aussi chez des comptes drop suivis'),account.found.why.join(' ; '))
})

test('Vinted demande une vérification pendant une recherche : tout Vinted s’arrête, et le vendeur en cours repasse après les autres',async()=>{
  const {db,rows}=base()
  rows.set('rival-scout',{sellers:[{id:'500',q:'lampe',ready:true},{id:'501',q:'lampe'}]})
  assert.equal((await next(db,t0)).scout.id,'500')
  assert.equal((await rivalScout(db,pc,{kind:'seller',problem:'human_check'},t0+1000)).paused,true)
  assert.deepEqual(await next(db,t0+1000),{wait:600,paused:true})
  assert.equal((await listRivals(db,'today',t0+2000)).reason,'human_check')
  await saveRivals(db,{action:'rival-config',resume:true},t0+3000)
  assert.equal((await next(db,t0+4000)).scout.id,'501','un vendeur refusé à chaque fois ne bloque pas les suivants')
  await rivalScout(db,pc,{kind:'seller',problem:'page_unavailable'},t0+4500)
  assert.equal((await next(db,t0+5000)).scout.id,'500')
  await rivalScout(db,pc,drop(1),t0+5000)
  assert.deepEqual(await followed(db),['500'])
})

test('garde-fou du nombre de comptes ajoutés en un jour : le suivant attend le lendemain, il n’est pas perdu',async()=>{
  const {db,rows}=base()
  rows.set('rival-scout',{today:{day:'2026-12-28',added:scoutPace.added},job:{kind:'seller',id:'500',q:'lampe'}})
  await rivalScout(db,pc,drop(1),t0)
  assert.deepEqual([await followed(db),rows.get('rival-scout').recent[0].verdict,rows.has('rival-scout-seen')],[[],'later',false])
  rows.set('rival-scout',{...rows.get('rival-scout'),job:{kind:'seller',id:'500',q:'lampe'}})
  await rivalScout(db,pc,drop(1),t0+24*h)
  assert.deepEqual(await followed(db,t0+24*h),['500'])
  assert.equal((await listRivals(db,'today',t0+24*h)).scout.added,1)
  assert.ok(scoutPace.added>=100000,'aucune limite en pratique')
})

test('suivi plein : un compte trouvé par le robot et sans vente laisse sa place au nouveau ; jamais un compte ajouté à la main',async()=>{
  const {db,rows}=base(),d=24*h,iso=t=>new Date(t).toISOString(),found={at:iso(t0-40*d),note:8}
  // Le garde-fou est atteint : 600 est ajouté à la main, 601 vend, 602 a vendu il y a 40 jours, 603 n'a jamais vendu, 604 est trop récent.
  const hand=Array.from({length:pace.accounts-5},(_,k)=>({id:String(20000+k),login:'m'+k}))
  const config=()=>rows.get('rival-config'),ids=()=>config().accounts.map(a=>a.id)
  rows.set('rival-config',{on:true,accounts:[{id:'600',login:'main'},{id:'601',login:'vend',found},{id:'602',login:'ancien',found},{id:'603',login:'jamais',found},{id:'604',login:'recent',found},...hand],rejected:['9']})
  rows.set('rival-state',{accounts:{600:{since:iso(t0-40*d)},601:{since:iso(t0-40*d),sold_at:iso(t0-d)},602:{since:iso(t0-60*d),sold_at:iso(t0-40*d)},603:{since:iso(t0-20*d),read_at:iso(t0-h)},604:{since:iso(t0-5*d)}}})
  const seller=id=>rows.set('rival-scout',{...rows.get('rival-scout'),job:{kind:'seller',id,q:'lampe'}})
  seller('500');await rivalScout(db,pc,drop(1),t0)
  assert.equal(ids().length,pace.accounts);assert.ok(ids().includes('500'),'le nouveau compte drop est suivi')
  assert.ok(!ids().includes('603'),'celui qui n’a jamais vendu sort le premier')
  assert.deepEqual([config().retired,config().rejected],[['603'],['9']])
  assert.equal(rows.get('rival-state:'+603%64)?.accounts[603],undefined,'son résumé ne pèse plus dans le repère du robot')
  assert.equal(rows.get('rival-state').accounts,undefined,'l’ancienne fiche unique est rangée par paquets')
  assert.equal(rows.get('rival-state:'+500%64).accounts[500].added_at,new Date(t0).toISOString())
  assert.equal(rows.get('rival-state:'+601%64).accounts[601].sold_at,iso(t0-d),'les autres résumés sont gardés')
  assert.equal((await listRivals(db,'today',t0)).scout.retired,1)
  // Le suivant fait sortir 602 (dernière vente il y a 40 jours).
  seller('501');await rivalScout(db,pc,drop(20),t0+1000)
  assert.deepEqual([ids().includes('501'),ids().includes('602'),config().retired],[true,false,['603','602']])
  // Plus aucun compte à sortir : 600 (ajouté à la main), 601 (vend) et 604 (suivi depuis 5 jours) restent. Le nouveau attend.
  seller('502');await rivalScout(db,pc,drop(40),t0+2000)
  assert.deepEqual([ids().includes('502'),ids().includes('600'),ids().includes('601'),ids().includes('604'),ids().length],[false,true,true,true,pace.accounts])
  assert.equal(rows.get('rival-scout').recent[0].verdict,'later')
  assert.equal((await listRivals(db,'today',t0)).scout.added,2)
})

test('une page de recherche ne relit pas tous les comptes : seulement le paquet du vendeur de l’annonce',async()=>{
  const {db,rows,asked}=base()
  await saveRivals(db,{action:'rival-add',links:Array.from({length:150},(_,i)=>'https://www.vinted.fr/member/'+(1000+i)).join(' ')},t0)
  const state=()=>[...new Set(asked.filter(k=>k.startsWith('rival-state')))].sort()
  rows.set('rival-scout',{job:{kind:'ad',id:'6',q:'lampe'}});asked.length=0
  await rivalScout(db,pc,{kind:'ad',seller:'500',text:''},t0)
  assert.deepEqual(state(),['rival-state','rival-state:'+500%64])
  assert.deepEqual(rows.get('rival-scout').sellers.map(s=>s.id),['500'],'vendeur inconnu : son dressing sera lu')
  // Le vendeur de l'annonce suivante est déjà suivi : son dressing n'est pas relu.
  rows.set('rival-scout',{...rows.get('rival-scout'),job:{kind:'ad',id:'7',q:'lampe'}});asked.length=0
  await rivalScout(db,pc,{kind:'ad',seller:'1042',text:''},t0+1000)
  assert.deepEqual(state(),['rival-state','rival-state:'+1042%64])
  assert.deepEqual(rows.get('rival-scout').sellers.map(s=>s.id),['500'])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {rivalNext,rivalReport,rivalChecked,rivalScout,listRivals,saveRivals} from './rivals.js'
import {scoutPace,queryOf} from './rival-scout.js'
import {isBag,isJewel,keepWanted,realBrand,searchable,soldBags,verdict,wanted,wantedPace} from './rival-wanted.js'

// Consigne de l'utilisateur (01/01/2027) : « le robot arrête de relever les sacs et les baskets car il fait trop d'erreurs », puis
// « toutes les chaussures » ; un sac reste s'il a « 30 fav » et pas de vraie marque ; « si j'ai vendu un sac déjà tu le garde » ;
// « si un bijou a une vraie marque on ne prend pas » ; « augmenter légèrement les recherches bijoux ».

// Fausse base : les réglages, plus les annonces de l'utilisateur (listing_drafts) et leur état vendu (scalency_records).
function base({drafts=[],items=[]}={}){
  const rows=new Map(),asked=[]
  const fetch=async(url,init={})=>{
    const u=new URL(url),headers=new Headers(init.headers),answer=(data,status=200)=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
    if(/listing_drafts$/.test(u.pathname)){asked.push('listing_drafts');return answer(drafts)}
    if(/scalency_records$/.test(u.pathname))return answer(u.searchParams.get('kind')==='eq.items'?items:[])
    if(/catalog_collectors$/.test(u.pathname))return answer([])
    assert.match(u.pathname,/scalency_settings$/)
    if((init.method||'GET')==='POST'){for(const r of [].concat(JSON.parse(init.body)))rows.set(r.id,r.value);return answer(null,201)}
    const filter=u.searchParams.get('id'),ids=filter.startsWith('eq.')?[filter.slice(3)]:filter.slice(4,-1).split(',').map(s=>s.replace(/^"|"$/g,''))
    const found=ids.filter(id=>rows.has(id)).map(id=>({id,value:structuredClone(rows.get(id))}))
    if((headers.get('accept')||'').includes('vnd.pgrst.object'))return found.length?answer(found[0]):answer({code:'PGRST116',details:'The result contains 0 rows',message:'no row'},406)
    return answer(found)
  }
  return {db:createClient('https://fixture.test','fixture',{global:{fetch}}),rows,asked}
}
const pc={id:'pc',enabled:true},h=3600000,t0=Date.parse('2026-12-28T08:00:00Z'),can={scout:true}
// Une annonce d'objet comme Vinted l'affiche : l'état à la place de la taille, une marque inventée.
const ad=(id,title,more={})=>({id:String(id),title,brand:'Lumio Home '+id,size:'Très bon état',price:34.99,image:'https://images1.vinted.net/t/'+id+'.jpeg?s=1',likes:12,sold:false,...more})
const lamp=1,baskets=2,weakBag=3,likedBag=4,guessBag=5,pandora=6,necklace=7,belt=8,dress=9,pair=10
const closet=[ad(lamp,'Lampe champignon chromée rechargeable design rétro'),ad(baskets,'Baskets plateforme blanches semelle épaisse',{likes:300,price:49.99}),
  ad(weakBag,'Sac bandoulière matelassé chaîne dorée',{likes:29}),ad(likedBag,'Sac seau tressé paille naturelle',{likes:30}),ad(guessBag,'Sac à main noir anses dorées',{brand:'Guess',likes:200}),
  ad(pandora,'Bracelet charms argent',{brand:'Pandora',likes:200}),ad(necklace,'Collier acier inoxydable pendentif cœur doré',{likes:18,price:29.99}),ad(belt,'Ceinture cuir boucle dorée'),
  ad(dress,'Robe longue satinée dos nu fendue élégante',{size:'M',likes:99}),ad(pair,'Paire neuve jamais portée')]

test('la règle : aucune chaussure ; un sac seulement sans vraie marque et à 30 favoris ; un bijou seulement sans vraie marque',()=>{
  const item=(title,more={})=>({title,brand:'',likes:0,size:'',...more})
  assert.equal(wantedPace.bagLikes,30)
  const cases=[
    // Chaussures : par la rubrique Vinted ou par le titre. Un range-chaussures n'en est pas une, un vêtement reste.
    ['shoes',item('Paire neuve',{category:['Femmes','Chaussures','Baskets']})],['shoes',item('Baskets blanches plateforme 38')],['shoes',item('Bottines cuir à talons')],
    ['shoes',item('Sandales dorées à brides')],['shoes',item('Bottes en jean brodées')],['ok',item('Porte-chaussures en bambou 3 niveaux')],['ok',item('Pantalon cargo et baskets',{size:'M'})],
    ['ok',item('Robe longue satin',{size:'M'})],['ok',item('Lampe champignon')],
    // Sacs : 30 favoris et pas de vraie marque.
    ['bag',item('Sac à main matelassé chaîne dorée',{likes:29})],['ok',item('Sac à main matelassé chaîne dorée',{likes:30})],['bag',item('Sac à main',{brand:'Guess',likes:200})],
    ['bag',item('Sac Michael Kors noir',{likes:90})],['bag',item('Neuf jamais porté',{category:['Femmes','Sacs','Sacs à main'],likes:3})],['bag',item('Valise cabine rigide',{likes:10})],
    // SHEIN, une marque inventée, « style Dior » : c'est du drop, pas une vraie marque.
    ['ok',item('Sac bandoulière',{brand:'SHEIN',likes:40})],['ok',item('Sac seau tressé',{brand:'Lumio Bags',likes:45})],['ok',item('Sac selle style Dior',{likes:60})],
    // Les autres accessoires ne sont pas des sacs.
    ['ok',item('Ceinture cuir boucle dorée')],['ok',item('Montre femme dorée')],['ok',item('Bijou de sac pompon')],['ok',item('Organisateur de sac en feutrine')],['ok',item('Sac de rangement sous vide')],
    // Bijoux : jamais une vraie marque.
    ['ok',item('Collier acier inoxydable doré')],['brand',item('Bracelet charms',{brand:'Pandora'})],['brand',item('Bracelet Pandora argent')],['brand',item('Collier cygne',{brand:'Swarovski'})],
    ['ok',item('Charm compatible Pandora cœur')],['ok',item('Charm pour bracelet Pandora')],
  ]
  for(const [want,i] of cases)assert.equal(verdict(i),want,i.title+' '+JSON.stringify(i.category||i.brand||''))
  assert.deepEqual([isBag(item('Sac cabas paille')),isBag(item('Ceinture avec pochette')),realBrand({brand:'Temu'}),realBrand({brand:'Longchamp'})],[true,false,false,true])
  assert.deepEqual([searchable('baskets plateforme blanches'),searchable('sac bandoulière'),isJewel('collier ras de cou perles'),isJewel('boîte à bijoux')],[false,true,true,false])
  // Un sac écarté revient seulement s'il a déjà été vendu par l'utilisateur ; une chaussure ne revient jamais.
  const weak=item('Sac à main matelassé',{likes:2}),yes=()=>true
  assert.deepEqual([wanted(weak),wanted(weak,yes),wanted(item('Baskets blanches'),yes),wanted(item('Bracelet Pandora'),yes)],[false,true,false,false])
})

test('onglet Concurrents : chaussures, sacs de marque ou peu aimés et bijoux de marque ne sont plus montrés ; rien n’est effacé',async()=>{
  const {db,rows,asked}=base()
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/77-vendeuse'},t0)
  await rivalNext(db,pc,{},t0)
  await rivalReport(db,pc,{id:'77',login:'vendeuse',count:closet.length,items:closet},t0)
  // Une heure après, tout est vendu.
  await rivalNext(db,pc,{},t0+h)
  await rivalReport(db,pc,{id:'77',login:'vendeuse',count:closet.length,items:closet.map(i=>({...i,sold:true}))},t0+h)
  const shown=async()=>(await listRivals(db,'today',t0+h)).accounts[0].sold.map(i=>Number(i.id)).sort((a,b)=>a-b)
  assert.deepEqual(await shown(),[lamp,likedBag,necklace,belt,dress,pair],'baskets, sac à 29 favoris, sac Guess et bracelet Pandora : plus montrés')
  // La fiche de l'annonce arrive : « Paire neuve jamais portée » est rangée dans Chaussures, elle sort à son tour.
  await rivalChecked(db,pc,{id:'77',results:[{id:String(pair),state:'sold',details:{category:['Femmes','Chaussures','Baskets'],category_id:'2632'}}]},t0+h)
  assert.deepEqual(await shown(),[lamp,likedBag,necklace,belt,dress])
  // Les ventes restent dans la base : changer la règle les ferait revenir.
  assert.equal(rows.get('rival-log:77:2026-12-28').sold.length,closet.length)
  assert.ok(asked.includes('listing_drafts'),'un sac écarté : le site regarde si l’utilisateur l’a déjà vendu')
})

test('« si j’ai vendu un sac déjà tu le gardes » : le sac repris et vendu reste, le même sac chez un autre concurrent aussi',async()=>{
  // Annonce 900 de l'utilisateur, reprise de la vente 3 du concurrent, vendue. Annonce 901, reprise d'un autre sac, pas vendue.
  const drafts=[{vinted_id:'900',sale:String(weakBag),sold:'Sac bandoulière matelassé chaîne dorée',title:'Petit sac matelassé à chaîne'},{vinted_id:'901',sale:'44',sold:'Sac banane cuir camel zippé',title:'Sac banane camel'},
    {vinted_id:'902',sale:'45',sold:'Lampe champignon chromée',title:'Lampe champignon'}]
  const {db}=base({drafts,items:[{remote_id:'900',payload:{sold:true}},{remote_id:'901',payload:{sold:false}}]})
  const own=await soldBags(db)
  assert.deepEqual([own({id:'3',title:'x'}),own({id:'71',title:'Sac bandoulière matelassé à chaîne dorée neuf'}),own({id:'44',title:'Sac banane cuir camel zippé'}),own({id:'72',title:'Sac seau tressé'})],[true,true,false,false])
  await saveRivals(db,{action:'rival-add',links:'https://www.vinted.fr/member/77-vendeuse'},t0)
  await rivalNext(db,pc,{},t0)
  await rivalReport(db,pc,{id:'77',login:'vendeuse',count:closet.length,items:closet},t0)
  await rivalNext(db,pc,{},t0+h)
  await rivalReport(db,pc,{id:'77',login:'vendeuse',count:closet.length,items:closet.map(i=>({...i,sold:true}))},t0+h)
  const shown=(await listRivals(db,'today',t0+h)).accounts[0].sold.map(i=>Number(i.id))
  assert.ok(shown.includes(weakBag),'29 favoris, mais déjà vendu par l’utilisateur : il reste')
  assert.ok(!shown.includes(guessBag)&&!shown.includes(baskets),'le sac Guess jamais vendu par lui et les baskets restent écartés')
  // Aucun sac vendu : rien à garder. La liste en panne : les autres ventes restent visibles, le sac douteux attend.
  assert.equal(await soldBags(base({drafts:[drafts[1]],items:[]}).db),null)
  const logs=[{id:'77',day:'2026-12-28',sold:[closet[0],closet[2]]}]
  assert.deepEqual((await keepWanted({},logs,async()=>{throw Error('panne')}))[0].sold.map(i=>Number(i.id)),[lamp])
  // Sans sac douteux, la liste n'est même pas lue.
  let read=0
  assert.equal(await keepWanted({},[{id:'77',day:'2026-12-28',sold:[closet[0],closet[3]]}],async()=>{read++;return null}).then(l=>l[0].sold.length),2)
  assert.equal(read,0)
})

test('recherche : ni chaussure, ni sac de marque ou peu aimé, ni bijou de marque n’est ouvert, et leurs ventes ne donnent aucune recherche',async()=>{
  const {db,rows}=base()
  assert.deepEqual(await rivalNext(db,pc,can,t0),{scout:{kind:'search',text:'lampe champignon'}})
  await rivalScout(db,pc,{kind:'search',items:closet},t0+5000)
  assert.deepEqual(rows.get('rival-scout').ads.map(a=>Number(a.id)),[likedBag,necklace,lamp,belt,pair,dress],'les objets les plus aimés d’abord ; baskets, sac à 29 favoris, sac Guess et bracelet Pandora ne sont pas ouverts')
  // Un compte suivi : ses baskets à 300 favoris et son bracelet Pandora à 200 ne deviennent pas des recherches. Son sac à 30 favoris, si.
  const other=base()
  await saveRivals(other.db,{action:'rival-add',links:'https://www.vinted.fr/member/77'},t0)
  await rivalNext(other.db,pc,can,t0)
  await rivalReport(other.db,pc,{id:'77',login:'vendeuse',count:5,items:[closet[1],closet[2],closet[3],closet[5],closet[6]]},t0)
  assert.deepEqual(other.rows.get('rival-scout-ideas').ideas.filter(i=>!i.seed).map(i=>i.q),[queryOf(closet[3].title),queryOf(closet[6].title)])
})

test('bijoux : une recherche d’objets sur huit leur est gardée ; une recherche de chaussures déjà en réserve est jetée',async()=>{
  const {db,rows}=base(),asked=[]
  assert.equal(scoutPace.jewel,8)
  // Vingt recherches d'objets en réserve, et une de chaussures qui serait passée la première.
  rows.set('rival-scout-ideas',{ideas:[...Array.from({length:20},(_,k)=>({q:'objet déco modèle'+k,key:'deco modele'+k+' objet'})),{q:'baskets plateforme blanches',key:'basket blanche plateforme'}],known:[]})
  for(let now=t0;asked.length<16;now+=1000){
    const {scout}=await rivalNext(db,pc,can,now)
    assert.equal(scout.kind,'search')
    asked.push(scout.text)
    await rivalScout(db,pc,{kind:'search',items:[]},now+500)
  }
  assert.ok(!asked.some(q=>/basket/.test(q)),'plus aucune recherche de chaussures')
  assert.deepEqual(asked.map(isJewel).map((yes,k)=>yes?k+1:0).filter(Boolean),[8,16],'la 8e et la 16e recherche du jour')
  assert.deepEqual([asked[7],asked[15]],['collier acier inoxydable doré','bracelet jonc acier inoxydable'])
  assert.ok(!rows.get('rival-scout-ideas').ideas.some(i=>/basket/.test(i.q)))
  // Le robot des vêtements n'est pas concerné : il ne cherche pas de bijoux.
  const worn=base(),clothes={...can,lane:'clothes'},texts=[]
  for(let now=t0;texts.length<9;now+=1000){
    const r=await rivalNext(worn.db,pc,clothes,now)
    if(!r.scout)break
    texts.push(r.scout.text)
    await rivalScout(worn.db,pc,{...clothes,kind:'search',items:[]},now+500)
  }
  assert.ok(!texts.some(isJewel),texts.join(' ; '))
})

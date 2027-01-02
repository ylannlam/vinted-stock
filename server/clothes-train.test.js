import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {listRivals,listTrain,rivalNext,rivalReport,rivalScout,saveRivals} from './rivals.js'
import {judgeClothes,learn,signs,signsOf,trainPace} from './clothes-train.js'
import {scoutIdeas} from './rival-scout.js'

// Fausse base : les réglages, et mes annonces vendues (scalency_records).
function base(records=[]){
  const rows=new Map(),asked=[]
  const fetch=async(url,init={})=>{
    const u=new URL(url),headers=new Headers(init.headers),answer=(data,status=200)=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
    if(u.pathname.endsWith('scalency_records')){asked.push(u.search);return answer(records)}
    if(u.pathname.endsWith('catalog_collectors'))return answer([])
    assert.match(u.pathname,/scalency_settings$/)
    if((init.method||'GET')==='POST'){for(const r of [].concat(JSON.parse(init.body)))rows.set(r.id,r.value);return answer(null,201)}
    const filter=u.searchParams.get('id'),ids=filter.startsWith('eq.')?[filter.slice(3)]:filter.slice(4,-1).split(',').map(s=>s.replace(/^"|"$/g,''))
    const found=ids.filter(id=>rows.has(id)).map(id=>({id,value:structuredClone(rows.get(id))}))
    if((headers.get('accept')||'').includes('vnd.pgrst.object'))return found.length?answer(found[0]):answer({code:'PGRST116',details:'The result contains 0 rows',message:'no row'},406)
    return answer(found)
  }
  return {db:createClient('https://fixture.test','fixture',{global:{fetch}}),rows,asked}
}
const pc={id:'pc',name:'Robot Windows SHEIN',enabled:true},m=60000,h=60*m,t0=Date.parse('2026-12-30T08:00:00Z'),lane={scout:true,lane:'clothes'}
const link=id=>'https://www.vinted.fr/member/'+id,picture=n=>'https://images1.vinted.net/t/'+n+'.jpeg?s=1'
const names=['Robe longue satinée dos nu fendue élégante','Combinaison pantalon fluide taille haute noire','Ensemble jupe plissée et top côtelé beige'],tailles=['S','M','L','XL']
// Un vendeur SHEIN : les mêmes pièces en plusieurs tailles, tout neuf, sans vraie marque, à 25 € ou plus.
const shein=(from,n=12)=>Array.from({length:n},(_,k)=>({id:String(from+k),title:names[k%3],brand:'Maison Rosa',size:tailles[k%4],price:32.99,likes:12,image:picture(from+k),sold:false,state:'Neuf avec étiquette'}))
// Une garde-robe qu'on vide : de vraies marques, déjà portées, sa taille à elle.
const own=(from,n=12)=>Array.from({length:n},(_,k)=>({id:String(from+k),title:['Robe noire','Jean slim','Pull gris','Veste courte'][k%4]+' '+k,brand:['Zara','Mango','Levi’s','H&M'][k%4],size:'38 / M',price:30,likes:2,image:picture(from+k),sold:false,state:'Très bon état'}))
const reviews=['il y a 2 jours','il y a 1 semaine','il y a 3 semaines','il y a 5 jours','il y a 6 jours'].flatMap(l=>[l,l])
const sees=async()=>({answer:'follow'})
// Le robot trouve ce vendeur et lit son dressing.
async function find(b,id,items,now,look=sees,said=reviews){
  b.rows.set('rival-scout-clothes',{on:true,sellers:[{id:String(id),q:'robe'}],ads:[]})
  const {scout}=await rivalNext(b.db,pc,lane,now);assert.equal(scout.id,String(id))
  await rivalScout(b.db,pc,{kind:'seller',lane:'clothes',login:'v'+id,items,reviews:said},now,look)
}
const verdictOf=(b,id)=>b.rows.get('rival-scout-seen-clothes').sellers.find(s=>s[0]===String(id))?.[1]
const config=b=>b.rows.get('rival-config'),ids=l=>(l||[]).map(a=>a.id)

test('signes d’un dressing : un vendeur SHEIN et une garde-robe se distinguent ; ce qui ne se voit pas ne compte pas',()=>{
  const drop=signsOf(shein(1),{known:[],ready:false}),mine=signsOf(own(100),{known:[],ready:false})
  assert.deepEqual(Object.keys(drop).filter(k=>drop[k]).sort(),['dear','endings','fresh','liked','nobrand','repeat','sizes','titles'])
  assert.deepEqual(Object.keys(mine).filter(k=>mine[k]).sort(),['brands','dear','used'])
  const old=signsOf(shein(1).map(({state,...i})=>i))
  assert.deepEqual(['fresh','used','known','ready'].filter(k=>k in old),[],'ancien robot, compte déjà suivi : état, articles connus et description restent inconnus')
  // SHEIN écrit comme marque n'est pas une vraie marque ici.
  assert.equal(signsOf(shein(1).map(i=>({...i,brand:'SHEIN'}))).nobrand,true)
})

test('avis de départ : le vendeur SHEIN passe, la garde-robe non ; moins de dix ventes en trente jours, jamais',()=>{
  const start=learn([])
  assert.deepEqual([start.ready,start.limit],[false,trainPace.note])
  const r=judgeClothes({items:shein(1),reviews},start)
  assert.deepEqual([r.verdict,r.sure,r.sales],['drop',true,10]);assert.match(r.why.join(', '),/presque tout est neuf/)
  assert.equal(judgeClothes({items:own(1),reviews},start).verdict,'no')
  assert.equal(judgeClothes({items:shein(1).map(i=>({...i,likes:80})),reviews:reviews.slice(1)},start).verdict,'dead','des favoris ne remplacent pas des ventes')
  assert.equal(judgeClothes({items:shein(1).map(i=>({...i,price:12})),reviews},start).verdict,'cheap')
  assert.equal(judgeClothes({items:shein(1).map((i,k)=>({...i,price:k<7?19:40})),reviews},start).verdict,'cheap','plus de la moitié sous 25 € : marge trop petite')
  // « Il y a 1 mois » va de 30 à 60 jours : vingt évaluations affichées, six ventes ce mois-ci.
  assert.deepEqual((r=>[r.verdict,r.sales])(judgeClothes({items:shein(1),reviews:[...reviews.slice(0,6),...Array(14).fill('il y a 1 mois')]},start)),['dead',6])
  // Il vend beaucoup, à des prix qui laissent de la marge : la note monte, et c'est dit.
  const best=judgeClothes({items:shein(1).map(i=>({...i,price:44.99})),reviews:[...reviews,...reviews]},start)
  assert.equal(best.note,r.note+signs.busy.start+signs.margin.start);assert.match(best.why[0],/beaucoup de ventes/);assert.match(best.why.join(),/bonne marge/)
  // Compte mélangé (deux tiers d'habits) : gardé.
  const lamps=shein(50,5).map(i=>({...i,title:'Lampe champignon chromée',size:''}))
  assert.equal(judgeClothes({items:[...shein(1,10),...lamps],reviews},start).verdict,'drop')
})

test('ses réponses changent la note : un signe qu’il n’aime pas finit par écarter, et l’inverse',()=>{
  const seen=(...on)=>Object.fromEntries(Object.keys(signs).map(k=>[k,on.includes(k)]))
  // Pour lui, des prix en ,99 sont mauvais signe et les pièces en double le bon.
  const answers=[...Array.from({length:8},()=>({good:true,signs:seen('repeat','dear')})),...Array.from({length:8},()=>({good:false,signs:seen('endings','titles','dear')}))]
  const before=learn([]),after=learn(answers)
  assert.ok(after.weights.repeat>before.weights.repeat);assert.ok(after.weights.endings<0);assert.ok(after.weights.titles<before.weights.titles)
  assert.deepEqual([after.ready,after.agree,after.good,after.bad],[true,1,8,8])
  // Neuf réponses, ou presque aucun bon compte : il continue de demander.
  assert.equal(learn(answers.slice(4,13)).ready,false);assert.equal(learn([...answers.slice(0,2),...answers.slice(8)]).ready,false)
  // Des réponses que rien n'explique : la note se trompe trop souvent, il ne suit pas seul.
  assert.equal(learn(Array.from({length:12},(_,k)=>({good:k%2===0,signs:seen('dear')}))).ready,false)
})

test('avant l’entraînement : un vendeur trouvé attend son avis, sans être suivi ni montré à l’IA ; « Bon compte » le suit',async()=>{
  const b=base(),never=async()=>{throw Error('aucune IA avant l’entraînement')}
  await find(b,600,shein(6000),t0,never)
  assert.deepEqual([config(b),verdictOf(b,600)],[undefined,'ask'])
  let view=await listTrain(b.db)
  assert.deepEqual([view.left,view.good,view.bad,view.ready,view.accounts[0].id,view.accounts[0].fresh,view.accounts[0].sales,view.accounts[0].photos.length],[1,0,0,false,'600',true,10,3],'trois pièces différentes : trois photos')
  assert.deepEqual(await saveRivals(b.db,{action:'rival-train',id:'600',good:true},t0+m),{kept:1})
  assert.deepEqual([ids(config(b).accounts),config(b).kept],[['600'],['600']])
  view=await listTrain(b.db);assert.deepEqual([view.left,view.good,view.accounts],[0,1,[]])
  // Lu ensuite par la fenêtre des vêtements, jamais par l'autre.
  b.rows.set('rival-scout-clothes',{on:false});b.rows.set('rival-scout',{on:false})
  assert.equal((await rivalNext(b.db,pc,{},t0+2*m)).closet,undefined)
  assert.equal((await rivalNext(b.db,pc,lane,t0+2*m)).closet.id,'600')
  await assert.rejects(saveRivals(b.db,{action:'rival-train',id:'999',good:true},t0),/plus suivi/)
  await assert.rejects(saveRivals(b.db,{action:'rival-train',id:'600',good:'oui'},t0),/invalide/)
})

// 31/12/2026, sa consigne : « je veux qu'il suive en priorité les comptes drop qui font beaucoup de ventes, fie-toi aux commentaires ».
test('compte drop qui vend beaucoup (évaluations) : suivi tout de suite, sans entraînement ni IA, et encore montré pour son avis',async()=>{
  const b=base(),never=async()=>{throw Error('aucune IA pour un compte qui vend beaucoup')},busy=Array(20).fill('il y a 6 jours')
  await find(b,700,shein(7000),t0,never,busy)
  assert.deepEqual([ids(config(b).accounts),config(b).kept||[],verdictOf(b,700)],[['700'],[],'followed'])
  const found=config(b).accounts[0].found
  assert.deepEqual([found.busy,found.auto,found.sales,found.pace],[true,undefined,20,100])
  assert.equal(b.rows.get('rival-scout-clothes').today.added,1)
  // Il lui est montré en premier parmi les comptes déjà suivis, avec ses ventes ; « Pas bon » le retire.
  let view=await listTrain(b.db)
  assert.deepEqual(view.accounts.map(a=>[a.id,a.fresh,a.busy,a.sales,a.pace]),[['700',false,true,20,100]]);assert.match(view.accounts[0].why.join(),/beaucoup de ventes/)
  // Lu par la fenêtre des vêtements dès maintenant.
  b.rows.set('rival-scout-clothes',{on:false});assert.equal((await rivalNext(b.db,pc,lane,t0+m)).closet?.id,'700')
  // Dix ventes seulement : comme avant, il attend son avis. Beaucoup de ventes mais de vraies marques portées : jamais suivi.
  await find(b,701,shein(7100),t0+2*m,never)
  await find(b,702,own(7200),t0+3*m,never,busy)
  assert.deepEqual([ids(config(b).accounts),verdictOf(b,701),verdictOf(b,702)],[['700'],'ask','no'])
  // De vraies marques sur des habits neufs en série : la note peut rester haute, mais il n'est jamais suivi d'office.
  const start=learn([]),branded=judgeClothes({items:shein(1).map(i=>({...i,brand:'Zara'})),reviews:busy},start),worn=judgeClothes({items:shein(1).map(i=>({...i,state:'Bon état'})),reviews:busy},start)
  assert.deepEqual([branded.verdict,branded.hot,worn.verdict,worn.hot,judgeClothes({items:shein(1),reviews:busy},start).hot,judgeClothes({items:shein(1),reviews},start).hot],['drop',false,'drop',false,true,false])
  // Dans les comptes à juger : celui qui vend le plus passe devant.
  await find(b,703,shein(7300).map(i=>({...i,price:19.99})),t0+4*m,never,busy)
  assert.equal(verdictOf(b,703),'cheap','beaucoup de ventes à petits prix : pas de marge, pas suivi')
  b.rows.get('rival-train-clothes').waiting.push({v:3,id:'704',login:'v704',sales:20,pace:300,photos:[]},{v:3,id:'705',login:'v705',sales:14,photos:[]})
  view=await listTrain(b.db,{limit:12})
  assert.deepEqual(view.accounts.map(a=>a.id),['704','705','701','700'])
  await saveRivals(b.db,{action:'rival-train',id:'700',good:false},t0+5*m)
  assert.deepEqual([ids(config(b).accounts),config(b).rejected],[[],['700']])
})

test('comptes en attente qui vendent beaucoup, mis de côté avant cette consigne : relus une fois, puis suivis',async()=>{
  const b=base(),waiting=(id,busy)=>({v:2,id,login:'v'+id,q:'robe',sales:busy?20:10,photos:[],signs:{busy,ready:false}})
  b.rows.set('rival-train-clothes',{answers:[],waiting:[waiting('801',true),waiting('802',false)]});b.rows.set('rival-scout-seen-clothes',{v:3,ads:[],sellers:[['801','ask'],['802','ask']]})
  const {scout}=await rivalNext(b.db,pc,lane,t0);assert.deepEqual([scout.kind,scout.id],['seller','801'])
  await rivalScout(b.db,pc,{kind:'seller',lane:'clothes',login:'v801',items:shein(8000),reviews:Array(20).fill('il y a 3 jours')},t0)
  assert.deepEqual([ids(config(b).accounts),b.rows.get('rival-train-clothes').waiting.map(w=>w.id)],[['801'],['802']])
  assert.notEqual((await rivalNext(b.db,pc,lane,t0+m)).scout?.kind,'seller','802 n’est pas relu')
  // Relu, mais pas suivi d'office (de vraies marques) : il retourne attendre son avis, et n'est plus jamais relu pour ça.
  const c=base();c.rows.set('rival-train-clothes',{answers:[],waiting:[waiting('803',true)]});c.rows.set('rival-scout-seen-clothes',{v:3,ads:[],sellers:[['803','ask']]})
  assert.equal((await rivalNext(c.db,pc,lane,t0)).scout.id,'803')
  await rivalScout(c.db,pc,{kind:'seller',lane:'clothes',login:'v803',items:shein(8100).map(i=>({...i,brand:'Zara'})),reviews:Array(20).fill('il y a 3 jours')},t0)
  assert.deepEqual([config(c),c.rows.get('rival-train-clothes').waiting.map(w=>[w.id,w.v,w.pace])],[undefined,[['803',4,200]]])
  assert.notEqual((await rivalNext(c.db,pc,lane,t0+m)).scout?.kind,'seller','relu une seule fois')
})

test('« Pas bon » : jamais suivi, jamais redemandé, même trouvé par l’autre recherche',async()=>{
  const b=base()
  await find(b,600,shein(6000),t0)
  await saveRivals(b.db,{action:'rival-train',id:'600',good:false},t0+m)
  assert.deepEqual([config(b).accounts,config(b).rejected],[[],['600']])
  const {answers,waiting}=b.rows.get('rival-train-clothes');assert.deepEqual([answers.map(a=>[a.id,a.good]),waiting],[[['600',false]],[]])
  b.rows.set('rival-scout-seen-clothes',{v:3,ads:[],sellers:[]})
  await find(b,600,shein(6000),t0+2*m);assert.equal((await listTrain(b.db)).left,0)
})

// Dix réponses claires : l'entraînement est fini.
const trained=b=>b.rows.set('rival-train-clothes',{answers:Array.from({length:10},(_,k)=>({id:String(k+1),good:k<5,signs:k<5?signsOf(shein(1),{known:[],ready:false}):signsOf(own(1),{known:[],ready:false})}))})
test('entraîné : un compte évident est suivi tout seul ; l’IA muette ou un compte hésitant, il redemande ; photos mauvaises, écarté',async()=>{
  const b=base();trained(b);assert.equal((await listTrain(b.db)).ready,true)
  await find(b,601,shein(6100),t0);assert.deepEqual([ids(config(b).accounts),verdictOf(b,601)],[['601'],'followed'])
  assert.equal(b.rows.get('rival-state').due['601'][2],1,'il est rangé du côté des vêtements')
  await find(b,602,shein(6200),t0+m,async()=>({answer:'follow',waiting:true}));assert.equal(verdictOf(b,602),'ask')
  await find(b,603,shein(6300),t0+2*m,async()=>({answer:'out'}));assert.equal(verdictOf(b,603),'photos')
  await find(b,604,own(6400),t0+3*m);assert.equal(verdictOf(b,604),'no')
  assert.deepEqual([ids(config(b).accounts),ids((await listTrain(b.db)).accounts)],[['601'],['602']])
})

// 02/01/2027 : la recherche était arrêtée depuis deux jours (trente comptes attendaient son avis). Elle ne s'arrête plus.
test('trente comptes à juger, pas encore entraîné : la recherche continue ; qui vend beaucoup est suivi, un hésitant attend sans être marqué vu',async()=>{
  const b=base(),waiting=Array.from({length:trainPace.ask},(_,k)=>({v:2,id:String(7000+k),photos:[],signs:{}}))
  b.rows.set('rival-train-clothes',{answers:[],waiting})
  assert.equal((await rivalNext(b.db,pc,lane,t0)).scout.kind,'search')
  await rivalScout(b.db,pc,{kind:'search',lane:'clothes',items:[]},t0)
  await find(b,606,shein(6600),t0+m/2,async()=>{throw Error('aucune IA')},Array(20).fill('il y a 6 jours'))
  assert.deepEqual([ids(config(b).accounts),verdictOf(b,606),b.rows.get('rival-train-clothes').waiting.length],[['606'],'followed',trainPace.ask])
  trained(b);b.rows.get('rival-train-clothes').waiting=waiting
  assert.equal((await rivalNext(b.db,pc,lane,t0+m)).scout.kind,'search')
  // Liste pleine : un compte hésitant n'est pas marqué comme vu, il sera retrouvé.
  await rivalScout(b.db,pc,{kind:'search',lane:'clothes',items:[]},t0+m)
  await find(b,605,shein(6500),t0+2*m,async()=>({answer:'follow',waiting:true}));assert.equal(verdictOf(b,605),undefined)
})

test('comptes de vêtements déjà suivis : dans l’entraînement, plus dans l’autre tri ; son avis compte, celui de l’IA non',async()=>{
  const b=base()
  await saveRivals(b.db,{action:'rival-add',links:[77,78,79].map(link).join('\n')},t0)
  for(const [id,items] of [['77',shein(7700)],['78',own(7800)],['79',shein(7900).map(i=>({...i,title:'Lampe champignon chromée',size:''}))]])await rivalReport(b.db,pc,{id,login:'v'+id,count:12,items},t0)
  const page=await listRivals(b.db,'today',t0);assert.deepEqual([page.unsorted,page.train.left],[1,2])
  assert.deepEqual(ids((await listTrain(b.db)).accounts).sort(),['77','78']);assert.deepEqual(ids((await listTrain(b.db,{skip:'77'})).accounts),['78'])
  await saveRivals(b.db,{action:'rival-train',id:'77',good:true},t0+m);await saveRivals(b.db,{action:'rival-train',id:'78',good:false},t0+m)
  assert.deepEqual([ids(config(b).accounts),config(b).kept,config(b).rejected],[['77','79'],['77'],['78']])
  const known=b.rows.get('rival-train-clothes').answers
  assert.deepEqual(known.map(a=>[a.id,a.good,a.signs.fresh??null]),[['77',true,true],['78',false,false]],'l’état lu par le robot est gardé')
  await saveRivals(b.db,{action:'rival-reject',id:'77',auto:true},t0+2*m);assert.deepEqual(b.rows.get('rival-train-clothes').answers.map(a=>a.good),[true,false],'l’IA qui écarte un compte n’efface pas son avis')
})

test('un bon compte montré par son lien : suivi, validé, et appris à sa première lecture ; il donne aussi des recherches',async()=>{
  const b=base()
  assert.deepEqual(await saveRivals(b.db,{action:'rival-train-add',links:link(88)},t0),{added:1,examples:1})
  assert.deepEqual([config(b).kept,(await listTrain(b.db)).examples,(await listTrain(b.db)).good],[['88'],1,0])
  await rivalReport(b.db,pc,{id:'88',lane:'clothes',login:'v88',count:12,items:shein(8800)},t0+m)
  const view=await listTrain(b.db);assert.deepEqual([view.examples,view.good],[0,1])
  assert.ok(b.rows.get('rival-scout-ideas-clothes').ideas.some(i=>!i.seed&&/robe longue satinée/.test(i.q)))
  // Déjà lu : appris tout de suite. Un lien faux : rien ne change.
  await saveRivals(b.db,{action:'rival-train-add',links:link(88)},t0+2*m);assert.deepEqual([(await listTrain(b.db)).good,config(b).accounts.length],[1,1])
  await assert.rejects(saveRivals(b.db,{action:'rival-train-add',links:'https://exemple.fr/88'},t0),/pas un lien/)
})

test('recherche : mes robes les plus vendues d’abord, relues une fois par jour ; puis les habits neufs, jamais une vraie marque',async()=>{
  const sold=[...Array(3)].map(()=>({title:'Robe patineuse velours côtelé bordeaux',sku:'A'})).concat({title:'Jupe tulle plumetis noire longue',sku:'B'},{title:'Lampe champignon orange',sku:'C'})
  const b=base(sold)
  assert.match((await rivalNext(b.db,pc,lane,t0)).scout.text,/^robe patineuse velours/)
  const [top]=shein(1),item=(id,more)=>({...top,id:String(id),title:'Robe midi '+id,...more})
  await rivalScout(b.db,pc,{kind:'search',lane:'clothes',items:[item(1,{state:'Très bon état',likes:90}),item(2,{likes:3}),item(3,{brand:'Zara',likes:99}),item(4,{brand:'SHEIN',likes:5}),item(5,{price:12}),item(6,{title:'Lampe',size:''})]},t0)
  assert.deepEqual(b.rows.get('rival-scout-clothes').ads.map(a=>a.id),['4','2','1'])
  b.rows.set('rival-scout-clothes',{on:true})
  assert.match((await rivalNext(b.db,pc,lane,t0+m)).scout.text,/^jupe tulle/);assert.equal(b.asked.length,1)
  assert.ok(!b.rows.get('rival-scout-ideas-clothes').ideas.some(i=>/lampe/.test(i.q)))
  // Les vendeurs écartés par l'ancienne note sont oubliés ; ceux déjà suivis, non.
  b.rows.set('rival-scout-seen-clothes',{ads:['9'],sellers:[['1','no'],['2','followed']]});b.rows.set('rival-scout-clothes',{on:true,ads:[{id:'50',q:''}]})
  await rivalNext(b.db,pc,lane,t0+2*m);await rivalScout(b.db,pc,{kind:'ad',lane:'clothes',seller:'1',text:''},t0+2*m)
  assert.deepEqual(b.rows.get('rival-scout-clothes').sellers.map(s=>s.id),['1'])
})

test('comptes en attente dont les ventes étaient mal comptées : relus une fois, puis redemandés seulement s’ils vendent assez',async()=>{
  const b=base(),old=id=>({id,login:'v'+id,q:'robe',sales:20,photos:[],signs:{ready:true}})
  b.rows.set('rival-train-clothes',{answers:[],waiting:[old('601'),old('602')]});b.rows.set('rival-scout-seen-clothes',{v:2,ads:[],sellers:[['601','ask'],['602','ask']]})
  const said={601:Array(20).fill('il y a 1 mois'),602:reviews}
  for(const [k,id] of ['601','602'].entries()){
    const {scout}=await rivalNext(b.db,pc,lane,t0+k*m);assert.deepEqual([scout.kind,scout.id],['seller',id])
    await rivalScout(b.db,pc,{kind:'seller',lane:'clothes',login:'v'+id,items:shein(6000+100*k),reviews:said[id]},t0+k*m)
  }
  assert.deepEqual([verdictOf(b,601),verdictOf(b,602),(await listTrain(b.db)).accounts.map(a=>[a.id,a.sales])],['dead','ask',[['602',10]]])
  assert.notEqual((await rivalNext(b.db,pc,lane,t0+3*m)).scout.kind,'seller','relus une seule fois')
})

// 02/01/2027, sa consigne : « je ne veux pas des vêtements qui se vendent par chance, je veux vraiment des bangers ».
test('preuve de vente : beaucoup de ventes, ni marques ni habits portés, un signe de série ; suivi d’office même avec une note basse',async()=>{
  const cold={weights:Object.fromEntries(Object.keys(signs).map(k=>[k,0])),limit:50},busy=Array(20).fill('il y a 6 jours')
  const hot=(items,said=busy)=>(r=>[r.verdict,r.hot])(judgeClothes({items,reviews:said},cold))
  assert.deepEqual(hot(shein(1)),['no',true])
  assert.deepEqual(hot(shein(1),reviews),['no',false],'dix ventes : pas une preuve')
  assert.deepEqual(hot(shein(1).map(i=>({...i,brand:'Zara'}))),['no',false],'de vraies marques')
  assert.deepEqual(hot(shein(1).map(i=>({...i,state:'Bon état'}))),['no',false],'des habits portés')
  assert.deepEqual(hot(shein(1).map(i=>({...i,price:12}))),['cheap',false])
  assert.deepEqual(hot(shein(1,3)),['small',false])
  assert.deepEqual(hot(shein(1).map(i=>({...i,title:'Lampe champignon chromée',size:''}))),['objects',false])
  // Aucun signe de série : quelques marques, des titres tous différents, l'état des pièces inconnu.
  const kinds=['bleue','verte','noire','rose','jaune','grise','beige','mauve','kaki','corail','prune','ocre']
  const lone=shein(1).map(({state,...i},k)=>({...i,title:'Robe '+kinds[k]+' '+kinds[(k+5)%12]+' '+kinds[(k+7)%12],brand:k<2?'Zara':'Maison Rosa'}))
  assert.deepEqual(hot(lone),['no',false])
  assert.deepEqual(hot(lone.map(i=>({...i,state:'Neuf avec étiquette'}))),['no',true],'tout est neuf : ce signe suffit')
  assert.deepEqual((r=>[r.verdict,r.hot])(judgeClothes({items:lone,reviews:busy,ready:true},cold)),['no',true],'« prêt à expédier » : ce signe suffit')
  // Du début à la fin : un entraînement qui note mal ce genre de compte ne l'empêche plus d'être suivi.
  const b=base(),like=signsOf(shein(1),{known:[],ready:false}),unlike=signsOf(own(1),{known:[],ready:false})
  b.rows.set('rival-train-clothes',{answers:Array.from({length:10},(_,k)=>({id:String(k+1),good:k>=5,signs:k<5?like:unlike}))})
  assert.notEqual(judgeClothes({items:shein(6700),reviews:busy},learn(b.rows.get('rival-train-clothes').answers)).verdict,'drop')
  await find(b,607,shein(6700),t0,async()=>{throw Error('aucune IA')},busy)
  assert.deepEqual([ids(config(b).accounts),verdictOf(b,607),config(b).accounts[0].found.busy],[['607'],'followed',true])
})

test('comptes qui vendent beaucoup, en attente d’avis ou écartés sur leur seule note : rejugés une fois avec la preuve de vente',async()=>{
  const b=base(),waiting=(id,v,busy)=>({v,id,login:'v'+id,q:'robe',sales:20,photos:[],signs:{busy,ready:false}})
  b.rows.set('rival-train-clothes',{answers:[],waiting:[waiting('811',3,true),waiting('812',3,false),waiting('813',4,true)]})
  b.rows.set('rival-scout-seen-clothes',{v:3,ads:['5','6'],sellers:[['811','ask'],['812','ask'],['813','ask'],['814','no'],['815','doubt'],['816','dead'],['817','followed']]})
  const {scout}=await rivalNext(b.db,pc,lane,t0);assert.deepEqual([scout.kind,scout.id],['seller','811'])
  assert.deepEqual(b.rows.get('rival-train-clothes').waiting.map(w=>w.id),['812','813'],'seul le compte d’avant qui vend beaucoup est relu')
  await rivalScout(b.db,pc,{kind:'seller',lane:'clothes',login:'v811',items:shein(8110),reviews:Array(20).fill('il y a 3 jours')},t0)
  assert.deepEqual([ids(config(b).accounts),verdictOf(b,811)],[['811'],'followed'])
  const seen=b.rows.get('rival-scout-seen-clothes')
  assert.deepEqual([seen.v,seen.ads,seen.sellers.map(s=>s[0]).sort()],[4,['5','6'],['811','812','813','816','817']],'« no » et « doubt » seront rejugés ; les annonces vues restent vues')
  assert.notEqual((await rivalNext(b.db,pc,lane,t0+m)).scout?.kind,'seller')
})

test('recherches de vêtements : la pièce vendue le plus de fois d’abord, puis la plus aimée, puis la plus récente ; les miennes comptent comme aimées',async()=>{
  const b=base(),idea=(q,more)=>({q,key:q,...more})
  b.rows.set('rival-scout-ideas-clothes',{mine_at:new Date(t0).toISOString(),ideas:[idea('robe a'),idea('robe b',{likes:50}),idea('robe c',{likes:10,n:2}),idea('robe d',{mine:true}),idea('robe e',{likes:50}),idea('robe f',{likes:19}),idea('robe g',{likes:20})]})
  const asked=[]
  for(let k=0;k<8;k++){
    const {scout}=await rivalNext(b.db,pc,lane,t0+k*m);asked.push(scout.text)
    await rivalScout(b.db,pc,{kind:'search',lane:'clothes',items:[]},t0+k*m)
  }
  assert.deepEqual(asked,['robe c','robe e','robe b','robe g','robe d','robe f','robe a','robe longue satin dos nu'])
})

test('une pièce revendue ou plus aimée fait monter sa recherche, tant qu’elle n’est pas faite ; les objets ne changent pas',async()=>{
  const b=base(),piece=(id,likes,more={})=>({id:String(id),title:'Robe longue satinée dos nu fendue',brand:'',size:'M',price:32.99,likes,image:picture(id),sold:false,...more})
  const ideas=()=>b.rows.get('rival-scout-ideas-clothes').ideas.filter(i=>!i.seed).map(({key,...i})=>i)
  await scoutIdeas(b.db,[],[piece(1,30)]);assert.deepEqual(ideas(),[{q:'robe longue satinée dos',likes:30}])
  await scoutIdeas(b.db,[],[piece(2,12)]);assert.deepEqual(ideas(),[{q:'robe longue satinée dos',likes:30,n:2}],'vendue une deuxième fois')
  await scoutIdeas(b.db,[piece(3,45)],[]);assert.deepEqual(ideas(),[{q:'robe longue satinée dos',likes:45,n:2}],'en vente ailleurs, plus aimée : pas une vente de plus')
  const doc=b.rows.get('rival-scout-ideas-clothes');b.rows.set('rival-scout-ideas-clothes',{...doc,ideas:doc.ideas.map(i=>i.seed?i:{...i,used:new Date(t0).toISOString()})})
  await scoutIdeas(b.db,[],[piece(4,99)]);assert.deepEqual(ideas().map(({used,...i})=>i),[{q:'robe longue satinée dos',likes:45,n:2}],'recherche déjà faite : plus rien ne bouge')
  await scoutIdeas(b.db,[],[{...piece(5,70),title:'Lampe champignon chromée rechargeable',size:''}])
  assert.deepEqual(b.rows.get('rival-scout-ideas').ideas.filter(i=>!i.seed).map(({key,...i})=>i),[{q:'lampe champignon chromée rechargeable'}])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {listRivals,listTrain,rivalNext,rivalReport,rivalReview,rivalScout,saveRivals} from './rivals.js'
import {forgetPace} from './rival-review.js'
import {judgeClothes,learn,modelAd,signs,signsOf,trainPace} from './clothes-train.js'
import {isDress,scoutIdeas,scoutPace} from './rival-scout.js'
import {forgetFree,musePace} from './photo-muse.js'

// Fausse base : les réglages, et mes annonces vendues (scalency_records).
function base(records=[]){
  const rows=new Map(),asked=[]
  const fetch=async(url,init={})=>{
    const u=new URL(url),headers=new Headers(init.headers),answer=(data,status=200)=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
    if(u.pathname.endsWith('scalency_records')){asked.push(u.search);return answer(records)}
    if(u.pathname.endsWith('catalog_collectors'))return answer([])
    assert.match(u.pathname,/scalency_settings$/)
    if((init.method||'GET')==='POST'){for(const r of [].concat(JSON.parse(init.body)))rows.set(r.id,r.value);return answer(null,201)}
    if(init.method==='DELETE'){
      const f=u.searchParams.get('id'),hit=f.startsWith('like.')?(p=>id=>id.startsWith(p))(f.slice(5).replace(/%$/,'')):(l=>id=>l.includes(id))(f.slice(4,-1).split(',').map(s=>s.replace(/^"|"$/g,'')))
      assert.match(f,/^(like\.[^%]+%|in\.\(.+\))$/);for(const id of [...rows.keys()])if(hit(id))rows.delete(id)
      return answer(null,204)
    }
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
async function find(b,id,items,now,look=sees,said=reviews,today){
  b.rows.set('rival-scout-clothes',{on:true,sellers:[{id:String(id),q:'robe'}],ads:[],...(today&&{today})})
  const {scout}=await rivalNext(b.db,pc,lane,now);assert.equal(scout.id,String(id))
  await rivalScout(b.db,pc,{kind:'seller',lane:'clothes',login:'v'+id,items,reviews:said},now,look)
}
const verdictOf=(b,id)=>b.rows.get('rival-scout-seen-clothes').sellers.find(s=>s[0]===String(id))?.[1]
const config=b=>b.rows.get('rival-config'),ids=l=>(l||[]).map(a=>a.id)

test('signes d’un dressing : un vendeur SHEIN et une garde-robe se distinguent ; ce qui ne se voit pas ne compte pas',()=>{
  const drop=signsOf(shein(1),{known:[],ready:false}),mine=signsOf(own(100),{known:[],ready:false})
  assert.deepEqual(Object.keys(drop).filter(k=>drop[k]).sort(),['dear','endings','fresh','labels','liked','nobrand','repeat','sizes','titles'])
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
  // 02/01/2027, sa consigne : « des comptes qui font seulement des habits, pas de mélanges ». Deux tiers d'habits : écarté,
  // même s'il vend beaucoup. Une annonce sur dix qui n'est pas reconnue comme un habit ne fait pas écarter un vrai compte.
  const lamps=n=>shein(50,n).map(i=>({...i,title:'Lampe champignon chromée',size:''})),many=Array(20).fill('il y a 6 jours')
  assert.deepEqual((r=>[r.verdict,r.hot,r.objects])(judgeClothes({items:[...shein(1,10),...lamps(5)],reviews:many},start)),['mix',false,.33])
  assert.equal(judgeClothes({items:[...shein(1,18),...lamps(3)],reviews},start).verdict,'mix','trois objets pour dix-huit habits : mélangé')
  assert.deepEqual((r=>[r.verdict,r.objects])(judgeClothes({items:[...shein(1,18),...lamps(2)],reviews},start)),['drop',.1],'une annonce sur dix : toléré')
  // Sa remarque du 02/01/2027 (« vend aussi des sacs ») : deux sacs, chaussures ou bijoux suffisent, même sur quarante habits.
  const extra=(...titles)=>judgeClothes({items:[...shein(1,40),...shein(500,titles.length).map((i,k)=>({...i,title:titles[k],size:k?'':'M'}))],reviews},start).verdict
  assert.deepEqual([extra('Sac à main marron vintage','Grand sac cabas effet daim'),extra('Bottines noires à talons','Collier doré pendentif'),extra('Sac à main marron vintage')],['mix','mix','drop'])
  assert.deepEqual([extra('Robe noire avec collier','Jupe courte et bottes assorties','Robe sac noire'),extra('Ceinture large','Foulard fleuri','Écharpe')],['drop','drop'],'un habit qui parle de sac, ou de petits accessoires : pas un mélange')
  assert.equal(judgeClothes({items:[...shein(1,4),...lamps(8)],reviews},start).verdict,'objects')
})

// 02/01/2027, sa demande : « essaye de trouver des comptes femme selfie », comme ses anciennes annonces de fleurlicia.
test('comptes « femme selfie » : l’habit porté sur ses photos, le vendeur est suivi sans attendre beaucoup de ventes ; jamais montré à l’IA s’il a de vraies marques, s’il mélange ou s’il ne vend pas',async()=>{
  const b=base(),never=async()=>{throw Error('pas d’IA pour ce vendeur')},lamps=shein(6450,5).map(i=>({...i,title:'Lampe champignon chromée',size:''}))
  await find(b,610,shein(6100),t0,async()=>({answer:'follow',selfie:true}))
  assert.deepEqual([ids(config(b).accounts),verdictOf(b,610),b.rows.get('rival-scout-clothes').today.added],[['610'],'followed',1])
  const found=config(b).accounts[0].found;assert.deepEqual([found.selfie,found.busy,found.auto,found.sales],[true,undefined,undefined,10])
  // Il lui est encore montré pour son avis, et la liste des comptes le dit « selfie ».
  assert.deepEqual((await listTrain(b.db)).accounts.map(a=>a.id),['610'])
  assert.equal((await listRivals(b.db,'today',t0)).accounts.find(a=>a.id==='610').selfie,true)
  // Photos à plat : il attend son avis, comme avant.
  await find(b,611,shein(6200),t0+m,async()=>({answer:'follow'}));assert.equal(verdictOf(b,611),'ask')
  await find(b,612,shein(6300).map(i=>({...i,brand:'Zara'})),t0+2*m,never)
  await find(b,613,[...shein(6400,10),...lamps],t0+3*m,never);await find(b,614,shein(6500),t0+4*m,never,reviews.slice(0,2))
  assert.deepEqual([verdictOf(b,613),verdictOf(b,614),ids(config(b).accounts)],['mix','dead',['610']])
  // Robot entraîné, note dans le doute : l'habit porté fait suivre le compte, sans second appel à l'IA.
  const c=base(),plain=shein(6800).map((i,k)=>({...i,brand:'',title:'Robe '+k,size:'M',likes:0,state:k%5<3?'Neuf sans étiquette':'Très bon état',price:k%3<2?30:12})),calls=[];trained(c)
  assert.equal(judgeClothes({items:plain,reviews},learn(c.rows.get('rival-train-clothes').answers)).verdict,'doubt')
  await find(c,621,plain,t0,async()=>{calls.push(1);return {answer:'follow',selfie:true}})
  assert.deepEqual([verdictOf(c,621),ids(config(c).accounts),config(c).accounts[0].found.selfie,calls],['followed',['621'],true,[1]])
  // Note nette et photos à plat : suivi comme avant, et l'IA n'est appelée qu'une fois pour les deux questions.
  await find(c,622,shein(6900),t0+m,async()=>{calls.push(2);return {answer:'follow'}})
  assert.deepEqual([verdictOf(c,622),calls,config(c).accounts.find(a=>a.id==='622')?.found.auto,config(c).accounts.find(a=>a.id==='622')?.found.selfie],['followed',[1,2],true,undefined])
  // Pas plus de soixante vendeurs montrés à l'IA par jour ; le lendemain, cela reprend.
  const day=24*60*m,seen=[],full={...b.rows.get('rival-scout-clothes').today,looks:scoutPace.looks}
  await find(b,615,shein(6600),t0+5*m,never,reviews,full);assert.equal(verdictOf(b,615),'ask')
  await find(b,616,shein(6700),t0+day,async()=>{seen.push(1);return {answer:'follow'}},reviews,full);assert.deepEqual([seen,b.rows.get('rival-scout-clothes').today.looks],[[1],1])
  // Un compte suivi que l'IA a regardé depuis : « selfie » aussi, d'après ses photos. Un compte d'articles, jamais.
  await saveRivals(b.db,{action:'rival-train',id:'611',good:true},t0+2*day)
  b.rows.set('rival-config',{...config(b),accounts:[...config(b).accounts,{id:'77',login:'objets',added_at:new Date(t0).toISOString()}]})
  const old={at:'x',n:8,other:0},selfieOf=async()=>(await listRivals(b.db,'today',t0+2*day)).accounts.map(a=>[a.id,a.selfie===true])
  b.rows.set('rival-review',{accounts:{'610':{...old,worn:1},'611':old,'77':old}})
  assert.deepEqual(await selfieOf(),[['610',true],['611',false],['77',false]],'vu à la découverte : il le reste')
  // Regardés avant la question « habit porté ? » : le compte de vêtements repasse une fois devant l'IA, le compte d'articles non.
  const photo={title:'Robe',brand:'',image:'https://images1.vinted.net/t/1.jpeg'},ads=Object.fromEntries(Array.from({length:9},(_,k)=>[k,{...photo,id:String(k),title:'Robe '+k}]))
  for(const id of ['610','611','77'])b.rows.set('rival:'+id,{ads})
  const tools={request:async()=>new Response(Buffer.from('x'),{headers:{'content-type':'image/jpeg'}}),judge:async({photos})=>photos.map(p=>({n:p.n,other:false,worn:true}))}
  forgetPace();const first=await rivalReview(b.db,t0+2*day,tools);forgetPace()
  assert.deepEqual([first.id,await rivalReview(b.db,t0+2*day+m,tools)],['611',null])
  assert.deepEqual(await selfieOf(),[['610',true],['611',true],['77',false]])
  b.rows.set('rival-review',{accounts:{...b.rows.get('rival-review').accounts,'77':{...old,worn:8}}})
  assert.deepEqual((await selfieOf())[2],['77',false],'jamais un compte d’articles')
})

test('seulement des habits : les comptes qui attendaient son avis sont relus une fois, et celui qui mélange ne revient pas',async()=>{
  const b=base(),waiting=(id,v)=>({v,id,login:'v'+id,q:'robe',sales:12,photos:[],signs:{busy:false,ready:false}})
  b.rows.set('rival-train-clothes',{answers:[],waiting:[waiting('831',5),waiting('832',6)]});b.rows.set('rival-scout-seen-clothes',{v:5,ads:[],sellers:[['831','ask'],['832','ask']]})
  const {scout}=await rivalNext(b.db,pc,lane,t0);assert.deepEqual([scout.kind,scout.id],['seller','831'])
  assert.deepEqual(b.rows.get('rival-train-clothes').waiting.map(w=>w.id),['832'])
  const lamps=shein(8350,5).map(i=>({...i,title:'Lampe champignon chromée',size:''}))
  await rivalScout(b.db,pc,{kind:'seller',lane:'clothes',login:'v831',items:[...shein(8310,10),...lamps],reviews:Array(20).fill('il y a 3 jours')},t0)
  assert.deepEqual([config(b),verdictOf(b,831),b.rows.get('rival-train-clothes').waiting.map(w=>w.id)],[undefined,'mix',['832']],'ni suivi ni redemandé, même avec vingt ventes')
  assert.notEqual((await rivalNext(b.db,pc,lane,t0+m)).scout?.kind,'seller','relu une seule fois')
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

test('avant l’entraînement : un vendeur trouvé attend son avis, sans être suivi, même si l’IA trouve ses photos bonnes ; « Bon compte » le suit',async()=>{
  // Depuis la recherche des comptes « femme selfie », l'IA regarde ses photos (habit porté ou non) : « à suivre » ne suffit pas.
  const b=base(),asked=[],flat=async items=>{asked.push(items.length);return {answer:'follow'}}
  await find(b,600,shein(6000),t0,flat)
  assert.deepEqual([config(b),verdictOf(b,600),asked],[undefined,'ask',[12]])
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
  await find(b,701,shein(7100),t0+2*m,async()=>({answer:'follow'}))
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
  assert.deepEqual([config(c),c.rows.get('rival-train-clothes').waiting.map(w=>[w.id,w.v,w.pace])],[undefined,[['803',6,200]]])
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

test('recherche : mes robes les plus vendues d’abord, relues une fois par jour ; puis les annonces qui ressemblent au modèle, jamais une vraie marque',async()=>{
  const sold=[...Array(3)].map(()=>({title:'Robe patineuse velours côtelé bordeaux',sku:'A'})).concat({title:'Jupe tulle plumetis noire longue',sku:'B'},{title:'Lampe champignon orange',sku:'C'})
  const b=base(sold)
  assert.match((await rivalNext(b.db,pc,lane,t0)).scout.text,/^robe patineuse velours/)
  const [top]=shein(1),item=(id,more)=>({...top,id:String(id),title:'Robe midi '+id,...more})
  await rivalScout(b.db,pc,{kind:'search',lane:'clothes',items:[item(1,{state:'Très bon état',likes:90}),item(2,{likes:3}),item(3,{brand:'Zara',likes:99}),item(4,{brand:'SHEIN',likes:5}),item(5,{price:12}),item(6,{title:'Lampe',size:''}),item(7,{title:'T.L Robe midi 7',state:'Très bon état',likes:1}),item(8,{brand:'',likes:50})]},t0)
  // Le modèle entier d'abord (marque inventée, taille dans le titre, très bon état), puis à égalité les plus aimées ; sans marque, après.
  assert.deepEqual(b.rows.get('rival-scout-clothes').ads.map(a=>a.id),['7','1','4','2','8'])
  b.rows.set('rival-scout-clothes',{on:true})
  assert.match((await rivalNext(b.db,pc,lane,t0+m)).scout.text,/^jupe tulle/);assert.equal(b.asked.length,1)
  assert.ok(!b.rows.get('rival-scout-ideas-clothes').ideas.some(i=>/lampe/.test(i.q)))
  // Les vendeurs écartés par l'ancienne note sont oubliés ; ceux déjà suivis, non.
  b.rows.set('rival-scout-seen-clothes',{ads:['9'],sellers:[['1','no'],['2','followed']]});b.rows.set('rival-scout-clothes',{on:true,ads:[{id:'50',q:''}]})
  await rivalNext(b.db,pc,lane,t0+2*m);await rivalScout(b.db,pc,{kind:'ad',lane:'clothes',seller:'1',text:''},t0+2*m)
  assert.deepEqual(b.rows.get('rival-scout-clothes').sellers.map(s=>s.id),['1'])
})

// 02/01/2027 au soir, sa demande : « je veux que le robot trouve plus de comptes selfie ».
test('comptes jeunes : quelques ventes seulement, ses photos sont quand même montrées à l’IA, et seul le style selfie le fait suivre',async()=>{
  const b=base(),few=reviews.slice(0,5),never=async()=>{throw Error('pas d’IA pour ce vendeur')},seen=id=>b.rows.get('rival-scout-seen-clothes')?.sellers.find(s=>s[0]===String(id))
  assert.deepEqual([trainPace.young,trainPace.sales,judgeClothes({items:shein(6990),reviews:few},learn([])).verdict],[3,10,'dead'])
  // 5 évaluations, l'habit porté sur ses photos : suivi, marqué selfie, montré pour son avis.
  await find(b,700,shein(7000),t0,async()=>({answer:'follow',selfie:true}),few)
  const found=config(b).accounts[0].found
  assert.deepEqual([verdictOf(b,700),ids(config(b).accounts),found.selfie,found.sales,found.busy,found.auto,b.rows.get('rival-scout-clothes').today.looks],['followed',['700'],true,5,undefined,undefined,1])
  // Photos à plat, ou IA qui dit « à écarter » : écarté comme avant, et noté vu.
  await find(b,701,shein(7100),t0+m,async()=>({answer:'follow'}),few);await find(b,702,shein(7200),t0+2*m,async()=>({answer:'out'}),reviews.slice(0,3))
  assert.deepEqual([seen(701),seen(702),ids(config(b).accounts)],[['701','dead'],['702','dead'],['700']])
  // 2 évaluations : pas regardé. Vraies marques : jamais montré à l'IA, même jeune.
  await find(b,703,shein(7300),t0+3*m,never,reviews.slice(0,2));await find(b,704,shein(7400).map(i=>({...i,brand:'Zara'})),t0+4*m,never,few)
  assert.deepEqual([seen(703),ids(config(b).accounts)],[['703','dead'],['700']])
  // L'IA n'a pas vu ses photos (saturée, ou soixante regards déjà faits aujourd'hui) : il n'est pas noté comme vu, une autre
  // recherche le retrouvera. La liste des derniers vendeurs regardés le dit quand même écarté.
  await find(b,705,shein(7500),t0+5*m,async()=>({answer:'later'}),few);assert.deepEqual([seen(705),b.rows.get('rival-scout-clothes').recent[0].verdict],[undefined,'dead'])
  await find(b,706,shein(7600),t0+6*m,async()=>({answer:'follow',waiting:true}),few);assert.equal(seen(706),undefined)
  await find(b,707,shein(7700),t0+7*m,never,few,{...b.rows.get('rival-scout-clothes').today,looks:scoutPace.looks});assert.equal(seen(707),undefined)
  assert.deepEqual(ids(config(b).accounts),['700'])
  // Les vendeurs écartés « pas assez de ventes » avant cette règle sont oubliés une fois : une annonce d'eux les rouvre. Les autres, non.
  b.rows.set('rival-scout-seen-clothes',{v:5,ads:['9'],sellers:[['801','dead'],['802','mix'],['803','followed'],['804','cheap']]})
  for(const [k,id] of ['801','802','804'].entries()){
    b.rows.set('rival-scout-clothes',{on:true,ads:[{id:String(90+k),q:''}]})
    await rivalNext(b.db,pc,lane,t0+(20+k)*m);await rivalScout(b.db,pc,{kind:'ad',lane:'clothes',seller:id,text:''},t0+(20+k)*m)
    assert.deepEqual(b.rows.get('rival-scout-clothes').sellers.map(s=>s.id),id==='801'?['801']:[],id)
  }
  // Une fois la liste réécrite (v6), un vendeur écarté « pas assez de ventes » reste écarté.
  await find(b,708,shein(7800),t0+30*m,never,reviews.slice(0,2));const kept=b.rows.get('rival-scout-seen-clothes')
  assert.deepEqual([kept.v,kept.ads,kept.sellers],[6,['9'],[['802','mix'],['803','followed'],['804','cheap'],['708','dead']]])
  b.rows.set('rival-scout-clothes',{on:true,ads:[{id:'99',q:''}]})
  await rivalNext(b.db,pc,lane,t0+31*m);await rivalScout(b.db,pc,{kind:'ad',lane:'clothes',seller:'708',text:''},t0+31*m)
  assert.deepEqual(b.rows.get('rival-scout-clothes').sellers,[])
})

test('recherches : les robes et les habits des comptes selfie passent devant, et une recherche déjà faite est refaite une fois',async()=>{
  const b=base(),piece=(id,title,likes)=>({id:String(id),title,brand:'',size:'M',price:32.99,likes,image:picture(id),sold:false})
  const ideas=()=>b.rows.get('rival-scout-ideas-clothes').ideas.filter(i=>!i.seed).map(({key,...i})=>i)
  assert.deepEqual(['Robe longue','robes d’été','Garde-robe capsule','Top dérobé','Pull'].map(isDress),[true,true,true,false,false])
  // Un pantalon vendu trois fois et très aimé, une robe vendue deux fois, un top et une robe de comptes selfie vendus une fois.
  await scoutIdeas(b.db,[],[1,2,3].map(n=>piece(n,'Pantalon large fluide taille haute',99)))
  await scoutIdeas(b.db,[],[piece(4,'Robe longue satinée dos nu',90),piece(5,'Robe longue satinée dos nu',80)])
  await scoutIdeas(b.db,[],[piece(6,'Top dentelle manches longues',2),piece(7,'Robe courte fleurie volants',1)],{selfie:true})
  await scoutIdeas(b.db,[],[{...piece(8,'Lampe champignon chromée rechargeable',50),size:''}],{selfie:true})
  assert.deepEqual(ideas(),[{q:'pantalon large fluide taille',likes:99,n:3},{q:'robe longue satinée dos',likes:90,n:2},{q:'top dentelle manches longues',likes:2,selfie:true},{q:'robe courte fleurie volants',likes:1,selfie:true}])
  assert.deepEqual(b.rows.get('rival-scout-ideas').ideas.filter(i=>!i.seed).map(({key,...i})=>i),[{q:'lampe champignon chromée rechargeable'}],'les objets ne changent pas')
  // La robe du compte selfie d'abord ; puis la robe et le top selfie (à égalité, la plus vendue) ; le pantalon, pourtant le plus vendu, en dernier.
  b.rows.set('rival-scout-clothes',{on:true});const asked=[]
  for(let k=0;k<4;k++){asked.push((await rivalNext(b.db,pc,lane,t0+k*m)).scout.text.split(' ').slice(0,2).join(' '));await rivalScout(b.db,pc,{kind:'search',lane:'clothes',items:[]},t0+k*m)}
  assert.deepEqual(asked,['robe courte','robe longue','top dentelle','pantalon large']);assert.ok(ideas().every(i=>i.used))
  // Dans les résultats d'une recherche, les robes sont ouvertes avant le reste, même moins aimées.
  const shown=[{...piece(31,'Top côtelé beige',90),brand:''},{...piece(32,'Robe pull col roulé',3),brand:''},{...piece(33,'Jupe plissée longue',50),brand:''},{...piece(34,'Robe bohème fleurie',10),brand:''}]
  const kept=b.rows.get('rival-scout-ideas-clothes');b.rows.set('rival-scout-ideas-clothes',{...kept,ideas:[...kept.ideas,{q:'essai robes',key:'essai robes'}]});assert.equal((await rivalNext(b.db,pc,lane,t0+9*m)).scout.text,'essai robes')
  await rivalScout(b.db,pc,{kind:'search',lane:'clothes',items:shown},t0+9*m)
  assert.deepEqual(b.rows.get('rival-scout-clothes').ads.map(a=>a.id),['34','32','31','33'])
  // La robe, déjà cherchée, se revend chez un compte selfie : sa recherche est marquée selfie et refaite une fois. Pas deux.
  b.rows.set('rival-scout-clothes',{on:true})
  await scoutIdeas(b.db,[],[piece(9,'Robe longue satinée dos nu',10)],{selfie:true})
  assert.deepEqual(ideas().filter(i=>/^robe longue/.test(i.q)).map(i=>[!!i.used,!!i.selfie,i.n]),[[false,true,3]]);assert.equal(ideas().filter(i=>!i.used).length,1)
  assert.match((await rivalNext(b.db,pc,lane,t0+20*m)).scout.text,/^robe longue/);await rivalScout(b.db,pc,{kind:'search',lane:'clothes',items:[]},t0+20*m)
  await scoutIdeas(b.db,[],[piece(10,'Robe longue satinée dos nu',10)],{selfie:true});assert.ok(ideas().every(i=>i.used),'déjà refaite : elle ne repart pas')
})

// 02/01/2027, sa demande : « dès que l'IA de Gemini est atteinte, celle de Muse prend le relais, avec un contrôle sur le crédit ».
test('Gemini au quota : Muse regarde les photos à sa place, le compte selfie est suivi, et la dépense est notée',async t=>{
  const b=base(),asked=[],old={fetch:globalThis.fetch,g:process.env.gemini_vinted,v:process.env.AI_GATEWAY_API_KEY}
  const back=(k,v)=>v===undefined?delete process.env[k]:process.env[k]=v
  t.after(()=>{globalThis.fetch=old.fetch;back('gemini_vinted',old.g);back('AI_GATEWAY_API_KEY',old.v);forgetFree();forgetPace()})
  forgetFree();forgetPace();process.env.gemini_vinted='cle-gemini';process.env.AI_GATEWAY_API_KEY='cle-vercel'
  let muse=true
  globalThis.fetch=async(url,init={})=>{
    const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
    if(String(url).includes('generativelanguage')){asked.push('gemini');return json({error:{message:'quota'}},429)}
    if(String(url).includes('ai-gateway.vercel.sh')){
      asked.push('muse');assert.equal(new Headers(init.headers).get('authorization'),'Bearer cle-vercel')
      if(!muse)return json({error:{type:'insufficient_funds'}},402)
      const n=JSON.parse(init.body).messages[0].content.filter(c=>c.type==='image_url').length
      return json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({photos:Array.from({length:n},(_,k)=>({n:k+1,other:false,worn:true}))})}}],usage:{cost:.0004}})
    }
    assert.match(String(url),/^https:\/\/images1\.vinted\.net\//);return new Response(Buffer.from('photo'),{headers:{'content-type':'image/jpeg'}})
  }
  const worn=from=>shein(from).map((i,k)=>({...i,title:i.title+' '+['noire','rouge','verte','bleue'][k%4]}))
  const seller=async(id,now)=>{
    b.rows.set('rival-scout-clothes',{...b.rows.get('rival-scout-clothes'),on:true,sellers:[{id:String(id),q:'robe'}],ads:[]});await rivalNext(b.db,pc,lane,now)
    await rivalScout(b.db,pc,{kind:'seller',lane:'clothes',login:'v'+id,items:worn(id*10),reviews:reviews.slice(0,5)},now)
  }
  // Un compte jeune : Gemini dit « quota atteint », Muse voit l'habit porté sur ses photos. Il est suivi comme compte selfie.
  await seller(900,t0)
  assert.deepEqual([asked.splice(0),ids(config(b).accounts),config(b).accounts[0].found.selfie],[['gemini','muse'],['900'],true])
  assert.deepEqual(b.rows.get('rival-photo-muse'),{month:'2026-12',usd:.0004,n:0,rest_until:null,looks:1,looks_usd:.0004})
  // Dans le quart d'heure, Gemini n'est pas redemandé.
  await seller(901,t0+5*m);assert.deepEqual([asked.splice(0),ids(config(b).accounts),b.rows.get('rival-photo-muse').looks],[['muse'],['900','901'],2])
  // Plafond des regards atteint : Muse n'est plus appelée, le vendeur n'est ni suivi ni noté comme vu (il sera retrouvé).
  b.rows.set('rival-photo-muse',{...b.rows.get('rival-photo-muse'),looks_usd:musePace.looks})
  await seller(902,t0+6*m);assert.deepEqual([asked.splice(0),ids(config(b).accounts),verdictOf(b,902)],[[],['900','901'],undefined])
  // Solde Vercel vide : noté, Muse se repose une heure, rien n'est suivi à l'aveugle.
  b.rows.set('rival-photo-muse',{...b.rows.get('rival-photo-muse'),looks_usd:.0008});muse=false
  await seller(903,t0+7*m);assert.deepEqual([asked.splice(0),ids(config(b).accounts),b.rows.get('rival-photo-muse').rest_until],[['muse'],['900','901'],new Date(t0+7*m+musePace.closed).toISOString()])
  await seller(904,t0+8*m);assert.deepEqual(asked.splice(0),[],'pendant la pause, ni Gemini ni Muse')
  // La relecture d'un compte déjà suivi passe par le même relais : elle part toute seule à la lecture de son dressing.
  muse=true;b.rows.set('rival-photo-muse',{...b.rows.get('rival-photo-muse'),rest_until:null})
  await rivalReport(b.db,pc,{id:'900',lane:'clothes',login:'v900',count:12,items:worn(9000)},t0+h)
  const looked=()=>b.rows.get('rival-review')?.accounts?.['900']
  for(let k=0;k<200&&!looked();k++)await new Promise(r=>setTimeout(r,10))
  assert.deepEqual([looked().n,looked().worn,asked.splice(0),b.rows.get('rival-photo-muse').looks],[8,8,['gemini','muse'],3])
})

test('lecture d’un compte suivi : les habits aimés d’un compte selfie donnent des recherches qui passent devant',async()=>{
  const b=base(),liked=(from,title)=>shein(from).map((i,k)=>({...i,title:title+' '+['satin','dentelle','velours'][k%3],likes:20+k}))
  await saveRivals(b.db,{action:'rival-add',links:[77,78,79].map(link).join('\n')},t0)
  // 77 : trouvé « selfie » par le robot. 78 : l'IA a vu l'habit porté en relisant ses photos. 79 : photos à plat.
  b.rows.set('rival-config',{...config(b),accounts:config(b).accounts.map(a=>a.id==='77'?{...a,found:{at:new Date(t0).toISOString(),selfie:true}}:a)})
  b.rows.set('rival-review',{accounts:{78:{n:8,other:0,worn:6},79:{n:8,other:0,worn:1}}})
  const flagged=()=>Object.fromEntries(b.rows.get('rival-scout-ideas-clothes').ideas.filter(i=>!i.seed).map(i=>[i.q.split(' ').slice(0,2).join(' '),!!i.selfie]))
  // Première lecture : le site ne sait pas encore que le compte vend des habits. Dès la suivante, ses recherches sont marquées.
  for(const [id,title] of [['77','Robe longue fendue'],['78','Combinaison pantalon fluide'],['79','Jupe plissée courte']]){
    await rivalReport(b.db,pc,{id,login:'v'+id,count:12,items:liked(Number(id)*100,title)},t0)
    await rivalReport(b.db,pc,{id,login:'v'+id,count:12,items:liked(Number(id)*100,title)},t0+2*h)
  }
  assert.deepEqual(flagged(),{'robe longue':true,'combinaison pantalon':true,'jupe plissée':false})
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
  const lone=shein(1).map(({state,...i},k)=>({...i,title:'Robe '+kinds[k]+' '+kinds[(k+5)%12]+' '+kinds[(k+7)%12],brand:k<2?'Zara':''}))
  assert.deepEqual(hot(lone),['no',false])
  assert.deepEqual(hot(lone.map(i=>({...i,brand:i.brand||'Maison Rosa'}))),['no',true],'une marque inventée qui revient : ce signe suffit')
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
  assert.deepEqual([seen.v,seen.ads,seen.sellers.map(s=>s[0]).sort()],[6,['5','6'],['811','812','813','817']],'« no », « doubt » et « dead » seront rejugés ; les annonces vues restent vues')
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

// Le modèle de son concurrent (02/01/2027) : une seule taille, trois marques inventées, la taille dans chaque titre, tout en « Très bon état ».
const pieces=['Robe Mini D’été','Pantalon Large Fluide','Blouse Corset Romantique','Ensemble Jupe Plissée'],maison=['Syndie','Sirnie','Joldorine']
const copy=(from,n=12)=>Array.from({length:n},(_,k)=>({id:String(from+k),title:'T.L '+pieces[k%4]+' '+maison[k%3]+' '+k,brand:maison[k%3],size:'L',price:41+k,likes:8,image:picture(from+k),sold:false,state:'Très bon état'}))

test('modèle de son concurrent : une seule taille, des marques inventées qui reviennent, la taille dans les titres, tout en « Très bon état »',()=>{
  const seen=signsOf(copy(1),{known:[],ready:false})
  assert.deepEqual(['labels','onesize','sized','mint','used','fresh','brands','nobrand','sizes'].map(k=>seen[k]),[true,true,true,true,false,false,false,true,false])
  const but=change=>signsOf(copy(1).map((i,k)=>({...i,...change(i,k)})))
  // De vraies marques : une garde-robe à sa taille, déjà portée.
  const real=but((i,k)=>({brand:['Zara','Mango','H&M'][k%3]}))
  assert.deepEqual(['labels','onesize','mint','used'].map(k=>real[k]),[false,false,false,true])
  // Une marque différente par habit, ou aucune : pas des marques qui reviennent. La taille dans les titres suffit alors à
  // reconnaître le modèle (le sien) ; sans elle, ce sont des habits portés.
  for(const brand of [(i,k)=>({brand:'Marque'+k}),()=>({brand:''})]){
    const s=but(brand);assert.deepEqual([s.labels,s.mint,s.used,s.onesize],[false,true,false,true])
    const plainTitle=but((i,k)=>({...brand(i,k),title:'Robe longue fleurie '+k}));assert.deepEqual([plainTitle.mint,plainTitle.used],[false,true])
  }
  assert.equal(but((i,k)=>({title:'Robe longue fleurie '+k})).mint,true,'des marques inventées suffisent, sans la taille dans les titres')
  // Une vraie marque sur douze habits passe ; deux, non.
  assert.equal(but((i,k)=>({brand:k<1?'Zara':''})).mint,true);assert.deepEqual((s=>[s.mint,s.used])(but((i,k)=>({brand:k<2?'Zara':''}))),[false,true])
  // SHEIN écrit comme marque n'est pas une marque inventée.
  assert.equal(but(()=>({brand:'SHEIN'})).labels,false)
  // Six noms au plus ; et six habits sur dix au moins avec une marque inventée.
  assert.equal(but((i,k)=>({brand:'Nom'+k%7})).labels,false);assert.equal(but((i,k)=>({brand:'Nom'+k%6})).labels,true)
  assert.equal(signsOf(copy(1,14).map((i,k)=>({...i,brand:'Nom'+k%7}))).labels,false,'sept noms, même quand chacun revient')
  assert.equal(but((i,k)=>({brand:k<7?i.brand:''})).labels,false);assert.equal(but((i,k)=>({brand:k<8?i.brand:''})).labels,true)
  // Chaque nom revient : cinq noms pour huit habits, ce sont des marques au hasard ; quatre, des marques maison.
  assert.equal(but((i,k)=>({brand:k<8?'Nom'+k%5:''})).labels,false);assert.equal(but((i,k)=>({brand:k<8?'Nom'+k%4:''})).labels,true)
  // Une autre taille sur un habit sur dix passe ; davantage, non.
  assert.equal(but((i,k)=>({size:k<9?'L':'M'})).onesize,false);assert.equal(but((i,k)=>({size:k<10?'L':'M'})).onesize,true)
  assert.equal(but(()=>({size:'L / 40 / 12'})).onesize,true)
  // Un autre état sur un habit sur dix passe ; davantage, c'est de nouveau « déjà portés ».
  assert.equal(but((i,k)=>({state:k<1?'Bon état':i.state})).mint,true)
  const worn=but((i,k)=>({state:k<2?'Bon état':i.state}));assert.deepEqual([worn.mint,worn.used],[false,true])
  const blind=signsOf(copy(1).map(({state,...i})=>i));assert.deepEqual(['mint','used'].filter(k=>k in blind),[],'état inconnu : ni pour ni contre')
  // La taille dans le titre : « T.L », « T XXL », « taille XS », « T 38 » ; pas « t-shirt », « taille haute », ni une lettre seule.
  const titled=title=>but(()=>({title})).sized
  for(const t of ['T.L Robe Mini','robe - Zindie - T XXL - comme neuf','Robe maille noir · taille XS','t xs - robe - soirée','T 38 robe longue','Robe - Taille L - soirée','T.M robe Asymétrique'])assert.equal(titled(t),true,t)
  for(const t of ['Robe t-shirt longue','Robe satin blanc L','Robe tulle longue','Robe taille haute','Robe taille standard','Robe et manteau','Robe en tricot M','Robe bustier court L'])assert.equal(titled(t),false,t)
  assert.equal(but((i,k)=>({title:k<7?i.title:'Robe longue fleurie '+k})).sized,false);assert.equal(but((i,k)=>({title:k<8?i.title:'Robe longue fleurie '+k})).sized,true)
  // Moins de six habits : trop peu pour parler de modèle.
  assert.deepEqual((s=>[s.labels,s.onesize])(signsOf(copy(1,5))),[false,false]);assert.equal(signsOf(copy(1,5).map((i,k)=>({...i,brand:maison[k%2]}))).labels,false)
 assert.deepEqual((s=>[s.labels,s.onesize])(signsOf(copy(1,6))),[true,true])
})

test('modèle de son concurrent : suivi d’office dès dix ventes, sans « beaucoup de ventes » ni bonne note ; une garde-robe ne passe pas',async()=>{
  const cold={weights:Object.fromEntries(Object.keys(signs).map(k=>[k,0])),limit:50},busy=Array(20).fill('il y a 6 jours')
  const hot=(items,said=reviews)=>(r=>[r.verdict,r.hot])(judgeClothes({items,reviews:said},cold)),two=(i,k)=>({...i,size:k%2?'L':'M'})
  assert.deepEqual(hot(copy(1)),['no',true])
  assert.deepEqual(hot(copy(1),reviews.slice(1)),['dead',false],'neuf ventes : pas assez')
  assert.deepEqual(hot(copy(1).map(i=>({...i,state:'Neuf sans étiquette'}))),['no',true],'marques inventées et une seule taille, même en neuf')
  assert.deepEqual(hot(copy(1).map(two)),['no',false],'deux tailles et dix ventes')
  // Son propre modèle : sans marque, la taille dans chaque titre, tout en « Très bon état », une taille.
  const mine=copy(1).map((i,k)=>({...i,brand:'',title:'Robe longue satinée dos nu '+k+' taille L',size:'L / 40 / 12'})),untitled=i=>({...i,title:i.title.replace(/ taille L$/,'')})
  assert.deepEqual(hot(mine),['no',true]);assert.deepEqual(hot(mine.map(untitled)),['no',false],'sans marque ni taille dans les titres')
  assert.deepEqual(hot(mine.map((i,k)=>({...i,brand:k<2?'Zara':''}))),['no',false],'de vraies marques')
  assert.deepEqual(hot(mine.map((i,k)=>({...i,state:k<2?'Bon état':i.state}))),['no',false],'des habits en « Bon état »')
  assert.match(judgeClothes({items:mine,reviews},learn([])).why.join(', '),/tout en « Très bon état », sans vraie marque/)
  assert.deepEqual(hot(copy(1).map(i=>({...i,price:12}))),['cheap',false])
  // Beaucoup de ventes : le « tout en Très bon état » du modèle ne compte plus comme des habits portés.
  assert.deepEqual(hot(copy(1).map(two),busy),['no',true])
  assert.deepEqual(hot(mine.map(two),busy),['no',true]);assert.deepEqual(hot(mine.map(two).map(untitled),busy),['no',false],'très bon état sans marque ni taille dans les titres : des habits portés')
  assert.deepEqual(hot(own(1),busy),['no',false],'une garde-robe reste une garde-robe')
  // Les raisons, dites en clair, les plus lourdes d'abord.
  assert.deepEqual(judgeClothes({items:copy(1),reviews},learn([])).why.slice(0,2),['quelques marques inventées qui reviennent','une seule taille pour tout le compte'])
  // Du début à la fin : trouvé par le robot, suivi sans entraînement ni IA.
  const b=base();await find(b,701,copy(7000),t0,async()=>{throw Error('aucune IA')})
  assert.deepEqual([ids(config(b).accounts),verdictOf(b,701)],[['701'],'followed'])
  assert.match(config(b).accounts[0].found.why.join(', '),/une seule taille pour tout le compte/)
})

test('modèle de son concurrent : les comptes en attente écartés comme « déjà portés », et ceux notés trop bas, sont rejugés une fois',async()=>{
  const b=base(),waiting=(id,v,used)=>({v,id,login:'v'+id,q:'robe',sales:12,photos:[],signs:{busy:false,used,ready:false}})
  b.rows.set('rival-train-clothes',{answers:[],waiting:[waiting('821',4,true),waiting('822',4,false),waiting('823',6,true)]})
  b.rows.set('rival-scout-seen-clothes',{v:4,ads:['5'],sellers:[['821','ask'],['822','ask'],['823','ask'],['824','no'],['825','doubt'],['826','dead']]})
  const {scout}=await rivalNext(b.db,pc,lane,t0);assert.deepEqual([scout.kind,scout.id],['seller','821'])
  assert.deepEqual(b.rows.get('rival-train-clothes').waiting.map(w=>w.id),['822','823'],'seul le compte « déjà porté » d’avant le modèle est relu')
  await rivalScout(b.db,pc,{kind:'seller',lane:'clothes',login:'v821',items:copy(8210),reviews},t0)
  assert.deepEqual([ids(config(b).accounts),verdictOf(b,821)],[['821'],'followed'])
  const seen=b.rows.get('rival-scout-seen-clothes')
  assert.deepEqual([seen.v,seen.ads,seen.sellers.map(s=>s[0]).sort()],[6,['5'],['821','822','823']],'« no », « doubt » et « dead » seront rejugés ; les annonces vues restent vues')
  assert.notEqual((await rivalNext(b.db,pc,lane,t0+m)).scout?.kind,'seller')
  // Une fois rejugés avec le modèle, un « no » reste vu : son vendeur n'est plus rouvert. Avant le modèle, il l'était.
  for(const [v,again] of [[5,[]],[4,['1']]]){
    const c=base();c.rows.set('rival-scout-seen-clothes',{v,ads:['9'],sellers:[['1','no']]});c.rows.set('rival-scout-clothes',{on:true,ads:[{id:'50',q:''}]})
    await rivalNext(c.db,pc,lane,t0);await rivalScout(c.db,pc,{kind:'ad',lane:'clothes',seller:'1',text:''},t0)
    assert.deepEqual([(c.rows.get('rival-scout-clothes').sellers||[]).map(s=>s.id),c.rows.get('rival-scout-seen-clothes').ads],[again,['9']],'v'+v)
  }
})

test('recherche : une annonce qui ressemble au modèle vaut plus de points',()=>{
  const ad=more=>modelAd({title:'Robe longue',brand:'',state:'',...more})
  assert.deepEqual([ad({}),ad({brand:'Zindie'}),ad({brand:'SHEIN'}),ad({brand:'Zara'}),ad({title:'T.L Robe'}),ad({state:'Très bon état'}),ad({state:'Neuf avec étiquette'}),ad({state:'Bon état'})],[1,2,2,0,2,2,2,1])
  assert.equal(ad({brand:'Zindie',title:'robe - Zindie - T XXL - comme neuf',state:'Très bon état'}),4);assert.equal(modelAd({}),1)
})

test('remise à zéro des vêtements : d’abord le compte seul, puis comptes, annonces et ventes effacés ; les articles, ses réponses et ses « Pas bon » restent',async()=>{
  const b=base(),day='2026-12-30',at=k=>new Date(t0+k*m).toISOString(),robe=(id,k)=>({id:String(id),title:'Robe longue satinée '+id,size:'M',price:30,at:at(k)}),lampe={id:'900',title:'Lampe champignon chromée',size:'',price:30,at:at(1)}
  await saveRivals(b.db,{action:'rival-add',links:[77,78,79,80].map(link).join('\n')},t0)
  for(const [id,items] of [['77',shein(7700)],['78',own(7800)],['80',copy(8000)],['79',shein(7900).map(i=>({...i,title:'Lampe champignon chromée',size:''}))]])await rivalReport(b.db,pc,{id,login:'v'+id,count:12,items},t0)
  await saveRivals(b.db,{action:'rival-train',id:'77',good:true},t0+m);await saveRivals(b.db,{action:'rival-train',id:'78',good:false},t0+m)
  b.rows.set('rival-log:77:'+day,{id:'77',day,sold:[robe(1,1),robe(2,2),{...lampe,id:'901'}]});b.rows.set('rival-log:79:'+day,{id:'79',day,sold:[robe(3,3),lampe]});b.rows.set('rival-log:78:'+day,{id:'78',day,sold:[robe(4,1)]});b.rows.set('rival-log:770:'+day,{id:'770',day,sold:[robe(5,1)]})
  for(const id of [77,79])b.rows.get('rival-state:'+id%64).accounts[id].days=[day]
  b.rows.set('rival-state',{due:{77:[1,1,1],79:[1,1],80:[1,1,1]}})
  // Deux comptes sortis faute de ventes : un de vêtements, un d'objets.
  b.rows.get('rival-config').retired=['81','82'];b.rows.set('rival-state:'+81%64,{accounts:{81:{off:true,clothes:true}}});b.rows.set('rival-state:'+82%64,{accounts:{82:{off:true}}})
  b.rows.set('rival-train-clothes',{...b.rows.get('rival-train-clothes'),waiting:[{v:5,id:'801',login:'v801',q:'robe',sales:12,photos:[],signs:{}}],examples:['80']})
  b.rows.set('rival-scout-clothes',{on:false,ads:[{id:'50',q:''}],sellers:[{id:'60',q:''}],today:{day,searches:4}});b.rows.set('rival-scout-seen-clothes',{v:5,ads:['9'],sellers:[['60','dead']],handed:['61']})
  b.rows.set('rival-scout-ideas-clothes',{ideas:[{q:'robe vieille idée',key:'idee robe vieille'}],known:['robe']});b.rows.set('rival-scout-seen',{ads:['8'],sellers:[['70','small']]})
  assert.deepEqual([ids(config(b).accounts),config(b).kept,config(b).rejected],[['77','79','80'],['77'],['78']])
  // Sans « sure » : rien ne bouge, la réponse dit ce qui partirait.
  const before=JSON.stringify([...b.rows])
  assert.deepEqual(await saveRivals(b.db,{action:'rival-reset-clothes'},t0+10*m),{reset:false,accounts:2,kept:1,articles:3,objects:1,waiting:1})
  assert.deepEqual(await saveRivals(b.db,{action:'rival-reset-clothes',sure:'oui'},t0+10*m),{reset:false,accounts:2,kept:1,articles:3,objects:1,waiting:1},'seul « sure: true » efface')
  assert.equal(JSON.stringify([...b.rows]),before)
  assert.deepEqual(await saveRivals(b.db,{action:'rival-reset-clothes',sure:true},t0+10*m),{reset:true,accounts:2})
  assert.deepEqual([ids(config(b).accounts),config(b).kept,config(b).rejected,config(b).clothes_from],[['79'],[],['78'],at(10)]);assert.deepEqual(config(b).retired,['82'])
  assert.deepEqual([...b.rows.keys()].filter(k=>/^rival(-log)?:\d/.test(k)).sort(),['rival-log:770:'+day,'rival-log:79:'+day,'rival:79'],'leurs annonces et leurs ventes sont effacées ; un autre compte au numéro voisin, non')
  const summaries=Object.assign({},...[...b.rows].filter(([k])=>/^rival-state:/.test(k)).map(([,v])=>v.accounts))
  assert.deepEqual([Object.keys(summaries).sort(),summaries[78],Object.keys(b.rows.get('rival-state').due)],[['78','79','82'],{off:true,rejected:true,clothes:true},['79']])
  // Le robot des vêtements repart de rien ; celui des articles n'a rien perdu. Ses réponses restent.
  const train=b.rows.get('rival-train-clothes'),scout=b.rows.get('rival-scout-clothes')
  assert.deepEqual([train.waiting,train.examples,train.answers.map(a=>[a.id,a.good])],[[],[],[['77',true],['78',false]]])
  assert.deepEqual([scout.on,scout.ads,scout.sellers,scout.today,b.rows.get('rival-scout-seen-clothes'),b.rows.get('rival-scout-ideas-clothes')],[false,[],[],{day,searches:4},{v:5,ads:[],sellers:[]},{ideas:[],known:[]}])
  assert.deepEqual(b.rows.get('rival-scout-seen'),{ads:['8'],sellers:[['70','small']]})
  // L'onglet : la lampe reste ; la robe vendue avant par un compte d'articles n'est plus montrée, celle vendue après, si.
  const sold=async()=>(await listRivals(b.db,'today',t0+20*m)).accounts.map(a=>[a.id,a.sold.map(i=>i.id)])
  assert.deepEqual(await sold(),[['79',['900']]])
  b.rows.set('rival-log:79:'+day,{id:'79',day,sold:[robe(3,3),lampe,robe(6,10),robe(7,15)]});assert.deepEqual(await sold(),[['79',['7','6','900']]])
  assert.equal(b.rows.get('rival-log:79:'+day).sold.length,4,'rien n’est effacé chez les comptes d’articles')
  // Le robot ne relit plus un compte sorti ; « Pas bon » reste refusé, un ancien compte retrouvé est rejugé comme un nouveau.
  assert.deepEqual(await rivalReport(b.db,pc,{id:'77',login:'v77',count:12,items:shein(7700)},t0+20*m),{saved:false,check:[]})
  await find(b,78,copy(7850),t0+21*m);assert.deepEqual([ids(config(b).accounts),config(b).rejected],[['79'],['78']])
  await find(b,80,copy(8000),t0+22*m);assert.deepEqual([ids(config(b).accounts),config(b).clothes_from],[['79','80'],at(10)])
  // Relancée : plus rien à sortir d'avant, le nouveau compte partirait à son tour.
  assert.deepEqual(await saveRivals(b.db,{action:'rival-reset-clothes'},t0+30*m),{reset:false,accounts:1,kept:0,articles:2,objects:0,waiting:0})
})

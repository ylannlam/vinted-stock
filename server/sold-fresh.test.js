import test from 'node:test'
import assert from 'node:assert/strict'
import {phoneJob,phonePace,phoneResult,phoneView} from './rival-phone.js'
import {addDropLinks} from './sold-drops.js'
import {temuSkuOrders} from './temu-orders.js'
import {arrivalInfo,toBuy,withTemuArrivals} from '../src/lib/packing.js'
import {cheaper,freshKey,freshPace,goodsIn} from './sold-fresh.js'

// Données inventées. Une base en mémoire : réglages, ventes et annonces.
const at=(row,key)=>key.split(/->>?/).reduce((v,k)=>v?.[k],row)
function base({orders=[],drafts=[]}={}){
  const rows=new Map(),broken=new Set(),reads=[]
  const tables={scalency_records:()=>orders,listing_drafts:()=>drafts,scalency_settings:()=>[...rows].map(([id,value])=>({id,value}))}
  return {rows,orders,drafts,broken,reads,db:{from(name){
    let list=tables[name](),one=false,pick=r=>r;reads.push(name)
    // Comme la vraie base : seules les colonnes demandées reviennent, sous leur nom court.
    const q={select(cols){if(cols?.includes(':payload'))pick=r=>Object.fromEntries(cols.split(',').map(c=>c.split(':')).map(([k,path])=>[k,at(r,path)??null]));return q},order:()=>q,limit:()=>q,range:()=>q,not:()=>q,maybeSingle(){one=true;return q},
      eq(k,v){if(broken.has(v))broken.add('!'+v);list=list.filter(r=>String(at(r,k))===String(v));return q},in(k,v){list=list.filter(r=>v.map(String).includes(String(at(r,k))));return q},
      gte(k,v){list=list.filter(r=>at(r,k)>=v);return q},
      upsert:async r=>{for(const x of [].concat(r))rows.set(x.id,structuredClone(x.value));return {error:null}},
      then:(ok,ko)=>Promise.resolve(broken.has(name)||[...broken].some(b=>b[0]==='!'&&broken.delete(b))?{data:null,error:Object.assign(Error('base'),{code:'57014'})}:{data:structuredClone(one?list[0]??null:list.map(pick)),error:null}).then(ok,ko)}
    return q
  }}}
}
const m=60000,h=60*m,t0=Date.parse('2027-01-10T09:00:00Z'),iso=t=>new Date(t).toISOString(),png='data:image/png;base64,iVBORw0KGgo='
const oldLink='https://share.temu.com/AncienLien1',newLink='https://share.temu.com/NouveauLien2',sheinLink='https://onelink.shein.com/65/essai0000001'
const photo=n=>'https://images1.vinted.net/t/'+n+'/f800/a.jpeg?s=1'
const sku=n=>'TEMU-'+String(n).repeat(10)
const draft=(n,drop={})=>({id:'d'+n,owner_id:'moi',vinted_id:'50'+n,fields:{sku:sku(n),title:'Lampe champignon '+n,drop:{sale:'9'+n,sold:'Lampe champignon orange de chevet',kind:'articles',temu:oldLink,cost:10,source:{temu:'',sold:[photo(n)]},...drop}}})
const order=(n,more={})=>({kind:'orders',account:'lola',remote_id:String(more.id||n),sort_at:iso(more.at||t0-h),payload:{id:String(more.id||n),vinted_transaction_id:'t'+(more.id||n),order_date:iso(more.at||t0-h),status_updated_at:iso(t0),
  normalized_status:'label_sent',state:'to_order',items:[{id:'l'+(more.id||n),vinted_id:'50'+n,state:'to_order'}],...more.payload}})
const rival=[{id:'r1',day:'2027-01-10',title:'Tapis de couloir tigres verts',image:photo('r'),at:iso(t0-m),category:['Maison'],likes:5}]
const none=async()=>({}),sales=async()=>rival
const next=(b,now=t0,more={})=>phoneJob(b.db,{now,on:true,sales,orders:none,...more})
const card=(title,price,more={})=>({title,price,from:false,image:png,...more})
const yes={match:1,sure:true,same:[],words:''},no={match:0,sure:false,words:''}
// Muse : true, false, ou null quand elle est absente.
function tools(answers,muse=true,goods='601000000000002'){
  const asked=[],picked=[],tried=[]
  return {asked,picked,tried,pick:async q=>{picked.push(q);const a=answers.shift();if(a instanceof Error)throw a;return a||no},trial:async()=>{tried.push(1)},
    second:async(db,q)=>{asked.push(q.candidates[0].title);return muse===null?null:{match:muse?1:0,sure:muse}},
    request:async url=>{
      const to={[newLink]:goods,[oldLink]:'601000000000001'}[url]
      if(to)return new Response(null,{status:307,headers:{location:'https://eu.temu.com/goods.html?goods_id='+to}})
      if(url===sheinLink)return new Response('goods?data=%7B%22goods_id%22%3A%22452652038%22%7D')
      return new Response(Buffer.from('image'),{headers:{'content-type':'image/jpeg'}})
    }}
}
const saved=b=>b.rows.get(freshKey)?.items||{}
const urls=async(b,n=1,id=n)=>{const list=[{id:'v',lines:[{id:'l'+id,sku:sku(n)}]}];await addDropLinks(b.db,list);return list[0].lines[0].dropUrl}
const report=(b,job,body,ai,now=t0)=>phoneResult(b.db,{id:job.id,shop:job.shop,...body},now,ai)
// Une recherche complète dans la première appli : produits lus, puis lien copié s'il est demandé.
async function search(b,cards,ai,{link=newLink,now=t0}={}){
  const {job}=await next(b,now),answer=await report(b,job,{cards},ai,now)
  if(answer.open)await report(b,job,{link},ai,now)
  return {job,answer}
}

test('un article vendu passe avant les ventes des concurrents ; l’ancien lien sert pendant la recherche, puis le moins cher',async()=>{
  const b=base({orders:[order(1)],drafts:[draft(1)]}),{job}=await next(b)
  assert.deepEqual(job,{id:'vente:t1|l1',shop:'temu',image:photo(1)})
  assert.equal(await urls(b),oldLink,'pendant la recherche')
  const ai=tools([yes]),answer=await report(b,job,{cards:[card('Lampe champignon',7.5)]},ai)
  assert.equal(answer.open,'Lampe champignon');assert.equal(await urls(b),oldLink)
  await report(b,job,{link:newLink},ai)
  const e=saved(b)['t1|l1']
  assert.deepEqual([e.state,e.old,e.fresh,e.saved],['found',{url:oldLink,price:10},{url:newLink,price:7.5,shop:'temu',title:'Lampe champignon',goods:'601000000000002'},2.5])
  assert.equal(await urls(b),newLink);assert.deepEqual(ai.asked,['Lampe champignon']);assert.deepEqual(ai.tried,[])
  assert.equal((await next(b,t0+m)).job.id,'r1','une seule recherche par vente')
  assert.equal(b.drafts[0].fields.drop.temu,oldLink,'l’annonce garde l’ancien lien')
  assert.equal([...b.rows.keys()].some(k=>k.startsWith('rival-temu-log:')),false)
})
test('les ventes sont lues toutes les deux minutes au plus ; entre-temps la file ne bouge pas, puis une nouvelle vente y entre',async()=>{
  const b=base({orders:[order(1)],drafts:[draft(1),draft(2)]}),read=()=>b.reads.filter(n=>n==='scalency_records').length
  assert.equal((await next(b)).job.id,'vente:t1|l1');assert.equal(read(),1)
  b.orders.push(order(2,{at:t0-2*h}))
  assert.equal((await next(b,t0+80000)).job.id,'vente:t1|l1','toujours en tête');assert.equal(read(),1,'une seule lecture')
  assert.equal((await next(b,t0+freshPace.every)).job.id,'vente:t2|l2','la plus ancienne vente d’abord');assert.equal(read(),2)
  // L'autre file a sa propre lecture.
  await next(b,t0+freshPace.every,{clothes:true});assert.equal(read(),3)
})
test('le remplissage de la file garde l’article vendu en tête, et l’écran des concurrents ne le compte pas',async()=>{
  const b=base({orders:[order(1)],drafts:[draft(1)]});await next(b)
  assert.equal((await next(b,t0+phonePace.fill+m)).job.id,'vente:t1|l1')
  const v=await phoneView(b.db,t0+phonePace.fill+m);assert.deepEqual([v.ids,v.queue,v.queues],[['r1'],1,{articles:1,clothes:0}])
})
test('commencé dans la première appli, il continue dans la seconde même si la file vient d’être remplie',async()=>{
  const b=base({orders:[order(1)],drafts:[draft(1)]});await search(b,[card('Autre',3)],tools([no]))
  const {job}=await next(b,t0+phonePace.fill+m);assert.deepEqual([job.id,job.shop],['vente:t1|l1','shein'])
})
test('vêtement : SHEIN seulement, jamais Temu, et le robot des vêtements le prend',async()=>{
  const b=base({orders:[order(1)],drafts:[draft(1,{kind:'clothes'})]}),ai=tools([no,yes])
  const first=(await next(b,t0,{clothes:true})).job;assert.equal(first.shop,'shein')
  assert.equal((await next(b)).job.id,'r1','le robot des articles le laisse au robot des vêtements')
  await phoneResult(b.db,{id:first.id,shop:'shein',cards:[card('Autre',3)]},t0,{...ai,clothes:true})
  assert.deepEqual([await next(b,t0+m,{clothes:true}),saved(b)['t1|l1'].state],[{wait:300},'none'],'SHEIN ne l’a pas : la recherche s’arrête là')
})
test('vêtement resté en file avec Temu dans son ordre : il reprend sa recherche sur SHEIN seulement',async()=>{
  const b=base({orders:[order(1)],drafts:[draft(1,{kind:'clothes'})]})
  await next(b,t0,{clothes:true})
  const s=b.rows.get('rival-phone-clothes');b.rows.set('rival-phone-clothes',{...s,current:null,queue:s.queue.map(q=>({...q,order:['shein','temu'],done:['shein']}))})
  const {job}=await next(b,t0+freshPace.every,{clothes:true});assert.deepEqual([job.id,job.shop],['vente:t1|l1','shein'])
  assert.deepEqual(b.rows.get('rival-phone-clothes').queue.map(q=>[q.order,q.done]),[[['shein'],[]]])
})
test('rien de moins cher : ni Muse ni lien ; « dès », deux fois moins cher, autres pièces ou autres mesures ne comptent pas',async()=>{
  const old={title:'Lot de 2 lampes 20 cm',price:10}
  assert.equal(cheaper(old,card('Lot de 2 lampes 20 cm',9)),true)
  for(const c of [card('Lot de 2 lampes',10),card('Lot de 2 lampes',9,{from:true}),card('Lot de 2 lampes',4.9),card('Lot de 3 lampes',9),card('Lot de 2 lampes 30 cm',9),card('Lot de 2 lampes',null),null])assert.equal(cheaper(old,c),false,JSON.stringify(c))
  assert.equal(cheaper({title:'x',price:0},card('x',1)),false)
  const b=base({orders:[order(1)],drafts:[draft(1)]}),ai=tools([yes]),{answer}=await search(b,[card('Lampe champignon',11)],ai)
  assert.equal(answer.open,undefined);assert.deepEqual([saved(b)['t1|l1'].state,ai.asked],['kept',[]]);assert.equal(await urls(b),oldLink)
})
test('Muse refuse, ou ne répond pas : l’ancien lien reste ; le même produit qu’avant n’a pas besoin d’elle',async()=>{
  for(const [muse,goods,state] of [[false,undefined,'kept'],[null,undefined,'kept'],[null,'601000000000001','found']]){
    const b=base({orders:[order(1)],drafts:[draft(1)]}),ai=tools([yes],muse,goods);await search(b,[card('Lampe champignon',7.5)],ai)
    assert.equal(saved(b)['t1|l1'].state,state,muse+' '+goods);assert.equal(await urls(b),state==='found'?newLink:oldLink)
    assert.equal((await next(b,t0+m)).job.id,'r1')
  }
  assert.deepEqual(['https://www.temu.com/fr/a-g-601099123456.html','https://fr.shein.com/robe-p-12345678.html','https://www.temu.com/goods.html?goods_id=601099123456',oldLink].map(goodsIn),['601099123456','12345678','601099123456',''])
})
test('pas trouvé dans la première appli : la seconde, puis c’est tout',async()=>{
  const b=base({orders:[order(1)],drafts:[draft(1)]}),ai=tools([no,no])
  assert.equal((await search(b,[card('Autre',3)],ai)).job.shop,'temu');assert.equal((await search(b,[card('Autre',3)],ai,{now:t0+m})).job.shop,'shein')
  assert.equal(saved(b)['t1|l1'].state,'none');assert.equal((await next(b,t0+2*m)).job.id,'r1')
})
test('une panne n’est jamais un « pas trouvé » : reprise plus tard, deux fois au plus',async()=>{
  const b=base({orders:[order(1)],drafts:[draft(1)]}),ai=tools([]);let now=t0
  for(let turn=0;turn<=freshPace.again;turn++){
    for(let k=0;k<2;k++){const {job}=await next(b,now);assert.equal(job.id,'vente:t1|l1');await report(b,job,{problem:'no_photo'},ai,now);if(saved(b)['t1|l1']?.at===iso(now))break;now+=m}
    assert.deepEqual([saved(b)['t1|l1'].state,saved(b)['t1|l1'].why,saved(b)['t1|l1'].again],['failed','photo',turn]);assert.equal(await urls(b),oldLink)
    assert.equal((await next(b,now+freshPace.every+m)).job.id,'r1','le délai n’est pas passé');now+=freshPace.retry+m
  }
  assert.equal((await next(b,now)).job.id,'r1')
  const c=base({orders:[order(1)],drafts:[draft(1)]}),{job}=await next(c);await report(c,job,{problem:'phone_off'},ai)
  assert.deepEqual(saved(c),{});assert.equal(await urls(c),oldLink);assert.equal((await next(c,t0+h)).job.id,'vente:t1|l1')
})
test('lien non copié : ce n’est pas un nouveau lien d’achat',async()=>{
  const b=base({orders:[order(1)],drafts:[draft(1)]}),ai=tools([yes])
  for(const now of [t0,t0+m]){const {job}=await next(b,now);assert.ok((await report(b,job,{cards:[card('Lampe champignon',7.5)]},ai,now)).open);await report(b,job,{problem:'no_link'},ai,now)}
  assert.deepEqual([saved(b)['t1|l1'].state,saved(b)['t1|l1'].why],['failed','link']);assert.equal(await urls(b),oldLink)
  // Lien copié, mais sans numéro de produit : la commande passée avec lui ne serait pas reconnue.
  const c=base({orders:[order(1)],drafts:[draft(1)]});await search(c,[card('Lampe champignon',7.5)],tools([yes],true,'x'))
  assert.equal(saved(c)['t1|l1'].state,'failed');assert.equal(await urls(c),oldLink)
})
test('annulée, déjà expédiée, trop vieille, déjà commandée ou sans ancien prix : pas de recherche',async()=>{
  const cases=[{orders:[order(1,{payload:{normalized_status:'cancelled',state:'cancelled'}})]},{orders:[order(1,{payload:{normalized_status:'shipped',state:'shipped'}})]},{orders:[order(1,{at:t0-9*24*h})]},
    {orders:[order(1)],drafts:[draft(1,{cost:undefined})]},{orders:[order(1)],drafts:[draft(1,{temu:'https://exemple.fr/x'})]},{orders:[order(1)],drafts:[{...draft(1),fields:{sku:'REEL-1'}}]}]
  for(const c of cases){const b=base({drafts:[draft(1)],...c});assert.equal((await next(b)).job.id,'r1',JSON.stringify(c).slice(0,300));assert.deepEqual(saved(b),{})}
  const b=base({orders:[order(1)],drafts:[draft(1)]}),orders=async()=>({[sku(1)]:[{sn:'PO-1',goods:'1',line:0,at:iso(t0-m),qty:1,state:'processing'}]})
  assert.equal((await next(b,t0,{orders})).job.id,'r1');assert.equal(saved(b)['t1|l1'].state,'ordered')
  // Une vente annulée ne prend pas la commande d'une autre.
  const d=base({orders:[order(1,{id:8,at:t0-3*h,payload:{normalized_status:'cancelled',state:'cancelled'}}),order(1)],drafts:[draft(1)]})
  await next(d,t0,{orders});assert.equal(saved(d)['t1|l1']?.state,'ordered')
  // Annulée après son entrée dans la file : elle en sort.
  const c=base({orders:[order(1)],drafts:[draft(1)]});await next(c);c.orders[0].payload.normalized_status='cancelled';c.orders[0].payload.state='cancelled'
  assert.equal((await next(c,t0+freshPace.every)).job.id,'r1')
})
test('le même article vendu deux fois le même jour : une recherche, deux liens ; un autre jour, il est recherché',async()=>{
  const twin=draft(2,{sale:'91',cost:7}),b=base({orders:[order(1,{at:t0-2*h}),order(2),order(3,{at:t0-30*h})],drafts:[draft(1),twin,draft(3,{sale:'91'})]}),ai=tools([yes,yes])
  assert.equal((await search(b,[card('Lampe champignon',7.5)],ai)).job.id,'vente:t3|l3')
  assert.equal((await search(b,[card('Lampe champignon',7.5)],ai,{now:t0+m})).job.id,'vente:t1|l1')
  assert.equal((await next(b,t0+3*m)).job.id,'r1');assert.equal(ai.picked.length,2)
  assert.deepEqual([saved(b)['t2|l2'].state,saved(b)['t2|l2'].copy],['kept',true],'l’ancien prix de celui-ci est déjà plus bas')
  // Vendu hier et déjà cherché : vendu de nouveau aujourd'hui, il l'est encore.
  const d=base({orders:[order(3,{at:t0-30*h})],drafts:[draft(1),draft(3,{sale:'91'})]});await search(d,[card('Lampe champignon',7.5)],tools([yes]))
  d.orders.push(order(1));assert.equal((await next(d,t0+freshPace.every)).job.id,'vente:t1|l1')
  const c=base({orders:[order(1,{at:t0-2*h}),order(2)],drafts:[draft(1),draft(2,{sale:'91',cost:12})]});await search(c,[card('Lampe champignon',7.5)],tools([yes]))
  assert.equal((await next(c,t0+80000)).job.id,'r1','le second n’est pas cherché, même avant la prochaine lecture des ventes');await next(c,t0+freshPace.every)
  assert.deepEqual([saved(c)['t2|l2'].saved,await urls(c,2)],[4.5,newLink])
})
// Ce que dit l'écran Ventes de chaque vente, une fois les commandes Temu reliées : vrai = encore « à commander ».
async function stillToBuy(b,goods,ids,lines=goods.map(g=>({goods:g,qty:1}))){
  b.rows.set('temu-orders-goods',{d1:{goods:'601000000000001',at:iso(t0)},d2:{goods:'601000000000001',at:iso(t0)}});b.rows.set('temu-orders',{on:true,days:['2027-01-10']})
  b.rows.set('temu-orders:2027-01-10',{orders:{'PO-1':{sn:'PO-1',at:iso(t0),state:'processing',items:lines,parcels:[]}}})
  const sales=ids.map(([id,n],k)=>({id:'v'+id,date:iso(t0-h+k*m),status:'label_sent',state:'to_order',hasLabel:true,lines:[{id:'l'+id,sku:sku(n),size:'U'}]}))
  const arrivals=withTemuArrivals(new Map(),sales,await temuSkuOrders(b.db,{id:'moi'},t0+m,{resolve:null}))
  return sales.map(s=>{const buy=toBuy(s,arrivals);assert.equal(/à commander/.test(arrivalInfo(s,arrivals).label),buy);return buy})
}
test('commandé avec l’ancien lien ou avec le lien frais : la vente ne dit plus « à commander »',async()=>{
  const sold=async()=>{const b=base({orders:[order(1)],drafts:[draft(1)]});await search(b,[card('Lampe champignon',7.5)],tools([yes]));return b}
  for(const [goods,buy] of [['601000000000001',false],['601000000000002',false],['601000000000009',true]])assert.deepEqual(await stillToBuy(await sold(),[goods],[[1,1]]),[buy],goods)
})
test('deux numéros pour une annonce : une commande ne sert jamais deux ventes',async()=>{
  const b=base({orders:[order(1),order(2)],drafts:[draft(1),draft(2,{sale:'91'})]});await search(b,[card('Lampe champignon',7.5)],tools([yes]));await next(b,t0+freshPace.every)
  assert.equal(await urls(b,2),newLink)
  const old='601000000000001',fresh='601000000000002',same=[[1,1],[4,1]],two=[[1,1],[2,2]]
  for(const ids of [same,two]){
    for(const goods of [old,fresh])assert.deepEqual(await stillToBuy(b,[goods],ids),[false,true],goods)
    assert.deepEqual(await stillToBuy(b,[old,fresh],ids),[false,false],'deux articles achetés, deux ventes servies')
    assert.deepEqual(await stillToBuy(b,[fresh],ids,[{goods:fresh,qty:2}]),[false,false])
  }
  // Le lien frais mène au même produit qu'avant : compté une seule fois.
  const c=base({orders:[order(1)],drafts:[draft(1)]});await search(c,[card('Lampe champignon',7.5)],tools([yes],true,old));assert.deepEqual(await stillToBuy(c,[old],same),[false,true])
  assert.equal((await temuSkuOrders(c.db,{id:'moi'},t0+m,{resolve:null}))[sku(1)].length,1)
})
test('une lecture en panne ne bloque ni les concurrents ni l’écran Ventes',async()=>{
  const said=[],warn=console.warn;console.warn=(...a)=>said.push(a[0])
  try{
    const b=base({orders:[order(1)],drafts:[draft(1)]});b.broken.add('scalency_records');assert.equal((await next(b)).job.id,'r1')
    const c=base({orders:[order(1)],drafts:[draft(1)]});await search(c,[card('Lampe champignon',7.5)],tools([yes]));assert.equal(await urls(c),newLink)
    c.broken.add(freshKey);assert.equal(await urls(c),oldLink)
  }finally{console.warn=warn}
  assert.deepEqual(said,['sold_fresh_failed','fresh_links_failed'])
})

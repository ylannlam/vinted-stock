import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {cleanOrder,configTemuOrders,listTemuOrders,orderState,ordersJob,ordersResult,temuOrdersKey,temuOrdersPace,temuSkuOrders} from './temu-orders.js'
import {arrivalInfo,temuArrivals,withTemuArrivals} from '../src/lib/packing.js'
import {parseTemuOrders} from '../tools/shein-collector/temu-orders.mjs'

// Fausse base : la table clé/valeur du site, et les annonces préparées.
function base(drafts=[]){
  const rows=new Map(),asked=[]
  const settings=()=>{
    const q={filter:null,many:null}
    const api={select:()=>api,eq:(_c,v)=>{q.filter=v;return api},in:(_c,ids)=>{q.many=ids;return api},
      maybeSingle:async()=>({data:rows.has(q.filter)?{value:structuredClone(rows.get(q.filter))}:null,error:null}),
      upsert:async row=>{rows.set(row.id,structuredClone(row.value));return {error:null}},
      then:(ok,ko)=>Promise.resolve({data:(q.many||[]).filter(id=>rows.has(id)).map(id=>({id,value:structuredClone(rows.get(id))})),error:null}).then(ok,ko)}
    return api
  }
  const listing=()=>{const api={select:()=>api,eq:(c,v)=>{asked.push([c,v]);return api},not:(...a)=>{asked.push(a);return api},order:()=>api,limit:()=>api,then:(ok,ko)=>Promise.resolve({data:structuredClone(drafts),error:null}).then(ok,ko)};return api}
  return {db:{from:table=>table==='scalency_settings'?settings():table==='listing_drafts'?listing():assert.fail('table inattendue '+table)},rows,asked}
}
const m=60000,h=60*m,t0=Date.parse('2027-05-31T08:00:00Z'),sec=t=>Math.floor(t/1000)
// Ce que le robot reçoit pour s'arrêter aux commandes d'avant le premier jour suivi (31/12/2026, deux heures de marge).
const since=Math.floor(Date.parse('2026-12-30T22:00:00Z')/1000)
const long=(head,n)=>head+String(n).padStart(16,'0'),goods=n=>String(601000000000000+n)
// Une commande telle que le robot la rend (temu-orders.mjs).
const sent=(n,more={})=>({sn:'PO-211-'+long('1',n),time:sec(t0-2*24*h)+n,status:null,status_text:'En cours',tabs:['all'],total:'38.10',currency:'EUR',
  items:[{sn:'211-'+long('2',n),goods:goods(n),sku:'17000000000001',title:'Lampe de chevet '+n,spec:'Noir',qty:2,price:1905,image:'https://img.kwcdn.com/product/fancy/l.jpg'}],parcels:[],...more})
const parcel=(more={})=>({sn:'BG-26121U1W',no:1,status:20,status_text:'En transit',carrier:'Colissimo',tracking:'6A10000000001',delivered:false,delivered_at:0,eta_from:sec(t0+3*24*h),eta_to:sec(t0+8*24*h),goods:[goods(1)],...more})
const user={id:'u1'}

test('une commande rendue par le robot est vérifiée champ par champ ; le prix passe en euros, l’état est déduit',()=>{
  const o=cleanOrder(sent(1,{parcels:[parcel()]}),t0)
  assert.deepEqual(o,{sn:'PO-211-10000000000000001',at:new Date((sec(t0-2*24*h)+1)*1000).toISOString(),status:null,status_text:'En cours',total:38.1,currency:'EUR',
    items:[{sn:'211-20000000000000001',goods:goods(1),sku:'17000000000001',title:'Lampe de chevet 1',spec:'Noir',qty:2,price:19.05,image:'https://img.kwcdn.com/product/fancy/l.jpg'}],
    parcels:[{sn:'BG-26121U1W',no:1,status:20,status_text:'En transit',carrier:'Colissimo',tracking:'6A10000000001',delivered:false,delivered_at:null,eta_from:new Date(sec(t0+3*24*h)*1000).toISOString(),eta_to:new Date(sec(t0+8*24*h)*1000).toISOString(),goods:[goods(1)]}],state:'shipped'})
  for(const bad of [null,{},sent(1,{sn:'G123456'}),sent(1,{sn:'PO-211-1'}),sent(1,{time:0}),sent(1,{time:sec(t0)+9*24*3600}),sent(1,{time:'x'}),sent(1,{items:[]}),sent(1,{items:[{goods:'abc'}]})])assert.equal(cleanOrder(bad,t0),null)
  const odd=cleanOrder(sent(1,{total:'<b>',currency:'euro',items:[{goods:goods(1),title:'  A   B ',qty:-3,price:'x',image:'https://piege.example/a.jpg'}],parcels:[{sn:'BG-1',tracking:'6A<script>'},{sn:''}]}),t0)
  assert.deepEqual([odd.total,odd.currency,odd.items[0].title,odd.items[0].qty,odd.items[0].price,odd.items[0].image,odd.parcels.length,odd.parcels[0].tracking],[null,'','A B',1,null,'',1,'6Ascript'])
  // Ce que rend le lecteur du robot passe tel quel.
  const real=parseTemuOrders({view_orders:[{parent_order_sn:'PO-211-10000000000000009',parent_order_time:sec(t0-24*h),status_prompt:'Livré',parent_status:4,order_list:[{order_sn:'211-2',order_goods:{goods_id:601000000000009,goods_name:'Miroir',goods_price:990,goods_number:1}}],price_desc:{display_amount:'9.90',currency:'EUR'}}]})
  assert.deepEqual((({sn,state,total,items})=>[sn,state,total,items[0].price])(cleanOrder(real[0],t0)),['PO-211-10000000000000009','delivered',9.9,9.9])
})

test('état d’une commande : remboursée, annulée, retournée, livrée, impayée, expédiée, sinon en préparation',()=>{
  const s=(status_text,more={})=>orderState({status:null,status_text,parcels:[],...more})
  assert.deepEqual([s('Remboursé'),s('x',{status:6}),s('Annulée'),s('Retourné'),s('Livré'),s('x',{status:4}),s('En attente de paiement'),s('Expédié'),s('En transit'),s('En cours'),s('')],
    ['refunded','refunded','cancelled','returned','delivered','delivered','unpaid','shipped','shipped','processing','processing'])
  assert.equal(s('En cours',{parcels:[{delivered:true},{delivered:true}]}),'delivered');assert.equal(s('En cours',{parcels:[{delivered:true},{delivered:false,tracking:'6A'}]}),'shipped')
  assert.equal(s('En cours',{parcels:[{delivered:false,tracking:''}]}),'processing')
})

test('le robot demande : première lecture large, puis toutes les trois heures ; éteint ou en pause, rien',async()=>{
  const {db,rows}=base()
  assert.deepEqual(await ordersJob(db,t0),{job:{pages:temuOrdersPace.first,since}})
  assert.deepEqual(await ordersJob(db,t0+m),{wait:600},'lecture déjà demandée : pas redonnée tout de suite')
  assert.deepEqual(await ordersJob(db,t0+16*m),{job:{pages:temuOrdersPace.first,since}},'jamais rendue (robot coupé) : redonnée')
  assert.deepEqual(await ordersResult(db,{orders:[sent(1)],complete:true,pages:1},t0+17*m),{saved:true,orders:1,fresh:1})
  assert.deepEqual(await ordersJob(db,t0+18*m),{wait:3600});assert.equal(rows.get(temuOrdersKey).seen_at,new Date(t0+18*m).toISOString())
  assert.deepEqual(await ordersJob(db,t0+17*m+temuOrdersPace.every-30*m),{wait:1800})
  assert.deepEqual(await ordersJob(db,t0+17*m+temuOrdersPace.every),{job:{pages:temuOrdersPace.pages,since}},'lecture complète du jour déjà faite : lecture courte')
  assert.equal(temuOrdersPace.every,3*h)
  await configTemuOrders(db,{on:false},t0)
  assert.deepEqual(await ordersJob(db,t0+30*h),{wait:3600})
  await configTemuOrders(db,{on:true,now:true},t0)
  assert.deepEqual(await ordersJob(db,t0+30*h),{job:{pages:temuOrdersPace.first,since}},'un jour après : lecture large de nouveau')
})

test('lecture rendue : commandes rangées par jour, nouvelles comptées, changement d’état daté ; une relecture ne duplique rien',async()=>{
  const {db,rows}=base()
  await ordersResult(db,{orders:[sent(1),sent(2,{time:sec(t0-5*24*h)})],pages:1},t0)
  const keys=[...rows.keys()].filter(k=>k.startsWith(temuOrdersKey+':')).sort()
  assert.deepEqual(keys,['temu-orders:2027-05-26','temu-orders:2027-05-29'])
  const first=rows.get('temu-orders:2027-05-29').orders['PO-211-10000000000000001']
  assert.deepEqual([first.state,first.first_seen,first.changed_at,first.seen_at],['processing',...Array(3).fill(new Date(t0).toISOString())])
  assert.deepEqual(rows.get(temuOrdersKey).last,{orders:2,fresh:2,moved:0,at:new Date(t0).toISOString(),since:'2026-12-31'})
  // Trois heures après : la n° 1 est expédiée, la n° 2 n'a pas bougé.
  assert.deepEqual(await ordersResult(db,{orders:[sent(1,{status_text:'Expédié',parcels:[parcel()]}),sent(2,{time:sec(t0-5*24*h)})],pages:1},t0+3*h),{saved:true,orders:2,fresh:0})
  const moved=rows.get('temu-orders:2027-05-29').orders['PO-211-10000000000000001'],same=rows.get('temu-orders:2027-05-26').orders['PO-211-10000000000000002']
  assert.deepEqual([moved.state,moved.first_seen,moved.changed_at,moved.parcels[0].tracking],['shipped',new Date(t0).toISOString(),new Date(t0+3*h).toISOString(),'6A10000000001'])
  assert.deepEqual([same.changed_at,same.seen_at],[new Date(t0).toISOString(),new Date(t0+3*h).toISOString()])
  assert.deepEqual(rows.get(temuOrdersKey).last,{orders:2,fresh:0,moved:1,at:new Date(t0+3*h).toISOString(),since:'2026-12-31'})
  assert.equal(Object.keys(rows.get('temu-orders:2027-05-29').orders).length,1)
  // Lecture courte (pas complète, moins de pages que la lecture large) : la lecture large du jour reste à faire.
  assert.equal(rows.get(temuOrdersKey).full_at,null)
  await ordersResult(db,{orders:[],complete:true,pages:1},t0+6*h);assert.equal(rows.get(temuOrdersKey).full_at,new Date(t0+6*h).toISOString())
})

test('connexion ou vérification demandée par Temu : le site le dit, puis met la lecture en pause ; page illisible : nouvel essai, de plus en plus espacé',async()=>{
  const {db,rows}=base()
  await ordersJob(db,t0)
  assert.deepEqual(await ordersResult(db,{waiting:'login'},t0+m),{saved:true})
  assert.equal((await listTemuOrders(db,user,t0+2*m)).status.waiting,'login')
  assert.equal((await listTemuOrders(db,user,t0+m+temuOrdersPace.waiting)).status.waiting,null,'attente trop vieille : plus affichée')
  assert.deepEqual(await ordersResult(db,{problem:'login'},t0+31*m),{saved:true,paused:true})
  let view=await listTemuOrders(db,user,t0+32*m)
  assert.deepEqual([view.status.reason,view.status.paused_until,view.status.waiting,view.status.next_at],['login',new Date(t0+31*m+temuOrdersPace.login).toISOString(),null,null])
  assert.deepEqual(await ordersJob(db,t0+40*m),{wait:3600})
  assert.deepEqual(await ordersJob(db,t0+31*m+temuOrdersPace.login),{job:{pages:temuOrdersPace.first,since}})
  await ordersResult(db,{problem:'human_check'},t0+4*h)
  assert.equal(rows.get(temuOrdersKey).paused_until,new Date(t0+4*h+temuOrdersPace.check).toISOString())
  // « Relire maintenant » lève la pause.
  await configTemuOrders(db,{now:true},t0+5*h)
  assert.deepEqual(await ordersJob(db,t0+5*h),{job:{pages:temuOrdersPace.first,since}})
  // Page illisible, ou commandes rendues mais aucune lisible (Temu a changé sa page) : une demi-heure, puis une heure…
  await ordersResult(db,{problem:'page_unavailable'},t0+5*h);assert.equal(rows.get(temuOrdersKey).next_at,new Date(t0+5*h+temuOrdersPace.unread).toISOString())
  await ordersResult(db,{orders:[{sn:'x'}],pages:1},t0+6*h);assert.equal(rows.get(temuOrdersKey).next_at,new Date(t0+6*h+2*temuOrdersPace.unread).toISOString())
  view=await listTemuOrders(db,user,t0+6*h);assert.equal(view.status.unreadable,true);assert.equal(rows.get(temuOrdersKey).read_at,null)
  await ordersResult(db,{orders:[sent(1)],pages:1},t0+8*h)
  view=await listTemuOrders(db,user,t0+8*h);assert.deepEqual([view.status.unreadable,view.status.read_at,rows.get(temuOrdersKey).bad],[undefined,new Date(t0+8*h).toISOString(),0])
})

test('écran : commandes les plus récentes d’abord, comptées par état, reliées aux annonces préparées du même produit Temu',async()=>{
  const drafts=[
    {id:'aaaa1111-0000-4000-8000-000000000001',state:'draft',vinted_id:null,fields:{sku:'TEMU-AAAA111100',title:'Lampe champignon',drop:{sale:'501',temu:'https://www.temu.com/fr/lampe-g-'+goods(1)+'.html'}}},
    {id:'bbbb2222-0000-4000-8000-000000000002',state:'posted',vinted_id:'9',fields:{sku:'TEMU-BBBB222200',title:'Miroir vague',drop:{sale:'502',temu:'https://share.temu.com/abcDEF'}}},
    {id:'cccc3333-0000-4000-8000-000000000003',state:'draft',vinted_id:null,fields:{sku:'TEMU-CCCC333300',title:'Robe',drop:{sale:'503',temu:'https://fr.shein.com/x-p-123.html'}}},
    {id:'dddd4444-0000-4000-8000-000000000004',state:'draft',vinted_id:null,fields:{sku:'TEMU-DDDD444400',title:'Piège',drop:{sale:'504',temu:'https://temu.com.piege.example/x-g-'+goods(1)+'.html'}}}]
  const {db,rows,asked}=base(drafts),followed=[]
  const resolve=async link=>{followed.push(link);return goods(2)}
  await ordersResult(db,{orders:[sent(1,{status_text:'Expédié',parcels:[parcel()]}),sent(2,{time:sec(t0-24*h)}),sent(3,{time:sec(t0-10*24*h),status:4,status_text:'Livré'}),sent(4,{time:sec(t0-20*24*h),status:6,status_text:'Remboursé'})],pages:1},t0)
  // Premier affichage : le lien de partage n'est pas encore suivi, l'écran n'attend pas ; il l'est en arrière-plan.
  const jobs=[],tools={resolve,background:job=>jobs.push(job)}
  const early=await listTemuOrders(db,user,t0+m,tools)
  assert.deepEqual([early.orders[0].items[0].for,jobs.length,followed.length],[undefined,1,1])
  await Promise.all(jobs)
  const view=await listTemuOrders(db,user,t0+m,tools)
  assert.deepEqual(view.orders.map(o=>[o.sn.slice(-1),o.state]),[['2','processing'],['1','shipped'],['3','delivered'],['4','refunded']])
  assert.deepEqual(view.counts,{processing:1,shipped:1,delivered:1,other:1})
  assert.deepEqual(view.orders[1].items[0].for,[{id:drafts[0].id,sku:'TEMU-AAAA111100',title:'Lampe champignon',state:'draft'}])
  assert.deepEqual(view.orders[0].items[0].for,[{id:drafts[1].id,sku:'TEMU-BBBB222200',title:'Miroir vague',state:'posted',online:true}])
  assert.equal(view.orders[2].items[0].for,undefined)
  assert.deepEqual(asked.find(a=>a[0]==='owner_id'),['owner_id','u1'],'seulement les annonces de ce compte')
  // Le même filtre que l'écran des articles repris (server/real-articles.js), déjà éprouvé sur la vraie base.
  assert.deepEqual(asked.find(a=>a[1]==='is'),['fields->>drop','is',null])
  // Le lien de partage est suivi une seule fois : le produit retrouvé est gardé.
  assert.deepEqual(followed,['https://share.temu.com/abcDEF'])
  await listTemuOrders(db,user,t0+2*m,tools);await Promise.all(jobs);assert.deepEqual([followed.length,jobs.length],[1,1])
  assert.deepEqual(rows.get('temu-orders-goods'),{[drafts[1].id]:{goods:goods(2),at:new Date(t0+m).toISOString()}})
  // Les annonces illisibles n'empêchent pas d'afficher les commandes.
  const broken={from:t=>t==='listing_drafts'?{select:()=>{throw Object.assign(Error('base'),{code:'X'})}}:db.from(t)}
  assert.equal((await listTemuOrders(broken,user,t0+m,tools)).orders.length,4)
  // Une commande ancienne reste affichée : quatre mois après, elles sont toujours là.
  assert.equal((await listTemuOrders(db,user,t0+120*24*h,tools)).orders.length,4)
  assert.deepEqual(rows.get(temuOrdersKey).days,['2027-05-30','2027-05-29','2027-05-21','2027-05-11'],'les jours qui ont des commandes, du plus récent au plus ancien')
  // Commandes rangées avant la liste des jours (première version) : retrouvées en parcourant les jours, et la liste est écrite.
  const state=rows.get(temuOrdersKey);delete state.days;rows.set(temuOrdersKey,state)
  assert.equal((await listTemuOrders(db,user,t0+60*24*h,tools)).orders.length,4)
  assert.deepEqual(rows.get(temuOrdersKey).days,['2027-05-30','2027-05-29','2027-05-21','2027-05-11'])
  // Sans la liste, une nouvelle lecture du robot ne perd pas les anciens jours.
  delete state.days;rows.set(temuOrdersKey,state)
  await ordersResult(db,{orders:[sent(9,{time:sec(t0+24*h)})],pages:1},t0+30*h)
  assert.deepEqual(rows.get(temuOrdersKey).days,['2027-06-01','2027-05-30','2027-05-29','2027-05-21','2027-05-11'])
  assert.equal((await listTemuOrders(db,user,t0+31*h,tools)).orders.length,5)
  assert.deepEqual([followed.length,jobs.length],[1,1],'rien d’autre n’a été suivi')
})

test('premier jour suivi : une commande passée avant le 31/12/2026 n’est ni rangée, ni comptée, ni affichée, ni reliée à une vente',async()=>{
  const start=Date.parse('2026-12-31T09:00:00Z'),at=t=>sec(Date.parse(t))
  const drafts=[{id:'d1',state:'draft',vinted_id:null,fields:{sku:'TEMU-AAAA111100',title:'Lampe',drop:{sale:'1',temu:'https://www.temu.com/fr/lampe-g-'+goods(1)+'.html'}}}]
  const {db,rows}=base(drafts)
  // Déjà rangées par la première version, avant ce réglage : une commande de septembre et une du 30 décembre.
  rows.set('temu-orders:2026-09-02',{orders:{'PO-211-10000000000000005':{sn:'PO-211-10000000000000005',at:'2026-09-02T10:00:00.000Z',state:'delivered',items:[{goods:goods(1),qty:1}],parcels:[]}}})
  rows.set(temuOrdersKey,{on:true,read_at:'2026-12-31T00:43:18.000Z',last:{orders:37,fresh:37,moved:0,at:'2026-12-31T00:43:18.000Z'},days:['2026-09-02']})
  let view=await listTemuOrders(db,user,start)
  assert.deepEqual([view.orders.length,view.counts.delivered,view.status.last,view.status.since],[0,0,null,'2026-12-31'],'l’ancien compte (37) ne s’affiche plus')
  assert.deepEqual(await temuSkuOrders(db,user,start),{})
  // Le robot rend trois commandes : 30 décembre 22 h 59 à Paris, 31 décembre 0 h 05 à Paris, et septembre.
  const answer=await ordersResult(db,{orders:[sent(2,{time:at('2026-12-30T21:59:00Z')}),sent(1,{time:at('2026-12-30T23:05:00Z')}),sent(3,{time:at('2026-09-02T10:00:00Z')})],pages:1},start)
  assert.deepEqual(answer,{saved:true,orders:1,fresh:1})
  assert.deepEqual([...rows.keys()].filter(k=>k.startsWith(temuOrdersKey+':')).sort(),['temu-orders:2026-09-02','temu-orders:2026-12-31'],'rien de neuf rangé avant le 31')
  assert.deepEqual(rows.get(temuOrdersKey).last,{orders:1,fresh:1,moved:0,at:new Date(start).toISOString(),since:'2026-12-31'})
  view=await listTemuOrders(db,user,start+m)
  assert.deepEqual([view.orders.map(o=>o.sn.slice(-1)),view.status.last.orders],[['1'],1])
  assert.deepEqual(Object.keys(await temuSkuOrders(db,user,start+m)),['TEMU-AAAA111100'])
  // Que des commandes anciennes : la page est lisible, il n'y a simplement rien à suivre.
  await ordersResult(db,{orders:[sent(3,{time:at('2026-09-02T10:00:00Z')})],pages:1},start+h)
  assert.deepEqual([rows.get(temuOrdersKey).bad,rows.get(temuOrdersKey).last.orders,rows.get(temuOrdersKey).read_at],[0,0,new Date(start+h).toISOString()])
})

test('liens de partage : suivis seulement s’il y a une commande récente à relier ; un lien muet est réessayé le lendemain ; une annonce supprimée sort de la mémoire',async()=>{
  const d=24*h,share=n=>({id:'s'+n,state:'draft',vinted_id:null,fields:{sku:'TEMU-SSSS00000'+n,title:'S'+n,drop:{sale:String(n),temu:'https://share.temu.com/lien'+n}}})
  const drafts=[share(1),share(2),share(3),share(4),share(5),share(6)],{db,rows}=base(drafts),followed=[],jobs=[]
  const answers={'https://share.temu.com/lien1':goods(1),'https://share.temu.com/lien3':'pas un produit'}
  // Temu met un moment à répondre : `open()` le laisse répondre.
  let open;const slow=new Promise(done=>{open=done})
  const tools={resolve:async link=>{followed.push(link.slice(-5));await slow;if(link.endsWith('2'))throw Error('Temu ne répond pas');return answers[link]||''},background:job=>jobs.push(job)}
  // Seulement une vieille commande (deux mois) : rien à relier, aucun lien suivi.
  await ordersResult(db,{orders:[sent(8,{time:sec(t0-60*d),status:4,status_text:'Livré'})],pages:1},t0)
  await listTemuOrders(db,user,t0+m,tools);await temuSkuOrders(db,user,t0+m,tools)
  assert.deepEqual([followed.length,jobs.length],[0,0])
  // Une commande d'hier arrive : les liens sont suivis, quatre à la fois, sans faire attendre l'écran.
  await ordersResult(db,{orders:[sent(1,{time:sec(t0-d)})],pages:1},t0+h)
  const by=await temuSkuOrders(db,user,t0+h+m,tools)
  assert.deepEqual([Object.keys(by),jobs.length,followed.length],[[],1,4])
  // Un second affichage pendant que Temu répond ne relance pas une série.
  await listTemuOrders(db,user,t0+h+m,tools);assert.deepEqual([jobs.length,followed.length],[1,4])
  open();await Promise.all(jobs)
  assert.deepEqual([...followed].sort(),['lien1','lien2','lien3','lien4','lien5','lien6'])
  assert.deepEqual(Object.fromEntries(Object.entries(rows.get('temu-orders-goods')).map(([id,v])=>[id,v.goods])),{s1:goods(1),s2:'',s3:'',s4:'',s5:'',s6:''},'réponse inattendue ou panne : rien de retenu comme produit')
  assert.deepEqual(Object.keys(await temuSkuOrders(db,user,t0+h+2*m,tools)),['TEMU-SSSS000001'])
  // Le lendemain, la seule commande récente est reliée : les liens restés muets ne sont pas redemandés pour rien.
  await listTemuOrders(db,user,t0+2*d,tools);await Promise.all(jobs);assert.deepEqual([followed.length,jobs.length],[6,1])
  // Une autre commande, pas encore reliée, arrive : ils sont redemandés ; l'annonce n° 6, supprimée entre-temps, sort de la mémoire.
  await ordersResult(db,{orders:[sent(7,{time:sec(t0+d)})],pages:1},t0+2*d+h)
  drafts.pop()
  await listTemuOrders(db,user,t0+2*d+2*h,tools);await Promise.all(jobs)
  assert.deepEqual([followed.length,jobs.length,Object.keys(rows.get('temu-orders-goods')).sort()],[10,2,['s1','s2','s3','s4','s5']])
  // Dans la journée, ils ne le sont plus.
  await listTemuOrders(db,user,t0+2*d+3*h,tools);await Promise.all(jobs);assert.deepEqual([followed.length,jobs.length],[10,2])
})

test('onglet Ventes : sous le SKU de chaque annonce, les commandes Temu de son produit, sans les annulées ni les remboursées',async()=>{
  const draft=(n,sku,g)=>({id:'d'+n,state:'draft',vinted_id:null,fields:{sku,title:'A'+n,drop:{sale:String(n),temu:'https://www.temu.com/fr/x-g-'+goods(g)+'.html'}}})
  // Deux annonces (deux comptes) du produit 1, une du produit 2, et une sans SKU.
  const {db}=base([draft(1,'TEMU-AAAA111100',1),draft(2,'TEMU-BBBB222200',1),draft(3,'TEMU-CCCC333300',2),draft(4,'',3)])
  await ordersResult(db,{orders:[
    sent(1,{time:sec(t0-3*24*h),status_text:'Expédié',parcels:[parcel()]}),
    sent(5,{time:sec(t0-2*24*h),items:[{...sent(1).items[0],qty:1}],status:4,status_text:'Livré',parcels:[parcel({delivered:true,delivered_at:sec(t0-h),tracking:'6A2'})]}),
    sent(2,{time:sec(t0-24*h)}),sent(3),
    sent(6,{items:sent(1).items,status:6,status_text:'Remboursé'}),sent(7,{items:sent(2).items,status_text:'Commande annulée'}),sent(8,{items:sent(2).items,status_text:'En attente de paiement'})],pages:1},t0)
  const by=await temuSkuOrders(db,user,t0+m)
  assert.deepEqual(Object.keys(by).sort(),['TEMU-AAAA111100','TEMU-BBBB222200','TEMU-CCCC333300'])
  assert.deepEqual(by['TEMU-AAAA111100'],by['TEMU-BBBB222200'],'les deux annonces du même produit voient les mêmes commandes')
  assert.deepEqual(by['TEMU-AAAA111100'].map(o=>[o.sn.slice(-1),o.goods,o.qty,o.state,o.eta_to&&true,o.delivered_at&&true]),[['5',goods(1),1,'delivered',true,true],['1',goods(1),2,'shipped',true,null]])
  assert.deepEqual(by['TEMU-CCCC333300'].map(o=>[o.sn.slice(-1),o.state,o.eta_to]),[['2','processing',null]])
  // Une commande de deux produits en deux colis : chaque article suit son colis, pas l'état général de la commande.
  const two=base([draft(1,'TEMU-AAAA111100',1),draft(3,'TEMU-CCCC333300',2)])
  await ordersResult(two.db,{orders:[sent(9,{status_text:'Expédié',items:[sent(1).items[0],sent(2).items[0]],
    parcels:[parcel({goods:[goods(1)],delivered:true,delivered_at:sec(t0-h)}),parcel({sn:'BG-2',no:2,goods:[goods(2)],tracking:'6A3'})]})],pages:1},t0)
  const split=await temuSkuOrders(two.db,user,t0+m)
  assert.deepEqual([split['TEMU-AAAA111100'][0].state,split['TEMU-CCCC333300'][0].state,split['TEMU-AAAA111100'][0].delivered_at&&true,split['TEMU-CCCC333300'][0].delivered_at],['delivered','shipped',true,null])
})

test('onglet Ventes : deux modèles du même produit dans une commande Temu servent deux ventes, pas une',async()=>{
  const draft=(n,sku)=>({id:'d'+n,state:'draft',vinted_id:null,fields:{sku,title:'A'+n,drop:{sale:String(n),temu:'https://www.temu.com/fr/x-g-'+goods(1)+'.html'}}})
  const {db}=base([draft(1,'TEMU-AAAA111100'),draft(2,'TEMU-BBBB222200')]),item=sent(1).items[0]
  await ordersResult(db,{orders:[sent(1,{items:[{...item,qty:1,spec:'Noir'},{...item,sn:'211-'+long('2',77),sku:'17000000000002',qty:1,spec:'Blanc'}]})],pages:1},t0)
  const by=await temuSkuOrders(db,user,t0+m),sale=(id,sku,d)=>({id,date:new Date(t0-d*24*h).toISOString(),hasLabel:true,lines:[{id:'l'+id,sku}]})
  // Même annonce vendue deux fois, puis deux annonces du même produit : les deux articles sont déjà achetés, un troisième ne l'est pas.
  assert.deepEqual(temuArrivals([sale('a','TEMU-AAAA111100',3),sale('b','TEMU-AAAA111100',2.5)],by).map(r=>r.sale),['a','b'])
  assert.deepEqual(temuArrivals([sale('a','TEMU-AAAA111100',3),sale('b','TEMU-BBBB222200',2.5),sale('c','TEMU-AAAA111100',2.2)],by).map(r=>r.sale),['a','b'])
})

test('onglet Ventes : chaque vente prend la première commande Temu passée après elle, un exemplaire par vente',()=>{
  const day=24*h,at=d=>new Date(t0+d*day).toISOString()
  const sale=(id,sku,d,lines)=>({id,date:at(d),lines:lines||[{id:'l'+id,sku}],hasLabel:true})
  const order=(n,d,more={})=>({sn:'PO-'+n,goods:goods(1),at:at(d),qty:1,state:'processing',eta_from:null,eta_to:null,delivered_at:null,...more})
  const A='TEMU-AAAA111100',B='TEMU-BBBB222200'
  // Commande n° 1 avant toute vente (un achat pour soi) ; n° 2 : deux exemplaires ; n° 3 livrée.
  const orders=[order(1,-5),order(2,2.5,{qty:2,state:'shipped',eta_from:at(6),eta_to:at(9)}),order(3,4,{state:'delivered',delivered_at:at(8)})]
  const sales=[sale('s3',A,3),sale('s1',A,1),sale('s2',B,2),sale('s4',A,5),sale('s0','sz2508275773063847',1),sale('s5','TEMU-ZZZZ999900',1)]
  const rows=temuArrivals(sales,{[A]:orders,[B]:orders})
  // s1 et s2 (deux comptes) se partagent les deux exemplaires de la n° 2 ; s3 prend la n° 3 ; s4 n'a pas encore de commande.
  assert.deepEqual(rows.map(r=>[r.sale,r.sale_line,r.ref,r.state]),[['s1','ls1','PO-2','transit'],['s2','ls2','PO-2','transit'],['s3','ls3','PO-3','arrived']])
  assert.deepEqual(rows.every(r=>r.shop==='temu'),true)
  // Une commande passée un peu avant l'heure notée de la vente compte ; bien avant, non.
  assert.deepEqual(temuArrivals([sale('s1',A,1)],{[A]:[order(9,1-1/24)]}).map(r=>r.ref),['PO-9'])
  assert.deepEqual(temuArrivals([sale('s1',A,1)],{[A]:[order(9,0.5)]}),[])
  // Trois ventes pour une commande de deux exemplaires : la troisième attend sa commande.
  assert.deepEqual(temuArrivals([sale('a',A,1),sale('b',B,1.1),sale('c',A,1.2)],{[A]:[order(4,2,{qty:2})],[B]:[order(4,2,{qty:2})]}).map(r=>r.sale),['a','b'])
  // Le site rend les commandes les plus récentes d'abord : la vente prend quand même la plus ancienne passée après elle.
  assert.deepEqual(temuArrivals([sale('a',A,1)],{[A]:[order(8,5),order(7,2)]}).map(r=>r.ref),['PO-7'])
  // Seuls les articles repris d'un concurrent sont concernés, jamais une robe SHEIN.
  assert.deepEqual(temuArrivals([sale('s0','sz2508275773063847',1)],{sz2508275773063847:[order(9,2)]}),[])
  assert.deepEqual(temuArrivals(sales,null),[]);assert.deepEqual(temuArrivals(sales,{}),[]);assert.deepEqual(temuArrivals(null,{[A]:orders}),[])
  // Dans la table des arrivées : une pièce déjà réceptionnée garde la main, et sans commande rien ne change.
  const shein=new Map([['s1|ls1',{sale:'s1',sale_line:'ls1',state:'arrived',location:'B3'}]]),all=withTemuArrivals(shein,sales,{[A]:orders,[B]:orders})
  assert.deepEqual([all.get('s1|ls1').location,all.get('s2|ls2').ref,all.size],['B3','PO-2',3])
  assert.equal(withTemuArrivals(shein,sales,{}),shein);assert.equal(withTemuArrivals(null,sales,{[A]:orders}),null)
  // Les pastilles de l'onglet Ventes.
  const info=id=>arrivalInfo(sales.find(s=>s.id===id),all)
  assert.deepEqual(info('s2'),{state:'transit',label:'Article en route depuis Temu · arrivée prévue entre le '+new Date(at(6)).toLocaleDateString('fr-FR',{timeZone:'Europe/Paris',day:'numeric',month:'short'})+' et le '+new Date(at(9)).toLocaleDateString('fr-FR',{timeZone:'Europe/Paris',day:'numeric',month:'short'})})
  assert.deepEqual(info('s3'),{state:'arrived',label:'Article livré par Temu'})
  assert.deepEqual(info('s4'),{state:'unknown',label:'Article Temu : à commander sur Temu'})
  assert.deepEqual(info('s5'),{state:'unknown',label:'Article Temu : à commander sur Temu'})
  const waiting=new Map([['x|a',{shop:'temu',state:'ordered',at:at(2)}]])
  assert.deepEqual(arrivalInfo({id:'x',lines:[{id:'a',sku:A}]},waiting),{state:'ordered',label:'Commandé sur Temu le '+new Date(at(2)).toLocaleDateString('fr-FR',{timeZone:'Europe/Paris',day:'numeric',month:'short'})})
  // Un lot de deux articles repris : un seul commandé, puis les deux livrés.
  const lot={id:'x',lines:[{id:'a',sku:A},{id:'b',sku:B}]}
  assert.deepEqual(arrivalInfo(lot,new Map([['x|a',{shop:'temu',state:'arrived'}]])),{state:'unknown',label:'1 article livré sur 2 : le reste est à commander sur Temu'})
  assert.deepEqual(arrivalInfo(lot,new Map([['x|a',{shop:'temu',state:'arrived'}],['x|b',{shop:'temu',state:'transit'}]])),{state:'transit',label:'1 article livré sur 2'})
  assert.deepEqual(arrivalInfo(lot,new Map([['x|a',{shop:'temu',state:'arrived'}],['x|b',{shop:'temu',state:'arrived'}]])),{state:'arrived',label:'Articles livrés par Temu'})
  // Les robes SHEIN gardent leurs mots.
  assert.deepEqual(arrivalInfo({id:'y',lines:[{id:'a',sku:'sz2508275773063847'}]},new Map([['y|a',{state:'transit'}]])),{state:'transit',label:'Robe en route'})
})

test('accès : l’écran et l’interrupteur sont réservés à l’administrateur ; seul le robot des articles lit les commandes',async()=>{
  const catalog=await readFile(new URL('../api/catalog.js',import.meta.url),'utf8'),collector=await readFile(new URL('../api/collector.js',import.meta.url),'utf8')
  const block=catalog.slice(catalog.indexOf("req.query?.view==='temu-orders'"),catalog.indexOf("orders.listTemuOrders("))
  assert.match(block,/if\(role!=='admin'\)throw new AppError\('Accès administrateur requis\.',403\)/)
  assert.ok(block.indexOf("role!=='admin'")<block.indexOf("import('../server/temu-orders.js')"))
  assert.match(catalog.slice(catalog.indexOf("orders.configTemuOrders("),catalog.indexOf("orders.listTemuOrders(")),/if\(req\.body\.now===true\)await notifyCollector\(db\)/)
  assert.match(collector,/'temu_orders_next','temu_orders_report'/)
  const route=collector.slice(collector.indexOf("body.action==='temu_orders_next'||"),collector.indexOf("if(body.action.startsWith('temu_'))"))
  assert.match(route,/if\(!device\.enabled\|\|isClothesRobot\(device\)\)return res\.json\(asks\?\{wait:21600\}:\{saved:false\}\)/)
  assert.ok(route.length>100,'la route des commandes passe avant celle de la recherche Temu')
})

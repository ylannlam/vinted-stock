import test from 'node:test'
import assert from 'node:assert/strict'
import {dayCart,dayRobots,daySales,daySold,readDay} from './day-board.js'
import {recentFailures} from './publication-failures.js'
import {arrivalMap} from '../src/lib/packing.js'
import {accountAlerts,homeBoard,robotLines,todayLines} from '../src/lib/today.js'

const now=Date.parse('2026-12-24T17:00:00Z')
const sale=(id,more={})=>({id,account:'lola',state:'to_order',status:'ready',normalized_status:'ready',deadline:'2026-12-28T20:00:00Z',lines:[{id:1,title:'Robe '+id,sku:'SK'+id,size:'M',state:'to_order'}],hasLabel:true,...more})
const at=(id,state)=>({sale:id,sale_line:1,state})

test('une vente n’est « à emballer » que si sa robe est là',()=>{
  const rows=[sale('a'),sale('b'),sale('c',{hasLabel:false}),sale('d'),sale('e',{localPacked:true}),sale('f',{deadline:'2026-12-23T20:00:00Z'}),sale('g',{deadline:'2026-12-25T10:00:00Z'})]
  const r=daySales(rows,arrivalMap([at('a','arrived'),at('b','transit'),at('c','arrived'),at('f','arrived'),at('g','ordered')]),now)
  assert.deepEqual([r.pack,r.label,r.coming,r.buy,r.drop,r.late,r.lateReady,r.risk],[1,1,2,1,0,1,1,1])
  assert.equal(r.empty,1,'colis marqué emballé, aucune robe arrivée')
  assert.equal(daySales([sale('e',{localPacked:true})],arrivalMap([at('e','arrived')]),now).drop,1)
  // Prochains envois : les robes déjà là d'abord, jamais un colis fermé.
  assert.deepEqual(r.next.map(x=>x.id),['f','a','g','b','c','d'])
})
test('le panier SHEIN compte les robes, pas les lignes',()=>{
  const cart=dayCart({lines:{1:{status:'in_cart',quantity:2},2:{status:'hold',code:'sku_missing',quantity:1},3:{status:'hold',code:'packed',quantity:1},4:{status:'failed',quantity:1},5:{status:'gone',quantity:1}},extra:[],problem:{code:'login_required'}})
  assert.deepEqual([cart.pay,cart.sku,cart.failed,cart.problem],[2,1,1,'login_required'])
  assert.equal(dayCart(null).pay,0)
})
const job=(id,status,more={})=>({account:'a',remote_id:id,payload:{id,account_id:'a',type:'publish',status,title:'Robe rouge',created_at:'2026-12-24T08:00:00Z',updated_at:'2026-12-24T09:00:00Z',...more}})
test('une publication ratée ne reste pas affichée pour toujours',()=>{
  const ids=rows=>recentFailures(rows,now).map(r=>r.remote_id)
  assert.deepEqual(ids([job('1','failed')]),['1'])
  assert.deepEqual(ids([job('1','failed',{updated_at:'2026-12-19T09:00:00Z'})]),[],'plus de trois jours')
  assert.deepEqual(ids([job('1','failed',{type:'sync'})]),[],'une sauvegarde interne n’est pas un travail')
  assert.deepEqual(ids([job('1','failed'),job('2','done',{created_at:'2026-12-24T10:00:00Z'})]),[],'republiée depuis')
  assert.deepEqual(ids([job('1','failed'),job('2','done',{created_at:'2026-12-23T10:00:00Z'})]),['1'],'réussie avant l’échec : ne prouve rien')
  assert.deepEqual(ids([job('1','failed'),job('2','cancelled',{created_at:'2026-12-24T10:00:00Z'})]),['1'])
  assert.deepEqual(ids([job('1','failed'),{...job('2','done',{created_at:'2026-12-24T10:00:00Z',account_id:'b'}),account:'b'}]),['1'],'autre compte')
})
const account=(id,block)=>({id,login:id,linked:true,block})
const health=accounts=>({report:{accounts}})
test('un ban se signale deux jours, un compte à vérifier tant qu’il l’est, un compte neuf jamais',()=>{
  const r=accountAlerts(health([account('neuf',{kind:'starter'}),account('hier',{kind:'banned',observedAt:'2026-12-23T10:00:00Z'}),account('vieux',{kind:'banned',observedAt:'2026-12-22T10:00:00Z'}),account('main',{kind:'banned'}),
    account('fin',{kind:'review'}),account('pause',{kind:'publication',until:'2026-12-27T23:59:00Z'}),account('ombre',{kind:'shadowban'}),account('ok',null)]),now)
  assert.deepEqual([r.banned,r.check,r.paused].map(l=>l.map(a=>a.id)),[['hier'],['fin'],['pause']])
})
const keys=list=>list.map(l=>l.key+':'+l.n)
test('l’accueil sépare ce qui est à faire de ce qui attend',()=>{
  const day={sales:{late:1,lateReady:0,pack:2,risk:0,label:1,coming:4,buy:5,drop:3},cart:{pay:2,sku:1,failed:0},returns:{open:14,soon:0,value:160.4,first:'2027-01-02',lateRefunds:0},
    starters:{accounts:[{login:'n1',target:2,sent:0,ready:false},{login:'n2',target:2,sent:2,ready:true},{login:'n3',target:2,sent:2,ready:false}],missing:1},
    places:[{account:'ok',remaining:5,ready:0,posted:1,limit:6},{account:'pause',remaining:4,ready:2,posted:0,limit:4}]}
  const {now:todo,later}=todayLines({day,groups:{conversations:{total:202,rows:[]},items:{total:0},jobs:{total:0}},health:health([account('ok',null),account('pause',{kind:'publication',until:'2026-12-27T23:59:00Z'})]),admin:true,at:now})
  assert.deepEqual(keys(todo),['late:1','pack:2','pay:2','sku:1','messages:202','new-ready:1','new-todo:1','places:5'])
  assert.deepEqual(keys(later),['paused:1','returns:14','drop:3','coming:4','buy:2','label:1'])
  assert.match(todo.find(l=>l.key==='places').text,/Aucune annonce prête/)
  const returns={open:0,soon:0,value:0,first:null,lateRefunds:1,stopped:1,drop:2}
  assert.deepEqual(keys(todayLines({day:{returns},groups:{},health:null,admin:false,at:now}).now),['returns-stop:1','returns-drop:2','refunds:1'],'un retour bloqué et un colis à déposer sont à faire maintenant')
  assert.match(later.find(l=>l.key==='returns').text,/160 € au total · première date le 02\/01/)
})
test('sans les achats SHEIN, l’accueil garde l’ancien décompte ; un rôle stock ne voit pas les comptes',()=>{
  const {now:todo}=todayLines({day:null,groups:{orders:{pack:8,late:2}},health:null,admin:false,at:now})
  assert.deepEqual(keys(todo),['late:2','pack:6'])
  assert.deepEqual(todayLines({day:{places:[{account:'ok',remaining:5}]},groups:{},health:health([account('ok',null)]),admin:false,at:now}).now,[])
})
test('un robot éteint est dit, avec son dernier signe',()=>{
  const robots=dayRobots({devices:[{id:'1',name:'Robot Windows SHEIN · PC portable',last_seen_at:'2026-12-24T10:00:00Z',enabled:true},{id:'2',name:'Chrome',last_seen_at:'2026-12-24T16:59:00Z'}],statuses:[{id:'collector-status:1',value:{seen_at:'2026-12-24T12:00:00Z'}}],chain:{active:false,waiting:3}},now)
  assert.equal(robots.shein.on,false)
  const [shein,photos]=robotLines({day:{robots,cart:{}},now})
  assert.match(shein.text,/Éteint, dernier signe il y a 5 h/)
  assert.match(photos.text,/3 en attente, aucune page/)
  assert.match(robotLines({day:{robots:{shein:{installed:true,on:true}},cart:{problem:'human_check'}},now})[0].text,/demande une vérification/)
  const waiting=dayRobots({devices:[{id:'1',name:'Robot Windows SHEIN',last_seen_at:new Date(now).toISOString(),enabled:true}],statuses:[{id:'collector-status:1',value:{needs:'login_required'}}]},now)
  const [read]=robotLines({day:{robots:{shein:{installed:true,on:true}},cart:{},unread:['GSH1','GSH2']},now})
  assert.equal(read.tone,'wait');assert.match(read.text,/^2 commandes illisibles \(GSH1, GSH2\)/)
  assert.equal(robotLines({day:{robots:waiting},now})[0].tone,'wait')
  assert.deepEqual(keys(todayLines({day:{robots:waiting},groups:{},health:null,admin:false,at:now}).now),['robot:1'],'une connexion à refaire est à faire maintenant')
  assert.equal(dayRobots({devices:[{id:'1',name:'Robot Windows SHEIN',last_seen_at:'2026-12-24T10:00:00Z',enabled:true}],statuses:[{id:'collector-status:1',value:{needs:'login_required'}}]},now).shein.needs,null,'robot éteint : son dernier état ne compte plus')
})
test('une partie illisible est nommée sans effacer le reste',async()=>{
  const failed={data:null,error:Object.assign(new Error('coupé'),{code:'57014'})}
  const query=new Proxy(function(){},{get:(_,k)=>k==='then'?((ok,no)=>Promise.resolve(failed).then(ok,no)):()=>query})
  const db={from:()=>query,rpc:()=>query}
  const quiet=console.warn;console.warn=()=>{}
  try{
    const day=await readDay(db,{id:'u'},'admin',{now,board:async()=>({sales:[],salesCheckedAt:null})})
    assert.equal(day.sales,null);assert.equal(day.cart,null)
    assert.ok(day.missing.includes('achats')&&day.missing.includes('panier'))
  }finally{console.warn=quiet}
})
test('25/12/2026 : l’accueil lance toutes ses lectures sans attendre le tableau des boutiques',async()=>{
  const seen=[],empty={data:[],count:0,error:null}
  const query=name=>new Proxy(function(){},{get:(_,k)=>k==='then'?((ok,no)=>{seen.push(name);return Promise.resolve(empty).then(ok,no)}):()=>query(name)})
  const db={from:query,rpc:query}
  let before
  const board=async()=>{await new Promise(r=>setTimeout(r,30));before=[...seen];return {sales:[],salesCheckedAt:null,groups:[]}}
  const quiet=console.warn;console.warn=()=>{}
  try{await readDay(db,{id:'u'},'admin',{now,board})}finally{console.warn=quiet}
  for(const name of ['shein_orders','shein_receipts','catalog_collectors','scalency_publication_planning','shein_sync_runs'])assert.ok(before.includes(name),name+' déjà demandé quand le tableau répond')
  // Les commandes SHEIN sont lues deux fois : par les achats et par les retours, qui n'attendent plus les achats.
  assert.equal(before.filter(name=>name==='shein_orders').length,2,'les retours lisent leurs commandes sans attendre les achats')
})
test('panier : une robe sortie sans commande et une robe à confirmer sont comptées à part',()=>{
  const at=h=>new Date(now-h*3600000).toISOString()
  const cart=dayCart({lines:{1:{status:'gone',quantity:1,at:at(3)},2:{status:'gone',quantity:1,at:at(1)},3:{status:'hold',code:'owned',quantity:1},4:{status:'hold',code:'unclear',quantity:1},5:{status:'hold',code:'packed',quantity:1},6:{status:'hold',code:'size_missing',quantity:1}}},now)
  assert.deepEqual([cart.lost,cart.decide,cart.sku],[1,2,1],'payée il y a une heure : la commande sera lue, rien à signaler')
})
test('25/12/2026 : noms tirés d’une page incomplète → pas de « et N autres » inventé',()=>{
  const row=login=>({payload:{login}}),line=(rows,total)=>todayLines({day:null,groups:{conversations:{total,rows}},health:null,admin:false,at:now}).now.find(l=>l.key==='messages')
  // Cinq conversations lues sur neuf : quatre comptes vus, d'autres possibles.
  assert.equal(line(['camille','sofia','lali','camille','ambre'].map(row),9).text,'camille, sofia, lali…')
  // Tout est lu : le nombre exact est dit.
  assert.equal(line(['camille','sofia','lali','ambre'].map(row),4).text,'camille, sofia, lali et 1 autre')
  assert.equal(line(['camille','sofia'].map(row),2).text,'camille, sofia')
  assert.equal(line([],3).text,'Des acheteurs attendent une réponse')
})

test('25/12/2026 : vente payée depuis plus d’une semaine sans bordereau → « à vérifier sur Vinted », plus « robe à commander »',()=>{
  const ghost=sale('souris',{hasLabel:false,deadline:null,date:'2026-12-02T18:00:00Z',lines:[{id:1,title:'Souris sans fil',state:'to_order'}]})
  const recent=sale('neuve',{hasLabel:false,deadline:null,date:'2026-12-22T18:00:00Z'})
  const r=daySales([sale('a'),ghost,recent],arrivalMap([at('a','arrived')]),now)
  assert.deepEqual([r.total,r.pack,r.buy,r.check,r.late,r.risk],[3,1,1,1,0,0])
  assert.deepEqual(r.next.map(x=>[x.id,x.step]),[['a','pack'],['neuve','buy'],['souris','check']],'la vente à vérifier vient en dernier')
  const lines=todayLines({day:{sales:r,cart:{pay:0,sku:0,failed:0}},health:null,role:'admin',now})
  const line=lines.later.find(l=>l.key==='sale-check')
  assert.equal(line.n,1);assert.equal(line.title,'vente payée sans bordereau depuis plus d’une semaine');assert.match(line.text,/vérifie-la sur Vinted/);assert.equal(line.href,'ventes?etape=bordereau')
  assert.equal(lines.later.find(l=>l.key==='buy').n,1,'elle n’est plus comptée parmi les ventes sans achat')
  assert.equal(todayLines({day:{sales:daySales([sale('a')],arrivalMap([at('a','arrived')]),now)},health:null,role:'admin',now}).later.some(l=>l.key==='sale-check'),false)
})

test('31/12/2026 : le bandeau de l’accueil compte les ventes du jour et de la veille, à l’heure de Paris, sans les annulées',()=>{
  // « now » = 24/12 à 18 h à Paris. 23 h 30 UTC le 22 est déjà le 23 à Paris : c'est une vente d'hier.
  const sold=daySold([sale('a',{date:'2026-12-24T08:00:00Z',amount:12.5}),sale('b',{date:'2026-12-24T16:59:00Z',amount:'7'}),sale('c',{date:'2026-12-22T23:30:00Z',amount:20}),
    sale('d',{date:'2026-12-22T10:00:00Z',amount:99}),sale('e',{date:null,amount:5}),sale('f',{date:'2026-12-24T09:00:00Z',amount:30,status:'cancelled',normalized_status:'cancelled'})],now)
  assert.deepEqual(sold,{today:{n:2,amount:19.5},yesterday:{n:1,amount:20}})
  assert.deepEqual(daySold(null,now),{today:{n:0,amount:0},yesterday:{n:0,amount:0}})
})
test('31/12/2026 : accueil épuré — à faire d’un côté, alertes de l’autre, ni messages ni « en retard »',()=>{
  const day={sales:{total:5,late:1,lateReady:1,pack:2,label:0,coming:1,buy:0,check:0,drop:0,empty:1,risk:1,next:[]},cart:{pay:1,sku:0,failed:2,decide:0,lost:0}}
  const lines=todayLines({day,groups:{conversations:{total:9,rows:[]}},health:null,admin:false,at:now})
  assert.ok(lines.now.some(l=>l.key==='messages'),'le résumé du matin garde la ligne des messages')
  const board=homeBoard(lines,[{key:'shein',name:'Robot SHEIN',tone:'off',text:'Éteint',href:'catalogue'},{key:'photos',name:'Photos des annonces',tone:'on',text:'En cours',href:'alicia'}])
  assert.deepEqual(board.todo.map(l=>l.key),['late','pack','pay'])
  assert.deepEqual(board.alerts.map(l=>l.key),['risk','cart-failed','empty','auto-shein'])
  assert.deepEqual([board.todo[0].title,board.todo[0].tone,board.todo[0].href],['colis à envoyer en premier','','ventes?etape=retard'])
  assert.equal(JSON.stringify(board).toLowerCase().includes('en retard'),false)
  assert.deepEqual(board.later,lines.later)
  // Le robot SHEIN bloqué a déjà sa ligne : il n'est pas répété.
  const blocked=todayLines({day:{robots:{shein:{needs:'human_check'}}},groups:{},health:null,admin:false,at:now})
  assert.deepEqual(homeBoard(blocked,[{key:'shein',name:'Robot SHEIN',tone:'wait',text:'x',href:'catalogue'}]).alerts.map(l=>l.key),['robot'])
})
test('accueil : un article Temu livré est « à emballer », comme dans Ventes ; sans vente Temu, rien n’est lu en plus',async()=>{
  const empty={data:[],count:0,error:null},query=()=>new Proxy(function(){},{get:(_,k)=>k==='then'?((ok,no)=>Promise.resolve(empty).then(ok,no)):()=>query()})
  const db={from:query,rpc:query},line=sku=>[{id:1,title:'Lampe',sku,size:'',state:'to_order'}],date='2026-12-22T10:00:00Z'
  const sales=[sale('t1',{date,lines:line('TEMU-AAAA111100')}),sale('t2',{date,lines:line('TEMU-BBBB222200'),deadline:'2026-12-25T10:00:00Z'})]
  const order=state=>[{sn:'PO-'+state,goods:'1',line:0,at:'2026-12-22T12:00:00Z',qty:1,state}]
  let asked=0;const temu=async()=>{asked++;return {'TEMU-AAAA111100':order('delivered'),'TEMU-BBBB222200':order('shipped')}}
  const read=(rows,more={})=>readDay(db,{id:'u'},'stock',{now,board:async()=>({sales:rows,salesCheckedAt:null,groups:[]}),temu,...more})
  const quiet=[console.warn,console.log];console.warn=console.log=()=>{}
  try{
    const {sales:r}=await read(sales)
    assert.deepEqual([r.pack,r.coming,r.buy],[1,1,0]);assert.equal(asked,1)
    await read([sale('a')]);assert.equal(asked,1,'aucune vente Temu à envoyer : aucune lecture')
    const broken=await read(sales,{temu:async()=>{throw Error('coupé')}})
    assert.ok(broken.missing.includes('commandes Temu'));assert.equal(broken.sales.total,2)
  }finally{[console.warn,console.log]=quiet}
})

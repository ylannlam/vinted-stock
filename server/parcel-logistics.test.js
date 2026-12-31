import test from 'node:test'
import assert from 'node:assert/strict'
import {deliveryDay,returnInfo,saleChoices,stockMatch,transitUnits,uncoveredSales} from '../src/lib/parcelLogistics.js'
import {parcelLogistics} from './parcel-logistics.js'

// Faux client Supabase : chaque lecture enregistre sa table et ses filtres, puis répond avec tables[table](lecture) (vide par défaut).
const emptyRead=()=>({data:[],count:0,error:null})
function fakeDb(tables,rpc){
  const calls=[]
  return {calls,rpc,from(table){
    const read={table,steps:[]}
    const chain=new Proxy({},{get:(_,name)=>name==='then'?(ok,ko)=>Promise.resolve().then(()=>(tables[table]||emptyRead)(read)).then(ok,ko):
      (...args)=>{read.steps.push([name,...args]);return chain}})
    calls.push(read)
    return chain
  }}
}
const reply=()=>{const res={setHeader(){},json(value){res.body=value}};return res}

test('le délai commence à la livraison réelle à Paris et respecte une échéance plus courte',()=>{
  const events=[{at:'2026-11-14T08:00:00Z',text:'Sera livré demain'},{at:'2026-11-15T23:30:00Z',text:'Le colis a été livré.'}]
  assert.equal(deliveryDay({delivered:true,events}),'2026-11-16')
  assert.equal(deliveryDay({delivered:false,events}),'')
  const piece={delivered_on:'2026-11-16'}
  assert.equal(returnInfo(piece,'2026-12-05').due,false)
  assert.deepEqual(returnInfo(piece,'2026-12-06'),{eligible:undefined,due:true,actionDay:'2026-12-06',deadline:'2026-12-16',estimated:true})
  assert.equal(returnInfo({...piece,article:{return_observation:{deadline:'2026-11-28'}}},'2026-11-28').due,true)
  assert.equal(returnInfo({...piece,eligible:false},'2026-12-10').due,false)
})

test('les ventes et quantités sont rapprochées par variante et par compte',()=>{
  const article={sku:'ABC',size:'M',color:'noir'}
  const sample={id:'1',status:'label_sent',state:'ready',lines:[{...article,id:'2',quantity:2}]}
  const sales=[{...sample,accountId:'a'},{...sample,accountId:'b'}, {...sample,accountId:'c',status:'cancelled',state:'cancelled'}]
  const choices=saleChoices(article,sales)
  assert.deepEqual(choices.map(c=>c.account),['a','b'])
  assert.deepEqual(saleChoices({...article,size:'XL'},sales),[])
  assert.deepEqual(saleChoices({...article,color:'rouge'},sales),[])
  const unit={account:'a',sale:'1',sale_line:'2'}
  assert.deepEqual(uncoveredSales(sales,[unit]).map(s=>s.lines[0].quantity),[1,2,2])
  assert.deepEqual(uncoveredSales(sales,[unit,unit]).map(s=>s.accountId),['b','c'])
})

test('une correspondance de stock sans taille ou sans couleur reste à confirmer',()=>{
  const want={sku:'ABC',size:'M',color:'Noir'}
  assert.equal(stockMatch({sku:'abc',size:'M',color:'noir'},want),'sure')
  assert.equal(stockMatch({sku:'ABC',size:'',color:'noir'},want),'unsure')
  assert.equal(stockMatch({sku:'ABC',size:'M',color:'noir'},{...want,color:''}),'unsure')
  assert.equal(stockMatch({sku:'ABC',size:'L',color:'noir'},want),null)
  assert.equal(stockMatch({sku:'',size:'M',color:'noir'},want),null)
})

test('annuler une demande de retour passe par la fonction de base contrôlée par révision',async()=>{
  const calls=[],id='00000000-0000-0000-0000-00000000000a'
  const db={rpc:async(name,args)=>{calls.push([name,args]);return args.p_revision===4?{data:id,error:null}:{data:null,error:{message:'piece_modifiee'}}}}
  let body;const res={setHeader(){},json(value){body=value}}
  await parcelLogistics({method:'POST',body:{op:'cancel_return',id,revision:4}},res,{db})
  assert.deepEqual(calls,[['shein_cancel_return_request',{p_id:id,p_revision:4}]])
  assert.deepEqual(body,{id})
  await assert.rejects(parcelLogistics({method:'POST',body:{op:'cancel_return',id,revision:3}},res,{db}),e=>e.status===409&&/actualise/i.test(e.message))
  await assert.rejects(parcelLogistics({method:'POST',body:{op:'cancel_return',id:'x',revision:4}},res,{db}),e=>e.status===409)
  assert.equal(calls.length,2)
})

test('un achat SHEIN payé et lié à la vente la couvre pendant le transit, puis la réception compte une seule fois',()=>{
  const target=(sale,login='vendeur')=>({account:'acc-1',login,sale,sale_line:'l1'})
  const link=(sale,receipts=[],quantity=1)=>({item:'shein-1',quantity,receipts,sales:[target(sale)]})
  const sales=[{id:'v1',accountId:'acc-1',account:'vendeur',lines:[{id:'l1',quantity:2}]},{id:'v2',accountId:'acc-1',account:'vendeur',lines:[{id:'l1',quantity:1}]}]
  const left=(pieces,links)=>uncoveredSales(sales,pieces,transitUnits(links)).map(s=>[s.id,s.lines[0].quantity])
  // En transit : un exemplaire de v1 est couvert, v2 reste à acheter.
  assert.deepEqual(left([],[link('v1')]),[['v1',1],['v2',1]])
  // Le compte est reconnu par son pseudo quand la vente ne porte pas l’identifiant Scalency.
  assert.deepEqual(uncoveredSales([{id:'v2',account:'Vendeur',lines:[{id:'l1'}]}],[],transitUnits([link('v2')])),[])
  assert.equal(uncoveredSales([{id:'v2',account:'autre',lines:[{id:'l1'}]}],[],transitUnits([link('v2')])).length,1)
  // Réceptionné et affecté à v1 : la pièce compte, le lien ne compte plus (un exemplaire, pas deux).
  const assigned={account:'acc-1',sale:'v1',sale_line:'l1'}
  assert.deepEqual(left([assigned],[link('v1',[assigned])]),[['v1',1],['v2',1]])
  // Réceptionné et gardé en stock, ou utilisé pour une autre vente : la vente revient au panier.
  assert.deepEqual(left([],[link('v1',[{account:null,sale:null,sale_line:null}])]),[['v1',2],['v2',1]])
  assert.deepEqual(left([{account:'acc-1',sale:'v9',sale_line:'l1'}],[link('v1',[{account:'acc-1',sale:'v9',sale_line:'l1'}])]),[['v1',2],['v2',1]])
  // Ligne SHEIN de 2 exemplaires liée à deux ventes : celui déjà reçu en stock n’est plus en transit, l’autre l’est encore.
  const stocked=[{account:null,sale:null,sale_line:null}]
  assert.deepEqual(left([],[link('v1',stocked,2),link('v2',stocked,2)]),[['v1',1],['v2',1]])
  assert.deepEqual(left([],[link('v1',[],2),link('v2',[],2)]),[['v1',1]])
})

test('le stock du panier renvoie les achats payés en transit des ventes ouvertes, sans bloquer si leur lecture échoue',async()=>{
  const entry=(order_id,archive_line,login='vendeur')=>({order_id,account_id:'acc-1',login,line_id:'l1',archive_line})
  const item=(id,quantity,receipts=[])=>({id,quantity,receipts})
  const tables={
    shein_receipts:()=>({data:[{stock_id:'p1',return_stage:null},{stock_id:'p2',return_stage:'requested'}],count:2,error:null}),
    scalency_order_entries:()=>({data:[entry('v1','a1'),entry('v1','a1','acc-1'),entry('v2','a2'),entry('v3','a3')],count:4,error:null}),
    shein_order_links:()=>({data:[{line_id:'a1',item:item('s1',1)},{line_id:'a2',item:item('s2',1,[{account:'acc-1',sale:'v2',sale_line:'l1'}])}],error:null})
  }
  const sale=id=>({account:'acc-1',login:'vendeur',sale:id,sale_line:'l1'})
  const db=fakeDb(tables),res=reply()
  const readMatches=async()=>({matches:new Map([['s1',[{...sale('v1'),origin:'sku'}]],['s9',[{...sale('v9'),origin:'sku'},{...sale('v8'),origin:'sku',before:true}]]]),held:{},received:{},items:new Map([['s1',{quantity:1}],['s9',{quantity:2}]])})
  await parcelLogistics({method:'GET',query:{view:'stock'}},res,{db,readMatches})
  assert.deepEqual(res.body.pieces.map(p=>p.stock_id),['p1'])
  // v1 : payé, en transit (une seule cible malgré la commande lue deux fois). v2 : déjà réceptionné. v3 : rien d’acheté.
  // v9 : retrouvé par SKU et taille. v1 vu des deux façons ne compte qu’une fois. v8 : achat plus ancien que la vente, à vérifier d’abord.
  assert.deepEqual(res.body.transit,[sale('v1'),sale('v9')])
  const steps=table=>db.calls.find(c=>c.table===table).steps
  assert.ok(steps('scalency_order_entries').some(([name,...args])=>name==='or'&&/order_status\.not\.in\.\(.*cancelled.*shipped/.test(args[0])))
  assert.deepEqual(steps('shein_order_links').filter(([name])=>name!=='select'),[['in','line_id',['a1','a2','a3']],['eq','item.present',true],['in','item.status',['processing','shipped','delivered']]])
  assert.deepEqual(db.calls.map(c=>c.table).sort(),['scalency_order_entries','scalency_settings','scalency_settings','shein_order_links','shein_receipts'])
  const warn=console.warn;console.warn=()=>{}
  try{
    const broken=fakeDb({...tables,shein_order_links:()=>({data:null,error:{code:'PGRST200',message:'relation'}})}),next=reply()
    await parcelLogistics({method:'GET',query:{view:'stock'}},next,{db:broken,readMatches})
    assert.deepEqual(next.body,{pieces:[{stock_id:'p1',return_stage:null}],transit:null,robot:{paused:false,lines:{},extra:[]}})
  }finally{console.warn=warn}
})

// Tableau des ventes minimal : une vente à envoyer (v1, ligne l1) pour la variante SKU1 · M · noir.
const boardTables={scalency_records:read=>{
  const kind=read.steps.find(([name,column])=>name==='eq'&&column==='kind')?.[2]
  const rows=kind==='accounts'?[{remote_id:'acc-1',login:'vendeur'}]:kind==='orders'?[{payload:{id:'v1',account:'acc-1',order_date:'2026-12-01T10:00:00Z',
    normalized_status:'payment_received',state:'to_order',items:[{id:'l1',sku:'SKU1',size:'M',color:'noir',quantity:1}]}}]:[]
  return {data:rows,count:rows.length,error:null}
}}
const ID='00000000-0000-0000-0000-00000000000a',user={id:'u1'}
const variant={sku:'SKU1',size:'M',color:'noir'}

test('une pièce existante déjà vendue ne se réceptionne pas sans sa vente',async()=>{
  const order=legacy=>[{ref:'GREF12345',order_date:'2026-12-01',parcel:{tracking_number:'TRACK123',delivered:false},parcel_count:1,articles:[{id:'line',...variant,quantity:1}],legacy}]
  const calls=[]
  const rpc=async(name,args)=>{calls.push(name);return name==='shein_lookup_tracking'?{data:order([{id:'sold',sku:'SKU1',size:'M'},{id:'kept',sku:'SKU1',size:'M'}]),error:null}:{data:ID,error:null}}
  const db=fakeDb({...boardTables,items:()=>({data:[{id:'sold',status:'vendu'},{id:'kept',status:'en_stock'}],error:null}),shein_order_items:()=>({data:variant,error:null})},rpc)
  // L’écran reçoit le statut de chaque pièce existante.
  const res=reply()
  await parcelLogistics({method:'GET',query:{tracking:'TRACK123'}},res,{db,user})
  assert.deepEqual(res.body.orders[0].legacy.map(l=>[l.id,l.status]),[['sold','vendu'],['kept','en_stock']])
  const receive=fields=>parcelLogistics({method:'POST',body:{op:'receive',supplier_line:'line',unit:1,tracking:'TRACK123',location:'B3',...fields}},reply(),{db,user})
  calls.length=0
  await assert.rejects(receive({legacy:'sold'}),e=>e.status===409&&/déjà marquée vendue/.test(e.message))
  assert.deepEqual(calls,['shein_lookup_tracking'])
  // Avec sa vente, ou pour une pièce encore en stock, la réception part à la base.
  await receive({legacy:'sold',account:'acc-1',sale:'v1',sale_line:'l1'})
  await receive({legacy:'kept'})
  assert.deepEqual(calls.filter(name=>name==='shein_logistics_change').length,2)
})

test('une pièce déjà bloquée « vendue sans vente » peut être affectée à sa vente ou confirmée envoyée',async()=>{
  const receipt=(patch={})=>({revision:3,sale:null,return_stage:null,physical:{status:'vendu'},article:variant,...patch})
  const run=async(body,{row=receipt(),moved=[{id:ID}],held=[{stock_id:ID}],fail=null}={})=>{
    const log=[]
    const db=fakeDb({...boardTables,
      shein_receipts:read=>{const update=read.steps.find(([name])=>name==='update');if(update)log.push(['receipt',update[1].revision]);return update?{data:held,error:null}:{data:row,count:1,error:null}},
      items:read=>{const update=read.steps.find(([name])=>name==='update');log.push(['item',update[1].status,read.steps.find(([name,column])=>name==='eq'&&column==='status')[2]]);return {data:moved,error:null}}
    },async(name,args)=>{log.push(args.p_data?.revision===4?[name,args.p_op,'rev4']:[name,args.p_op]);return fail?{data:null,error:{message:fail}}:{data:ID,error:null}})
    const res=reply()
    try{await parcelLogistics({method:'POST',body:{id:ID,revision:3,...body}},res,{db,user})}catch(error){return {log,error}}
    return {log,body:res.body}
  }
  const assign={op:'assign',account:'acc-1',sale:'v1',sale_line:'l1'}
  // Affectation : verrou par révision, « en stock » le temps de l’appel, la base affecte (nouvelle révision) puis repasse la pièce « vendu ».
  assert.deepEqual(await run(assign),{log:[['receipt',4],['item','en_stock','vendu'],['shein_logistics_change','assign','rev4']],body:{id:ID}})
  // Refus de la base : la pièce retrouve son état.
  const refused=await run(assign,{fail:'vente_deja_affectee'})
  assert.deepEqual(refused.log,[['receipt',4],['item','en_stock','vendu'],['shein_logistics_change','assign','rev4'],['item','vendu','en_stock']])
  assert.equal(refused.error.status,409)
  // Pièce modifiée entre-temps : rien n’est écrit.
  assert.deepEqual((await run({...assign,revision:2})).log,[])
  // Quelqu’un d’autre a pris la pièce entre la lecture et le verrou : le stock n’est pas touché.
  const second=await run(assign,{held:[]})
  assert.deepEqual(second.log,[['receipt',4]]);assert.equal(second.error.status,409)
  assert.deepEqual((await run(assign,{moved:[]})).log,[['receipt',4],['item','en_stock','vendu']])
  // Une pièce normale en stock passe directement par la base.
  assert.deepEqual((await run(assign,{row:receipt({physical:{status:'en_stock'}})})).log,[['shein_logistics_change','assign']])
  // Envoi sans vente : verrou par révision, puis la pièce passe « envoyé ».
  const send={op:'send',unlinked:true}
  assert.deepEqual(await run(send),{log:[['receipt',4],['item','envoye','vendu']],body:{id:ID}})
  for(const options of [{row:receipt({sale:'v1'})},{row:receipt({return_stage:'requested'})},{row:receipt({physical:{status:'en_stock'}})},{row:receipt({revision:4})},{row:null}]){
    const blocked=await run(send,options)
    assert.deepEqual(blocked.log,[]);assert.equal(blocked.error.status,409)
  }
  assert.equal((await run(send,{held:[]})).error.status,409)
  // « Confirmer la réexpédition » d’une pièce affectée garde le chemin habituel.
  assert.deepEqual((await run({op:'send'},{row:receipt({sale:'v1'})})).log,[['shein_logistics_change','send']])
  // La liste propose les ventes possibles pour une pièce bloquée, comme pour une pièce en stock.
  const piece=status=>({stock_id:ID,supplier_line:'line',sale:null,return_stage:null,physical:{status},article:{id:'line',...variant}})
  for(const [status,sales] of [['vendu',['v1']],['en_stock',['v1']],['envoye',undefined]]){
    const res=reply()
    await parcelLogistics({method:'GET',query:{}},res,{db:fakeDb({...boardTables,shein_receipts:()=>({data:[piece(status)],count:1,error:null})}),user})
    assert.deepEqual(res.body.choices.line?.map(c=>c.sale),sales)
  }
})

test('écran Ventes : les arrivées viennent avec l’état du panier SHEIN, sans ce que le robot garde pour lui',async()=>{
  const memo={status:'in_cart',sku:'sz1',size:'M',quantity:1}
  const value={rev:12,holder:{device:'pc',until:'2026-12-26T00:10:00Z'},before:[{sku:'sz1',size:'M',quantity:1}],paused:false,seen_at:'2026-12-26T00:00:00Z',checked_at:'2026-12-26T00:00:03Z',problem:null,lines:{k:memo},extra:[]}
  const readMatches=async()=>({matches:new Map(),held:{},received:{},items:new Map()})
  const res=reply()
  // Avec les commandes Temu des articles repris d'un concurrent, lues pour ce compte.
  const temu={'TEMU-AAAA111100':[{sn:'PO-211-10000000000000001',goods:'601000000000001',at:'2026-12-25T10:00:00Z',qty:1,state:'shipped'}]},asked=[]
  await parcelLogistics({method:'GET',query:{view:'arrivals'}},res,{db:fakeDb({scalency_settings:()=>({data:{value},error:null})}),user:{id:'u1'},readMatches,readTemu:async(_db,user)=>{asked.push(user.id);return temu}})
  assert.deepEqual(res.body,{rows:[],temu,cart:{paused:false,problem:null,seen_at:'2026-12-26T00:00:00Z',lines:{k:memo}}})
  assert.deepEqual(asked,['u1'])
  // Panier illisible : les arrivées sont rendues quand même, l'écran n'affirme rien sur le panier.
  const next=reply()
  // Commandes Temu illisibles : pareil, les arrivées sont rendues, sans commande Temu.
  await parcelLogistics({method:'GET',query:{view:'arrivals'}},next,{db:fakeDb({scalency_settings:()=>({data:null,error:{code:'57014',message:'timeout'}})}),readMatches,readTemu:async()=>{throw Object.assign(Error('base'),{code:'57014'})}})
  assert.deepEqual(next.body,{rows:[],temu:{},cart:null})
})

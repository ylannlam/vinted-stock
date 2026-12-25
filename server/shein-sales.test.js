import test from 'node:test'
import assert from 'node:assert/strict'
import {matchPurchases,sameArticle} from '../src/lib/purchaseMatches.js'
import {purchaseSize} from '../src/lib/dailyPurchases.js'
import {attachSales,linkedOrderLines,matchedTransit,namelessSales,readPurchaseMatches,salesCount,saleArrivals} from './shein-sales.js'
import {importSheinOrder,keepKnownItems,splitVariant,validateSheinOrder} from './shein-orders.js'

const item=(id,patch={})=>({id,sku:'sz1',size:'40/42(L)',color:'Vert',quantity:1,status:'delivered',order_date:'2026-12-03',...patch})
const sale=(id,patch={},line={})=>({id,account:'camille',accountId:'7',status:'label_sent',state:'ready',date:'2026-12-01T10:00:00Z',lines:[{id:'l'+id,sku:'SZ1',size:'L',quantity:1,title:'Robe verte',...line}],...patch})
const ids=(r,id)=>(r.matches.get(id)||[]).map(s=>s.sale)

test('la taille L de SHEIN « 40/42(L) » vaut L, comme 38(M) vaut M',()=>{
  assert.deepEqual(['40/42(L)','40/42 (L)','38(M)','44(0XL)','L'].map(purchaseSize),['l','l','m','xl','l'])
  assert.deepEqual(splitVariant('Vert / 40/42(L)'),['Vert','40/42(L)']);assert.deepEqual(splitVariant('Noir/Blanc / 38(M)'),['Noir/Blanc','38(M)'])
  assert.deepEqual(splitVariant('Vert/40/42(L)'),['Vert','40/42(L)']);assert.deepEqual(splitVariant('Noir / S/M'),['Noir','S/M']);assert.deepEqual(splitVariant('Noir'),['',''])
})
test('un achat est associé à la vente de même SKU et même taille ; autre taille ou taille inconnue : jamais',()=>{
  assert.deepEqual(ids(matchPurchases({items:[item('a')],sales:[sale('1')]}),'a'),['1'])
  assert.deepEqual(ids(matchPurchases({items:[item('a')],sales:[sale('1',{},{size:'M'})]}),'a'),[])
  const unsure=matchPurchases({items:[item('a')],sales:[sale('1',{},{size:null})]})
  assert.deepEqual(ids(unsure,'a'),[]);assert.deepEqual(unsure.unsure.get('a').map(s=>s.sale),['1'])
  assert.equal(sameArticle(item('a'),{sku:'sz1',size:'L',color:'Rouge'}),'no');assert.equal(sameArticle(item('a'),{sku:'sz2',size:'L'}),'no')
})
test('une vente annulée libère son achat, et un exemplaire ne couvre qu’une vente',()=>{
  assert.deepEqual(ids(matchPurchases({items:[item('a')],sales:[sale('1',{status:'cancelled'})]}),'a'),[])
  const r=matchPurchases({items:[item('a'),item('b',{order_date:'2026-12-04'})],sales:[sale('1'),sale('2',{date:'2026-12-02T10:00:00Z'}),sale('3',{date:'2026-12-02T11:00:00Z'})]})
  assert.deepEqual([ids(r,'a'),ids(r,'b')],[['1'],['2']])
  assert.deepEqual(ids(matchPurchases({items:[item('a',{quantity:2})],sales:[sale('1'),sale('2')]}),'a'),['1','2'])
})
test('un vieil achat ne prend pas une vente récente déjà couverte, et un exemplaire libre peut servir à une vente plus tardive',()=>{
  const old=item('a',{order_date:'2026-11-10'}),next=item('b')
  const r=matchPurchases({items:[old,next],sales:[sale('1')]})
  assert.deepEqual([ids(r,'a'),ids(r,'b')],[[],['1']])
  const later=matchPurchases({items:[old],sales:[sale('1')]}).matches.get('a')[0];assert.equal(later.before,true)
  // Vente trop ancienne pour cet achat : elle a été servie autrement.
  assert.deepEqual(ids(matchPurchases({items:[next],sales:[sale('1',{date:'2026-11-03T10:00:00Z'})]}),'b'),[])
  assert.deepEqual(ids(matchPurchases({items:[item('a',{status:'exception'})],sales:[sale('1')]}),'a'),[],'un achat remboursé ne couvre rien')
})
test('robe renvoyée à SHEIN : la vente ouverte le dit, sauf si une autre robe a été achetée ; une revente plus tardive n’est pas concernée',()=>{
  const back=item('a',{status:'exception',status_text:'Retour en cours'}),state=(items,sales,fixed)=>{const m=matchPurchases({items,sales,fixed});m.items=new Map(items.map(i=>[i.id,{...i,order_ref:'G'+i.id}]));m.held={};m.received={};return {rows:saleArrivals(m).map(r=>[r.sale,r.state,r.ref]),transit:matchedTransit(m).length}}
  assert.deepEqual(state([back],[sale('1')]),{rows:[['1','returned','Ga']],transit:0})
  const link=[{item:'a',sale:'1',sale_line:'l1',origin:'archive'}]
  assert.deepEqual(state([back],[sale('1')],link).rows,[['1','returned','Ga']])
  assert.deepEqual(state([back,item('b',{order_date:'2026-12-05'})],[sale('1')],link),{rows:[['1','arrived','Gb']],transit:1})
  assert.deepEqual(state([back],[sale('1',{date:'2026-12-10T10:00:00Z'})]).rows,[])
  assert.deepEqual(state([{...back,status_text:'Annulé'}],[sale('1')]).rows,[],'annulée par SHEIN : à racheter')
})
function db(tables){return {from:name=>{const q={select:()=>q,order:()=>q,range:(a,b)=>Promise.resolve({data:(tables[name]||[]).slice(a,b+1),count:(tables[name]||[]).length})};return q}}}
test('réceptions et anciens liens passent avant ; un ancien lien annulé libère l’achat, un lien introuvable reste compté',async()=>{
  const orders=[{ref:'G1',order_date:'2026-12-03',shein_order_items:['a','b','c','d'].map(id=>item(id,{present:true}))}]
  const tables={shein_orders:orders,shein_order_links:[{item_id:'b',line_id:'x'},{item_id:'c',line_id:'y'},{item_id:'d',line_id:'z'}],shein_receipts:[{stock_id:'p',supplier_line:'a',account:'7',sale:'2',sale_line:'l2'}]}
  const old=async()=>({b:[{sale:'1',line:'l1',status:'label_sent'}],c:[{sale:'9',line:'l9',status:'cancelled'}],d:[{sale:'perdu',status:'x'}]})
  const m=await readPurchaseMatches(db(tables),{id:'u'},{old,board:async()=>({sales:[sale('1'),sale('2'),sale('3')]})})
  assert.deepEqual([ids(m,'a'),ids(m,'b'),ids(m,'c'),ids(m,'d')],[['2'],['1'],['3'],[]])
  assert.deepEqual(['a','b','c','d'].map(id=>salesCount(m,id)),[1,1,1,1])
  assert.deepEqual(matchedTransit(m).map(t=>t.sale),['3'],'seul l’achat pas encore couvert autrement est ajouté au panier')
  const data=await attachSales(null,null,{orders:[{items:[{id:'c'},{id:'zz'}]}]},d=>d.orders,async()=>m)
  assert.deepEqual(data.orders[0].items.map(i=>i.matched.length),[1,0])
})

const url='https://fr.shein.com/robe-p-123456.html'
const body=(variant,sku='sz1')=>({ref:'GTEST00000',order_date:'2026-12-03',observed_at:new Date().toISOString(),items:[{sku,product_url:url,title:'Robe',quantity:1,unit_price:10,status_text:'Livré',...variant}]})
test('les anciens robots envoient le libellé complet : couleur et taille sont retrouvées sur le site',()=>{
  const i=validateSheinOrder(body({size:'',color:'',variant_text:'Vert / 40/42(L)'})).items[0]
  assert.deepEqual([i.color,i.size],['Vert','40/42(L)'])
})
test('un libellé de taille complété ou renommé garde l’article déjà connu ; une autre taille ne le remplace pas',()=>{
  const known=[{id:'ancien',sku:'sz1',supplier_id:'123456',size:'',color:'',quantity:1}]
  const fresh=[{id:'nouveau',sku:'sz1',supplier_id:'123456',size:'40/42(L)',color:'Vert',quantity:1}]
  assert.equal(keepKnownItems(fresh,known)[0].id,'ancien')
  assert.equal(keepKnownItems([{...fresh[0],size:'16A(16Y)',color:'Gris'}],[{...known[0],size:'16Y',color:'Gris'}])[0].id,'ancien')
  assert.equal(keepKnownItems(fresh,[{...known[0],size:'38(M)',color:'Vert'}])[0].id,'nouveau')
  assert.equal(keepKnownItems(fresh,[{...known[0],quantity:2}])[0].id,'nouveau')
  assert.equal(keepKnownItems([...fresh,{...fresh[0],id:'n2',size:'36(S)'}],known)[0].id,'nouveau','deux candidats : aucun choix au hasard')
})
test('à l’import, la taille corrigée est enregistrée sur l’article existant',async()=>{
  const sent=[],updates=[]
  const known=[{id:'ancien',sku:'sz1',supplier_id:'123456',size:'',color:'',quantity:1}]
  const q={select:()=>q,eq:k=>k==='present'?Promise.resolve({data:known}):q,update:v=>({eq:async(_k,id)=>{updates.push([id,v]);return {error:null}}})}
  await importSheinOrder({from:()=>q,rpc:async(name,args)=>{sent.push([name,args]);return {error:null}}},{enabled:true,id:'d'},body({size:'',color:'',variant_text:'Vert / 40/42(L)'}))
  assert.equal(sent[0][1].p_order.items[0].id,'ancien');assert.deepEqual(updates,[['ancien',{size:'40/42(L)',color:'Vert'}]])
})

test('25/12/2026 : les anciennes associations sont lues pendant que le tableau des boutiques se charge, avec les liens déjà lus',async()=>{
  const tables={shein_orders:[{ref:'G1',order_date:'2026-12-03',shein_order_items:[item('b',{present:true})]}],shein_order_links:[{item_id:'b',line_id:'x'}],shein_receipts:[]}
  const order=[];let given
  const old=async(base,list,links)=>{order.push('anciens');given={list,links};return {}}
  const board=async()=>{await new Promise(r=>setTimeout(r,30));order.push('boutiques');return {sales:[]}}
  await readPurchaseMatches(db(tables),{id:'u'},{old,board})
  assert.deepEqual(order,['anciens','boutiques'],'les anciens liens n’attendent plus le tableau')
  assert.deepEqual(given,{list:['b'],links:[{item_id:'b',line_id:'x'}]})
})
test('les liens déjà lus ne sont pas redemandés, et les deux lectures d’un paquet partent ensemble',async()=>{
  const asked=[];let flying=0,most=0
  const answer=table=>table==='scalency_order_entries'?[{order_id:1,account_id:'7',login:'a',line_id:2,archive_line:'x',order_status:'label_sent'}]:[]
  const fake={from:table=>({select:()=>({in:()=>({then:(ok,ko)=>{asked.push(table);flying++;most=Math.max(most,flying)
    return new Promise(r=>setTimeout(r,5)).then(()=>{flying--;return {data:answer(table),error:null}}).then(ok,ko)}})})})}
  const out=await linkedOrderLines(fake,['b'],[{item_id:'b',line_id:'x'},{item_id:'autre',line_id:'y'}])
  assert.deepEqual(asked.sort(),['scalency_order_entries','workspace_sales']);assert.equal(most,2)
  assert.deepEqual(out,{b:[{sale:'1',line:'2',account:'7',login:'a',status:'label_sent'}]})
  asked.length=0;await linkedOrderLines(fake,['b'])
  assert.deepEqual(asked,['shein_order_links'],'sans liens fournis, ils sont lus')
})

// 25/12/2026 : 47 ventes « sans SKU » retenaient le retour automatique, dont 35 annulées. Seules comptent celles qui ont pu prendre une robe.
test('ventes sans SKU qui retiennent le retour automatique : ni les annulées, ni une vente bloquée sans bordereau',()=>{
  const bare=(id,patch={})=>sale(id,{hasLabel:true,deadline:'2026-12-10T09:00:00Z',...patch},{sku:''})
  const list=namelessSales([
    sale('avec-sku'),
    bare('a-envoyer'),
    bare('annulee',{status:'cancelled'}),
    bare('expiree',{status:'expired'}),
    bare('partie',{status:'shipped'}),
    bare('terminee',{status:'completed',deadline:'2026-11-20T09:00:00Z'}),
    bare('terminee-sans-date',{status:'completed',deadline:null}),
    bare('bloquee',{status:'payment_received',hasLabel:false,deadline:null,date:'2026-12-02T10:00:00Z'}),
    bare('payee-hier',{status:'payment_received',hasLabel:false,deadline:null,date:'2026-12-24T10:00:00Z'}),
  ],'2026-12-25')
  assert.deepEqual(list,[{id:'a-envoyer',until:null},{id:'partie',until:'2026-12-17'},{id:'terminee',until:'2026-11-27'},{id:'terminee-sans-date',until:null},{id:'payee-hier',until:null}])
  // Lot dont la seule ligne sans SKU est annulée : rien à identifier.
  const lot={...sale('lot',{hasLabel:true,deadline:'2026-12-10T09:00:00Z'}),lines:[{id:'1',sku:'SZ1',size:'L',quantity:1},{id:'2',sku:'',size:'L',quantity:1,state:'cancelled'}]}
  assert.deepEqual(namelessSales([lot],'2026-12-25'),[])
  assert.deepEqual(namelessSales([{...lot,lines:[lot.lines[0],{...lot.lines[1],state:'ready'}]}],'2026-12-25'),[{id:'lot',until:null}],'même lot, ligne sans SKU encore à envoyer')
})

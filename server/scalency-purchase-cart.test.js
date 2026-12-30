import test from 'node:test'
import assert from 'node:assert/strict'
import {scalencyPurchaseCart,cartStock,cartDaySales,cartDaySummary} from '../src/lib/scalencyPurchaseCart.js'
import {shopBoard} from './shop-board.js'
import {transitUnits,uncoveredSales} from '../src/lib/parcelLogistics.js'

const day='2026-11-26'
const base={accountId:'seller',account:'vendeur',date:'2026-11-25T23:05:00Z',state:'to_order',status:'payment_received'}
const line={id:'line',sku:'sz123',title:'Robe bordeaux taille XL',size:'XL',quantity:1}
const product='https://fr.shein.com/Robe-p-123456.html'
const sale=(id,lines=[line],patch={})=>({...base,id,lines,...patch})

test('panier de Paris : lots, quantités, variantes et lignes déjà commandées',()=>{
  const sales=[sale('a',[{...line,quantity:2},{...line,id:'s',size:'S'},{...line,id:'old',state:'ordered'}]),
    sale('b'),sale('c',[line],{state:'cancelled'}),sale('d',[line],{status:'shipped'}),sale('e',[line],{date:'2026-11-26T23:00:00Z'}),
    sale('f',[],{}),sale('g',[line],{state:'to_pack'})]
  const cart=scalencyPurchaseCart(sales,day)
  assert.equal(cart.orders,2)
  assert.equal(cart.units,4)
  assert.deepEqual(cart.groups.map(g=>[g.size,g.quantity]),[['XL',3],['S',1]])
  assert.equal(cart.groups[0].search,'https://fr.shein.com/pdsearch/sz123/')
  assert.deepEqual(cart.incomplete.map(s=>s.id),['f'])
})

test('les références et liens SHEIN des ventes alimentent le panier même sans fiche de stock',()=>{
  const orders=[{id:'o',account:'seller',order_date:base.date,state:base.state,normalized_status:base.status,
    items:[{...line,size:null,quantity:2},{id:'link',sku:product+'?track=A',title:'Veste taille M',state:'to_order'},
      {id:'unknown',title:'Veste',supplier_link:'https://example.org/fake-p-123.html'}]}]
  const data=shopBoard({accounts:[{id:'seller',login:'vendeur'}],inventory:[],jobs:[],orders,drafts:[],
    references:{manual:[],ads:[],drafts:[],lines:[],products:[{supplier_sku:'SZ123',supplier_url:product+'?tracking=1'}]}})
  const cart=scalencyPurchaseCart(data.sales,day)
  assert.equal(cart.groups[0].size,'XL')
  assert.equal(cart.groups[0].product,product)
  assert.equal(cart.groups[1].size,'M')
  assert.equal(cart.groups[1].product,product)
  assert.equal(cart.groups[2].size,'')
  assert.ok(!cart.groups[2].product&&!cart.groups[2].search)
})

test('les ventes des jours précédents encore à commander restent au panier, marquées en retard',()=>{
  const sales=[sale('today'),sale('old',[{...line,id:'o'}],{date:'2026-11-23T10:00:00Z'}),sale('next',[line],{date:'2026-11-27T10:00:00Z'}),
    sale('bought',[{...line,state:'ordered'}],{date:'2026-11-20T10:00:00Z'}),sale('empty',[],{date:'2026-11-22T10:00:00Z'})]
  const cart=scalencyPurchaseCart(sales,day)
  assert.equal(cart.orders,2);assert.equal(cart.late,1);assert.equal(cart.units,2)
  assert.deepEqual(cart.groups.map(g=>[g.quantity,g.since,g.late]),[[2,'2026-11-23',true]])
  assert.deepEqual(cart.groups[0].entries.map(e=>[e.sale.id,e.line,e.day]),[['today','line','2026-11-26'],['old','o','2026-11-23']])
  assert.deepEqual(cart.incomplete.map(s=>s.id),['empty'])
  const only=scalencyPurchaseCart(sales,day,{only:true})
  assert.equal(only.units,1);assert.equal(only.late,0);assert.equal(only.groups[0].late,false);assert.deepEqual(only.incomplete,[])
})

test('une pièce en stock couvre un exemplaire, le solde reste à acheter et une variante incomplète est à confirmer',()=>{
  const piece=(id,article)=>({stock_id:id,physical:{emplacement:id},article:{sku:'SZ123',size:'XL',color:'noir',...article}})
  const groups=[{key:'a',sku:'sz123',size:'XL',color:'noir',quantity:3},{key:'b',sku:'sz123',size:'XL',color:'',quantity:1},{key:'c',sku:'autre',size:'XL',color:'noir',quantity:1}]
  const plan=cartStock(groups,[piece('p1'),piece('p2',{color:''}),piece('p3',{size:'S'}),piece('p4')])
  assert.deepEqual(plan.get('a').pieces.map(x=>[x.piece.stock_id,x.sure]),[['p1',true],['p4',true],['p2',false]])
  assert.deepEqual(plan.get('a').pieces[2].missing,['couleur'])
  assert.deepEqual([plan.get('a').buy,plan.get('a').unsure],[1,1])
  assert.deepEqual(plan.get('b'),{pieces:[],buy:1,unsure:0})
  assert.deepEqual(plan.get('c'),{pieces:[],buy:1,unsure:0})
  const single=cartStock([groups[0]],[piece('p1')]).get('a')
  assert.equal(single.pieces.length,1);assert.equal(single.buy,2)
  const unsure=cartStock([groups[1]],[piece('p1')]).get('b')
  assert.deepEqual([unsure.pieces[0].sure,unsure.pieces[0].missing,unsure.buy,unsure.unsure],[false,['couleur'],1,1])
})

test('une vente marquée emballée sans achat retrouvé reste signalée, à part de la liste à commander',()=>{
  const sales=[sale('local',[{...line,quantity:2}],{localPacked:'2026-11-25T23:30:00Z'}),sale('autre'),sale('scalency',[line],{packed:'2026-11-25T23:40:00Z'})]
  assert.deepEqual(scalencyPurchaseCart(sales,day).groups.map(g=>g.sales.map(s=>s.id)),[['autre']])
  const cart=links=>scalencyPurchaseCart(uncoveredSales(sales,[],transitUnits(links)),day,{packed:true})
  assert.equal(cart([]).units,3)
  const bought={item:'shein-1',quantity:1,receipts:[],sales:[{account:'seller',login:'vendeur',sale:'local',sale_line:'line'}]}
  // Un exemplaire payé en transit : il reste 1 + 1 robes sans achat.
  assert.deepEqual([cart([bought]).units,cart([bought]).groups[0].quantity,cart([bought]).orders],[2,2,2])
  // Réceptionné sans affectation : l’achat n’est plus déduit, la pièce en stock est proposée à la place.
  const stocked={stock_id:'p1',physical:{emplacement:'B3'},article:{sku:'SZ123',size:'XL',color:''}}
  const after=cart([{...bought,receipts:[{account:null,sale:null,sale_line:null}]}])
  assert.equal(after.units,3)
  assert.deepEqual(cartStock(after.groups,[stocked]).get(after.groups[0].key).pieces.map(x=>x.piece.stock_id),['p1'])
})

test('un article non reconnu par Scalency reste à acheter : il va au panier, signalé',()=>{
  const sales=[sale('inconnu',[{...line,id:'u',sku:'',state:'unknown_product'}],{state:'unknown_product'}),
    sale('sans-lignes',[],{state:'unknown_product'}),sale('connu')]
  const cart=scalencyPurchaseCart(sales,day)
  assert.equal(cart.units,2)
  assert.deepEqual(cart.groups.map(g=>[g.sales[0].id,g.unknown]).sort(),[['connu',false],['inconnu',true]])
  assert.deepEqual(cart.incomplete.map(s=>s.id),['sans-lignes'])
})

test('les ventes du jour choisi passent avant les retards, et le résumé explique chaque vente absente',()=>{
  const old=(id,date)=>sale(id,[{...line,id,sku:'sz'+id}],{date})
  const sales=[old('vieux','2026-11-20T10:00:00Z'),old('moyen','2026-11-23T10:00:00Z'),sale('jour',[{...line,id:'j',sku:'szjour'}]),
    sale('emballee',[line],{packed:'2026-11-26T08:00:00Z'}),sale('partie',[line],{status:'shipped'}),sale('annulee',[line],{state:'cancelled'}),
    sale('couverte',[{...line,id:'c'}]),sale('prete',[{...line,id:'p',state:'to_pack'}],{state:'to_pack'})]
  const remaining=uncoveredSales(sales,[{account:'seller',sale:'couverte',sale_line:'c'}])
  const cart=scalencyPurchaseCart(remaining,day)
  assert.deepEqual(cart.groups.map(g=>[g.sales[0].id,g.fresh,g.late]),[['jour',true,false],['vieux',false,true],['moyen',false,true]])
  assert.deepEqual(cartDaySummary(sales,remaining,day),{sold:6,order:1,covered:1,ready:1,packed:1,sent:1,closed:1,other:0})
  assert.deepEqual(cartDaySummary(sales,remaining,'2026-11-27'),{sold:0,order:0,covered:0,ready:0,packed:0,sent:0,closed:0,other:0})
  // 30/12/2026 : le jour choisi montre ses ventes une par une, pas seulement leur nombre. Celle à commander d'abord ; les
  // ventes des autres jours (retards) n'y sont pas.
  assert.deepEqual(cartDaySales(sales,remaining,day).map(v=>[v.sale.id,v.fate]),
    [['jour','order'],['couverte','covered'],['prete','ready'],['emballee','packed'],['partie','sent'],['annulee','closed']])
  assert.deepEqual(cartDaySales(sales,remaining,'2026-11-23').map(v=>[v.sale.id,v.fate]),[['moyen','order']])
  assert.deepEqual(cartDaySales(sales,remaining,'2026-11-27'),[])
  // À sort égal, la vente la plus récente d'abord.
  const two=[sale('matin',[{...line,id:'m'}],{date:'2026-11-26T08:00:00Z'}),sale('soir',[{...line,id:'s'}],{date:'2026-11-26T20:00:00Z'})]
  assert.deepEqual(cartDaySales(two,two,day).map(v=>v.sale.id),['soir','matin'])
})

test('un lot dont la ligne à commander est couverte et l’autre annulée compte comme couvert, pas comme prêt',()=>{
  const lot=sale('lot',[{...line,id:'a'},{...line,id:'x',state:'cancelled'}])
  const remaining=uncoveredSales([lot],[{account:'seller',sale:'lot',sale_line:'a'}])
  const s=cartDaySummary([lot],remaining,day)
  assert.deepEqual([s.sold,s.order,s.covered,s.ready],[1,0,1,0])
})

// 25/12/2026 : une souris payée 22 jours plus tôt, sans bordereau, était comptée parmi les « robes que le robot ne peut pas acheter ».
test('vente payée depuis plus d’une semaine sans bordereau ni date limite : hors du panier, signalée à part',()=>{
  const old={date:'2026-11-04T10:00:00Z'},mouse=sale('souris',[{id:'m',title:'Souris sans fil',quantity:1}],old)
  const cart=scalencyPurchaseCart([sale('today'),mouse],day)
  assert.deepEqual(cart.groups.flatMap(g=>g.entries.map(e=>e.sale.id)),['today']);assert.equal(cart.units,1);assert.equal(cart.orders,1);assert.equal(cart.late,0)
  assert.deepEqual(cart.stalled.map(s=>s.id),['souris']);assert.deepEqual(cart.incomplete,[])
  // Avec un bordereau ou une date limite, c'est une vente en retard ordinaire : elle reste au panier.
  for(const more of [{hasLabel:true},{deadline:'2026-11-09T09:00:00Z'}]){
    const kept=scalencyPurchaseCart([sale('robe',[line],{...old,...more})],day)
    assert.equal(kept.units,1);assert.deepEqual(kept.stalled,[])
  }
  // Sept jours : encore au panier.
  assert.equal(scalencyPurchaseCart([sale('robe',[line],{date:'2026-11-19T10:00:00Z'})],day).units,1)
  assert.equal(scalencyPurchaseCart([sale('robe',[line],{date:'2026-11-18T10:00:00Z'})],day).units,0)
  // Jour choisi dans le passé : l'ancienneté se compte jusqu'à aujourd'hui, pas jusqu'au jour choisi.
  const past=scalencyPurchaseCart([mouse],'2026-11-05',{today:day})
  assert.equal(past.units,0);assert.deepEqual(past.stalled.map(s=>s.id),['souris'])
  assert.equal(scalencyPurchaseCart([mouse],'2026-11-05').units,1,'sans le vrai jour, la vente du jour choisi reste au panier')
  // Colis marqués emballés : une vente emballée a son bordereau, elle n'est jamais dite bloquée.
  assert.deepEqual(scalencyPurchaseCart([sale('emb',[line],{...old,packed:true,hasLabel:true})],day,{packed:true}).stalled,[])
})

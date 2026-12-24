import test from 'node:test'
import assert from 'node:assert/strict'
import {matchPurchases} from '../src/lib/purchaseMatches.js'
import {ownedUnits} from './shein-sales.js'
import {withoutLots} from './parcel-logistics.js'
import {seenPatch} from './collector.js'
import {freshSales} from '../api/collector.js'

const sale=(id,date,patch={},line={})=>({id,account:'a',date,status:'label_sent',state:'to_order',lines:[{id:'l'+id,sku:'S1',size:'M',quantity:1,state:'to_order',...line}],...patch})
const item=(id,order_date,patch={})=>({id,sku:'S1',size:'38(M)',quantity:1,status:'processing',status_text:'En traitement',order_date,...patch})
const pairs=m=>[...m.matches].flatMap(([i,list])=>list.map(s=>i+'→'+s.sale))
test('un achat tardif couvre une vente encore à envoyer, jamais une vieille vente déjà partie',()=>{
  assert.deepEqual(pairs(matchPurchases({items:[item('i','2026-12-22')],sales:[sale('v','2026-12-05')]})),['i→v'])
  const m=matchPurchases({items:[item('i','2026-12-22')],sales:[sale('vieille','2026-12-05',{status:'shipped'}),sale('neuve','2026-12-21')]})
  assert.deepEqual(pairs(m),['i→neuve'])
})
test('« 38 » et « 38(M) » : le même achat',()=>assert.deepEqual(pairs(matchPurchases({items:[item('i','2026-12-22')],sales:[sale('v','2026-12-21',{},{size:'38'})]})),['i→v']))
test('commande au statut inconnu, à payer ou annulée à moitié : à vérifier avant de racheter ; annulée en entier : libre',()=>{
  const unclear=patch=>matchPurchases({items:[item('i','2026-12-22',patch)],sales:[sale('v','2026-12-21')]}).unclear.map(u=>u.sale)
  assert.deepEqual(unclear({status:'unknown',status_text:'Nouveau statut'}),['v']);assert.deepEqual(unclear({status:'unpaid'}),['v'])
  assert.deepEqual(unclear({status:'exception',quantity:2,status_text:'Livré · Annulé'}),['v']);assert.deepEqual(unclear({status:'exception',status_text:'Annulé'}),[])
  assert.deepEqual(unclear({}),[],'payée : déjà associée')
})
test('robe payée avant la vente et jamais réceptionnée : signalée, sauf si elle est ancienne ou déjà au stock',()=>{
  const m=(date,received={})=>({...matchPurchases({items:[item('i',date)],sales:[sale('v','2026-12-21')]}),held:{},received,items:new Map([['i',item('i',date)]])})
  assert.deepEqual(ownedUnits(m('2026-12-10'),'2026-12-24').map(u=>u.sale),['v'])
  assert.deepEqual([ownedUnits(m('2026-12-10',{i:1}),'2026-12-24'),ownedUnits(m('2026-09-10'),'2026-12-24')],[[],[]])
})
test('une pièce partie dans un lot de retour n’est plus comptée au stock',()=>{
  const p=(stock_id,sale)=>({stock_id,sale,article:{id:'i'}}),lot=state=>[{state,items:[{id:'i',units:1}]}]
  assert.deepEqual(withoutLots([p('1'),p('2'),p('3','v')],lot('submitted')).map(x=>x.stock_id),['2','3'])
  assert.equal(withoutLots([p('1')],lot('cancelled')).length,1)
})
test('l’association d’un robot actif se prolonge avant de finir',()=>{
  const now=Date.parse('2026-12-24T10:00:00Z')
  assert.equal(seenPatch({expires_at:'2027-01-10T00:00:00Z'},now).expires_at,'2027-03-24T10:00:00.000Z')
  assert.equal('expires_at' in seenPatch({expires_at:'2027-03-20T00:00:00Z'},now),false)
})
test('ventes relues avant le panier : une panne ou une lenteur de Scalency n’arrête pas le robot',async()=>{
  const read=[],quiet=console.warn;console.warn=()=>{}
  try{
    await freshSales({},{load:async()=>({refreshShopPage:async(_db,source)=>{read.push(source);throw Error('limite')}})})
    await freshSales({},{limit:20,load:async()=>({refreshShopPage:()=>new Promise(()=>{})})})
  }finally{console.warn=quiet}
  assert.deepEqual(read,['ventes','annulations'])
})

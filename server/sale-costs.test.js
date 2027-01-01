import test from 'node:test'
import assert from 'node:assert/strict'
import {autoKey,fillSaleCosts,purchaseCosts,unitPaid} from './sale-costs.js'
import {combinedBudgetRows,budgetTotals} from '../src/lib/budget.js'
import {refundIncome} from './shein-return-track.js'

// Base en mémoire : filtres, écriture conditionnelle et « ne remplace pas une ligne déjà là ».
function memory(tables){
  return {tables,from(name){
    const all=tables[name]??=[];let rows=all,patch=null,added=null,single=false
    const q={select:()=>q,eq(k,v){rows=rows.filter(r=>r[k]===v);return q},in(k,v){rows=rows.filter(r=>v.includes(r[k]));return q},
      is(k,v){rows=rows.filter(r=>(r[k]??null)===v);return q},not(k,_,v){rows=rows.filter(r=>(r[k]??null)!==v);return q},maybeSingle(){single=true;return q},
      update(p){patch=p;return q},
      upsert(list,{ignoreDuplicates}={}){added=[];for(const r of [].concat(list)){const old=all.find(x=>r.id?x.id===r.id:x.order_id===r.order_id&&x.line_id===r.line_id);if(!old){all.push({finance_confirmed:false,...r});added.push(r)}else if(!ignoreDuplicates)Object.assign(old,r)}return q},
      then(ok,ko){if(patch)rows.forEach(r=>Object.assign(r,patch));const data=structuredClone(added||rows);return Promise.resolve({error:null,data:single?data[0]??null:data}).then(ok,ko)}}
    return q
  }}
}
const matches=(...rows)=>({matches:new Map(rows.map(([item,...sales])=>[item.id,sales.map(([sale,units=1])=>({sale,sale_line:'l'+sale,units}))])),items:new Map(rows.map(([item])=>[item.id,item]))})
const run=(db,m,now)=>fillSaleCosts(db,{id:'u'},{read:async()=>m,now})
const t0=Date.parse('2026-12-24T10:00:00Z')

test('prix payé : celui de la commande, exemplaire par exemplaire ; inconnu reste inconnu',()=>{
  assert.equal(unitPaid({quantity:1,unit_price:9.994}),9.99)
  assert.deepEqual([0,1].map(i=>unitPaid({quantity:2,unit_price:null,paid_amounts:[8,9.5]},i)),[8,9.5])
  assert.equal(unitPaid({quantity:2,unit_price:null,paid_amounts:[8]},0),null)
  assert.equal(unitPaid({quantity:1,unit_price:null,paid_amounts:[null]}),null)
  const costs=purchaseCosts(matches([{id:'a',quantity:1,unit_price:10},['1']],[{id:'b',quantity:1,unit_price:7,status_text:'Remboursé'},['2']],[{id:'c',quantity:1,unit_price:6},['3',2]]))
  assert.deepEqual([...costs.values()].map(c=>[c.sale,c.cost]),[['1',10]],'robe renvoyée et vente de deux pièces servie à moitié : rien')
})
test('le prix d’achat se pose tout seul, sans jamais toucher une saisie, un coût vérifié ou une ancienne fiche',async()=>{
  const items=['1','2','3','4','5','6'].map(id=>[{id:'i'+id,quantity:1,unit_price:10+Number(id)},[id]])
  const db=memory({scalency_sale_costs:[{order_id:'2',line_id:'l2',actual_cost:4,finance_confirmed:false},{order_id:'3',line_id:'l3',actual_cost:null,finance_confirmed:false,notes:'à moi'}],
    scalency_order_entries:[{order_id:'4',line_id:'l4',archive_line:'old4'},{order_id:'5',line_id:'l5',archive_line:'old5'}],
    sales_lines:[{id:'old4',actual_cost:3,notes:'x'},{id:'old5',actual_cost:null,notes:'colis bleu'}]})
  assert.equal((await run(db,matches(...items),t0)).filled,4)
  const cost=id=>db.tables.scalency_sale_costs.find(r=>r.order_id===id)
  assert.deepEqual(['1','2','3','5','6'].map(id=>cost(id).actual_cost),[11,4,13,15,16]);assert.equal(cost('4'),undefined,'l’ancienne fiche a déjà son coût')
  assert.equal(cost('3').notes,'à moi');assert.equal(cost('5').notes,'colis bleu','la note de l’ancienne fiche reste visible')
  // Dix minutes : aucune relecture.
  assert.equal((await fillSaleCosts(db,{},{read:()=>{throw Error('lecture inutile')},now:t0+60000})).skipped,true)
  // Corrigé par l'utilisateur, vérifié, ou vidé exprès : intouchable. Encore automatique : suit la commande.
  cost('1').actual_cost=2;cost('3').finance_confirmed=true;cost('5').actual_cost=null
  const later=matches(...items.map(([i,s])=>[{...i,unit_price:20},s]))
  assert.equal((await run(db,later,t0+11*60000)).filled,1)
  assert.deepEqual(['1','2','3','5','6'].map(id=>cost(id).actual_cost),[2,4,13,null,20])
  assert.equal(db.tables.scalency_settings.find(r=>r.id===autoKey).value.values['6|l6'],20)
})
test('remboursement SHEIN : il diminue les dépenses du budget, une seule fois même s’il est déjà saisi à la main',()=>{
  const refunds=refundIncome([{id:'R1',ref:'GAAAAAAA1',refunded:t0,amount:14.87},{id:'R2',ref:'GAAAAAAA2',refunded:null,amount:9},{id:'R3',ref:'GAAAAAAA3',refunded:t0-86400000,amount:null}])
  assert.deepEqual(refunds.map(r=>[r.id,r.date,r.type,r.amount]),[['shein-refund-R1','2026-12-24','in',14.87]])
  const paid={id:'shein-GAAAAAAA1',order_ref:'GAAAAAAA1',date:'2026-12-01',type:'out',cat:'Stock Shein',amount:30}
  assert.deepEqual([budgetTotals(combinedBudgetRows([],[paid],[],refunds).rows)].map(t=>[t.expenses,t.income]),[[15.13,0]])
  const hand={id:'m',date:'2026-12-24',type:'in',cat:'Retour',label:'remboursement gaaaaaaa1',amount:14.87}
  assert.deepEqual([budgetTotals(combinedBudgetRows([hand],[paid],[],refunds).rows)].map(t=>[t.expenses,t.income]),[[15.13,0]])
})

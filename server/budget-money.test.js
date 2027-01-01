import test from 'node:test'
import assert from 'node:assert/strict'
import {saleMoney,temuMoney,readSaleMoney,readTemuMoney} from './budget-money.js'
import {snapshot} from './scalency-api.js'
import {combinedBudgetRows,budgetPeriodRows,budgetTotals,supplierTotals} from '../src/lib/budget.js'

// Données inventées.
const order=(id,status,more={})=>({id,account:'lea',tx:'9'+id,title:'Robe '+id,normalized_status:status,state:'done',order_date:'2026-12-20T10:00:00Z',status_updated_at:'2027-01-03T10:00:00Z',
  subtotal:'30',currency:'EUR',items:[{id:'l1',selling_price:'30'}],...more})
const line=(id,amount,more={})=>({id:'vinted-'+id,line_id:'scalency/lea/'+id+'/l1',order_key:id,account:'lea',date:'2026-12-20',type:'in',amount,label:'Robe',...more})
const amounts=rows=>rows.map(r=>[r.order_key,r.date,r.amount])

test('seule une vente terminée est un revenu, le jour où elle se termine ; les autres attendent',()=>{
  const r=saleMoney({orders:[order('1','completed'),order('2','delivered'),order('3','shipped',{subtotal:'12.5'}),order('4','payment_received')]})
  assert.deepEqual(amounts(r.received),[['1','2027-01-03',30]]);assert.equal(r.received[0].sold,'2026-12-20')
  assert.deepEqual(r.pending.map(p=>[p.order_key,p.amount,p.pending]).sort(),[['2',30,true],['3',12.5,true],['4',30,true]])
})
test('annulée, remboursée, en retour, expirée ou pas encore payée : nulle part',()=>{
  const gone=['cancelled','refunded','returning','returned','expired','suspended','pending_payment'].map((s,i)=>order('a'+i,s))
  assert.deepEqual(saleMoney({orders:[...gone,order('b','completed',{state:'returning'}),order('c','completed',{status_fr:'Remboursée'})],lines:gone.map(o=>line(o.id,30))}),{received:[],pending:[],unread:0})
})
test('le montant est celui reçu : le prix négocié, moins les frais et remboursements notés',()=>{
  const r=saleMoney({orders:[order('1','completed',{subtotal:'25'}),order('2','completed'),order('3','completed'),order('4','completed',{subtotal:null,items:[]})],
    lines:[line('1',30),line('2',28)],costs:[{order_id:'3',line_id:'l1',fees_amount:1.5,refund_amount:5}]})
  assert.deepEqual(r.received.map(x=>[x.order_key,x.amount]).sort(),[['1',25],['2',28],['3',23.5]])
  assert.equal(r.unread,1,'sans montant : signalée, jamais inventée')
})
test('montant versé : pris quand Scalency le donne, sinon le sous-total ; une vente annulée ne compte pas',()=>{
  const kept=(id,status,payout)=>{const {id:n,account,tx,...o}=order(id,status);const {payload}=snapshot('orders',{...o,id:n,account,vinted_transaction_id:tx,payout});return {...payload,tx}}
  const orders=[kept('1','completed','27.40'),kept('2','completed',null),kept('3','cancelled','27.40'),kept('4','completed',26),kept('5','completed','0')]
  assert.deepEqual(orders.map(o=>o.payout),['27.40',undefined,'27.40',26,'0'],'gardé seulement s’il est rempli')
  const r=saleMoney({orders,costs:[{order_id:'1',line_id:'l1',fees_amount:2,refund_amount:null}]})
  assert.deepEqual(r.received.map(x=>[x.order_key,x.amount]).sort(),[['1',27.4],['2',30],['4',26],['5',30]]);assert.deepEqual(r.pending,[])
})
test('une vente avec deux copies chez Scalency ne compte qu’une fois, même sous deux identifiants de compte',()=>{
  const live=order('20','completed',{tx:'77'}),old=order('10','label_sent',{tx:'77',account:'vt-123',status_updated_at:'2026-12-21T10:00:00Z'})
  for(const orders of [[live,old],[old,live]]){const r=saleMoney({orders});assert.deepEqual(amounts(r.received),[['20','2027-01-03',30]]);assert.deepEqual(r.pending,[])}
  const back=saleMoney({orders:[old,order('20','cancelled',{tx:'77'})]});assert.deepEqual([back.received,back.pending],[[],[]])
})
test('une vente qui avance change de case sans compter deux fois',()=>{
  const at=(status,when)=>saleMoney({orders:[order('1',status,{status_updated_at:when})]}),sum=r=>[r.received.length,r.pending.length]
  assert.deepEqual([at('shipped','2026-12-22T10:00:00Z'),at('delivered','2026-12-28T10:00:00Z'),at('completed','2027-01-03T10:00:00Z'),at('refunded','2027-01-09T10:00:00Z')].map(sum),[[0,1],[0,1],[1,0],[0,0]])
})
test('le jour est celui de Paris : terminée à 23 h 30 à Londres le 31, reçue le 1er janvier',()=>{
  assert.equal(saleMoney({orders:[order('1','completed',{status_updated_at:'2026-12-31T23:30:00Z'})]}).received[0].date,'2027-01-01')
})
test('ancienne vente : son état d’archive décide, et Scalency passe devant s’il la connaît',()=>{
  const old=(id,status,tx)=>[line(id,20,{line_id:id,order_key:null}),{id,status,tx}],all=[old('h1','completed','1'),old('h2','shipped','2'),old('h3','refunded','3'),old('h4','completed','94')]
  const r=saleMoney({orders:[order('4','completed',{items:[]})],lines:all.map(a=>a[0]),archive:all.map(a=>a[1])})
  assert.deepEqual(r.received.map(x=>x.line_id).sort(),['h1','scalency-order/lea/4']);assert.deepEqual(r.pending.map(x=>x.line_id),['h2'])
})
const temu=(n,state,more={})=>({sn:'PO-211-1234567890'+n,at:'2027-01-02T10:00:00Z',state,status_text:'',total:19.05,currency:'EUR',items:[{title:'Lampe'},{title:'Table'}],first_seen:'2027-01-02T11:00:00Z',changed_at:'2027-01-02T11:00:00Z',...more})
test('Temu : payée elle compte, pas payée ou annulée non ; remboursée elle revient le jour du remboursement',()=>{
  const r=temuMoney([temu(1,'processing'),temu(2,'delivered'),temu(3,'unpaid'),temu(4,'cancelled'),temu(5,'refunded',{changed_at:'2027-02-04T10:00:00Z'})])
  assert.deepEqual(r.expenses.map(e=>[e.order_ref.at(-1),e.amount,e.cat,e.label]),[1,2,5].map(n=>[String(n),19.05,'Stock Temu','Lampe + 1 article']))
  assert.deepEqual(r.refunds.map(e=>[e.order_ref.at(-1),e.date,e.amount]),[['5','2027-02-04',19.05]])
  const rows=combinedBudgetRows([],r.expenses,[],r.refunds).rows
  assert.deepEqual(['2027-01','2027-02'].map(m=>budgetTotals(budgetPeriodRows(rows,m)).expenses),[57.15,-19.05]);assert.equal(budgetTotals(rows).income,0)
})
test('Temu : relue plusieurs fois, une commande compte une fois ; sans montant ou partiellement remboursée, elle est signalée',()=>{
  const once=temuMoney([temu(1,'processing'),temu(1,'shipped'),temu(1,'delivered')]);assert.equal(once.expenses.length,1)
  assert.equal(budgetTotals(combinedBudgetRows([],[...once.expenses,...once.expenses]).rows).expenses,19.05)
  assert.deepEqual([temuMoney([temu(1,'shipped',{total:null}),temu(2,'shipped',{currency:'USD'}),temu(3,'refunded',{total:null})])].map(r=>[r.expenses.length,r.refunds.length,r.unread]),[[0,0,2]])
  const part=temuMoney([temu(1,'refunded',{status_text:'Partiellement remboursée'})]);assert.deepEqual([part.expenses[0].review_required,part.refunds.length],[true,0])
})
test('Temu : un achat déjà tapé à la main ne compte pas deux fois, avec ou sans numéro ; deux achats du même prix restent deux',()=>{
  const {expenses}=temuMoney([temu(1,'shipped'),temu(2,'shipped')]),hand=more=>({id:'m',type:'out',cat:'Stock Temu',label:'',date:'2027-01-01',amount:19.05,...more}),total=m=>budgetTotals(combinedBudgetRows([m],expenses).rows).expenses
  assert.equal(total(hand({amount:20,label:'commande po-211-12345678901'})),39.05,'le numéro suffit, ton montant est gardé')
  assert.equal(total(hand()),38.1,'même montant, même semaine : une saisie remplace une commande, pas deux')
  for(const other of [{cat:'Emballage'},{amount:19},{date:'2026-12-20'}])assert.equal(total(hand(other)),other.amount?57.1:57.15,JSON.stringify(other))
  assert.deepEqual(supplierTotals(combinedBudgetRows([hand({cat:'Emballage'})],expenses).rows).map(s=>s.amount),[0,38.1,19.05])
})
// Fausse base : chaque table rend ses lignes, comme la vraie lecture page par page.
const base=tables=>({rpc:async()=>({data:tables.rpc||[],error:null}),from(name){let id;const q={maybeSingle:async()=>({data:(tables[name]||[]).find(r=>r.id===id)||null,error:null}),eq:(k,v)=>{id=v;return q},then:(ok,no)=>Promise.resolve({data:tables[name]||[],error:null}).then(ok,no),range:async(a,b)=>({data:(tables[name]||[]).slice(a,b+1),error:null})}
  for(const k of ['select','gte','order','in','not','limit','like'])q[k]=()=>q;return q}})
test('lecture de la base : commandes, frais et anciennes ventes réunis',async()=>{
  const r=await readSaleMoney(base({scalency_records:[order('1','completed'),order('2','shipped')],rpc:[line('1',30),line('h1',20,{line_id:'h1',order_key:null})],scalency_sale_costs:[{order_id:'1',line_id:'l1',fees_amount:2,refund_amount:null}],sales_lines:[{id:'h1',order:{transaction_id:'5',status:'completed'}}]}))
  assert.deepEqual(r.received.map(x=>x.amount).sort(),[20,28]);assert.equal(r.pending.length,1)
})
test('lecture Temu : par les fonctions du suivi Temu, sans suivre aucun lien',async t=>{
  const seen=t.mock.method(globalThis,'fetch',async()=>{throw Error('aucun appel attendu')})
  const r=await readTemuMoney(base({scalency_settings:[{id:'temu-orders',value:{on:true,days:['2027-01-02'],orders:{}}},{id:'temu-orders:2027-01-02',value:{orders:{a:temu(1,'shipped')}}}]}),{id:'u'},Date.parse('2027-01-03T10:00:00Z'))
  assert.equal(r.expenses.length,1);assert.equal(r.since,'2026-12-31');assert.equal(seen.mock.callCount(),0)
})

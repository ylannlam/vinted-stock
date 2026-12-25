import test from 'node:test'
import assert from 'node:assert/strict'
import {freeSlots,receiveBody,receivePlan} from './receiveAll.js'

const article=(id,more={})=>({id,sku:'SK'+id,size:'M',color:'Noir',title:'Robe '+id,quantity:1,...more})
const order=(articles,more={})=>({ref:'GSH1',order_date:'2026-12-10',parcel:{tracking_number:'TRK123456',delivered:true,events:[{at:'2026-12-20T10:00:00Z',text:'Livré'}],skus:[]},parcel_count:1,articles,legacy:[],...more})
const sale=(n,more={})=>({key:'k'+n,account:'acc',login:'lola',sale:'s'+n,sale_line:'1',quantity:1,...more})
const stock=[{emplacement:'C1',status:'en_stock'},{emplacement:'C3',status:'en_stock'},{emplacement:'C4',status:'envoye'}]

test('emplacements libres : les trous d’abord, sans reprendre une place occupée par une pièce reçue à l’instant',()=>{
  assert.deepEqual(freeSlots(2,stock,[]),['C2','J1'],'C4 est libre mais le carton C s’arrête à C3 : on passe au suivant')
  assert.deepEqual(freeSlots(1,stock,[{physical:{emplacement:'C2',status:'en_stock'}}]),['J1'])
  assert.deepEqual(freeSlots(40,stock,[]).length,17,'pas plus que la place connue : le reste se saisit à la main')
})
test('tout recevoir : la vente connue part à l’emballage, le reste au stock, chacun à sa place',()=>{
  const a=article('a'),b=article('b'),o=order([a,b])
  const plan=receivePlan({orders:[o],choices:id=>id==='a'?[sale(1)]:[],suggested:{a:[{sale:'s1',sale_line:'1'}]},stock,today:'2026-12-25'})
  assert.deepEqual(plan.auto.map(r=>[r.article.id,r.choice?.sale||null,r.location,r.date]),[['a','s1','C2','2026-12-20'],['b',null,'J1','2026-12-20']])
  assert.deepEqual(plan.manual,[])
  assert.deepEqual(receiveBody(plan.auto[0]),{op:'receive',supplier_line:'a',unit:1,tracking:'TRK123456',delivered_on:'2026-12-20',location:'C2',separate:false,verified:false,account:'acc',sale:'s1',sale_line:'1'})
  assert.equal(receiveBody(plan.auto[1],' B9 ').location,'B9')
  assert.equal('sale' in receiveBody(plan.auto[1]),false,'sans vente : elle reste au stock')
})
test('tout recevoir ne devine rien : deux ventes pour une robe, pièce déjà au stock, colis fractionné',()=>{
  const a=article('a'),b=article('b'),c=article('c')
  const both={a:[{sale:'s1',sale_line:'1'},{sale:'s2',sale_line:'1'}]}
  let plan=receivePlan({orders:[order([a])],choices:()=>[sale(1),sale(2)],suggested:both,stock})
  assert.deepEqual([plan.auto.length,plan.manual[0].reason],[0,'2 ventes attendent cette robe : choisis laquelle'])
  // Deux exemplaires pour deux ventes : chacun la sienne.
  plan=receivePlan({orders:[order([article('a',{quantity:2})])],choices:()=>[sale(1),sale(2)],suggested:both,stock})
  assert.deepEqual(plan.auto.map(r=>[r.unit,r.choice.sale]),[[1,'s1'],[2,'s2']])
  plan=receivePlan({orders:[order([b],{legacy:[{id:'x',sku:'SKb',size:'M'}]})],stock})
  assert.match(plan.manual[0].reason,/déjà notée dans le Stock/)
  plan=receivePlan({orders:[order([c],{parcel_count:2})],stock})
  assert.match(plan.manual[0].reason,/plusieurs colis/)
  // Colis fractionné dont SHEIN donne le contenu : seules ses robes sont proposées, et la vérification est demandée une fois.
  const split=order([a,c],{parcel_count:2});split.parcel.skus=['ska']
  plan=receivePlan({orders:[split],stock})
  assert.deepEqual([plan.auto.map(r=>r.article.id),plan.split,receiveBody(plan.auto[0]).verified],[['a'],true,true])
})
test('tout recevoir : un exemplaire déjà reçu n’est pas reproposé, sans place libre la robe reste à saisir',()=>{
  const a=article('a',{quantity:2})
  const plan=receivePlan({orders:[order([a])],pieces:[{supplier_line:'a',unit_no:1,physical:{emplacement:'C2',status:'en_stock'}}],stock,today:'2026-12-25'})
  assert.deepEqual(plan.auto.map(r=>[r.unit,r.location]),[[2,'J1']])
  const full=receivePlan({orders:[order([article('z')],{parcel:{tracking_number:'TRK1',skus:[]}})],stock:Array.from({length:16},(_,n)=>({emplacement:'J'+(n+1),status:'en_stock'})),today:'2026-12-25'})
  assert.deepEqual([full.auto[0].location,full.auto[0].date],['','2026-12-25'],'colis pas encore noté livré par SHEIN : reçu aujourd’hui')
})

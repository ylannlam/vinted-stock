import test from 'node:test'
import assert from 'node:assert/strict'
import {cartWants,planCart,cartWork,robotCart,changeCart,cartKey} from './shein-cart.js'
import {cartLineKey,cartLineState} from '../src/lib/sheinCart.js'

const now=Date.parse('2026-12-22T10:00:00Z')
const sale=(id,patch={},line={})=>({id,accountId:'c1',account:'vendeur',date:'2026-12-21T10:00:00Z',status:'label_sent',state:'to_order',title:'Robe',
  lines:[{id:'l'+id,sku:'sz111',title:'Robe longue',size:'XL',quantity:1,state:'to_order',supplierUrl:'https://fr.shein.com/Robe-p-1.html',...line}],...patch})
const context=(sales,pieces=[],transit=[])=>({sales,pieces,transit})
const id=s=>cartLineKey(s,s.lines[0].id)
const at=(sku,size,quantity=1)=>({sku,size,quantity})
const plan=(sales,cart=[],lines={},when=now)=>planCart({wants:cartWants(context(sales),now),lines,cart,now:when})

test('une vente à envoyer sans achat part au panier ; payée, expédiée, annulée ou emballée, non',()=>{
  const a=sale('1'),transit=[{account:'c1',login:'vendeur',sale:'2',sale_line:'l2'}]
  const wants=cartWants(context([a,sale('2'),sale('3',{status:'shipped'}),sale('4',{status:'cancelled'}),sale('5',{packed:true})],[],transit),now)
  assert.deepEqual(wants.map(w=>[w.id,w.hold]),[[id(a),null],[id(sale('5')),'packed']]);assert.equal(wants[0].size,'XL');assert.equal(wants[0].hold,null)
  assert.equal(cartWants(context([sale('6',{},{sku:null})]),now)[0].hold,'sku_missing')
  assert.equal(cartWants(context([sale('7',{localPacked:'2026-12-21'})]),now)[0].hold,'packed')
  const piece={stock_id:'p',physical:{status:'en_stock'},delivered_on:'2026-12-20',article:{sku:'sz111',size:'44(XL)',color:'Noir'}}
  assert.equal(cartWants(context([a],[piece]),now)[0].hold,'stock_check','pièce sans couleur connue côté vente : à vérifier avant d’acheter')
  assert.equal(cartWants(context([sale('8',{},{color:'noir'})],[piece]),now).length,0,'pièce certaine en stock : rien à acheter')
})
test('un article déjà mis à la main compte : aucun doublon',()=>{
  const a=sale('1'),b=sale('2'),r=plan([a,b],[at('SZ111','44(XL)')])
  assert.deepEqual(r.add.map(x=>[x.id,x.quantity]),[[id(b),1]]);assert.equal(r.lines[id(a)].status,'in_cart')
  assert.deepEqual(plan([a],[at('sz111','L')]).add.length,1,'une autre taille ne compte pas')
  assert.equal(plan([a],[at('sz111','0XL')]).add.length,0,'0XL et XL sont le même 44')
})
test('robe déjà rangée dans le Stock, même fiche et même taille : le robot demande avant de racheter',()=>{
  const shelf=[{id:'i1',size:'XL',emplacement:'C15',shein_url:'https://fr.shein.com/Robe-p-1.html?x=2'}],wants=(sales,stock=shelf)=>cartWants({...context(sales),shelf:stock},now)
  const [first,second]=wants([sale('1'),sale('2')])
  assert.deepEqual([first.hold,first.place,second.hold],['shelf','C15',null],'une seule pièce ne couvre qu’une vente')
  assert.equal(wants([sale('1')],[{...shelf[0],size:'M'}])[0].hold,null);assert.equal(wants([sale('1')],[{...shelf[0],shein_url:'https://fr.shein.com/Robe-p-12.html'}])[0].hold,null)
  const memo=planCart({wants:[first],lines:{},cart:[],now});assert.equal(memo.add.length,0)
  const state=cartLineState(memo.lines[first.id]);assert.match(state.text,/Stock, même taille : rayon C15/);assert.equal(state.action,'force')
  assert.equal(planCart({wants:[first],lines:{[first.id]:{status:'waiting',force:true}},cart:[],now}).add.length,1,'acheter quand même reste possible')
})
test('sortie du panier (payée ou retirée) : jamais remise toute seule, seulement sur demande',()=>{
  const a=sale('1'),b=sale('2',{date:'2026-12-22T08:00:00Z'}),lines={[id(a)]:{status:'in_cart',sku:'sz111',size:'XL',quantity:1},[id(b)]:{status:'in_cart',sku:'sz111',size:'XL',quantity:1}}
  const r=plan([a,b],[at('sz111','XL')],lines)
  assert.equal(r.gone,1);assert.equal(r.lines[id(a)].status,'gone','la plus ancienne est achetée d’abord');assert.equal(r.lines[id(b)].status,'in_cart');assert.deepEqual(r.add,[])
  const again=plan([a,b],[at('sz111','XL')],r.lines);assert.equal(again.gone,0);assert.deepEqual(again.add,[])
  delete again.lines[id(a)];assert.deepEqual(plan([a,b],[at('sz111','XL')],again.lines).add.map(x=>x.id),[id(a)])
})
test('vente annulée après l’ajout : signalée tant que l’article reste au panier',()=>{
  const a=sale('1'),lines={[id(a)]:{status:'in_cart',sku:'sz111',size:'XL',quantity:1,title:'Robe longue'}}
  const r=plan([],[at('sz111','XL')],lines);assert.equal(r.extra.length,1);assert.equal(plan([],[at('sz111','XL')],r.lines).extra.length,1)
  assert.deepEqual(plan([],[],r.lines).lines,{})
  assert.equal(plan([sale('9')],[at('sz111','XL')],lines).extra.length,0,'une autre vente prend la place')
})
test('le robot n’ouvre SHEIN que s’il y a du travail ; un échec attend son heure',()=>{
  const wants=cartWants(context([sale('1')]),now),key=wants[0].id
  assert.equal(cartWork({wants,lines:{},now}),true);assert.equal(cartWork({wants:[],lines:{},now}),false)
  assert.equal(cartWork({wants,lines:{[key]:{status:'skipped'}},now}),false)
  const failed={[key]:{status:'failed',code:'size_unavailable',next_at:new Date(now+1000).toISOString()}}
  assert.equal(cartWork({wants,lines:failed,now}),false);assert.equal(cartWork({wants,lines:failed,now:now+2000}),true)
  assert.equal(plan([sale('1')],[],failed).add.length,0);assert.equal(plan([sale('1')],[],failed,now+2000).add.length,1)
  assert.equal(plan(Array.from({length:7},(_,k)=>sale('s'+k))).add.length,5);assert.equal(plan(Array.from({length:7},(_,k)=>sale('s'+k))).more,true)
})
// Table scalency_settings réduite à ce que le module utilise.
function fakeDb(){
  const rows=new Map()
  return {rows,from(){
    const q={filters:[],op:'select'}
    const run=()=>{
      const wanted=q.filters.find(f=>f[0]==='id')?.[1],row=rows.get(wanted)
      if(q.op==='insert'){if(rows.has(q.value.id))return {error:{code:'23505'}};rows.set(q.value.id,structuredClone(q.value.value));return {data:null}}
      if(q.op==='update'){const rev=q.filters.find(f=>f[0]==='value->>rev')?.[1];if(!row||String(row.rev)!==rev)return {data:[]};rows.set(wanted,structuredClone(q.value.value));return {data:[{id:wanted}]}}
      return {data:row?{value:structuredClone(row)}:null}
    }
    const api={select:()=>api,eq:(a,b)=>{q.filters.push([a,b]);return api},maybeSingle:async()=>run(),insert:async v=>{q.op='insert';q.value=v;return run()},update:v=>{q.op='update';q.value=v;return api},then:(a,b)=>Promise.resolve(run()).then(a,b)}
    return api
  }}
}
test('demande, ajout et contrôle : seul le panier relu confirme ; un second PC n’intervient pas ; la pause est respectée',async()=>{
  const db=fakeDb(),pc={id:'pc1',enabled:true},a=sale('1'),b=sale('2',{},{sku:'sz222'}),read=async()=>context([a,b])
  const go=(body,device=pc,when=now)=>robotCart(db,device,body,read,when)
  assert.deepEqual(await go({action:'cart_claim'}),{work:true});assert.deepEqual(await go({action:'cart_claim'},{id:'pc2',enabled:true}),{work:false})
  const {add}=await go({action:'cart_sync',cart:[]});assert.deepEqual(add.map(x=>x.sku),['sz111','sz222'])
  assert.deepEqual(await go({action:'cart_report',cart:[at('sz111','XL')],results:add.map(x=>({id:x.id,code:'clicked'}))}),{saved:true,added:1})
  const saved=db.rows.get(cartKey);assert.equal(saved.lines[id(a)].status,'in_cart');assert.deepEqual([saved.lines[id(b)].status,saved.lines[id(b)].code],['failed','not_confirmed']);assert.equal(saved.holder,null)
  await changeCart(db,'cart_line',{id:id(b),do:'skip'},now);assert.equal(db.rows.get(cartKey).lines[id(b)].status,'skipped')
  assert.deepEqual((await go({action:'cart_sync',cart:[at('sz111','XL')]})).add,[])
  const shown=await changeCart(db,'cart_auto',{on:false},now);assert.equal(shown.paused,true);assert.ok(!('holder' in shown)&&!('rev' in shown))
  assert.deepEqual(await go({action:'cart_claim'},pc,now+3600000),{work:false});assert.deepEqual((await go({action:'cart_sync',cart:[]})).add,[])
  await assert.rejects(go({action:'cart_sync',cart:[{sku:'x y',size:'M',quantity:1}]}),/illisible/)
})
test('ventes ou achats illisibles : aucune demande d’ajout',async()=>{
  await assert.rejects(robotCart(fakeDb(),{id:'pc1',enabled:true},{action:'cart_claim'},async()=>{throw Error('base')},now),/base/)
})
test('robe renvoyée à SHEIN : jamais rachetée toute seule, seulement si l’utilisateur le demande',()=>{
  const wants=cartWants({...context([sale('1')]),returned:[{sale:'1',sale_line:context([sale('1')]).sales[0].lines[0].id}]},now),id=wants[0].id
  assert.equal(wants[0].hold,'returned')
  const first=planCart({wants,lines:{},cart:[],now});assert.equal(first.add.length,0);assert.equal(first.lines[id].code,'returned');assert.equal(cartWork({wants,lines:first.lines,now}),false)
  const asked={[id]:{...first.lines[id],status:'waiting',code:null,force:true}};assert.equal(cartWork({wants,lines:asked,now}),true)
  const next=planCart({wants,lines:asked,cart:[],now});assert.equal(next.add.length,1);assert.equal(next.lines[id].force,true)
})

test('une taille écrite autrement par SHEIN ne fait jamais ajouter la robe deux fois',async()=>{
  for(const [sold,shown] of [['38','38(M)'],['M','38(M)'],['16Y','16A(16Y)'],['2XL','48(XXL)'],['L','Large / 40']]){
    const db=fakeDb(),pc={id:'pc1',enabled:true},a=sale('1',{},{size:sold}),cart=[];let clicks=0
    for(let turn=0;turn<5;turn++){
      const when=now+turn*2*3600000,go=body=>robotCart(db,pc,body,async()=>context([a]),when)
      if(!(await go({action:'cart_claim'})).work)continue
      const {add}=await go({action:'cart_sync',cart})
      if(!add.length)continue
      clicks++;cart.push(at('sz111',shown))
      await go({action:'cart_report',cart,results:add.map(x=>({id:x.id,code:'clicked'}))})
    }
    assert.equal(clicks,1,sold+' affichée « '+shown+' »');assert.equal(db.rows.get(cartKey).lines[id(a)].status,'in_cart')
  }
})
test('même SKU en deux tailles : une taille refusée ne prend pas la place de l’autre',async()=>{
  const db=fakeDb(),pc={id:'pc1',enabled:true},a=sale('1',{},{size:'XL'}),b=sale('2',{},{size:'M'}),go=body=>robotCart(db,pc,body,async()=>context([a,b]),now)
  await go({action:'cart_claim'});const {add}=await go({action:'cart_sync',cart:[]});assert.equal(add.length,2)
  await go({action:'cart_report',cart:[at('sz111','38(M)')],results:[{id:id(a),code:'size_unavailable'},{id:id(b),code:'clicked'}]})
  const {lines}=db.rows.get(cartKey);assert.deepEqual([lines[id(a)].status,lines[id(a)].code,lines[id(b)].status],['failed','size_unavailable','in_cart'])
})
test('25/12/2026 : le compte rendu du robot est gardé avec l’échec, court et sans retour à la ligne, puis effacé quand la robe entre au panier',async()=>{
  const db=fakeDb(),pc={id:'pc1',enabled:true},a=sale('1',{},{size:'M'});let when=now
  const go=body=>robotCart(db,pc,body,async()=>context([a]),when)
  await go({action:'cart_claim'});await go({action:'cart_sync',cart:[]})
  await go({action:'cart_report',cart:[],results:[{id:id(a),code:'size_not_selected',detail:'taille lue « aucune » ;\n tailles 36 (S) 38 (M)* '+'x'.repeat(400)}]})
  const failed=db.rows.get(cartKey).lines[id(a)]
  assert.equal(failed.code,'size_not_selected');assert.equal(failed.detail.length,300);assert.ok(!/\n/.test(failed.detail));assert.match(failed.detail,/^taille lue « aucune » ; tailles 36 \(S\) 38 \(M\)\*/)
  // Un détail qui n'est pas du texte est ignoré ; l'essai suivant, réussi, ne garde rien de l'ancien échec.
  when=now+2*3600000
  await go({action:'cart_claim'});await go({action:'cart_sync',cart:[]})
  await go({action:'cart_report',cart:[at('sz111','38(M)')],results:[{id:id(a),code:'clicked',detail:{x:1}}]})
  const done=db.rows.get(cartKey).lines[id(a)];assert.equal(done.status,'in_cart');assert.equal(done.detail,undefined)
})
test('robe déjà emballée, déjà achetée ou commande incertaine : le robot attend, et n’achète que sur demande',async()=>{
  const wants=(patch,more={})=>cartWants({...context([sale('1',patch)]),...more},now),line=[{sale:'1',sale_line:'l1'}]
  assert.equal(wants({localPacked:'x'})[0].hold,'packed');assert.equal(wants({},{unclear:line})[0].hold,'unclear');assert.equal(wants({},{owned:line})[0].hold,'owned')
  const due={stock_id:'p',physical:{status:'en_stock'},delivered_on:'2026-11-20',article:{sku:'sz111',size:'XL'}}
  assert.equal(cartWants(context([sale('1')],[due]),now)[0].hold,'stock_due')
  const db=fakeDb(),pc={id:'pc1',enabled:true},a=sale('1',{localPacked:'x'}),go=body=>robotCart(db,pc,body,async()=>context([a]),now)
  assert.deepEqual(await go({action:'cart_claim'}),{work:false});assert.equal(db.rows.get(cartKey).lines[id(a)].code,'packed')
  await changeCart(db,'cart_line',{id:id(a),do:'force'},now)
  assert.deepEqual(await go({action:'cart_claim'}),{work:true});assert.equal((await go({action:'cart_sync',cart:[]})).add.length,1)
})
test('vente de deux exemplaires dont un seul entre au panier : elle attend le second, jamais dite « au panier »',async()=>{
  const db=fakeDb(),pc={id:'pc1',enabled:true},a=sale('1',{},{size:'L',quantity:2}),cart=[]
  const go=(body,when=now)=>robotCart(db,pc,body,async()=>context([a]),when)
  assert.ok((await go({action:'cart_claim'})).work)
  const {add}=await go({action:'cart_sync',cart});assert.deepEqual(add.map(x=>x.quantity),[2])
  // SHEIN n'a pris qu'un clic sur deux, et écrit la taille autrement.
  cart.push(at('sz111','Large / 40',1))
  await go({action:'cart_report',cart,results:[{id:add[0].id,code:'clicked'}]})
  assert.notEqual(db.rows.get(cartKey).lines[id(a)].status,'in_cart')
  // Les deux y sont : la vente est au panier.
  const db2=fakeDb(),go2=body=>robotCart(db2,pc,body,async()=>context([a]),now)
  await go2({action:'cart_claim'});const first=await go2({action:'cart_sync',cart:[]})
  await go2({action:'cart_report',cart:[at('sz111','Large / 40',2)],results:[{id:first.add[0].id,code:'clicked'}]})
  assert.equal(db2.rows.get(cartKey).lines[id(a)].status,'in_cart')
})

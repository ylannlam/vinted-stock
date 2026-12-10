import test from 'node:test'
import assert from 'node:assert/strict'
import {deliveryDay,returnInfo,saleChoices,stockMatch,uncoveredSales} from '../src/lib/parcelLogistics.js'
import {parcelLogistics} from './parcel-logistics.js'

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

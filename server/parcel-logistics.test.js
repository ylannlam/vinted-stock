import test from 'node:test'
import assert from 'node:assert/strict'
import {deliveryDay,returnInfo,saleChoices,uncoveredSales} from '../src/lib/parcelLogistics.js'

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

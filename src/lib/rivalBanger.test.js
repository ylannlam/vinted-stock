import test from 'node:test'
import assert from 'node:assert/strict'
import {bangerPace,proofOf} from './rivalBanger.js'

const sale=(more={})=>({id:'1',login:'lea',price:30,likes:0,hours:null,...more})
const points=(...items)=>proofOf(items).points

test('preuves de vente d’un vêtement : favoris, vitesse, ventes répétées, plusieurs vendeurs, marge',()=>{
  assert.deepEqual(proofOf([sale()]),{points:0,times:1,likes:0,level:'luck'})
  assert.deepEqual([19,20,39,40,59,60,200].map(likes=>points(sale({likes}))),[0,1,1,2,2,3,3])
  assert.deepEqual([169,168,49,48,1,0,null].map(hours=>points(sale({hours}))),[0,1,1,2,2,0,0],'durée inconnue : aucun point')
  assert.deepEqual([points(sale(),sale()),points(sale(),sale(),sale()),points(sale({temu:{times:2}})),points(sale({temu:{times:5}}))],[2,3,2,3],'ventes de la page, ou du même produit SHEIN en trente jours')
  assert.equal(points(sale(),sale({login:'zoe'})),3,'deux ventes, deux vendeurs')
  assert.deepEqual([points(sale({temu:{price:12}})),points(sale({temu:{price:12.01}})),points(sale({temu:{price:0}}))],[1,0,0],'2,5 fois le prix d’achat')
  // Le meilleur de chaque preuve dans le groupe.
  const best=proofOf([sale({likes:45,hours:300}),sale({likes:5,hours:40,login:'zoe',temu:{price:10,times:3}})])
  assert.deepEqual(best,{points:2+2+3+1+1,times:3,likes:45,level:'banger'})
  const level=(likes,hours)=>proofOf([sale({likes,hours})]).level
  assert.deepEqual([level(40,null),level(60,null),level(60,100),level(60,10)],['luck','good','good','banger'])
  assert.deepEqual([bangerPace.good,bangerPace.banger],[3,5])
})

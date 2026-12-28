import test from 'node:test'
import assert from 'node:assert/strict'
import {groupSales,sameArticle,titleWords} from './rivalGroups.js'

const sale=(id,title,login,more={})=>({id:String(id),title,login,price:30,hours:null,image:'',at:'2026-12-28T10:00:00.000Z',...more})

test('le même article vendu par plusieurs comptes est regroupé, malgré des titres écrits autrement',()=>{
  assert.deepEqual(titleWords('Lot de 3 Miroirs muraux dorés – style baroque, 25 cm'),['miroir','murau','dor','baroqu'])
  const lamp=titleWords('Lampe champignon style rétro 70s chromée rechargeable')
  assert.ok(sameArticle(lamp,titleWords('Lampe champignon orange rétro - pied chromé')))
  assert.ok(!sameArticle(lamp,titleWords('Lampe de chevet tactile blanche')),'un seul mot en commun ne suffit pas')
  assert.ok(!sameArticle(titleWords('Tapis de couloir bordeaux et vert olive à rayures'),titleWords('Tapis rond vert sauge salon')),'deux mots sur quatre : trop peu')
  assert.ok(!sameArticle(titleWords('Robe'),titleWords('Robe')),'un titre d’un seul mot ne dit pas quel article')
  const groups=groupSales([
    sale(1,'Lampe champignon style rétro 70s chromée rechargeable','lea',{price:32.99,hours:30,at:'2026-12-28T08:00:00.000Z'}),
    sale(2,'Tapis de couloir bordeaux et vert olive à rayures','nina',{price:71.99,image:'https://images1.vinted.net/t/2.jpeg',at:'2026-12-28T12:00:00.000Z'}),
    sale(3,'Lampe champignon orange rétro - pied chromé','zoe',{price:41,hours:5,image:'https://images1.vinted.net/t/3.jpeg',at:'2026-12-28T09:00:00.000Z'}),
    sale(4,'Lampe champignon chromée','lea',{price:null,at:'2026-12-28T11:00:00.000Z'}),
    sale(5,'Miroir soleil doré','mia',{at:'2026-12-27T09:00:00.000Z'})])
  assert.deepEqual(groups.map(g=>g.items.map(i=>i.id)),[['4','3','1'],['2'],['5']],'le plus vendu d’abord, puis le plus récent')
  const [lamps,rug]=groups
  assert.deepEqual([lamps.key,lamps.accounts,lamps.min,lamps.max,lamps.fastest,lamps.image],['lea:4',['lea','zoe'],32.99,41,5,'https://images1.vinted.net/t/3.jpeg'])
  assert.deepEqual([rug.accounts,rug.min,rug.max,rug.fastest],[['nina'],71.99,71.99,null])
  // À nombre de ventes égal, l'article vendu par deux comptes passe avant celui vendu deux fois par le même.
  const tie=groupSales([sale(1,'Miroir soleil doré','lea',{at:'2026-12-28T12:00:00.000Z'}),sale(2,'Miroir soleil doré','lea',{at:'2026-12-28T11:00:00.000Z'}),
    sale(3,'Plaid motif faon','nina',{at:'2026-12-28T09:00:00.000Z'}),sale(4,'Plaid motif faon brun','zoe',{at:'2026-12-28T08:00:00.000Z'})])
  assert.deepEqual(tie.map(g=>g.accounts),[['nina','zoe'],['lea']])
  assert.deepEqual(groupSales([sale(1,'','lea',{price:null})]).map(g=>[g.min,g.max,g.items.length]),[[null,null,1]])
})

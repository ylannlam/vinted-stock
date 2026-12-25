import test from 'node:test'
import assert from 'node:assert/strict'
import {incomeNote,incomeToShow} from './budgetIncome.js'

test('25/12/2026 : les revenus d’une visite passée s’affichent tout de suite, sans jamais remplacer ceux déjà à l’écran',()=>{
  const kept={at:1,rows:[{id:'a'}]}
  assert.deepEqual(incomeToShow(undefined,kept),[{id:'a'}])
  assert.deepEqual(incomeToShow([{id:'b'}],kept),[{id:'b'}])
  assert.deepEqual(incomeToShow([],kept),[],'aucune vente connue reste « aucune vente »')
  assert.equal(incomeToShow(undefined,null),undefined)
  assert.equal(incomeToShow(undefined,{at:1,rows:'abîmé'}),undefined)
})
test('des revenus pas encore recalculés sont datés ; recalculés, plus rien n’est dit',()=>{
  const at=Date.parse('2026-12-24T18:02:00Z')
  assert.equal(incomeNote({known:true,fresh:false,busy:true,at}),'Revenus calculés jeudi 19:02 · mise à jour en cours. Les dépenses sont déjà à jour.')
  assert.equal(incomeNote({known:true,fresh:false,busy:false,at}),'Revenus calculés jeudi 19:02.','relecture en panne : la date reste dite, sans promettre une mise à jour')
  assert.equal(incomeNote({known:true,fresh:true,busy:true,at}),'')
  assert.equal(incomeNote({known:false,fresh:false,busy:true,at}),'')
  assert.equal(incomeNote({known:true,fresh:false,busy:true,at:undefined}),'')
})

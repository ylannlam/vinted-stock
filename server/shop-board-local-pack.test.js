import test from 'node:test'
import assert from 'node:assert/strict'
import {applyLocalPacks,localPackPrefix} from './shop-board.js'


test('une vente refusée par Scalency (article pas en stock) garde le badge « Emballée » sans sortir du panier', ()=>{
  const sales=[{id:'ag-1',packed:null},{id:'ag-2',packed:'2026-12-10T10:00:00Z'},{id:'ag-3',packed:null}]
  const mark=(id,at)=>({id:localPackPrefix+id,value:{at}})
  const stale=applyLocalPacks(sales,[mark('ag-1','2026-12-11T18:00:00Z'),mark('ag-2','2026-12-11T19:00:00Z'),mark('ag-9','2026-12-01T00:00:00Z')])
  // packed (Scalency) is untouched: the SHEIN cart relies on it to drop a sale.
  assert.deepEqual(sales.map(s=>[s.packed,s.localPacked]),[[null,'2026-12-11T18:00:00Z'],['2026-12-10T10:00:00Z',undefined],[null,undefined]])
  // Marks of a sale packed on Scalency since, or out of the period, are cleaned.
  assert.deepEqual(stale,[localPackPrefix+'ag-2',localPackPrefix+'ag-9'])

})

import test from 'node:test'
import assert from 'node:assert/strict'
import {claimChainLease} from './photo-chain-lease.js'

function fakeDb(){
  const rows=new Map()
  const db={rows,from:()=>{
    const filters=[]
    const q={select:()=>q,eq:(k,v)=>{filters.push([k,v]);return q},
      maybeSingle:async()=>({data:rows.get(filters.find(f=>f[0]==='id')[1])||null,error:null}),
      upsert:async row=>{rows.set(row.id,{value:row.value});return {error:null}},
      delete:()=>({eq:(k,v)=>({eq:async(k2,holder)=>{if(rows.get(v)?.value.holder===holder)rows.delete(v);return {error:null}}})})}
    return q
  }}
  return db
}
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222'

test('un seul poste pilote la génération automatique ; il se libère à la fermeture ou après 90 s de silence',async()=>{
  const db=fakeDb(),t0=Date.parse('2026-12-10T10:00:00Z')
  assert.deepEqual(await claimChainLease(db,{holder:a},t0),{mine:true})
  assert.deepEqual(await claimChainLease(db,{holder:b},t0+1000),{mine:false})
  assert.deepEqual(await claimChainLease(db,{holder:a},t0+30000),{mine:true})
  assert.deepEqual(await claimChainLease(db,{holder:b},t0+100000),{mine:false},'renouvelé à 30 s : encore valable')
  assert.deepEqual(await claimChainLease(db,{holder:b},t0+121000),{mine:true},'90 s sans nouvelles : le poste suivant prend la main')
  await claimChainLease(db,{holder:b,release:true})
  assert.deepEqual(await claimChainLease(db,{holder:a},t0+122000),{mine:true})
  await assert.rejects(claimChainLease(db,{holder:'x'}),/invalide/)
})

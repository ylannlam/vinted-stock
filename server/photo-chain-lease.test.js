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
  assert.deepEqual(db.rows.get('photo-chain-lease').value,{holder:a,at:'2026-12-10T10:00:30.000Z',since:'2026-12-10T10:00:00.000Z'},'la prise en main garde sa date au renouvellement')
  assert.deepEqual(await claimChainLease(db,{holder:b},t0+100000),{mine:false},'renouvelé à 30 s : encore valable')
  assert.deepEqual(await claimChainLease(db,{holder:b},t0+121000),{mine:true},'90 s sans nouvelles : le poste suivant prend la main')
  await claimChainLease(db,{holder:b,release:true})
  assert.deepEqual(await claimChainLease(db,{holder:a},t0+122000),{mine:true})
  assert.equal(db.rows.get('photo-chain-lease').value.since,'2026-12-10T10:02:02.000Z','nouvelle prise en main : nouvelle date')
  await assert.rejects(claimChainLease(db,{holder:'x'}),/invalide/)
})

test('relance depuis le téléphone : demande datée, état du poste PC et dernière robe déposée',async()=>{
  const {requestChainRestart,chainStatus}=await import('./photo-chain-lease.js')
  const settings=new Map()
  const db={from:table=>{
    const filters=[]
    const q={select:()=>q,eq:(k,v)=>{filters.push(v);return q},not:()=>q,is:()=>Promise.resolve({count:38,error:null}),order:()=>q,limit:()=>q,
      maybeSingle:async()=>table==='scalency_settings'?{data:settings.get(filters[0])||null,error:null}:{data:{submitted_at:'2026-12-11T07:35:28Z'},error:null},
      upsert:async row=>{settings.set(row.id,{value:row.value});return {error:null}},
      update:value=>({eq:(k,id)=>({eq:async(k2,at)=>{if(settings.get(id)?.value.at===at)settings.set(id,value);return {error:null}}})})}
    return q
  }}
  const t0=Date.parse('2026-12-11T08:10:00Z')
  settings.set('photo-chain-lease',{value:{holder:'x',at:'2026-12-11T08:09:40Z'}})
  assert.deepEqual(await requestChainRestart(db,{},t0),{restart_at:'2026-12-11T08:10:00.000Z'})
  assert.deepEqual(await chainStatus(db,t0),{active:true,lease_at:'2026-12-11T08:09:40Z',active_since:null,restart_at:'2026-12-11T08:10:00.000Z',restart_ack:null,last_deposit:'2026-12-11T07:35:28Z',waiting:38})
  assert.equal((await chainStatus(db,t0+120000)).active,false)   // plus de signe du PC depuis 2 min
  // Le PC rechargé confirme la demande ; une confirmation d'une ancienne demande ne change rien.
  await requestChainRestart(db,{ack:'2026-12-11T07:00:00.000Z'},t0+30000)
  assert.equal((await chainStatus(db,t0)).restart_ack,null)
  await requestChainRestart(db,{ack:'2026-12-11T08:10:00.000Z'},t0+30000)
  assert.equal((await chainStatus(db,t0)).restart_ack,'2026-12-11T08:10:30.000Z')
})

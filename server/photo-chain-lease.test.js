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
    const q={select:()=>q,eq:(k,v)=>{filters.push(v);return q},not:()=>q,like:async()=>({data:[{value:{photos:true,seen_at:'2026-12-11T08:07:00Z'}}],error:null}),is:()=>Promise.resolve({count:38,error:null}),order:()=>q,limit:()=>q,
      maybeSingle:async()=>table==='scalency_settings'?{data:settings.get(filters[0])||null,error:null}:{data:{submitted_at:'2026-12-11T07:35:28Z'},error:null},
      upsert:async row=>{settings.set(row.id,{value:row.value});return {error:null}},
      update:value=>({eq:(k,id)=>({eq:async(k2,at)=>{if(settings.get(id)?.value.at===at)settings.set(id,value);return {error:null}}})})}
    return q
  }}
  const t0=Date.parse('2026-12-11T08:10:00Z')
  settings.set('photo-chain-lease',{value:{holder:'x',at:'2026-12-11T08:09:40Z'}})
  assert.deepEqual(await requestChainRestart(db,{},t0),{restart_at:'2026-12-11T08:10:00.000Z'})
  assert.deepEqual(await chainStatus(db,t0),{active:true,lease_at:'2026-12-11T08:09:40Z',active_since:null,restart_at:'2026-12-11T08:10:00.000Z',restart_ack:null,opened_at:null,stop_at:null,stop_ack:null,pc_ready:true,last_deposit:'2026-12-11T07:35:28Z',waiting:38})
  assert.equal((await chainStatus(db,t0+600000)).pc_ready,false,'robot muet depuis plus de 8 min')
  assert.equal((await chainStatus(db,t0+120000)).active,false)   // plus de signe du PC depuis 2 min
  // Le PC rechargé confirme la demande ; une confirmation d'une ancienne demande ne change rien.
  await requestChainRestart(db,{ack:'2026-12-11T07:00:00.000Z'},t0+30000)
  assert.equal((await chainStatus(db,t0)).restart_ack,null)
  await requestChainRestart(db,{ack:'2026-12-11T08:10:00.000Z'},t0+30000)
  assert.equal((await chainStatus(db,t0)).restart_ack,'2026-12-11T08:10:30.000Z')
})

test('téléphone sans page ouverte : un seul robot reçoit l’ordre d’ouvrir, une seule fois, pendant 30 minutes',async()=>{
  const {requestChainRestart,claimChainOpen}=await import('./photo-chain-lease.js')
  const settings=new Map()
  const db={from:()=>{
    const f={},q={select:()=>q,eq:(k,v)=>{f[k]=v;return q},is:(k,v)=>{f[k]=v;return q},upsert:async row=>{settings.set(row.id,row.value);return {error:null}},
      update:row=>{q.next=row.value;return q},
      maybeSingle:async()=>{
        const value=settings.get(f.id)
        if(!q.next)return {data:value?{value}:null,error:null}
        if(value?.at!==f['value->>at']||value.opened_at)return {data:null,error:null}
        settings.set(f.id,q.next);return {data:{id:f.id},error:null}
      }}
    return q
  }}
  const t0=Date.parse('2026-12-15T22:00:00Z'),open=ms=>claimChainOpen(db,t0+ms)
  assert.equal(await open(0),false,'sans demande, rien ne s’ouvre')
  await requestChainRestart(db,{},t0)
  assert.deepEqual((await Promise.all([open(30000),open(30000)])).sort(),[false,true],'deux robots au même instant : un seul ouvre')
  assert.equal(await open(60000),false,'jamais deux fois pour la même demande')
  await requestChainRestart(db,{},t0+120000)
  settings.set('photo-chain-lease',{holder:'x',at:'2026-12-15T22:02:00Z'})
  assert.equal(await open(130000),false,'une page génère déjà : elle se recharge elle-même')
  assert.equal(await open(260000),true,'la page ne répond plus depuis 90 s : le robot en ouvre une autre')
  await requestChainRestart(db,{},t0+300000)
  assert.equal(await open(300000+31*60000),false,'PC allumé trop tard : rien ne part tout seul')
})

test('arrêt : plus aucune page ne prend la main, sur aucun poste, jusqu’à la reprise ou un nouveau lancement',async()=>{
  const {requestChainStop,requestChainRestart,claimChainOpen,chainRestartAt}=await import('./photo-chain-lease.js')
  const rows=new Map()
  const db={from:()=>{
    const f=[],q={op:null,select:()=>q,eq:(k,v)=>{f.push(r=>k==='id'||(r?.[k.split('->>')[1]]??null)===v);if(k==='id')q.id=v;return q},is:(k,v)=>q.eq(k,v),
      not:(k,o,v)=>{f.push(r=>(r?.[k.split('->>')[1]]??null)!==v);return q},delete:()=>{q.op='delete';return q},update:row=>{q.op='update';q.next=row.value;return q},
      upsert:async row=>{rows.set(row.id,row.value);return {error:null}},
      run:()=>{const row=rows.get(q.id),hit=row&&f.every(m=>m(row));if(hit&&q.op==='delete')rows.delete(q.id);if(hit&&q.op==='update')rows.set(q.id,q.next);return {data:hit?{id:q.id,value:row}:null,error:null}},
      maybeSingle:async()=>q.run(),then:(ok,ko)=>Promise.resolve(q.run()).then(ok,ko)}
    return q
  }}
  const t0=Date.parse('2026-12-20T18:00:00Z')
  assert.equal((await claimChainLease(db,{holder:a},t0)).mine,true)
  const {stop_at}=await requestChainStop(db,{},t0+1000)
  assert.equal(rows.has('photo-chain-lease'),false)
  for(const holder of [a,b])assert.deepEqual(await claimChainLease(db,{holder},t0+200000),{mine:false,stopped:stop_at})
  assert.deepEqual(await chainRestartAt(db),{restart_at:null,stop_at})
  assert.equal(await claimChainOpen(db,t0+5000),false,'le robot Windows n’ouvre rien')
  await requestChainStop(db,{ack:'2026-12-20T10:00:00.000Z'},t0+2000)
  assert.equal(rows.get('photo-chain-restart').stop_ack,undefined,'confirmation d’un ancien arrêt ignorée')
  await requestChainStop(db,{ack:stop_at},t0+2000)
  assert.deepEqual(rows.get('photo-chain-restart'),{stop_at,stop_ack:'2026-12-20T18:00:02.000Z'})
  await requestChainStop(db,{resume:true})
  assert.deepEqual(await claimChainLease(db,{holder:b},t0+210000),{mine:true})
  // A start from the phone replaces the stop; resuming never erases a start.
  await requestChainStop(db,{},t0+220000);await requestChainRestart(db,{},t0+230000);await requestChainStop(db,{resume:true})
  assert.equal(await claimChainOpen(db,t0+240000),true)
  await assert.rejects(requestChainStop(db,{ack:'x'}),/inconnu/)
})

test('une robe en génération sur un ordinateur n’est pas prise par un autre pendant une heure, sauf si elle est rendue',async()=>{
  const {claimPhotos}=await import('./photo-chain-lease.js')
  let row=null
  const db={from:()=>{
    const f={},q={select:()=>q,eq:(k,v)=>{f[k]=v;return q},maybeSingle:async()=>{
      if(q.insert_)return row?{data:null,error:{code:'23505'}}:(row=q.insert_,{data:{id:row.id}})
      if(q.update_){if(String(row?.value.rev)!==f['value->>rev'])return {data:null};row={...row,...q.update_};return {data:{id:row.id}}}
      return {data:row,error:null}},
      insert:v=>{q.insert_=v;return q},update:v=>{q.update_=v;return q}}
    return q}}
  const r=n=>'10000000-0000-4000-8000-00000000000'+n,now=Date.parse('2026-12-24T10:00:00Z')
  assert.deepEqual(await claimPhotos(db,{station:a,ids:[r(1),r(2)]},now),{taken:[]})
  assert.deepEqual(await claimPhotos(db,{station:b,ids:[r(2),r(3)]},now+60000),{taken:[r(2)]})
  assert.deepEqual(await claimPhotos(db,{station:a,ids:[r(1)]},now+60000),{taken:[]},'le même ordinateur peut relancer')
  await claimPhotos(db,{station:a,release:[r(2)]},now+70000)
  assert.deepEqual(await claimPhotos(db,{station:b,ids:[r(2)]},now+80000),{taken:[]})
  assert.deepEqual(await claimPhotos(db,{station:b,ids:[r(1)]},now+3700000),{taken:[]},'au bout d’une heure la robe est libre')
  // Longue file : l'ordinateur qui génère renouvelle sa réservation, la robe reste à lui au-delà d'une heure.
  await claimPhotos(db,{station:b,ids:[r(4)]},now)
  await claimPhotos(db,{station:b,ids:[r(4)]},now+2400000)
  assert.deepEqual(await claimPhotos(db,{station:a,ids:[r(4)]},now+4200000),{taken:[r(4)]},'réservation renouvelée à 40 minutes : encore prise à 70 minutes')
  await assert.rejects(claimPhotos(db,{station:'x',ids:[]}),/Poste/)
  await assert.rejects(claimPhotos(db,{station:a,ids:['x']}),/Sélection/)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {nativeBlock,observedBlock,syncObservedBans,confirmAccountWorks,accountBlock,createHealthReader,requireListingAccount,readAccountHealth} from './scalency-account-health.js'

const now=Date.parse('2026-11-24T07:00:00Z'),end='2026-11-26T07:00:00.000Z'
const account=(agent={},extra={})=>({id:'demo',login:'boutique-test',linked:true,agent:{paused:null,paused_until:null,publication_pause:null,paused_actions:[],...agent},...extra})
function healthDb(records,registry=[]){
  return {from(table){
    if(table==='scalency_settings')return {select:()=>({like:async(_,pattern)=>({data:records.filter(r=>r.id.startsWith(pattern.slice(0,-1)))})})}
    assert.equal(table,'vinted_accounts')
    return {select(){return this},eq(){return this},
      is(key,value){assert.equal(key,'deleted_at');assert.equal(value,null);return this},order(){return this},
      async range(from,to){return {count:registry.length,data:registry.slice(from,to+1)}}}
  }}
}
const block=(agent,extra)=>accountBlock(account(agent,extra),now)
test('bannissement, restriction temporaire et pause ciblée ont des libellés distincts',()=>{
  assert.equal(block({paused:'account_banned'}).kind,'banned')
  assert.deepEqual(block({publication_pause:{reason:'restriction Vinted',until:end}}),{kind:'restricted',label:'Compte restreint',until:end})
  assert.equal(block({paused:'account_blocked'}).kind,'blocked')
  assert.equal(block({paused_actions:['publish']}).kind,'publication')
  assert.equal(block({publication_pause:true}).kind,'publication')
  assert.equal(block({}, {linked:false,status:'banned'}).kind,'banned')
})
test('repos, pause manuelle, limites et restrictions de messagerie autorisent la préparation',()=>{
  for(const agent of [{rest:true},{active:false},{paused:'captcha'},{manual_control:true},{paused:'night'},
    {paused_actions:['messages']},{paused:'messaging_restricted'},{publication_pause:{reason:'daily_quota'}},
    {paused_actions:[{action:'publish',reason:'manual'}]}]) assert.equal(block(agent),null)
})
test('une restriction levée ou expirée libère le compte',()=>{
  for(const pause of [false,{active:false,reason:'restricted'},{status:'cleared',code:'restriction'},
    {reason:'restriction levée'},{reason:'restricted',until:'2026-11-23T00:00:00Z'},'2026-11-23T00:00:00Z']){
    assert.equal(block({publication_pause:pause}),null)
  }
  assert.equal(block({paused:'restricted',paused_until:'2026-11-23T00:00:00Z'}),null)
  assert.equal(block({}, {linked:false,agent:null}).kind,'unlinked')
  assert.equal(block({}, {agent:null}).kind,'unknown')
})
test('toutes les pages sont lues une seule fois pour plusieurs préparations et la levée est relue',async()=>{
  let stamp=now,restricted=true,calls=0
  const read=createHealthReader(async(path,{query})=>{
    calls++;assert.equal(path,'accounts')
    if(!query.cursor)return {data:[account({}, {id:'autre'})],has_more:true,next_cursor:'suite'}
    return {data:[account({paused:restricted?'vinted_restriction':null})],has_more:false}
  },()=>stamp)
  const [a,b]=await Promise.all([read(),read()]);assert.equal(a,b);assert.equal(calls,2)
  await assert.rejects(requireListingAccount('demo',read),{status:423})
  await requireListingAccount('autre',read);assert.equal(calls,2)
  restricted=false;stamp+=61000;await requireListingAccount('demo',read);assert.equal(calls,4)
})
test('une panne ou une page manquante empêche tout feu vert à partir du cache expiré',async()=>{
  let stamp=now,failed=false
  const read=createHealthReader(async()=>failed?{data:[],has_more:true}:{data:[account()]},()=>stamp)
  await requireListingAccount('demo',read)
  failed=true;stamp+=61000
  await assert.rejects(requireListingAccount('demo',read),{status:503})
  failed=false;await requireListingAccount('demo',read)
  await assert.rejects(requireListingAccount('absent',read),{status:409})
  await assert.rejects(requireListingAccount('demo',async()=>({accounts:[{id:'demo',block:{kind:'unknown'}}]})),{status:503})
})

test('une page de bannissement confirmée prime sur une pause publique vide et reste liée au bon profil',async()=>{
  assert.equal(block({state:{vinted_ban:{status:'banned'}}}).kind,'banned')
  const read=createHealthReader(async()=>({data:[account(),account({}, {id:'autre'})]}),()=>now)
  const rows=[{id:'profile-ban:demo',value:{status:'banned',checked_at:end}}]
  const db=healthDb(rows)
  const report=await readAccountHealth(db,read)
  assert.equal(report.accounts[0].block.observedAt,end)
  assert.equal(report.accounts[1].block,null)
  await assert.rejects(requireListingAccount('demo',()=>readAccountHealth(db,read)),{status:423})
  rows[0].value={status:'cleared'}
  await requireListingAccount('demo',()=>readAccountHealth(db,read))
})

test('une restriction du journal bloque malgré les pauses publiques vides et sa levée ne supprime jamais un ban',async()=>{
  const read=createHealthReader(async()=>({data:[account()]}),()=>now)
  const rows=[{id:'profile-restriction:demo',value:{status:'restricted',checked_at:end}}]
  const db=healthDb(rows)
  const current=async()=>(await readAccountHealth(db,read)).accounts[0].block?.kind
  assert.equal(await current(),'restricted')
  rows[0].value.until='2000-01-01T00:00:00Z'
  // End date passed: the account waits for a human check instead of publishing again alone.
  assert.equal(await current(),'review')
  delete rows[0].value.until
  rows.push({id:'profile-ban:demo',value:{status:'banned',checked_at:end}})
  assert.equal(await current(),'banned')
  rows[0].value.status='cleared'
  assert.equal(await current(),'banned')
  rows[1].value.status='cleared'
  assert.equal(await current(),undefined)
})

test('un bannissement définitif du registre empêche de préparer sur un ancien profil encore relié',async()=>{
  const registry=[{id:'local',pseudo:' Boutique-Test ',statut:'banni_def'},{id:'autre',pseudo:'ancien-pseudo',statut:'banni_def'}]
  const read=createHealthReader(async()=>({data:[account({}, {agent:null}),account({}, {id:'autre',login:'nouveau-pseudo'}),account({}, {id:'actif',login:'boutique-test2'})]}),()=>now)
  const report=()=>readAccountHealth(healthDb([],registry),read)
  await assert.rejects(requireListingAccount('demo',report),{status:423})
  await assert.rejects(requireListingAccount('autre',report),{status:423})
  await requireListingAccount('actif',report)
})

test('après la minute, les listes répondent tout de suite avec l’ancien état et le relisent en arrière-plan',async()=>{
  let stamp=now,calls=0,release
  const read=createHealthReader(async()=>{calls++;if(calls>1)await new Promise(r=>{release=r});return {data:[account()]}},()=>stamp)
  const first=await read()
  stamp+=90000
  assert.equal(await read(),first,'réponse immédiate avec la liste précédente')
  assert.equal(calls,2,'nouvelle lecture lancée en arrière-plan')
  release()
  await new Promise(r=>setTimeout(r,0))
  assert.notEqual(await read(),first)
  stamp+=10*60000
  const late=read();release?.();await late
  assert.equal(calls,3,'au-delà de cinq minutes, on attend une liste neuve')
})

test('onglet Comptes : banni temporaire, suspendu, shadowban bloquent ; fin du déban = à vérifier',()=>{
  const at=Date.parse('2026-12-10T12:00:00Z')
  assert.equal(nativeBlock({statut:'banni_def'},at).kind,'banned')
  assert.deepEqual(nativeBlock({statut:'banni_temp',deban_at:'2026-12-12T08:00:00Z'},at),{kind:'temporary',label:'Bannissement temporaire',until:'2026-12-12T08:00:00.000Z'})
  assert.equal(nativeBlock({statut:'banni_temp',deban_at:'2026-12-09T08:00:00Z'},at).kind,'review')
  assert.equal(nativeBlock({statut:'banni_temp'},at).kind,'temporary')
  assert.equal(nativeBlock({statut:'suspendu'},at).kind,'blocked')
  assert.equal(nativeBlock({statut:'actif',creation_stage:'blocked'},at).kind,'blocked')
  assert.equal(nativeBlock({statut:'actif',is_shadowbanned:true},at).kind,'shadowban')
  assert.equal(nativeBlock({statut:'actif'},at),null)
  assert.equal(observedBlock(null,{status:'restricted'},at).kind,'restricted')
  assert.equal(observedBlock(null,{status:'restricted',until:'2026-12-01T00:00:00Z'},at).kind,'review')
  assert.equal(observedBlock(null,{status:'cleared'},at),null)
})
test('le compte reçoit le blocage le plus fort de toutes les sources',async()=>{
  const read=createHealthReader(async()=>({data:[account()]}),()=>now)
  const kind=async registry=>(await readAccountHealth(healthDb([],registry),read)).accounts[0].block?.kind
  assert.equal(await kind([{id:'x',pseudo:'boutique-test',statut:'actif',is_shadowbanned:true}]),'shadowban')
  assert.equal(await kind([{id:'x',pseudo:'boutique-test',statut:'banni_temp'}]),'temporary')
  assert.equal(await kind([{id:'x',pseudo:'boutique-test',statut:'actif'}]),undefined)
  assert.equal((await readAccountHealth(healthDb([],[]),read)).accounts[0].without_fiche,true)
})
test('« pas encore prêt » : seulement une fiche à une étape connue de la préparation',async()=>{
  const read=createHealthReader(async()=>({data:[account()]}),()=>now)
  const preparing=async registry=>(await readAccountHealth(healthDb([],registry),read)).accounts[0].preparing
  const fiche=(creation_stage,more={})=>({id:'x',pseudo:'boutique-test',statut:'en_preparation',creation_stage,...more})
  for(const stage of ['post1','post2','wait'])assert.equal(await preparing([fiche(stage)]),true,stage)
  // Prête, sans étape, étape inconnue, ou sans fiche : rien n'est dit, le compte reste affiché.
  for(const stage of ['ready',null,undefined,'autre'])assert.equal(await preparing([fiche(stage)]),undefined,String(stage))
  assert.equal(await preparing([]),undefined)
  // Deux fiches au même pseudo : il faut que les deux soient en préparation.
  assert.equal(await preparing([fiche('post1'),{...fiche('ready'),id:'y'}]),undefined)
  assert.equal(await preparing([fiche('post1'),{...fiche('wait'),id:'y'}]),true)
})
test('un ban vu par le robot passe une seule fois en Banni déf. dans l’onglet Comptes',async()=>{
  const writes=[],settings=new Map()
  const db={from(table){
    if(table==='scalency_settings')return {select:()=>({in:async(_,ids)=>({data:ids.filter(id=>settings.has(id)).map(id=>({id,value:settings.get(id)}))})}),
      upsert:async row=>{settings.set(row.id,row.value);return {data:null}}}
    const q={update(patch){q.patch=patch;return q},eq(k,v){q[k]=v;return q},is(){writes.push({...q});return Promise.resolve({data:null})}};return q
  }}
  const row={account:'demo',fiche:{id:'f1',statut:'actif'},ban:{checked_at:'2026-12-01T10:00:00Z'}}
  await syncObservedBans(db,[row])
  assert.deepEqual(writes.map(w=>[w.patch.statut,w.id,w.statut]),[['banni_def','f1','actif']])
  await syncObservedBans(db,[row])
  assert.equal(writes.length,1,'déjà recopié : un retour manuel en Actif est respecté')
  await syncObservedBans(db,[{...row,ban:{checked_at:'2026-12-05T10:00:00Z'}}])
  assert.equal(writes.length,2,'un nouveau ban vu plus tard est recopié')
})
function settingsDb(rows){
  const writes=[]
  return {writes,from(){
    const q={select(){return q},in:async(_,ids)=>({data:rows.filter(r=>ids.includes(r.id))}),
      update(value){q.value=value;return q},eq(k,v){(q.filters||=[]).push([k,v]);return q},
      upsert:async row=>{writes.push(row);return {data:null}}}
    q.select=function(){if(q.value){const [[,id],[,at]]=q.filters,row=rows.find(r=>r.id===id&&r.value.checked_at===at);if(row){row.value=q.value.value;writes.push({id,...q.value.value})}return Promise.resolve({data:row?[{id}]:[]})}return q}
    return q
  }}
}
test('« le compte fonctionne » efface ce que le robot a vu, jamais une observation plus récente',async()=>{
  const rows=[{id:'profile-ban:demo',value:{status:'banned',checked_at:'2026-12-01T10:00:00Z'}},{id:'profile-restriction:demo',value:{status:'cleared',checked_at:'2026-11-01T10:00:00Z'}}]
  await assert.rejects(confirmAccountWorks(settingsDb(rows),'demo','2026-11-30T10:00:00Z'),{status:409})
  const db=settingsDb(rows)
  await confirmAccountWorks(db,'demo','2026-12-01T10:00:00Z')
  assert.deepEqual(db.writes.map(w=>[w.id,w.status,w.source]),[['profile-ban:demo','cleared','manual']])
})
test('restriction datée de Scalency mémorisée ; ban déjà en Banni déf. : repère posé, retour manuel respecté',async()=>{
  const {rememberRestrictions}=await import('./scalency-account-health.js')
  const saved=[]
  const db={from:()=>{const q={insert:async row=>{saved.push(row);return {data:null}},update(patch){q.patch=patch;return q},eq(k,v){(q.f||=[]).push(v);if(q.f.length===2)saved.push({id:q.f[0],value:q.patch.value,onlyIf:q.f[1]});return q}};return q}}
  const seenAt='2026-11-24T07:00:00.000Z'
  await rememberRestrictions(db,[{account:'demo',until:end,stored:null,seenAt},{account:'b',until:end,stored:{status:'restricted',until:end},seenAt},
    {account:'c',until:end,stored:{status:'cleared',checked_at:'2026-11-25T00:00:00Z'},seenAt},{account:'d',until:end,stored:{status:'cleared',checked_at:'2026-11-20T00:00:00Z'},seenAt}])
  assert.deepEqual(saved.map(r=>[r.id,r.value.status,r.onlyIf||null]),[['profile-restriction:demo','restricted',null],['profile-restriction:d','restricted','2026-11-20T00:00:00Z']])
  const writes=[],settings=new Map()
  const sdb={from(table){
    if(table==='scalency_settings')return {select:()=>({in:async(_,ids)=>({data:ids.filter(id=>settings.has(id)).map(id=>({id,value:settings.get(id)}))})}),
      upsert:async row=>{settings.set(row.id,row.value);return {data:null}}}
    const q={update(patch){q.patch=patch;return q},eq(){return q},is(){writes.push(q.patch);return Promise.resolve({data:null})}};return q
  }}
  const row={account:'demo',fiche:{id:'f1',statut:'banni_def'},ban:{checked_at:'2026-12-01T10:00:00Z'}}
  await syncObservedBans(sdb,[row])
  assert.equal(writes.length,0)
  // The admin puts the fiche back to Actif: the same observation does not ban it again.
  await syncObservedBans(sdb,[{...row,fiche:{id:'f1',statut:'actif'}}])
  assert.equal(writes.length,0)
})
test('deux fiches au même pseudo : le compte reste bloqué mais aucune fiche n’est modifiée',async()=>{
  const read=createHealthReader(async()=>({data:[account()]}),()=>now)
  let synced=false
  const db=healthDb([{id:'profile-ban:demo',value:{status:'banned',checked_at:end}}],[{id:'a',pseudo:'boutique-test',statut:'actif'},{id:'b',pseudo:'Boutique-Test',statut:'actif'}])
  const original=db.from
  db.from=table=>{if(table==='scalency_settings'){const q=original(table);q.select=()=>({like:original(table).select().like,in:async()=>{synced=true;return {data:[]}}});return q}return original(table)}
  assert.equal((await readAccountHealth(db,read)).accounts[0].block.kind,'banned')
  assert.equal(synced,false)
})

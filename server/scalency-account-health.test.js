import test from 'node:test'
import assert from 'node:assert/strict'
import {accountBlock,createHealthReader,requireListingAccount,readAccountHealth} from './scalency-account-health.js'

const now=Date.parse('2026-11-24T07:00:00Z'),end='2026-11-26T07:00:00.000Z'
const account=(agent={},extra={})=>({id:'demo',login:'boutique-test',linked:true,agent:{paused:null,paused_until:null,publication_pause:null,paused_actions:[],...agent},...extra})
function healthDb(records,registry=[]){
  return {from(table){
    if(table==='scalency_settings')return {select:()=>({like:async(_,pattern)=>({data:records.filter(r=>r.id.startsWith(pattern.slice(0,-1)))})})}
    assert.equal(table,'vinted_accounts')
    return {select(){return this},eq(key,value){assert.equal(key,'statut');assert.equal(value,'banni_def');return this},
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
  assert.equal(await current(),undefined)
  delete rows[0].value.until
  rows.push({id:'profile-ban:demo',value:{status:'banned',checked_at:end}})
  assert.equal(await current(),'banned')
  rows[0].value.status='cleared'
  assert.equal(await current(),'banned')
  rows[1].value.status='cleared'
  assert.equal(await current(),undefined)
})

test('un bannissement définitif du registre empêche de préparer sur un ancien profil encore relié',async()=>{
  const registry=[{id:'local',pseudo:' Boutique-Test '},{id:'autre',pseudo:'ancien-pseudo'}]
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

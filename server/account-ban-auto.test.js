import test from 'node:test'
import assert from 'node:assert/strict'
import {accountBlock,createHealthReader,putAccountBack,readAccountHealth} from './scalency-account-health.js'

const all=['accept_offer','canary','edit_item','publish_item','send_message','sync_items','sync_orders']
const at=Date.parse('2026-12-21T15:00:00Z')
const row=(login,agent={},extra={})=>({id:'vt-'+login,login,linked:true,agent:{active:true,paused:null,manual_control:null,publication_pause:null,paused_actions:[],profiles:[{online:true}],...agent},...extra})
const field=(r,k)=>k.split('->>').reduce((v,p)=>v?.[p]??null,r)
function fakeDb(tables){
  return {from(name){
    let rows=[...(tables[name]||=[])],patch=null
    const q={select:()=>q,order:()=>q,update:p=>{patch=p;return q},
      eq:(k,v)=>{rows=rows.filter(r=>String(field(r,k))===String(v));return q},
      is:(k,v)=>{rows=rows.filter(r=>(r[k]??null)===v);return q},
      in:(k,v)=>{rows=rows.filter(r=>v.includes(r[k]));return q},
      like:(k,v)=>{rows=rows.filter(r=>r[k].startsWith(v.slice(0,-1)));return q},
      range:async(a,b)=>({count:rows.length,data:rows.slice(a,b+1).map(r=>({...r}))}),
      insert:async r=>tables[name].some(x=>x.id===r.id)?{error:{code:'23505'}}:(tables[name].push(r),{error:null}),
      upsert:async list=>{for(const r of [].concat(list)){const i=tables[name].findIndex(x=>x.id===r.id);if(i<0)tables[name].push(r);else tables[name][i]=r}return {error:null}},
      then:(ok,ko)=>{if(patch)for(const r of rows)Object.assign(r,patch);return Promise.resolve({data:rows.map(r=>({...r})),error:null}).then(ok,ko)}}
    return q
  }}
}
const reader=(rows,clock=()=>at)=>createHealthReader(async()=>({data:rows}),clock)
const block=async(db,rows,clock)=>(await readAccountHealth(db,reader(rows,clock))).accounts[0].block

test('tout est arrêté sans pause demandée : compte banni ; une pause ordinaire ne l’est pas',()=>{
  assert.equal(accountBlock(row('a',{paused_actions:all}),at).kind,'banned')
  assert.equal(accountBlock(row('a',{},{banned:true}),at).kind,'banned')
  for(const agent of [{paused:'manual',paused_actions:all},{manual_control:true,paused_actions:all},{paused_actions:['publish_item']},{paused_actions:['publish_item','edit_item']},{paused_actions:['send_message']}])
    assert.notEqual(accountBlock(row('a',agent),at)?.kind,'banned')
  // Si Scalency répond clairement « pas banni », on le croit.
  assert.notEqual(accountBlock(row('a',{paused_actions:all},{banned:false}),at)?.kind,'banned')
})
test('un nouveau bannissement est daté et recopié dans Comptes sans intervention, une seule fois',async()=>{
  const tables={vinted_accounts:[{id:'f',pseudo:'SaraJ',statut:'actif',creation_stage:'ready',deleted_at:null}],scalency_settings:[]},db=fakeDb(tables)
  const found=await block(db,[row('saraj',{paused_actions:all})])
  assert.equal(found.kind,'banned');assert.equal(found.observedAt,'2026-12-21T15:00:00.000Z');assert.equal(found.observed,undefined)
  assert.equal(tables.vinted_accounts[0].statut,'banni_def');assert.equal(tables.vinted_accounts[0].creation_stage,'blocked')
  assert.equal(tables.scalency_settings.find(r=>r.id==='profile-ban:vt-saraj').value.source,'scalency')
  // Un retour en Actif fait à la main n'est pas écrasé, mais le compte reste bloqué tant que Scalency le dit banni.
  tables.vinted_accounts[0].statut='actif'
  assert.equal((await block(db,[row('saraj',{paused_actions:all})],()=>at+600000)).kind,'banned')
  assert.equal(tables.vinted_accounts[0].statut,'actif')
})
test('le compte remarche chez Scalency : signalé, bloqué jusqu’à confirmation, puis fiche remise en Actif',async()=>{
  const tables={vinted_accounts:[{id:'f',pseudo:'valop',statut:'banni_def',creation_stage:'blocked',deleted_at:null}],scalency_settings:[]},db=fakeDb(tables),rows=[row('valop')]
  const seen=await block(db,rows)
  assert.equal(seen.kind,'review');assert.equal(seen.observed,true);assert.match(seen.label,/actif chez Scalency/)
  assert.equal((await putAccountBack(db,'vt-valop',seen.observedLatest,reader(rows))).restored,1)
  assert.equal(tables.vinted_accounts[0].statut,'actif');assert.equal(tables.vinted_accounts[0].creation_stage,'ready')
  assert.equal(await block(db,rows),null)
  // Même chose après un ban enregistré tout seul, puis un nouveau ban est bien repris.
  const banned=[row('valop',{paused_actions:all})]
  await block(db,banned,()=>Date.now()+60000);assert.equal(tables.vinted_accounts[0].statut,'banni_def')
  await assert.rejects(putAccountBack(db,'vt-valop',null,reader(banned)),e=>e.status===409)
  assert.equal(tables.vinted_accounts[0].statut,'banni_def')
  const back=await block(db,rows);assert.equal(back.kind,'review')
  await putAccountBack(db,'vt-valop',back.observedLatest,reader(rows));assert.equal(await block(db,rows),null)
})
test('sans preuve que le compte marche, il reste banni',async()=>{
  const fiche={id:'f',pseudo:'chloe',statut:'banni_def',deleted_at:null}
  for(const agent of [{profiles:[{online:false}]},{active:false}])assert.equal((await block(fakeDb({vinted_accounts:[{...fiche}],scalency_settings:[]}),[row('chloe',agent)])).kind,'banned')
  assert.equal((await block(fakeDb({vinted_accounts:[{...fiche}],scalency_settings:[]}),[{id:'vt-chloe',login:'chloe',linked:true,agent:null}])).kind,'banned')
  // Un ban vu sur la page Vinted n'est pas remis en doute par un simple profil connecté.
  const observed=()=>[{id:'profile-ban:vt-chloe',value:{status:'banned',checked_at:'2026-11-27T00:00:00Z'}}]
  assert.equal((await block(fakeDb({vinted_accounts:[{...fiche}],scalency_settings:observed()}),[row('chloe')])).kind,'banned')
  assert.equal((await block(fakeDb({vinted_accounts:[{...fiche}],scalency_settings:observed()}),[row('chloe',{},{banned:false})])).kind,'review')
})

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
test('31/12/2026 : noté banni mais actif chez Scalency, le compte revient tout seul dans son état d’avant',async()=>{
  const tables={vinted_accounts:[{id:'f',pseudo:'valop',statut:'banni_def',creation_stage:'blocked',deleted_at:null}],scalency_settings:[]},db=fakeDb(tables),rows=[row('valop')]
  // Une copie d'affichage n'écrit rien : le compte y est seulement signalé.
  const shown=(await readAccountHealth(db,reader(rows),{record:false})).accounts[0].block
  assert.equal(shown.kind,'review');assert.match(shown.label,/actif chez Scalency/);assert.equal(tables.vinted_accounts[0].statut,'banni_def')
  assert.equal(await block(db,rows),null)
  assert.deepEqual([tables.vinted_accounts[0].statut,tables.vinted_accounts[0].creation_stage],['actif','ready'])
  // Un ban repéré par Scalency pendant l'isolement : la fiche retrouve son étape, pas « Prêt ».
  Object.assign(tables.vinted_accounts[0],{statut:'en_preparation',creation_stage:'post2',creation_next_at:'2026-12-22T10:00:00Z'})
  const banned=[row('valop',{paused_actions:all})]
  await block(db,banned);assert.equal(tables.vinted_accounts[0].statut,'banni_def')
  await assert.rejects(putAccountBack(db,'vt-valop',null,reader(banned)),e=>e.status===409)
  // Une réponse de Scalency plus ancienne que le bannissement ne prouve rien.
  assert.equal((await block(db,rows,()=>at-60000)).kind,'review');assert.equal(tables.vinted_accounts[0].statut,'banni_def')
  assert.equal((await block(db,rows,()=>at+60000)).kind,'starter','de nouveau en isolement')
  const {statut,creation_stage,creation_next_at}=tables.vinted_accounts[0]
  assert.deepEqual([statut,creation_stage,creation_next_at],['en_preparation','post2','2026-12-22T10:00:00Z'])
  assert.equal(tables.scalency_settings.find(r=>r.id==='profile-ban:vt-valop').value.status,'cleared')
  // Un nouveau ban est bien repris ensuite.
  await block(db,banned,()=>Date.now()+60000);assert.equal(tables.vinted_accounts[0].statut,'banni_def')
})
test('retour automatique : ce qui reste bloqué le reste',async()=>{
  const fiche=(more={})=>({id:'f',pseudo:'valop',statut:'banni_def',creation_stage:'blocked',deleted_at:null,...more}),rows=[row('valop')]
  const run=async(fiches,settings=[],list=rows)=>{const tables={vinted_accounts:fiches,scalency_settings:settings};return {found:(await readAccountHealth(fakeDb(tables),reader(list))).accounts[0]?.block,tables}}
  // Noté banni à la main il y a moins d'une heure : ton choix tient, Scalency peut le voir après toi.
  let r=await run([fiche({blocked_at:'2026-12-21T14:30:00Z'})]);assert.equal(r.found.kind,'review');assert.equal(r.tables.vinted_accounts[0].statut,'banni_def')
  r=await run([fiche({blocked_at:'2026-12-21T13:30:00Z'})]);assert.equal(r.found,null);assert.equal(r.tables.vinted_accounts[0].statut,'actif')
  // Deux fiches bannies au même nom, ou deux comptes Scalency au même nom : rien n'est deviné.
  r=await run([fiche(),fiche({id:'g'})]);assert.equal(r.found.kind,'review');assert.deepEqual(r.tables.vinted_accounts.map(f=>f.statut),['banni_def','banni_def'])
  r=await run([fiche()],[],[row('valop'),{...row('valop'),id:'vt-autre'}]);assert.equal(r.found.kind,'review');assert.equal(r.tables.vinted_accounts[0].statut,'banni_def')
  // Retiré de partout à la main : il y reste, sa fiche ne bouge pas.
  r=await run([fiche()],[{id:'account-retired:vt-valop',value:{at:'2026-12-20T00:00:00Z'}}]);assert.equal(r.found,undefined);assert.equal(r.tables.vinted_accounts[0].statut,'banni_def')
  // Le bannissement part, les autres blocages restent.
  r=await run([fiche({is_shadowbanned:true})]);assert.equal(r.found.kind,'shadowban')
  r=await run([fiche()],[{id:'profile-restriction:vt-valop',value:{status:'restricted',until:'2027-01-04T00:00:00Z',checked_at:'2026-12-20T00:00:00Z'}}]);assert.equal(r.found.kind,'restricted')
  r=await run([fiche()],[{id:'account-kind:vt-valop',value:{kind:'articles'}}]);assert.equal(r.found?.kind,'articles')
  // Fiche encore « Actif » : le ban noté est levé, et la fiche n'est pas repassée bannie au même moment.
  r=await run([fiche({statut:'actif',creation_stage:'ready'})],[{id:'profile-ban:vt-valop',value:{status:'banned',checked_at:'2026-12-20T00:00:00Z',source:'scalency'}}])
  assert.equal(r.found,null);assert.equal(r.tables.vinted_accounts[0].statut,'actif');assert.equal(r.tables.scalency_settings[0].value.status,'cleared')
})
test('sans preuve que le compte marche, il reste banni',async()=>{
  const fiche={id:'f',pseudo:'chloe',statut:'banni_def',deleted_at:null}
  for(const agent of [{profiles:[{online:false}]},{active:false}])assert.equal((await block(fakeDb({vinted_accounts:[{...fiche}],scalency_settings:[]}),[row('chloe',agent)])).kind,'banned')
  assert.equal((await block(fakeDb({vinted_accounts:[{...fiche}],scalency_settings:[]}),[{id:'vt-chloe',login:'chloe',linked:true,agent:null}])).kind,'banned')
  // Un ban vu sur la page Vinted n'est pas remis en doute par un simple profil connecté.
  const observed=()=>[{id:'profile-ban:vt-chloe',value:{status:'banned',checked_at:'2026-11-27T00:00:00Z'}}]
  assert.equal((await block(fakeDb({vinted_accounts:[{...fiche}],scalency_settings:observed()}),[row('chloe')])).kind,'banned')
  assert.equal((await block(fakeDb({vinted_accounts:[{...fiche}],scalency_settings:observed()}),[row('chloe',{},{banned:false})])),null)
})

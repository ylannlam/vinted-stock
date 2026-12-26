import test from 'node:test'
import assert from 'node:assert/strict'
import {createHealthReader,readAccountHealth} from './scalency-account-health.js'
import {retireAccount} from './account-retire.js'

const all=['accept_offer','canary','edit_item','publish_item','send_message','sync_items','sync_orders']
const at=Date.parse('2026-12-26T15:00:00Z')
const row=(login,agent={})=>({id:'vt-'+login,login,linked:true,agent:{active:true,paused:null,manual_control:null,publication_pause:null,paused_actions:[],profiles:[{online:true}],...agent}})
function fakeDb(tables){
  return {from(name){
    let rows=[...(tables[name]||=[])],patch=null,remove=false
    const q={select:()=>q,order:()=>q,update:p=>{patch=p;return q},delete:()=>{remove=true;return q},
      eq:(k,v)=>{rows=rows.filter(r=>String(r[k])===String(v));return q},
      is:(k,v)=>{rows=rows.filter(r=>(r[k]??null)===v);return q},
      in:(k,v)=>{rows=rows.filter(r=>v.includes(r[k]));return q},
      like:(k,v)=>{rows=rows.filter(r=>r[k].startsWith(v.slice(0,-1)));return q},
      range:async(a,b)=>({count:rows.length,data:rows.slice(a,b+1).map(r=>({...r}))}),
      insert:async r=>tables[name].some(x=>x.id===r.id)?{error:{code:'23505'}}:(tables[name].push(r),{error:null}),
      upsert:async list=>{for(const r of [].concat(list)){const i=tables[name].findIndex(x=>x.id===r.id);if(i<0)tables[name].push(r);else tables[name][i]=r}return {error:null}},
      then:(ok,ko)=>{
        if(patch)for(const r of rows)Object.assign(r,patch)
        if(remove)tables[name]=tables[name].filter(r=>!rows.includes(r))
        return Promise.resolve({data:rows.map(r=>({...r})),error:null}).then(ok,ko)}}
    return q
  }}
}

test('« Retirer de partout » : seul un compte banni sort de toutes les listes, et « Remettre » le ramène',async()=>{
  const tables={vinted_accounts:[],scalency_settings:[]},db=fakeDb(tables),user={id:'u'}
  const remote=[row('saraj',{paused_actions:all}),row('lea')]
  const read=base=>readAccountHealth(base,createHealthReader(async()=>({data:remote}),()=>at))
  const cleared=[],clear=async(base,who,body)=>{cleared.push([who.id,body]);return {removedDrafts:0,removedTasks:2}}
  const kept=()=>tables.scalency_settings.filter(r=>r.id.startsWith('account-retired:')).map(r=>r.id)
  assert.deepEqual((await read(db)).accounts.map(a=>[a.id,a.block?.kind||null]),[['vt-saraj','banned'],['vt-lea',null]])
  // Un compte qui marche, un compte inconnu ou une demande mal formée : rien n'est retiré.
  await assert.rejects(retireAccount(db,user,{account:'vt-lea'},{read,clear}),/lea n’est pas banni/)
  await assert.rejects(retireAccount(db,user,{account:'vt-autre'},{read,clear}),/introuvable/)
  await assert.rejects(retireAccount(db,user,{account:'vt-saraj',retired:'oui'},{read,clear}),/retirer/)
  await assert.rejects(retireAccount(db,user,{account:'vt saraj'},{read,clear}),/Identifiant invalide/)
  assert.deepEqual(kept(),[]);assert.deepEqual(cleared,[])
  // Le compte banni : ses robes en attente sortent de la file, puis il disparaît de la liste des comptes.
  assert.deepEqual(await retireAccount(db,user,{account:'vt-saraj'},{read,clear}),{account:'vt-saraj',login:'saraj',retired:true,removed:2})
  assert.deepEqual(cleared,[['u',{accounts:['vt-saraj']}]]);assert.deepEqual(kept(),['account-retired:vt-saraj'])
  const after=await read(db)
  assert.deepEqual(after.accounts.map(a=>a.id),['vt-lea'])
  assert.deepEqual(after.retired.map(a=>[a.id,a.login,a.block.kind,typeof a.retired_at]),[['vt-saraj','saraj','banned','string']])
  // Le bannissement reste noté : le retrait ne fait que masquer le compte.
  assert.equal(tables.scalency_settings.find(r=>r.id==='profile-ban:vt-saraj').value.status,'banned')
  // Un second clic ne refait rien.
  assert.deepEqual(await retireAccount(db,user,{account:'vt-saraj'},{read,clear}),{account:'vt-saraj',login:'saraj',retired:true,removed:0})
  assert.equal(cleared.length,1)
  // « Remettre » : le compte revient dans les listes, toujours banni.
  await assert.rejects(retireAccount(db,user,{account:'vt-lea',retired:false},{read,clear}),/n’est pas retiré/)
  assert.deepEqual(await retireAccount(db,user,{account:'vt-saraj',retired:false},{read,clear}),{account:'vt-saraj',login:'saraj',retired:false})
  assert.deepEqual(kept(),[])
  const back=await read(db)
  assert.deepEqual(back.accounts.map(a=>[a.id,a.block?.kind||null]),[['vt-saraj','banned'],['vt-lea',null]]);assert.equal(back.retired,undefined)
})

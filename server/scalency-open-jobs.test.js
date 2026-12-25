import test from 'node:test'
import assert from 'node:assert/strict'
import {settleOpenJobs} from './scalency-workspace.js'

const field=(row,key)=>key.split('->>').reduce((v,k)=>v?.[k]??null,row)
// A small stand-in that really applies the filters, so a wrong condition is seen.
function fakeDb(tables){
  return {from(name){
    let rows=[...tables[name]],patch=null
    const q={
      select:()=>q,update:p=>{patch=p;return q},order:k=>{rows.sort((a,b)=>String(field(a,k)).localeCompare(String(field(b,k))));return q},
      limit:n=>{rows=rows.slice(0,n);return q},
      eq:(k,v)=>{rows=rows.filter(r=>String(field(r,k))===String(v));return q},
      in:(k,v)=>{rows=rows.filter(r=>v.map(String).includes(String(field(r,k))));return q},
      lt:(k,v)=>{rows=rows.filter(r=>field(r,k)<v);return q},
      not:(k,op,v)=>{assert.equal(op,'in');const out=v.slice(1,-1).split(',');rows=rows.filter(r=>!out.includes(field(r,k)));return q},
      upsert:async added=>{for(const a of added){const i=tables[name].findIndex(r=>r.account===a.account&&r.remote_id===a.remote_id)
        if(i<0)tables[name].push(a);else tables[name][i]={...tables[name][i],...a}}return {error:null}},
      then:(ok,ko)=>{if(patch)for(const r of rows)Object.assign(r,patch);return Promise.resolve({data:rows,error:null}).then(ok,ko)}
    }
    return q
  }}
}
const old=new Date(Date.now()-3*86400000).toISOString()
const job=(id,status,seen=old,type='publish')=>({kind:'jobs',account:'compte-a',remote_id:id,seen_at:seen,payload:{id,account_id:'compte-a',type,status,updated_at:old}})

test('une demande terminée sans que le site le sache libère sa place et sa fiche',async()=>{
  const tables={
    scalency_records:[job('1','queued'),job('2','running'),job('3','sent'),job('4','queued'),job('5','done'),
      job('6','queued',new Date().toISOString()),job('7','queued',old,'delete')],
    listing_drafts:[{id:'f1',state:'scheduled',fields:{account_id:'compte-a'},payload:{scalency_job_id:'1'}},
      {id:'f3',state:'scheduled',fields:{account_id:'compte-a'},payload:{scalency_job_id:'3'}},
      {id:'f4',state:'scheduled',fields:{account_id:'compte-a'},payload:{scalency_job_id:'4'}}]
  }
  const now=new Date().toISOString(),asked=[]
  const live={1:{status:'failed',reason:'Fenêtre cachée'},2:{status:'cancelled'},3:{status:'done',new_item_id:'99',done_at:now},4:{status:'queued'}}
  await settleOpenJobs(fakeDb(tables),async(path,{query})=>{
    assert.equal(path,'jobs');asked.push(query.ids)
    return {data:[...query.ids.split(',').map(id=>({id,account_id:'compte-a',type:'publish',updated_at:now,...live[id]})),
      {id:'1',account_id:'autre-compte',type:'publish',status:'cancelled'}]}
  })
  // Neither the finished ones, nor those read less than a minute ago, nor the removals are asked again.
  assert.deepEqual(asked,['1,2,3,4'])
  const status=id=>tables.scalency_records.find(r=>r.remote_id===id).payload.status
  assert.deepEqual(['1','2','3','4','6'].map(status),['failed','cancelled','done','queued','queued'])
  assert.equal(tables.scalency_records.length,7)
  const draft=id=>tables.listing_drafts.find(d=>d.id===id)
  assert.equal(draft('f1').state,'attention');assert.equal(draft('f1').message,'Fenêtre cachée')
  assert.equal(draft('f3').state,'published');assert.equal(draft('f3').vinted_id,'99')
  assert.equal(draft('f4').state,'scheduled')
  await settleOpenJobs(fakeDb(tables),()=>assert.fail('tout vient d’être relu'))
})
test('Scalency injoignable : aucune place n’est libérée au hasard',async()=>{
  const tables={scalency_records:[job('1','queued')],listing_drafts:[]}
  await assert.rejects(settleOpenJobs(fakeDb(tables),async()=>{throw Error('indisponible')}),/indisponible/)
  assert.equal(tables.scalency_records[0].payload.status,'queued')
  await settleOpenJobs(fakeDb(tables),async()=>({data:[]}))
  assert.equal(tables.scalency_records[0].payload.status,'queued')
})
test('25/12/2026 : une demande supprimée chez Scalency est fermée ici après deux lectures à 30 minutes d’écart',async()=>{
  const tables={scalency_records:[job('1','queued'),job('2','queued')],
    listing_drafts:[{id:'f1',state:'scheduled',fields:{account_id:'compte-a'},payload:{scalency_job_id:'1'}}]}
  const now=new Date().toISOString(),record=id=>tables.scalency_records.find(r=>r.remote_id===id)
  // Scalency ne renvoie que la demande 2 : la 1 n'existe plus là-bas.
  const read=async()=>({data:[{id:'2',account_id:'compte-a',type:'publish',status:'queued',updated_at:now}],has_more:false})
  await settleOpenJobs(fakeDb(tables),read)
  assert.equal(record('1').payload.status,'queued','une seule lecture ne ferme rien')
  assert.ok(record('1').payload.missing_at)
  assert.equal(record('2').payload.missing_at,undefined)
  // Relue dix minutes plus tard : toujours absente, mais trop tôt.
  record('1').seen_at=old;record('2').seen_at=old
  record('1').payload.missing_at=new Date(Date.now()-600000).toISOString()
  await settleOpenJobs(fakeDb(tables),read)
  assert.equal(record('1').payload.status,'queued')
  // Trente minutes après la première absence : fermée, et sa fiche demande une vérification au lieu d'attendre pour toujours.
  record('1').seen_at=old;record('2').seen_at=old
  record('1').payload.missing_at=new Date(Date.now()-1900000).toISOString()
  await settleOpenJobs(fakeDb(tables),read)
  assert.equal(record('1').payload.status,'cancelled');assert.match(record('1').payload.reason,/introuvable chez Scalency/)
  assert.equal(record('1').payload.missing_at,undefined)
  assert.equal(tables.listing_drafts[0].state,'attention');assert.match(tables.listing_drafts[0].message,/introuvable chez Scalency/)
  assert.equal(record('2').payload.status,'queued')
  // Réponse incomplète (une autre page existe) : personne n'est déclaré absent.
  const partial={scalency_records:[job('5','queued')],listing_drafts:[]}
  await settleOpenJobs(fakeDb(partial),async()=>({data:[],has_more:true}))
  assert.equal(partial.scalency_records[0].payload.missing_at,undefined)
  // Revenue dans la réponse avant le délai : la marque d'absence disparaît.
  const back={scalency_records:[{...job('8','queued'),payload:{...job('8','queued').payload,missing_at:new Date(Date.now()-1900000).toISOString()}}],listing_drafts:[]}
  await settleOpenJobs(fakeDb(back),async()=>({data:[{id:'8',account_id:'compte-a',type:'publish',status:'queued',updated_at:now}]}))
  assert.equal(back.scalency_records[0].payload.status,'queued');assert.equal(back.scalency_records[0].payload.missing_at,undefined)
})

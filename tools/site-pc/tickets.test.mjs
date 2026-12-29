import {test} from 'node:test'
import assert from 'node:assert/strict'
import {startTickets,takeTickets} from '../../server/local-lots.js'
// Fausse base : applique vraiment les filtres demandés.
function base(rows,error=null){
  const tests=[],q={select:()=>q,eq:(k,v)=>(tests.push(r=>r[k]===v),q),is:(k,v)=>(tests.push(r=>(r[k]??null)===v),q),
    gt:(k,v)=>(tests.push(r=>r[k]>v),q),lt:(k,v)=>(tests.push(r=>r[k]<v),q),
    limit:async n=>({data:error?null:rows.filter(r=>tests.every(t=>t(r))).slice(0,n),error})}
  return {from:name=>{assert.equal(name,'scalency_lot_entries');return q}}
}
const now=Date.parse('2026-12-29T03:00:00Z'),lease=s=>new Date(now+s*1000).toISOString()
test('tickets : seuls ceux restés dix secondes sans réponse sont pris, une seule fois chacun',async()=>{
  const rows=[{id:'attend',token:'t1',status:'dispatched',lease_until:lease(120)},{id:'tout-neuf',token:'t2',status:'dispatched',lease_until:lease(149)},
    {id:'expire',token:'t3',status:'dispatched',lease_until:lease(-1)},{id:'en-cours',token:'t4',status:'working',lease_until:lease(100)},
    {id:'partie',token:'t5',status:'dispatched',lease_until:lease(100),job_id:'9'},{id:'sans-ticket',token:null,status:'dispatched',lease_until:lease(100)}]
  const seen=[]
  assert.equal(await takeTickets(base(rows),async t=>{seen.push(t);return true},now),1)
  assert.deepEqual(seen,[{id:'attend',ticket:'t1'}])
  assert.equal(await takeTickets(base(rows),async()=>false,now),0,'ticket déjà pris par l’autre site')
  await assert.rejects(takeTickets(base(rows,Object.assign(Error('x'),{code:'08006'})),async()=>true,now))
})
test('tickets : un tour lent ou en erreur n’arrête pas la veille et ne se chevauche pas',async t=>{
  t.mock.timers.enable({apis:['setInterval']});t.mock.method(console,'error',()=>{})
  let calls=0,free
  const watch=startTickets(()=>{calls++;if(calls===1)return new Promise(r=>free=r);throw Error('base éteinte')},{every:10})
  t.mock.timers.tick(10);t.mock.timers.tick(30);assert.equal(calls,1)
  free();await new Promise(r=>setImmediate(r))
  t.mock.timers.tick(10);await new Promise(r=>setImmediate(r));t.mock.timers.tick(10);await new Promise(r=>setImmediate(r));assert.equal(calls,3)
  watch.stop();t.mock.timers.tick(50);assert.equal(calls,3)
})

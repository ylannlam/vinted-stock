import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {refreshListings} from './preparation-allocation.js'

const old=new Date(Date.now()-3600000).toISOString()
function setup(t,{marker=old,answer}={}){
  const before=process.env.SCALENCY_API_KEY;process.env.SCALENCY_API_KEY='fixture'
  t.after(()=>{if(before===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=before})
  const settings=new Map([['listings-refreshed-at',{id:'listings-refreshed-at',value:{at:marker}}]]),saved=[],asked=[]
  t.mock.method(globalThis,'fetch',async url=>{const q=new URL(url).searchParams;asked.push(q.get('account_id'));return Response.json(answer?answer(q):{data:[{id:'a-'+q.get('account_id')+(q.get('cursor')||''),account_id:q.get('account_id')||'vt-9',title:'Robe'}],has_more:!q.get('cursor'),next_cursor:q.get('cursor')?null:'2'})})
  const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
    const u=new URL(url),table=u.pathname.split('/').pop()
    if(table==='scalency_settings'){
      if(init.method==='POST'){const b=JSON.parse(init.body);settings.set(b.id,b);return new Response(null,{status:201})}
      return Response.json([...settings.values()].filter(r=>u.searchParams.get('id').slice(4,-1).split(',').map(x=>x.replaceAll('"','')).includes(r.id)))
    }
    if(table==='scalency_records'){saved.push(...JSON.parse(init.body));return new Response(null,{status:201})}
    return Response.json(null)
  }}})
  return {db,settings,saved,asked}
}

test('au clic, seules les annonces des comptes demandés sont lues chez Scalency, une fois par dix minutes',async t=>{
  const s=setup(t)
  await Promise.all([refreshListings(s.db,'vt-1'),refreshListings(s.db,'vt-2'),refreshListings(s.db,'vt-1')])
  assert.deepEqual([...s.asked].sort(),['vt-1','vt-1','vt-2','vt-2'],'deux pages par compte, aucune lecture de tous les comptes')
  assert.deepEqual(s.saved.map(r=>r.account).sort(),['vt-1','vt-1','vt-2','vt-2'])
  assert.equal(s.settings.get('listings-refreshed-at').value.at,old,'les autres comptes restent à relire')
  await refreshListings(s.db,'vt-1')
  assert.equal(s.asked.length,4)
  await refreshListings(s.db,'vt-3');assert.equal(s.asked.length,6)
})

test('une lecture complète récente suffit à tous les comptes',async t=>{
  const s=setup(t,{marker:new Date().toISOString()})
  await refreshListings(s.db,'vt-1');assert.equal(s.asked.length,0)
})

test('réponse de Scalency qui ne concerne pas le compte : refusée, rien n’est noté comme lu',async t=>{
  const s=setup(t,{answer:()=>({data:[{id:'x',account_id:'vt-8'}],has_more:false})})
  await assert.rejects(refreshListings(s.db,'vt-1'),{status:503})
  assert.equal(s.saved.length,0);assert.equal(s.settings.size,1)
})

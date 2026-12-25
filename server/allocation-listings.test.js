import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {refreshListings} from './preparation-allocation.js'

const old=new Date(Date.now()-3600000).toISOString()
function setup(t,{marker=old,answer,ghosts=[],item}={}){
  const before=process.env.SCALENCY_API_KEY;process.env.SCALENCY_API_KEY='fixture'
  t.after(()=>{if(before===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=before})
  const settings=new Map([['listings-refreshed-at',{id:'listings-refreshed-at',value:{at:marker}}]]),saved=[],asked=[],single=[],updates=[],selects=[]
  t.mock.method(globalThis,'fetch',async url=>{const q=new URL(url).searchParams,one=new URL(url).pathname.match(/\/items\/(\d+)$/)
    // Lecture d'une annonce par son numéro (contrôle des annonces que la liste ne renvoie plus).
    if(one){single.push(one[1]+' '+q.get('account_id'));const r=item(one[1],q.get('account_id'));return r instanceof Response?r:Response.json(r)}
    asked.push(q.get('account_id'));return Response.json(answer?answer(q):{data:[{id:'a-'+q.get('account_id')+(q.get('cursor')||''),account_id:q.get('account_id')||'vt-9',title:'Robe'}],has_more:!q.get('cursor'),next_cursor:q.get('cursor')?null:'2'})})
  const db=createClient('https://fixture.test','fixture',{global:{fetch:async(url,init)=>{
    const u=new URL(url),table=u.pathname.split('/').pop()
    if(table==='scalency_settings'){
      if(init.method==='POST'){const b=JSON.parse(init.body);settings.set(b.id,b);return new Response(null,{status:201})}
      return Response.json([...settings.values()].filter(r=>u.searchParams.get('id').slice(4,-1).split(',').map(x=>x.replaceAll('"','')).includes(r.id)))
    }
    if(table==='scalency_records'&&(init.method||'GET')==='GET'){
      const wanted=u.searchParams.get('account').slice(4,-1).split(',').map(x=>x.replaceAll('"',''))
      selects.push({accounts:wanted,filter:u.search})
      if(ghosts==='panne')return new Response(JSON.stringify({message:'panne'}),{status:500})
      return Response.json(ghosts.filter(g=>wanted.includes(g.account)))
    }
    if(table==='scalency_records'&&init.method==='PATCH'){updates.push({filter:decodeURIComponent(u.search),body:JSON.parse(init.body)});return new Response(null,{status:204})}
    if(table==='scalency_records'){saved.push(...JSON.parse(init.body));return new Response(null,{status:201})}
    return Response.json(null)
  }}})
  return {db,settings,saved,asked,single,updates,selects}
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

// 25/12/2026 : une annonce que le site croyait encore sur Vinted, mais que Scalency ne listait plus, bloquait sa robe
// sur le compte pour toujours (vrai cas : annonce du 28/11 sur un compte actif, « introuvable » chez Scalency).
const ghost=(id,account='vt-1')=>({account,remote_id:id,payload:{id,title:'Robe '+id,status:'active',sold:false}})
const unknown=()=>new Response(JSON.stringify({error:{code:'introuvable',message:'Annonce introuvable dans ton espace.'}}),{status:404})
test('annonce absente de la liste : relue par son numéro, son vrai statut est enregistré',async t=>{
  const s=setup(t,{ghosts:[ghost('555')],item:(id,account)=>({id,account_id:account,title:'Robe 555',status:'deleted',sold:false,deleted_at:'2026-12-20T10:00:00Z'})})
  await refreshListings(s.db,'vt-1')
  assert.deepEqual(s.single,['555 vt-1'])
  const row=s.saved.find(r=>r.remote_id==='555')
  assert.equal(row.account,'vt-1');assert.equal(row.payload.status,'deleted');assert.equal(row.payload.deleted_at,'2026-12-20T10:00:00Z')
  assert.deepEqual(s.updates,[],'rien n’est supposé : le statut vient de Scalency')
  assert.deepEqual(s.selects[0].accounts,['vt-1'])
  const asked=decodeURIComponent(s.selects[0].filter)
  assert.match(asked,/kind=eq\.items.*seen_at=lt\..*payload->>status=neq\.deleted.*limit=6/)
  // Seulement les annonces qu'aucune lecture n'a renvoyées depuis un jour : pas de contrôle répété à chaque lecture.
  const age=Date.now()-Date.parse(asked.match(/seen_at=lt\.([^&]+)/)[1])
  assert.ok(age>86400000-5000&&age<86400000+60000,'âge demandé : '+age)
})
test('annonce que Scalency ne connaît plus : notée supprimée, elle ne bloque plus sa robe',async t=>{
  const s=setup(t,{ghosts:[ghost('666')],item:unknown})
  await refreshListings(s.db,'vt-1')
  assert.equal(s.updates.length,1)
  const {filter,body}=s.updates[0]
  assert.match(filter,/kind=eq\.items/);assert.match(filter,/account=eq\.vt-1/);assert.match(filter,/remote_id=eq\.666/)
  const guard=Date.now()-Date.parse(filter.match(/seen_at=lt\.([^&]+)/)[1])
  assert.ok(guard>86400000-5000&&guard<86400000+60000,'jamais une annonce relue entre-temps')
  assert.equal(body.payload.status,'deleted');assert.equal(body.payload.title,'Robe 666');assert.ok(Date.parse(body.payload.deleted_at));assert.ok(Date.parse(body.seen_at))
  assert.equal(s.saved.some(r=>r.remote_id==='666'),false)
})
test('limite ou panne de Scalency pendant le contrôle : rien n’est supposé, la répartition continue',async t=>{
  for(const answer of [()=>new Response('{}',{status:429,headers:{'Retry-After':'30'}}),()=>new Response('{}',{status:404}),()=>new Response(JSON.stringify({error:{code:'acces_refuse'}}),{status:403})]){
    const s=setup(t,{ghosts:[ghost('701'),ghost('702')],item:answer})
    await refreshListings(s.db,'vt-1')
    assert.deepEqual(s.single,['701 vt-1'],'le contrôle s’arrête au premier refus')
    assert.deepEqual(s.updates,[]);assert.ok(s.settings.get('listings-refreshed-at:vt-1'),'la lecture du compte reste notée')
    t.mock.restoreAll()
  }
})
test('réponse pour une autre annonce ou un autre compte : ignorée ; numéro illisible : jamais demandé',async t=>{
  const s=setup(t,{ghosts:[ghost('801'),ghost('802'),ghost('pas-un-numero')],item:(id,account)=>id==='801'?{id:'999',account_id:account,status:'deleted'}:{id,account_id:'vt-7',status:'deleted'}})
  await refreshListings(s.db,'vt-1')
  assert.deepEqual(s.single,['801 vt-1','802 vt-1']);assert.equal(s.asked.length,2,'deux pages de liste, aucune autre demande')
  assert.equal(s.saved.some(r=>['801','802','999'].includes(r.remote_id)),false);assert.deepEqual(s.updates,[])
})
test('lecture de tous les comptes : seuls les comptes présents dans la réponse sont contrôlés',async t=>{
  const s=setup(t,{ghosts:[ghost('901','vt-9'),ghost('902','ancien-compte')],item:unknown})
  await refreshListings(s.db)
  assert.deepEqual(s.selects[0].accounts,['vt-9'])
  assert.deepEqual(s.single,['901 vt-9']);assert.equal(s.updates.length,1)
})
test('base en panne pendant le contrôle : la lecture des annonces reste réussie',async t=>{
  const s=setup(t,{ghosts:'panne'})
  await refreshListings(s.db,'vt-1')
  assert.equal(s.selects.length,1);assert.ok(s.settings.get('listings-refreshed-at:vt-1'));assert.deepEqual(s.single,[])
})
test('contrôle borné dans le temps : Scalency lent, les annonces suivantes attendent la prochaine lecture',async t=>{
  let clock=Date.now()
  t.mock.method(Date,'now',()=>clock)
  const s=setup(t,{ghosts:[ghost('11'),ghost('12'),ghost('13')],item:()=>{clock+=7000;return unknown()}})
  await refreshListings(s.db,'vt-1')
  assert.deepEqual(s.single,['11 vt-1','12 vt-1'],'12 secondes au plus pour le contrôle')
  assert.equal(s.updates.length,2)
})

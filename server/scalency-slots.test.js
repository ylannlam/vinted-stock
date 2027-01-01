import test from 'node:test'
import assert from 'node:assert/strict'
import {clearHour,takenTimes} from './scalency-slots.js'

const t=value=>Date.parse(value),iso=value=>new Date(value).toISOString()
// Base en mémoire : juste les filtres de takenTimes.
function memory(tables){
  const at=(row,key)=>key.split(/->>?/).reduce((v,k)=>v?.[k],row)
  return {from(name){
    let rows=tables[name],alias=[],part=[0]
    const q={select(c){alias=[...c.matchAll(/(\w+):([\w>-]+)/g)];return q},order:()=>q,range(a,b){part=[a,b+1];return q},
      eq(k,v){rows=rows.filter(r=>at(r,k)===v);return q},in(k,v){rows=rows.filter(r=>v.includes(at(r,k)));return q},gte(k,v){rows=rows.filter(r=>String(at(r,k)??'')>=v);return q},
      not(k,how,v){const list=how==='in'?v.slice(1,-1).split(','):[null];rows=rows.filter(r=>!list.includes(at(r,k)??null));return q},
      then:(ok,ko)=>Promise.resolve({error:null,data:rows.slice(...part).map(r=>({...r,...Object.fromEntries(alias.map(([,as,path])=>[as,at(r,path)??null]))}))}).then(ok,ko)}
    return q
  }}
}
test('heures prises : tout ce qui part ou va partir sur le compte, et rien de ce qui est refusé, arrêté ou ancien',async()=>{
  const now=t('2027-01-01T12:00:00Z'),h=value=>'2027-01-01T'+value+':00Z',fiche=(id,state,more={})=>({id,state,fields:{account_id:'a'},payload:{},updated_at:h('11:50'),...more})
  const job=(id,status,payload,account='a')=>({kind:'jobs',account,remote_id:id,sort_at:payload.done_at||payload.not_before,payload:{type:'publish',status,...payload}})
  const db=memory({listing_drafts:[
    fiche('robe','scheduled',{scheduled_at:h('13:00')}),
    // Repoussée par Scalency de 14 h à 16 h : 16 h est prise, 14 h ne l'est plus.
    fiche('repoussee','scheduled',{scheduled_at:h('14:00'),payload:{scalency_job_id:'1'}}),
    fiche('envoi','preparing'),fiche('a-verifier','attention',{scheduled_at:h('17:00')}),
    // Refusée ou annulée chez Scalency : elle ne partira pas, son heure est libre.
    fiche('refusee','attention',{scheduled_at:h('18:00'),payload:{scalency_job_id:'2'}}),
    fiche('partie','published',{published_at:h('11:30')}),fiche('ancienne','published',{published_at:h('11:00')}),
    fiche('repartie','draft',{fields:{drop:{plan:{account:'a',at:h('19:00')}}}}),fiche('arretee','draft',{fields:{drop:{plan:{account:'a',at:h('20:00'),stopped:'Compte banni.'}}}}),
    fiche('ailleurs','scheduled',{fields:{account_id:'b'},scheduled_at:h('15:00')})],
  scalency_records:[job('1','queued',{not_before:h('16:00')}),job('2','failed',{not_before:h('18:00')}),job('3','queued',{not_before:h('21:00')}),job('4','done',{done_at:h('11:40')})]})
  const hours=async options=>(await takenTimes(db,{now,...options})).get('a').map(x=>new Date(x).toISOString().slice(11,16))
  const all=['11:30','11:40','11:50','13:00','16:00','17:00','19:00','21:00']
  assert.deepEqual(await hours(),all);assert.deepEqual([...(await takenTimes(db,{now})).keys()].sort(),['a','b'])
  assert.deepEqual([...(await takenTimes(db,{now,account:'b'})).keys()],['b'])
  // L'annonce qui cherche son heure ne se gêne pas elle-même.
  assert.deepEqual(await hours({account:'a',except:'repartie'}),all.filter(x=>x!=='19:00'))
})
test('heure libre : 45 minutes avec chaque départ du compte ; une heure déjà libre ne bouge pas',()=>{
  const at=t('2027-01-01T15:00:00Z')
  assert.equal(clearHour(at,[]),at);assert.equal(clearHour(at,[t('2027-01-01T14:15:00Z'),t('2027-01-01T15:45:00Z')]),at)
  // L'heure saute tous les départs trop proches, même donnés dans le désordre.
  assert.equal(iso(clearHour(at,[t('2027-01-01T15:50:00Z'),t('2027-01-01T14:30:00Z')])),'2027-01-01T16:35:00.000Z')
})
test('heure libre repoussée après minuit (heure de Paris) : le matin à 9 h, jamais en pleine nuit',()=>{
  // 23 h 20 à Paris, un départ à 23 h 30 : 0 h 15 devient 9 h ; 9 h est pris aussi, donc 9 h 45.
  const late=t('2027-01-01T22:20:00Z'),near=t('2027-01-01T22:30:00Z')
  assert.equal(iso(clearHour(late,[near])),'2027-01-02T08:00:00.000Z')
  assert.equal(iso(clearHour(late,[near,t('2027-01-02T08:00:00Z')])),'2027-01-02T08:45:00.000Z')
  // L'été, Paris a 2 heures d'avance.
  assert.equal(iso(clearHour(t('2027-07-01T21:30:00Z'),[t('2027-07-01T21:30:00Z')])),'2027-07-02T07:00:00.000Z')
  // Une annonce déjà prévue dans la nuit, sans rien à côté, garde son heure.
  assert.equal(iso(clearHour(t('2027-01-01T23:30:00Z'),[])),'2027-01-01T23:30:00.000Z')
})

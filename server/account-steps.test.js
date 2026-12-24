import test from 'node:test'
import assert from 'node:assert/strict'
import {followSteps,otherPosts,postDate} from './account-steps.js'
import {matchFiches,readStarts,saveStart} from './account-start.js'
import {stepFromPosts,accountDeadline} from '../src/lib/accountTracking.js'
import {isAccountDue} from '../src/lib/accountOverview.js'
import {startProgress} from '../src/lib/realArticles.js'

function memory(tables){
  const at=(row,key)=>key.split(/->>?/).reduce((v,k)=>v?.[k],row)
  return {tables,from(name){
    const all=tables[name]??=[];let rows=all,patch=null,single=false
    const q={select:()=>q,order:()=>q,
      eq(k,v){rows=rows.filter(r=>String(at(r,k))===String(v));return q},in(k,v){rows=rows.filter(r=>v.includes(at(r,k)));return q},
      is(k,v){rows=rows.filter(r=>(at(r,k)??null)===v);return q},maybeSingle(){single=true;return q},update(p){patch=p;return q},
      upsert(r){const old=all.find(x=>x.id===r.id);if(old)Object.assign(old,r);else all.push(r);rows=[];return q},
      then(ok,ko){if(patch)rows.forEach(r=>Object.assign(r,patch));const data=structuredClone(rows);return Promise.resolve({error:null,data:single?data[0]??null:data}).then(ok,ko)}}
    return q
  }}
}
const fiche=(id,pseudo,stage,more={})=>({id,pseudo,statut:'en_preparation',creation_stage:stage,creation_next_at:'2026-12-22T00:25:00Z',is_shadowbanned:false,deleted_at:null,is_ready:false,...more})
const draft=(state,day,more={})=>({id:'d'+day,state,fields:{account_id:'vt-1',title:'Robe '+day},vinted_id:state==='published'?'v'+day:null,published_at:state==='published'?'2026-12-'+day+'T18:00:00Z':null,...more})
const health=async()=>({accounts:[{id:'vt-1',login:'helodilmap',linked:true},{id:'vt-2',login:'ancien',linked:true}]})
const save=db=>async(_,kind,rows,stamp)=>{for(const r of rows)(db.tables.scalency_records??=[]).push({kind,account:String(r.account_id),remote_id:String(r.id),payload:r,seen_at:stamp})}
const run=(db,data=[])=>followSteps(db,{health,save:save(db),request:async()=>({data})})

test('aucune annonce en ligne : rien n’est coché, même si une annonce est programmée',async()=>{
  const db=memory({vinted_accounts:[fiche('f1','Helodilmap','post1')],listing_drafts:[draft('scheduled',23,{scheduled_at:'2026-12-23T17:00:00Z'})]})
  const r=await run(db)
  assert.deepEqual(r,{accounts:[{fiche:'f1',account:'vt-1',online:0,target:2,planned_at:'2026-12-23T17:00:00Z'}],updated:[]})
  assert.equal(db.tables.vinted_accounts[0].creation_stage,'post1')
})
test('1re puis 2e annonce en ligne : chaque étape se coche, avec le rappel 24 h après',async()=>{
  const db=memory({vinted_accounts:[fiche('f1','Helodilmap','post1')],listing_drafts:[draft('published',22)]})
  assert.deepEqual((await run(db)).updated,['f1'])
  assert.equal(db.tables.vinted_accounts[0].creation_stage,'post2');assert.equal(db.tables.vinted_accounts[0].creation_next_at,'2026-12-23T18:00:00.000Z')
  assert.deepEqual((await run(db)).updated,[])
  db.tables.listing_drafts.push(draft('published',23));await run(db)
  assert.equal(db.tables.vinted_accounts[0].creation_stage,'wait');assert.equal(db.tables.vinted_accounts[0].creation_next_at,'2026-12-23T23:00:00.000Z','le 3e jour commence')
  // Le compte n'est jamais déclaré prêt tout seul.
  await run(db);assert.equal(db.tables.vinted_accounts[0].is_ready,false)
})
test('une annonce postée à la main dans Scalency compte, sans être comptée deux fois',async()=>{
  const db=memory({vinted_accounts:[fiche('f1','Helodilmap','post1')],listing_drafts:[draft('published',22)]})
  await run(db,[{id:'v22',account_id:'vt-1',title:'Robe 22',age_days:.1,status:'active'}])
  assert.equal(db.tables.vinted_accounts[0].creation_stage,'post2')
  await run(db,[{id:'v99',account_id:'vt-1',title:'Pull',age_days:.05,status:'active'},{id:'x',account_id:'vt-2',title:'Autre',age_days:1}])
  assert.equal(db.tables.vinted_accounts[0].creation_stage,'wait')
})
test('jamais touchés : compte sur téléphone, banni, shadowban, déjà prêt, pseudo en double ; un choix manuel n’est pas repris',async()=>{
  for(const f of [fiche('f1','telephone','post1'),fiche('f1','Helodilmap','post1',{statut:'banni_def'}),fiche('f1','Helodilmap','post1',{is_shadowbanned:true}),fiche('f1','Helodilmap','ready'),fiche('f1','Helodilmap','wait')]){
    const db=memory({vinted_accounts:[f],listing_drafts:[draft('published',22)]}),before=structuredClone(f)
    assert.deepEqual((await run(db)).updated,[]);assert.deepEqual(db.tables.vinted_accounts[0],before)
  }
  assert.equal(matchFiches([fiche('a','Lea','post1'),fiche('b','lea','post1')],[{id:'z',login:'LEA'}]).size,0)
})
test('Scalency ne répond pas : les annonces publiées par le site sont quand même cochées, et le retard est signalé',async()=>{
  const db=memory({vinted_accounts:[fiche('f1','Helodilmap','post1')],listing_drafts:[draft('published',22)]})
  const r=await followSteps(db,{health,save:save(db),request:async()=>{throw Error('coupé')}})
  assert.equal(r.late,true);assert.deepEqual(r.updated,['f1'])
})
test('à la fin d’une publication, la fiche avance sans interroger Scalency',async()=>{
  const db=memory({vinted_accounts:[fiche('f1','Helodilmap','post1')],listing_drafts:[draft('published',22)],scalency_records:[{kind:'accounts',remote_id:'vt-1',payload:{login:'helodilmap'}}]})
  const never=async()=>{throw Error('appel interdit')}
  assert.deepEqual((await followSteps(db,{account:'vt-1',request:never,health:never})).updated,['f1'])
})
test('date d’une annonce : celle de Vinted, sinon son âge à la lecture ; une annonce qui vient de partir n’est pas comptée deux fois',()=>{
  assert.equal(postDate({age_days:1},'2026-12-22T12:00:00Z'),'2026-12-21T12:00:00.000Z');assert.equal(postDate({age_days:null},'2026-12-22T12:00:00Z'),null)
  const rec=t=>({account:'a',remote_id:'9',seen_at:'2026-12-22T12:00:00Z',payload:{title:t,age_days:0}})
  assert.equal(otherPosts([rec('Robe 23')],[draft('scheduled',23)]).length,0);assert.equal(otherPosts([rec('Robe 23')],[draft('draft',23)]).length,1)
  assert.equal(stepFromPosts({creation_stage:'post2'},['2026-12-22T12:00:00Z']),null)
})
test('annonce programmée : plus « à poster maintenant », plus dans les échéances',()=>{
  const now=Date.parse('2026-12-22T12:00:00Z'),a=fiche('f1','x','post1')
  assert.equal(isAccountDue(a,now),true)
  assert.equal(accountDeadline({...a,planned_at:'2026-12-23T17:00:00Z'},now),'Annonce programmée');assert.equal(isAccountDue({...a,planned_at:'2026-12-23T17:00:00Z'},now),false)
})
test('une fiche en isolement coupe son compte du catalogue toute seule, sauf s’il a été passé en normal',()=>{
  const known={id:'account-start:known',value:{accounts:['vt-1','vt-2']}},accounts=[{id:'vt-1',login:'helodilmap',linked:true},{id:'vt-2',login:'ancien',linked:true}]
  const fiches=[fiche('f1','Helodilmap','post1'),fiche('f2','ancien','ready')]
  assert.deepEqual(readStarts([known],accounts,fiches).created,['vt-1'])
  assert.deepEqual(readStarts([known,{id:'account-start:vt-1',value:{mode:'normal'}}],accounts,fiches).created,[])
})
test('« Normal » termine aussi l’isolement de la fiche, et seulement la sienne',async()=>{
  const db=memory({scalency_settings:[],scalency_records:[{kind:'accounts',remote_id:'vt-1',payload:{login:'helodilmap'}}],vinted_accounts:[fiche('f1','Helodilmap','wait'),fiche('f2','autre','wait')]})
  await saveStart(db,{account:'vt-1',mode:'normal'})
  const [a,b]=db.tables.vinted_accounts
  assert.deepEqual([a.creation_stage,a.is_ready,a.statut,a.creation_next_at],['ready',true,'actif',null]);assert.equal(b.creation_stage,'wait')
})
test('fin d’isolement : même jour que la page Articles réels, et l’objectif de 3 annonces est respecté',async()=>{
  const first='2026-12-20T17:30:00.000Z',second='2026-12-21T17:30:00.000Z'
  assert.deepEqual(stepFromPosts({creation_stage:'post2'},[first,second]),{creation_stage:'wait',creation_next_at:'2026-12-21T23:00:00.000Z',is_ready:false})
  const progress=now=>startProgress([first,second].map(published_at=>({state:'published',published_at})),2,Date.parse(now)).ready
  assert.deepEqual([progress('2026-12-21T22:59:00Z'),progress('2026-12-21T23:01:00Z')],[false,true])
  assert.equal(stepFromPosts({creation_stage:'post1'},[first],3).creation_next_at,'2026-12-20T23:30:00.000Z')
  const two=stepFromPosts({creation_stage:'post2',creation_next_at:first},[first,'2026-12-20T22:30:00.000Z'],3);assert.deepEqual(two,{creation_next_at:'2026-12-21T22:30:00.000Z'})
  assert.equal(stepFromPosts({creation_stage:'post2',...two},[first,'2026-12-20T22:30:00.000Z'],3),null)
  assert.equal(stepFromPosts({creation_stage:'wait'},[first],3),null,'jamais en arrière')
  const db=memory({vinted_accounts:[fiche('f1','Helodilmap','post2')],listing_drafts:[draft('published',21),draft('published',22)],scalency_records:[{kind:'accounts',remote_id:'vt-1',payload:{login:'helodilmap'}}],
    scalency_settings:[{id:'account-start:vt-1',value:{mode:'starter',target:3}}]})
  const r=await followSteps(db,{account:'vt-1'});assert.equal(db.tables.vinted_accounts[0].creation_stage,'post2');assert.deepEqual([r.accounts[0].online,r.accounts[0].target],[2,3])
})
test('un pseudo saisi avec « @ » retrouve son compte Scalency',()=>{
  assert.deepEqual([...matchFiches([{id:'f1',pseudo:'@Lili_19'}],[{id:'7',login:'lili_19'}]).keys()],['7'])
})

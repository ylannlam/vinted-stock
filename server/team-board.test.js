import test from 'node:test'
import assert from 'node:assert/strict'
import {parseHTML} from 'linkedom'
import {build} from 'esbuild'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {vintedItemId,vintedItemUrl,readTeamBoard,markPublished,readBoardRows,forgetBoardSizes} from './team-board.js'
import {handleListingStudio} from './listing-studio.js'
import {boardSection,groupBoard,sinceLabel,stateLabel} from '../src/lib/teamBoard.js'

const me='11111111-1111-4111-8111-111111111111',ylann='22222222-2222-4222-8222-222222222222'
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',C='cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const draftId='dddddddd-dddd-4ddd-8ddd-dddddddddddd'

// Minimal Supabase stand-in: filters eq / neq / is / in, range, limit, update with version, rpc.
function database(tables,rpc={}) {
  const calls=[]
  return {tables,calls,rpc:async(name,args)=>{calls.push(['rpc',name,args]);return {data:rpc[name]?.(args)??null,error:null}},from(table){
    let filters=[],patch=null,single=false,limit=Infinity,offset=0
    const rows=()=>(tables[table]||[]).filter(r=>filters.every(f=>f(r)))
    const run=()=>{let data=rows();if(patch){data.forEach(r=>Object.assign(r,patch));calls.push(['update',table,patch])}data=structuredClone(data.slice(offset,offset+limit));return {count:rows().length,data:single?data[0]||null:data,error:null}}
    const q={select(){return q},order(){return q},range(start,end){offset=start;limit=end-start+1;return q},eq(k,v){filters.push(r=>r[k]===v);return q},neq(k,v){filters.push(r=>r[k]!==v);return q},is(k,v){filters.push(r=>(r[k]??null)===v);return q},in(k,v){filters.push(r=>v.includes(r[k]));return q},limit(n){limit=n;return q},update(p){patch=p;return q},maybeSingle(){single=true;return Promise.resolve(run())},single(){return q.maybeSingle()},then(resolve){return Promise.resolve(run()).then(resolve)}}
    return q
  }}
}
const tables=()=>({
  publication_accounts:[{id:A,login:'body.paris',source_present:true},{id:B,login:'mode.lyon',source_present:true},{id:C,login:'old.account',source_present:true}],
  publication_profile_links:[{owner_id:ylann,profile_id:'p-a-ylann',account_id:A},{owner_id:me,profile_id:'p-a-me',account_id:A},{owner_id:ylann,profile_id:'p-b',account_id:B}],
  adspower_preferences:[{owner_id:me,profiles:[{id:'p-a-me',number:'12',name:'Body Paris'}]},{owner_id:ylann,profiles:[{id:'p-a-ylann',number:'99'},{id:'p-b',number:'7',name:'Lyon'}]}],
  creative_accounts:[{id:A,enabled:true,background_id:'bg',prompt_front:'Face',prompt_back:''},{id:B,enabled:false,background_id:null,prompt_front:'',prompt_back:''}],
  creative_resources:[{id:'bg',kind:'background',archived_at:null,content:'Fond avant',content_back:'Fond arrière'}],
  vinted_accounts:[{pseudo:'autre',ads_power_num:'12',statut:'actif',creation_stage:'ready',is_ready:true,deleted_at:null},{pseudo:'OLD.ACCOUNT',ads_power_num:null,statut:'banni_temp',deleted_at:null}],
  profiles:[{id:me,pseudo:'Alicia'},{id:ylann,pseudo:'Ylann'}],
  listing_drafts:[{id:draftId,owner_id:me,state:'draft',dotb_item_id:null,version:3,fields:{account_id:A,title:'Body noir'},updated_at:'2026-11-04T10:00:00Z'},
    {id:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',owner_id:ylann,state:'draft',dotb_item_id:null,version:1,fields:{account_id:A,title:'Pas à moi'},updated_at:'2026-11-04T09:00:00Z'}]
})
const counts=()=>({stats:[{account_id:A,today:2,week:5,last_at:'2026-11-04T09:30:00Z'}],drafts:[{account_id:A,drafts:2}],recent:[{account_id:A,items:[{id:'r1',title:'Robe',vinted_id:'123456',published_at:'2026-11-04T09:30:00Z',owner_id:ylann}]}]})

test('a Vinted link or number gives the item number; anything else is refused',()=>{
  for(const [input,id] of [['https://www.vinted.fr/items/7432189-robe-noire','7432189'],['https://www.vinted.fr/items/7432189','7432189'],['https://vinted.be/items/55?referrer=x','55'],['  7432189 ','7432189'],['https://vinted.fr/items/00042-robe','42']])assert.equal(vintedItemId(input),id,input)
  for(const input of ['','http://www.vinted.fr/items/1','https://www.vinted.fr.evil.com/items/1','https://www.vinted.fr/member/12','https://user:pw@www.vinted.fr/items/1','https://www.vinted.fr/items/abc','javascript:alert(1)','https://vinted.fr.com/items/1','https://vinted.co.evil/items/1','https://vinted.fr/items/1/edit','0',42,{},['42']])assert.equal(vintedItemId(input),null,input)
  assert.equal(vintedItemUrl('123'),'https://www.vinted.fr/items/123');assert.equal(vintedItemUrl('x'),null)
})
test('the board joins each account to its AdsPower profile, status, style, counters and drafts, without calling Dotb',async()=>{
  const db=database(tables(),{team_board_counts:counts})
  const board=await readTeamBoard(db,{id:me},{now:new Date('2026-11-04T15:00:00Z')})
  assert.equal(board.day,'2026-11-04');assert.equal(board.me,'Alicia')
  assert.deepEqual(db.calls.filter(c=>c[0]==='rpc'),[['rpc','team_board_counts',{p_day:'2026-11-04'}]])
  const [a,b,c]=['body.paris','mode.lyon','old.account'].map(l=>board.accounts.find(r=>r.login===l))
  assert.deepEqual(a.profile,{id:'p-a-me',number:'12',name:'Body Paris'},'the signed-in member’s own profile comes first')
  assert.equal(a.vinted.creation_stage,'ready','status matched by AdsPower number');assert.equal('ads_power_num' in a.vinted,false)
  assert.deepEqual(a.style,{ready:false,background:true,front:true,back:false})
  assert.equal(a.can_create,true);assert.equal(b.can_create,false);assert.equal(c.can_create,false);assert.equal(a.today,2);assert.equal(a.week,5);assert.equal(a.drafts,2)
  assert.deepEqual(a.mine.map(d=>d.id),[draftId],'only my own drafts can be marked as published')
  assert.deepEqual(a.recent,[{id:'r1',title:'Robe',url:'https://www.vinted.fr/items/123456',published_at:'2026-11-04T09:30:00Z',author:'Ylann',mine:false}])
  assert.equal(b.profile.number,'7','another member’s profile when I have none');assert.equal(b.style.ready,false);assert.equal(b.vinted,null);assert.equal(b.today,0);assert.equal(b.last_at,null)
  assert.equal(c.vinted.statut,'banni_temp','status matched by pseudo, ignoring case');assert.equal(c.profile,null);assert.equal(c.style,null)
})
test('marking a draft as published needs a Vinted link, the current version, and a link not used elsewhere',async()=>{
  const t=tables();t.listing_drafts.push({id:'ffffffff-ffff-4fff-8fff-ffffffffffff',owner_id:ylann,state:'published',vinted_id:'999',dotb_item_id:null,version:2,fields:{},photos:[]})
  t.listing_drafts.forEach(d=>d.photos||=[])
  const db=database(t),call=body=>handleListingStudio({method:'POST',body,query:{}},{db,user:{id:me}},{read:async()=>{throw Error('Dotb must not be called')},allowDotb:false})
  await assert.rejects(call({action:'mark_published',id:draftId,version:3,url:'https://example.com/items/1'}),/lien de l’annonce Vinted/)
  await assert.rejects(call({action:'mark_published',id:draftId,version:2,url:'https://www.vinted.fr/items/42'}),/changé/,'stale version')
  await assert.rejects(call({action:'mark_published',id:draftId,version:3,url:'https://www.vinted.fr/items/999'}),/déjà enregistré/)
  const {draft}=await call({action:'mark_published',id:draftId,version:3,url:'https://www.vinted.fr/items/42-body'})
  assert.equal(draft.state,'published');assert.equal(draft.url,'https://www.vinted.fr/items/42');assert.equal(draft.message,'Publiée à la main sur Vinted.')
  const again=await call({action:'mark_published',id:draftId,version:3,url:'https://www.vinted.fr/items/00042-body'});assert.equal(again.draft.version,4,'retry after a lost reply never writes again')
  const saved=db.tables.listing_drafts.find(d=>d.id===draftId);assert.equal(saved.vinted_id,'42');assert.ok(saved.published_at);assert.equal(saved.version,4)
  await assert.rejects(call({action:'mark_published',id:draftId,version:4,url:'https://www.vinted.fr/items/43'}),/déjà été transmise/)
  await assert.rejects(handleListingStudio({method:'POST',body:{action:'mark_published',id:draftId,version:4,url:'https://www.vinted.fr/items/1'},query:{}},{db,user:{id:ylann}},{allowDotb:false}),/introuvable/,'someone else’s draft')
})
test('a listing already sent to Dotb is never marked by hand',async()=>{
  await assert.rejects(markPublished(database({listing_drafts:[]}),{id:draftId,state:'draft',dotb_item_id:'x'},'https://www.vinted.fr/items/1',async()=>{}),/déjà été transmise/)
})
test('accounts are grouped: due creation posts first, then the least recently fed, paused, and blocked last',()=>{
  const now=Date.parse('2026-11-04T15:00:00Z')
  const row=(login,patch={})=>({login,today:0,last_at:null,profile:null,vinted:null,...patch})
  const rows=[row('ready-recent',{vinted:{creation_stage:'ready'},last_at:'2026-11-04T08:00:00Z',today:1}),row('ready-old',{vinted:{creation_stage:'ready'},last_at:'2026-10-30T08:00:00Z'}),row('never'),
    row('day1-due',{vinted:{creation_stage:'post1',creation_next_at:'2026-11-04T08:00:00Z'}}),row('day2-later',{vinted:{creation_stage:'post2',creation_next_at:'2026-11-05T08:00:00Z'}}),
    row('wait',{vinted:{creation_stage:'wait',creation_next_at:'2026-11-03T08:00:00Z'}}),row('banned',{vinted:{statut:'banni_def'}}),row('shadow',{vinted:{is_shadowbanned:true,creation_stage:'ready'}})]
  const groups=Object.fromEntries(groupBoard(rows,{now}).map(s=>[s.key,s.rows.map(r=>r.login)]))
  assert.deepEqual(groups,{now:['day1-due'],feed:['never','ready-old','ready-recent'],rest:['wait','day2-later'],blocked:['banned','shadow']})
  assert.deepEqual(groupBoard(rows,{now,search:'READY-o'}).flatMap(s=>s.rows.map(r=>r.login)),['ready-old'])
  assert.equal(boardSection(row('x',{vinted:{creation_stage:'post1'}}),now),'now','no date = due')
  assert.equal(stateLabel(row('x')),'À relier dans « Comptes »');assert.equal(stateLabel(rows[0]),'Prêt à publier');assert.equal(stateLabel(rows[6]),'Bannissement définitif');assert.equal(stateLabel(rows[3]),'Jour 1 · première annonce')
  assert.equal(sinceLabel(null,now),'Jamais');assert.equal(sinceLabel('2026-11-04T01:00:00Z',now),'Aujourd’hui');assert.equal(sinceLabel('2026-11-03T12:00:00Z',now),'Hier');assert.equal(sinceLabel('2026-10-30T12:00:00Z',now),'Il y a 5 jours')
})

test('profiles linked by their name are usable only for their selected owner; removed links cannot select another account',async()=>{
 const t=tables();t.publication_profile_links=[];t.adspower_preferences[0].profiles=[{id:'auto',number:'12',name:'BODY.PARIS'}]
 const board=await readTeamBoard(database(t),{id:me})
 assert.equal(board.accounts[0].profile.id,'auto');assert.equal(board.accounts[0].can_create,true)
 t.publication_profile_links=[{owner_id:me,profile_id:'auto',account_id:B}]
 const linked=await readTeamBoard(database(t),{id:me})
 assert.equal(linked.accounts.find(r=>r.account_id===A).can_create,false)
 assert.equal(linked.accounts.find(r=>r.account_id===B).profile.id,'auto')
})
test('all pages are read even if the API imposes a smaller row limit',async()=>{
 const rows=Array.from({length:1201},(_,id)=>({id})),offsets=[]
 const actual=await readBoardRows(()=>({range:async(start)=>{offsets.push(start);return {data:rows.slice(start,start+200),count:rows.length,error:null}}}))
 assert.deepEqual(actual,rows);assert.deepEqual(offsets,[0,200,400,600,800,1000,1200])
})
test('25/12/2026 : après la première page, les suivantes partent ensemble au lieu de s’attendre',async()=>{
 const rows=Array.from({length:3200},(_,id)=>({id}));let flying=0,most=0,calls=0
 const actual=await readBoardRows(()=>({range:async(start,end)=>{calls++;flying++;most=Math.max(most,flying);await new Promise(r=>setTimeout(r,5));flying--;return {data:rows.slice(start,end+1),count:rows.length,error:null}}}))
 assert.deepEqual(actual,rows);assert.equal(calls,7);assert.equal(most,6,'six pages à la fois, pas plus')
})
test('une page revenue plus courte que prévu : la suite est relue à partir de là, rien en double, rien de perdu',async()=>{
 const rows=Array.from({length:1500},(_,id)=>({id}));let n=0;const offsets=[]
 const actual=await readBoardRows(()=>({range:async(start,end)=>{n++;offsets.push(start);return {data:rows.slice(start,n===2?start+300:end+1),count:rows.length,error:null}}}))
 assert.deepEqual(actual,rows);assert.deepEqual(offsets,[0,500,1000,800,1300])
})
test('la liste grandit pendant la lecture : les lignes arrivées entre-temps sont lues aussi',async()=>{
 const rows=Array.from({length:1700},(_,id)=>({id}));let n=0
 const actual=await readBoardRows(()=>({range:async(start,end)=>{const size=n++?1700:1000;return {data:rows.slice(start,Math.min(end+1,size)),count:size,error:null}}}))
 assert.deepEqual(actual,rows)
})
test('total inconnu : lecture à la suite jusqu’à la page vide',async()=>{
 const rows=Array.from({length:1100},(_,id)=>({id})),offsets=[]
 const actual=await readBoardRows(()=>({range:async(start,end)=>{offsets.push(start);return {data:rows.slice(start,end+1),error:null}}}))
 assert.deepEqual(actual,rows);assert.deepEqual(offsets,[0,500,1000,1100])
})
test('archived accounts and a completed daily creation post are not suggested again',()=>{
 const archived={vinted:{deleted_at:'2026-11-01',creation_stage:'ready'}}
 assert.equal(boardSection(archived),'blocked');assert.equal(stateLabel(archived),'Archivé · ne plus utiliser')
 const done={vinted:{creation_stage:'post1'},today:1}
 assert.equal(boardSection(done),'rest');assert.equal(stateLabel(done),'Annonce du jour notée')
})
test('publication rejects missing accounts, links on another account, and a simultaneous duplicate',async()=>{
 const t=tables(),db=database(t),row=t.listing_drafts[0]
 await assert.rejects(markPublished(db,{...row,fields:{}},'42',async()=>{}),/Choisis le compte/)
 t.publication_items=[{item_id:'42',account_id:B}]
 await assert.rejects(markPublished(db,row,'42',async()=>{}),/autre compte/)
 t.publication_items=[]
 await assert.rejects(markPublished(db,row,'42',async()=>{throw {code:'23505'}}),/déjà enregistré/)
})

test('style readiness follows inherited prompts and rejects archived backgrounds or missing backs',async()=>{
 const t=tables();t.creative_accounts[0].prompt_front=null;t.creative_accounts[0].prompt_back=null
 let board=await readTeamBoard(database(t),{id:me});assert.equal(board.accounts[0].style.ready,true)
 t.creative_resources[0].archived_at='2026-11-04';board=await readTeamBoard(database(t),{id:me});assert.equal(board.accounts[0].style.ready,false)
 t.creative_resources[0].archived_at=null;t.creative_accounts[0].prompt_back='';board=await readTeamBoard(database(t),{id:me});assert.equal(board.accounts[0].style.ready,false)
})
// Fausse liste qui a un nom (comme une vraie demande à la base) : sa taille est retenue d'une lecture à l'autre.
const namedList=(name,rows,log,page=(start,end)=>rows().slice(start,end+1))=>()=>({url:{href:name},range:async(start,end)=>{
  log.calls++;log.offsets.push(start);log.flying++;log.most=Math.max(log.most,log.flying)
  await new Promise(r=>setTimeout(r,5));log.flying--
  // Comme la vraie base : une page demandée au-delà de la fin revient en erreur.
  return start>rows().length?{data:null,count:null,error:{code:'PGRST103'}}:{data:page(start,end),count:rows().length,error:null}
}})
const fresh=log=>Object.assign(log,{calls:0,offsets:[],flying:0,most:0})
const list=n=>Array.from({length:n},(_,id)=>({id}))
test('25/12/2026 : à la deuxième lecture d’une liste, toutes ses pages partent d’un seul coup, sans demande en plus',async()=>{
  forgetBoardSizes()
  let rows=list(1242);const log=fresh({}),query=namedList('annonces',()=>rows,log)
  assert.deepEqual(await readBoardRows(query),rows);assert.equal(log.most,2,'première fois : la page 1 seule, puis les deux autres')
  fresh(log);assert.deepEqual(await readBoardRows(query),rows)
  assert.equal(log.calls,3,'aucune demande en plus');assert.equal(log.most,3,'les trois pages ensemble')
  // La liste a grandi d'une page : la quatrième est lue à la suite.
  rows=list(1700);fresh(log);assert.deepEqual(await readBoardRows(query),rows);assert.deepEqual(log.offsets.sort((a,b)=>a-b),[0,500,1000,1500])
  // La liste a fondu : les pages demandées en trop reviennent en erreur, sans rien casser.
  rows=list(700);fresh(log);assert.deepEqual(await readBoardRows(query),rows);assert.equal(log.calls,4)
  rows=list(200);fresh(log);assert.deepEqual(await readBoardRows(query),rows)
  fresh(log);assert.deepEqual(await readBoardRows(query),rows);assert.equal(log.calls,1,'le pari suit la nouvelle taille')
  // Une autre liste ne profite pas de la taille de celle-ci.
  const other=fresh({}),big=list(1242);await readBoardRows(namedList('travaux',()=>big,other));assert.equal(other.most,2)
})
test('la taille des pages a changé depuis la dernière lecture : tout est relu à la suite, rien en double, rien de perdu',async()=>{
  forgetBoardSizes()
  const rows=list(1242),log=fresh({});let cap=500
  const query=namedList('annonces',()=>rows,log,(start,end)=>rows.slice(start,Math.min(end+1,start+cap)))
  await readBoardRows(query)
  cap=200;fresh(log);assert.deepEqual(await readBoardRows(query),rows)
  // Et la fois d'après, le pari tient compte de la nouvelle taille de page.
  fresh(log);assert.deepEqual(await readBoardRows(query),rows);assert.equal(log.most,6);assert.equal(log.calls,7)
})

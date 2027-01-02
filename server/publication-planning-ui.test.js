import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire,Module} from 'node:module'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {parseHTML} from 'linkedom'
import {addDays,dayTitle} from '../src/lib/publicationPlan.js'
import {parisDay} from '../src/lib/publications.js'
import {publicationDay} from '../src/lib/publicationDay.js'

test('titre du jour en toutes lettres',()=>assert.equal(dayTitle('2026-12-21'),'Lundi 21 décembre'))

const at=Date.parse('2027-01-01T15:00:00Z'),row=(account,id,job_status,due='2027-01-01T18:00:00Z')=>({account,id,job_status,due,event_time:due,job_id:id,item_id:job_status==='done'?'9':null,title:'Annonce '+id})
const account=(id,login,posted,reserved,more={})=>({account:id,login,posted,ready:0,capacity:{day_limit:10,reserved},...more})
test('jour par compte : postées, à venir, échecs, comptes bloqués à part',()=>{
  const day=publicationDay({now:at,accounts:[account('a','Alice',2,2),account('b','Béa',0,0),account('c','Chloé',1,0),account('d','Dora',0,3),account('e','Éva',5,1),account('z','Zoé',4,0)],
    rows:[row('a','1','done'),row('a','2','done'),row('a','3','queued','2027-01-01T20:00:00Z'),row('a','4','waiting','2027-01-01T18:30:00Z'),row('a','5','cancelled'),row('a','6','failed'),row('c','7','done'),row('e','8','queued','2027-01-01T14:00:00Z')],
    blocks:new Map([['a',{kind:'articles'}],['b',null],['c',{kind:'banned',label:'Compte banni'}],['d',{kind:'banned',label:'Compte banni'}],['e',{kind:'starter'}]])})
  // Zoé n'est plus reliée : elle n'est ni montrée ni comptée.
  assert.deepEqual([day.posted,day.coming],[8,3])
  assert.deepEqual(day.cards.map(c=>[c.login,c.posted,c.coming,c.failed]),[['Éva',5,1,0],['Alice',2,2,1],['Béa',0,0,0]])
  assert.equal(day.cards[1].next,Date.parse('2027-01-01T18:30:00Z'))
  assert.equal(day.cards[0].next,null,'un départ dont l’heure est passée n’est pas annoncé comme le prochain')
  // Dora n'a qu'une place réservée par une vieille annonce, sans ligne : un compte banni ne l'enverra pas.
  assert.deepEqual(day.blocked.map(c=>c.login),['Chloé']);assert.equal(day.asleep,1)
})
// 02/01/2027, sa réponse « Oui, masque-les » : un compte pas encore prêt n'a sa case que s'il a quelque chose ce jour-là.
test('jour par compte : un compte pas encore prêt n’a sa case que s’il a quelque chose ce jour-là',()=>{
  const input={now:at,accounts:[account('a','Alice',0,0),account('b','Béa',0,0),account('c','Chloé',1,0),account('d','Dora',0,1),account('e','Éva',0,0),account('f','Fanny',0,0,{ready:2}),account('g','Gaby',0,0),account('h','Hana',0,0)],
    rows:[row('c','1','done'),row('e','2','failed')],blocks:new Map('abcdefg'.split('').map(id=>[id,null]).concat([['h',{kind:'banned',label:'Compte banni'}]])),preparing:new Set('bcdefgh'.split(''))}
  // Alice est prête : sa case reste, même à 0. Béa et Gaby n'ont rien : une ligne en bas. Hana, bannie, reste avec les bloqués.
  const day=publicationDay(input)
  assert.deepEqual([day.cards.map(c=>c.login),day.waiting,day.asleep],[['Chloé','Dora','Alice','Éva','Fanny'],2,1])
  // Un jour passé : une annonce prête aujourd'hui ne compte pas, une place réservée non plus.
  const past=publicationDay({...input,past:true});assert.deepEqual([past.cards.map(c=>c.login),past.waiting],[['Chloé','Alice','Éva'],4])
  // Sans la liste (état des comptes pas encore lu) : tout le monde garde sa case.
  const {preparing,...bare}=input;assert.deepEqual([publicationDay(bare).cards.length,publicationDay(bare).waiting],[7,0])
})
test('jour par compte : une annonce sans heure compte quand même, et rien n’est à venir un jour passé',()=>{
  const input={now:at,accounts:[account('a','Alice',2,2)],rows:[row('a','1','done'),row('a','2','queued')],blocks:new Map([['a',null]])}
  assert.deepEqual(publicationDay(input).cards.map(c=>[c.coming,c.untimed]),[[2,2]])
  const past=publicationDay({...input,past:true});assert.deepEqual([past.coming,past.cards[0].next],[0,null])
})

async function screen(t,api){
  const cwd=fileURLToPath(new URL('..',import.meta.url))
  const bundle=await build({entryPoints:[cwd+'/src/components/PublicationPlanning.jsx'],bundle:true,platform:'node',packages:'external',write:false,jsx:'automatic',loader:{'.css':'empty'},
    plugins:[{name:'api',setup(b){b.onResolve({filter:/lib\/scalency$/},()=>({path:'api',namespace:'fixture'}))
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const query=(...a)=>globalThis.readPlanning(...a);export const act=()=>{}'}))}}]})
  const {window}=parseHTML('<html><body><div id="root"></div></body></html>')
  Object.assign(globalThis,{window,document:window.document,IS_REACT_ACT_ENVIRONMENT:true,readPlanning:api})
  const require=createRequire(import.meta.url),React=require('react'),{createRoot}=require('react-dom/client')
  const mod=new Module(fileURLToPath(import.meta.url));mod.paths=Module._nodeModulePaths(cwd);mod._compile(bundle.outputFiles[0].text,mod.id)
  const root=createRoot(document.getElementById('root'))
  t.after(async()=>{await React.act(async()=>root.unmount());for(const k of ['window','document','IS_REACT_ACT_ENVIRONMENT','readPlanning'])delete globalThis[k]})
  return {show:props=>React.act(async()=>root.render(React.createElement(mod.exports.default,{account:'',revision:0,...props}))),
    click:async el=>{await React.act(async()=>{el.dispatchEvent(new window.Event('click',{bubbles:true,cancelable:true}))})}}
}
test('page : une case par compte, le compte banni à part, puis les annonces du compte ouvert',async t=>{
  const today=parisDay(),asked=[],late=new Date(Date.now()+3600000).toISOString(),early=new Date(Date.now()-3600000).toISOString()
  const page=await screen(t,async(view,q)=>{
    asked.push([view,q.day,q.all]);const future=q.day>today
    return {total:4,pageSize:40,accounts:[account('a','alice',future?0:2,1,{ready:3}),account('b','bea',0,0,{ready:2}),account('c','chloe',future?0:1,0,{ready:5}),account('d','dora',0,0)],
      rows:future?[row('a','9','queued',late)]:[row('a','1','done',early),row('a','2','done',early),row('a','3','queued',late),row('c','4','done',early)]}
  })
  const health={error:'',report:{accounts:[{id:'a',login:'alice',linked:true,block:{kind:'articles',label:'Compte Articles'}},{id:'b',login:'bea',linked:true},{id:'c',login:'chloe',linked:true,block:{kind:'banned',label:'Compte banni'}},{id:'d',login:'dora',linked:true,block:{kind:'banned',label:'Compte banni'}}]}}
  // Tant que bea a une annonce prête à programmer, elle garde sa case, même pas encore prête.
  await page.show({health:{...health,report:{accounts:health.report.accounts.map(a=>a.id==='b'?{...a,preparing:true}:a)}}})
  assert.deepEqual([...document.querySelectorAll('.pd-grid>a strong')].map(e=>e.textContent),['alice','bea']);assert.doesNotMatch(document.body.textContent,/pas encore prêt/)
  await page.show({health})
  assert.ok(asked.every(([view,day,all])=>view==='publication-planning'&&day===today&&all==='1'))
  assert.equal(document.querySelector('.pd-total').textContent.replace(/\s+/g,' ').trim(),'3 annonces postées1 encore à venir')
  const cards=()=>[...document.querySelectorAll('.pd-grid>a')]
  assert.deepEqual(cards().map(c=>c.querySelector('strong').textContent+' '+c.querySelector('.pd-n').textContent),['alice 2sur 10','bea 0sur 10'])
  assert.match(cards()[0].querySelector('.pd-line').textContent,/^1 à venir, prochaine \d\d:\d\d$/)
  // Des fiches prêtes ne se programment que sur un compte qui peut les recevoir.
  assert.equal(cards()[1].querySelector('.pd-line').textContent,'2 annonces prêtes à programmer')
  assert.match(document.querySelector('.pd-bad').textContent,/chloe : compte banni, 1 annonce postée/);assert.doesNotMatch(document.querySelector('.pd-bad').textContent,/dora/)
  assert.match(document.querySelector('.pd-foot').textContent,/1 autre compte bloqué ou suspendu/)
  assert.doesNotMatch(document.body.textContent,/retard/)

  assert.equal(cards()[0].getAttribute('href'),'#publication?account=a')
  await page.show({health,account:'a'})
  assert.deepEqual([...document.querySelectorAll('.pd-event')].map(e=>e.querySelector('strong').textContent+' '+e.querySelector('.pt-badge').textContent),['Annonce 1 Postée','Annonce 2 Postée','Annonce 3 À venir'])
  assert.equal(document.querySelector('.pd-plan'),null);assert.equal(document.querySelector('.pd-back').getAttribute('href'),'#publication')
  await page.show({health,account:'b'})
  assert.match(document.querySelector('.pd-plan').getAttribute('href'),/^#annonces\?account=b&programmer=1&jour=/);assert.equal(document.querySelector('.pd-plan').textContent,'Programmer les 2 prêtes')
  await page.show({health,account:'c'})
  assert.equal(document.querySelector('.pd-block').textContent,'Compte banni');assert.equal(document.querySelector('.pd-plan'),null)

  await page.show({health})
  await page.click([...document.querySelectorAll('.pd-days button')].find(b=>b.textContent==='Demain'))
  assert.equal(asked.at(-1)[1],addDays(today,1))
  assert.match(document.querySelector('.pd-total').textContent,/^1 annonce prévue$/)
  assert.match(cards()[0].querySelector('.pd-line').textContent,/^première \d\d:\d\d$/)
  assert.equal(cards()[0].getAttribute('href'),'#publication?account=a&jour='+addDays(today,1))
})

test('page : les comptes pas encore prêts qui n’ont rien ce jour-là tiennent en une ligne, avec un lien vers Comptes',async t=>{
  const page=await screen(t,async()=>({total:0,pageSize:40,accounts:[account('a','alice',0,0),account('b','bea',0,0),account('c','chloe',0,0),account('d','dora',1,0)],rows:[]}))
  const linked=(id,login,more={})=>({id,login,linked:true,...more}),names=()=>[...document.querySelectorAll('.pd-grid>a strong')].map(e=>e.textContent)
  const feet=()=>[...document.querySelectorAll('.pd-foot')].map(p=>[p.textContent,p.querySelector('a').getAttribute('href')])
  await page.show({health:{error:'',report:{accounts:[linked('a','alice'),linked('b','bea',{preparing:true}),linked('c','chloe',{preparing:true}),linked('d','dora',{preparing:true})]}}})
  // alice est prête : sa case reste à 0. dora, pas encore prête, a posté : sa case reste. bea et chloe n'ont rien.
  assert.deepEqual(names(),['dora','alice']);assert.deepEqual(feet(),[['2 comptes pas encore prêts, rien ce jour-là.','#comptes']])
  await page.show({health:{error:'',report:{accounts:[linked('a','alice'),linked('b','bea'),linked('c','chloe',{preparing:true}),linked('d','dora')]}}})
  assert.deepEqual(names(),['dora','alice','bea']);assert.deepEqual(feet(),[['1 compte pas encore prêt, rien ce jour-là.','#comptes']])
  // Son lien direct ouvre quand même le compte masqué.
  await page.show({health:{error:'',report:{accounts:[linked('a','alice'),linked('c','chloe',{preparing:true})]}},account:'c'})
  assert.equal(document.querySelector('h2').textContent,'chloe');assert.match(document.querySelector('.pub-empty').textContent,/Aucune annonce/)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {newCollectorToken} from './collector.js'
import {readRobots,silenceText} from './robot-watch.js'
import {createClient} from '@supabase/supabase-js'

// Fausse base derrière le vrai chemin du site : le robot envoie son contrôle de démarrage dans un battement, le site le range
// dans la fiche du robot, et la page Concurrents le relit.
process.env.VITE_SUPABASE_URL='https://fixture.test';process.env.SUPABASE_SERVICE_ROLE_KEY='fixture'
const {default:handler,robotBye,robotCheck}=await import('../api/collector.js')
const settings=new Map(),devices=new Map(),real=globalThis.fetch
globalThis.fetch=async(url,init={})=>{
  const u=new URL(url),table=u.pathname.split('/').pop(),method=init.method||'GET',headers=new Headers(init.headers)
  const answer=(data,status=200)=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
  const one=(headers.get('accept')||'').includes('vnd.pgrst.object'),give=list=>one?list.length?answer(list[0]):answer({code:'PGRST116',details:'The result contains 0 rows',message:'no row'},406):answer(list)
  if(u.hostname!=='fixture.test')return real(url,init)
  if(table==='profiles')return give([{role:'admin'}])
  if(table==='catalog_collectors'){
    if(method==='PATCH'){const id=u.searchParams.get('id').slice(3);Object.assign(devices.get(id),JSON.parse(init.body));return answer(null,204)}
    const id=u.searchParams.get('id');return give([...devices.values()].filter(d=>!id||d.id===id.slice(3)))
  }
  if(table==='scalency_settings'){
    if(method==='POST'){for(const r of [].concat(JSON.parse(init.body)))settings.set(r.id,r.value);return answer(null,201)}
    const f=u.searchParams.get('id')||'',ids=f.startsWith('eq.')?[f.slice(3)]:f.startsWith('in.')?f.slice(4,-1).split(',').map(s=>s.replace(/^"|"$/g,'')):[...settings.keys()]
    return give(ids.filter(id=>settings.has(id)).map(id=>({id,value:structuredClone(settings.get(id))})))
  }
  return method==='GET'?give([]):answer(null,204)
}
test.after(()=>{globalThis.fetch=real})
function robot(name){
  const t=newCollectorToken()
  devices.set(t.id,{id:t.id,name,token_hash:t.token_hash,enabled:true,revoked_at:null,expires_at:'2099-01-01T00:00:00Z',created_by:'moi',last_seen_at:new Date().toISOString()})
  return async body=>{
    let status=200,sent
    await handler({method:'POST',headers:{authorization:'Bearer '+t.token},body,query:{},url:'/api/collector'},{setHeader(){},status(c){status=c;return this},json(v){sent=v;return this},end(){return this}})
    return {status,body:sent}
  }
}
const db=()=>createClient('https://fixture.test','fixture')
const steps=[{k:'site',s:'ok',t:'Le site répond et reconnaît ce robot.'},{k:'work',s:'ok',t:'12 comptes de vêtements à suivre, dont 3 à lire maintenant.'},{k:'window',s:'ok',t:'La fenêtre Vinted est ouverte.'},
  {k:'vinted',s:'fail',t:'Vinted refuse les pages de ce PC. Le robot réessaie une page toutes les dix minutes.'},{k:'phone',s:'warn',t:'Pas de téléphone Android sur ce PC : la recherche par photo ne se fait pas ici.'}]

test('contrôle de démarrage : seuls des points connus, courts, sans jeton ; un envoi vide ne remplace rien',()=>{
  const c=robotCheck({steps:[...steps,{k:'autre',s:'ok',t:'x'},{k:'site',s:'bizarre',t:'x'},null,{k:'phone',s:'ok',t:'jeton svpc_abc.DEF reçu '+'y'.repeat(400)}]})
  assert.equal(c.ok,false);assert.deepEqual(c.steps.map(s=>s.k+':'+s.s),['site:ok','work:ok','window:ok','vinted:fail','phone:warn','phone:ok'])
  assert.ok(c.steps.at(-1).t.length<=220&&c.steps.at(-1).t.length>200);assert.doesNotMatch(c.steps.at(-1).t,/svpc_abc/)
  assert.equal(robotCheck({steps:steps.slice(0,3)}).ok,true)
  for(const bad of [null,{},{steps:'x'},{steps:[]},{steps:[{k:'x',s:'ok'}]}])assert.equal(robotCheck(bad),null)
  assert.equal(robotBye('closed').why,'closed');assert.equal(robotBye('n’importe quoi'),null);assert.equal(robotBye(undefined),null)
})
test('du robot à la page : le contrôle envoyé dans un battement est gardé et affiché avec le robot ; fenêtre fermée : c’est dit',async()=>{
  const vps=robot('Robot vêtements'),pc=robot('Robot Windows SHEIN')
  assert.deepEqual((await vps({action:'heartbeat',version:'1.19.0',check:{steps}})).body,{enabled:true,clothes:true})
  assert.equal((await pc({action:'heartbeat',version:'1.19.0',check:{steps:steps.slice(0,3)}})).status,200)
  let [articles,clothes]=await readRobots(db())
  assert.deepEqual([articles.role,articles.online,articles.check.ok,articles.check.fails,articles.check.notes],['articles',true,true,[],[]])
  assert.deepEqual([clothes.role,clothes.check.ok,clothes.check.fails,clothes.check.notes],['clothes',false,[steps[3].t],[steps[4].t]])
  assert.equal(typeof clothes.check.at,'string');assert.equal(clothes.id,undefined,'l’identifiant du robot ne sort pas')
  // Un battement ordinaire ne l'efface pas ; un contrôle illisible non plus.
  await vps({action:'heartbeat',version:'1.19.0'});await vps({action:'heartbeat',version:'1.19.0',check:{steps:[]}})
  assert.equal((await readRobots(db()))[1].check.fails.length,1)
  // Le battement du contrôle ne dit rien d'autre : ce que le robot avait annoncé (photos, vérification en attente) reste.
  const other=robot('Robot Windows SHEIN · essai'),key='collector-status:'+[...devices.values()].find(d=>d.name.endsWith('essai')).id
  await other({action:'heartbeat',version:'1.19.0',photos:true,attention:'human_check'})
  assert.deepEqual([settings.get(key).photos,settings.get(key).needs],[true,'human_check'])
  await other({action:'heartbeat',version:'1.19.0',check:{steps:steps.slice(0,3)}});await other({action:'heartbeat',version:'1.19.0',bye:'closed'})
  assert.deepEqual([settings.get(key).photos,settings.get(key).needs,settings.get(key).check.ok,settings.get(key).bye.why],[true,'human_check',true,'closed'])
  // Le vrai robot joint son contrôle à un battement complet : ce qu'il dit d'autre est noté dans le même envoi.
  await other({action:'heartbeat',version:'1.19.0',photos:false,attention:null,check:{steps}})
  assert.deepEqual([settings.get(key).photos,settings.get(key).needs,settings.get(key).check.ok],[false,null,false])
  devices.delete(key.slice('collector-status:'.length))
  // Le robot des vêtements peut poser sa question de démarrage ; les autres robots aussi.
  assert.equal((await vps({action:'rival_status'})).status,200);assert.equal((await pc({action:'rival_status'})).body.enabled,true)
  // Fenêtre noire fermée : son dernier mot, puis le silence.
  await vps({action:'heartbeat',version:'1.19.0',bye:'closed'})
  const id=[...devices.values()].find(d=>d.name==='Robot vêtements').id,gone=new Date(Date.now()-40*60000).toISOString()
  assert.equal((await readRobots(db()))[1].closed,undefined,'encore en ligne : rien à dire')
  devices.get(id).last_seen_at=gone;settings.set('collector-status:'+id,{...settings.get('collector-status:'+id),bye:{why:'closed',at:gone}})
  ;[articles,clothes]=await readRobots(db())
  assert.deepEqual([clothes.online,clothes.closed,articles.closed],[false,true,undefined])
  assert.match(silenceText(clothes).body,/^Sa fenêtre noire a été fermée le .* Sur le VPS, relance « run\.bat »\.$/)
  // Relancé puis muet sans dernier mot (panne, PC éteint) : l'ancien « fermée » ne compte plus.
  devices.get(id).last_seen_at=new Date(Date.now()-15*60000).toISOString()
  clothes=(await readRobots(db()))[1]
  assert.equal(clothes.closed,undefined);assert.match(silenceText(clothes).body,/^Il ne répond plus depuis le /)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {newCollectorToken} from './collector.js'
import {askRestart,commandLife,commandsKey,forgetCommands,hasCommands,listCommands,robotTools,takeCommands} from './robot-tools.js'
import {queueWake} from '../tools/shein-collector/queue-wake.mjs'

// Fausse base : la table clé/valeur du site.
function base(){
  const rows=new Map()
  const settings=()=>{
    const q={filter:null,many:null}
    const api={select:()=>api,eq:(_c,v)=>{q.filter=v;return api},in:(_c,ids)=>{q.many=ids;return api},
      then:(ok,ko)=>Promise.resolve({data:(q.many||[]).filter(id=>rows.has(id)).map(id=>({id,value:structuredClone(rows.get(id))})),error:null}).then(ok,ko),maybeSingle:async()=>({data:rows.has(q.filter)?{value:structuredClone(rows.get(q.filter))}:null,error:null}),
      upsert:async row=>{rows.set(row.id,structuredClone(row.value));return {error:null}}}
    return api
  }
  return {db:{from:table=>table==='scalency_settings'?settings():assert.fail('table inattendue '+table)},rows}
}
const pc='11111111-1111-4111-8111-111111111111',vps='22222222-2222-4222-8222-222222222222',t0=Date.parse('2026-12-31T12:00:00Z'),iso=t=>new Date(t).toISOString()

test('« Relancer » : la demande est notée, les pauses du site sont levées, le robot est prévenu ; il la prend une seule fois',async()=>{
  forgetCommands()
  const {db,rows}=base(),woke=[],lifted=[]
  const tools={wake:async(_db,payload)=>{woke.push(payload)},lift:async(_db,tool)=>{lifted.push(tool)}}
  assert.equal(await hasCommands(db,pc,t0),false);assert.deepEqual(await takeCommands(db,pc,t0),{restart:[]})
  assert.deepEqual(await askRestart(db,{device:pc,tool:'temu'},t0,tools),{asked:iso(t0)})
  // Le signal ne porte que « il y a une demande » : ni le PC, ni l'outil.
  assert.deepEqual([woke,lifted],[[{command:true}],['temu']])
  assert.deepEqual([await hasCommands(db,pc),await hasCommands(db,vps)],[true,false])
  assert.deepEqual(await listCommands(db,t0+1000),{[pc]:{temu:{asked:iso(t0),waiting:true}}})
  // L'autre PC ne prend pas la demande ; le bon la prend une seule fois.
  assert.deepEqual(await takeCommands(db,vps,t0+1500),{restart:[]})
  assert.deepEqual(await takeCommands(db,pc,t0+2000),{restart:['temu']})
  assert.deepEqual(await takeCommands(db,pc,t0+3000),{restart:[]});assert.equal(await hasCommands(db,pc),false)
  assert.deepEqual(await listCommands(db,t0+4000),{[pc]:{temu:{asked:iso(t0),done:iso(t0+2000)}}})
  // Redemandée : elle repart ; deux outils à la fois sont rendus ensemble.
  await askRestart(db,{device:pc,tool:'temu'},t0+60000,tools);await askRestart(db,{device:pc,tool:'shein'},t0+61000,tools)
  assert.deepEqual((await takeCommands(db,pc,t0+62000)).restart.sort(),['shein','temu'])
  assert.deepEqual(Object.keys(rows.get(commandsKey)[pc]).sort(),['shein','temu'])
  // Le site redémarre avec une demande en attente : le battement la retrouve dans la base, une seule lecture.
  await askRestart(db,{device:pc,tool:'phone'},t0+120000,tools);forgetCommands()
  assert.deepEqual([await hasCommands(db,pc,t0+121000),await hasCommands(db,vps,t0+121000)],[true,false])
  let reads=0;const counted={from:t=>{reads++;return db.from(t)}}
  await hasCommands(counted,pc,t0+122000);assert.equal(reads,0)
  // Base injoignable au démarrage : on répond oui, le robot viendra demander lui-même.
  forgetCommands();assert.equal(await hasCommands({from:()=>{throw Error('base injoignable')}},vps,t0),true)
})
test('une demande que le robot n’a pas prise en dix minutes ne compte plus : rallumé le lendemain, il ne relance rien',async()=>{
  forgetCommands()
  const {db}=base(),tools={wake:async()=>{},lift:async()=>{}}
  await askRestart(db,{device:pc,tool:'all'},t0,tools)
  assert.deepEqual(await takeCommands(db,pc,t0+commandLife-1000),{restart:['all']})
  await askRestart(db,{device:pc,tool:'vinted'},t0,tools)
  assert.deepEqual(await takeCommands(db,pc,t0+commandLife+1000),{restart:[]});assert.equal(await hasCommands(db,pc),false)
  assert.deepEqual((await listCommands(db,t0+commandLife+1000))[pc].vinted,{asked:iso(t0),missed:true})
})
test('demandes refusées : outil inconnu, PC invalide, partie que le robot des vêtements n’a pas ; un réveil en panne ne casse rien',async()=>{
  forgetCommands()
  const {db,rows}=base(),tools={wake:async()=>{throw Error('realtime en panne')},lift:async()=>{}}
  assert.deepEqual(robotTools,['all','shein','vinted','clothes','temu','phone'])
  for(const bad of [{device:pc,tool:'windows'},{device:pc,tool:''},{device:pc},{device:'x',tool:'temu'},{tool:'temu'}])await assert.rejects(askRestart(db,bad,t0,tools),/Relance invalide/)
  for(const tool of ['shein','temu','clothes'])await assert.rejects(askRestart(db,{device:vps,tool,clothesRobot:true},t0,tools),/robot des vêtements/)
  assert.equal(rows.has(commandsKey),false,'rien n’est écrit pour une demande refusée')
  for(const tool of ['all','vinted','phone'])assert.equal((await askRestart(db,{device:vps,tool,clothesRobot:true},t0,tools)).asked,iso(t0))
  assert.deepEqual((await takeCommands(db,vps,t0+1000)).restart.sort(),['all','phone','vinted'])
  // Une fiche abîmée ne rend jamais un outil inconnu au robot.
  rows.set(commandsKey,{[pc]:{format:{asked:iso(t0)},temu:{asked:iso(t0)},shein:null}})
  assert.deepEqual(await takeCommands(db,pc,t0+1000),{restart:['temu']});assert.deepEqual(Object.keys((await listCommands(db,t0+2000))[pc]),['temu'])
})
test('les pauses levées par le site : Vinted pour les deux fenêtres, Temu et le téléphone ensemble, la lecture des commandes Temu',async()=>{
  forgetCommands()
  const {db,rows}=base()
  rows.set('rival-state',{on:true,paused_until:iso(t0+3600000),reason:'vinted_check',clothes_rest:iso(t0+7200000),clothes_refused:4,accounts:{}})
  rows.set('rival-temu',{on:true,paused_until:iso(t0+3600000),reason:'login',queue:[],today:{}})
  rows.set('temu-orders',{on:true,paused_until:iso(t0+3600000),reason:'login',next_at:iso(t0+3600000)})
  await askRestart(db,{device:pc,tool:'vinted'},t0,{wake:async()=>{}})
  assert.deepEqual([rows.get('rival-state').paused_until,rows.get('rival-state').clothes_rest,rows.get('rival-state').clothes_refused],[null,null,0])
  assert.ok(rows.get('rival-temu').paused_until,'relancer Vinted ne touche pas à Temu');assert.ok(rows.get('temu-orders').paused_until)
  await askRestart(db,{device:pc,tool:'temu'},t0,{wake:async()=>{}})
  assert.deepEqual([rows.get('rival-temu').paused_until,rows.get('rival-temu').reason,rows.get('temu-orders').paused_until,rows.get('temu-orders').next_at],[null,null,null,null])
})
test('le réveil du robot : un signal avec « command » fait demander les relances, un signal ordinaire non',async()=>{
  let work=0,commands=0
  const signal=queueWake(()=>{work++},()=>{commands++})
  signal.receive({payload:{}});signal.receive({});signal.receive(undefined);assert.deepEqual([work,commands],[3,0])
  signal.receive({payload:{command:true}});assert.deepEqual([work,commands],[4,1])
  signal.receive({payload:{command:'true'}});assert.equal(commands,1,'seulement la valeur exacte')
  await signal.wait();signal.close()
})

// Par le vrai chemin du site : l'administrateur demande, le robot l'apprend à son battement, la prend, et l'onglet Outils l'affiche.
process.env.VITE_SUPABASE_URL='https://fixture.test';process.env.SUPABASE_SERVICE_ROLE_KEY='fixture';process.env.VITE_SUPABASE_ANON_KEY='public'
const {default:handler}=await import('../api/collector.js')
const settings=new Map(),devices=new Map(),real=globalThis.fetch;let role='admin'
globalThis.fetch=async(url,init={})=>{
  const u=new URL(url),table=u.pathname.split('/').pop(),method=init.method||'GET',headers=new Headers(init.headers)
  const answer=(data,status=200)=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
  const one=(headers.get('accept')||'').includes('vnd.pgrst.object'),give=list=>one?list.length?answer(list[0]):answer({code:'PGRST116',details:'The result contains 0 rows',message:'no row'},406):answer(list)
  if(u.hostname!=='fixture.test')return real(url,init)
  if(u.pathname.endsWith('/auth/v1/user'))return answer({id:'00000000-0000-4000-8000-000000000001',aud:'authenticated',email:'moi@fixture.test'})
  if(u.pathname.includes('/realtime/'))return answer({},202)
  if(u.pathname.includes('/rpc/'))return answer([])
  if(table==='profiles')return give([{role}])
  if(table==='catalog_collectors'){
    if(method==='PATCH'){const id=u.searchParams.get('id').slice(3);Object.assign(devices.get(id),JSON.parse(init.body));return answer(null,204)}
    const id=u.searchParams.get('id');return give([...devices.values()].filter(d=>!d.revoked_at&&(!id||d.id===id.slice(3))))
  }
  if(table==='scalency_settings'){
    if(method==='POST'){for(const r of [].concat(JSON.parse(init.body)))settings.set(r.id,r.value);return answer(null,201)}
    const f=u.searchParams.get('id')||'',ids=f.startsWith('eq.')?[f.slice(3)]:f.startsWith('in.')?f.slice(4,-1).split(',').map(s=>s.replace(/^"|"$/g,'')):[...settings.keys()]
    return give(ids.filter(id=>settings.has(id)).map(id=>({id,value:structuredClone(settings.get(id))})))
  }
  return method==='GET'?give([]):answer(null,204)
}
test.after(()=>{globalThis.fetch=real})
const call=async(req)=>{
  let status=200,sent
  await handler({query:{},url:'/api/collector',...req},{setHeader(){},status(c){status=c;return this},json(v){sent=v;return this},end(){return this}})
  return {status,body:sent}
}
function robot(name,more={}){
  const t=newCollectorToken()
  devices.set(t.id,{id:t.id,name,token_hash:t.token_hash,enabled:true,revoked_at:null,expires_at:'2099-01-01T00:00:00Z',created_by:'moi',created_at:new Date().toISOString(),last_seen_at:new Date().toISOString(),...more})
  return {id:t.id,send:body=>call({method:'POST',headers:{authorization:'Bearer '+t.token},body})}
}
// Le rôle est gardé en mémoire par session : chaque rôle a sa session.
const admin=(method,body,url='/api/collector')=>call({method,headers:{authorization:'Bearer session-'+role},body,url})

test('du bouton au robot : demandée par l’administrateur, annoncée au battement, prise une fois, affichée dans Outils',async()=>{
  forgetCommands()
  const laptop=robot('Robot Windows SHEIN · PC portable'),server=robot('Robot vêtements · VPS'),paused=robot('Robot Windows SHEIN · vieux PC',{enabled:false})
  assert.deepEqual((await laptop.send({action:'commands'})).body,{restart:[]})
  assert.equal((await laptop.send({action:'heartbeat',version:'1.24.0'})).body.commands,undefined)
  const asked=await admin('POST',{action:'restart_tool',id:laptop.id,tool:'temu'})
  assert.equal(asked.status,200);assert.equal(typeof asked.body.asked,'string')
  // Le battement du bon PC l'annonce ; celui de l'autre non.
  assert.equal((await laptop.send({action:'heartbeat',version:'1.24.0'})).body.commands,true)
  assert.equal((await server.send({action:'heartbeat',version:'1.24.0'})).body.commands,undefined)
  let shown=(await admin('GET',undefined,'/api/collector?tools=1')).body.devices
  assert.deepEqual(shown.find(d=>d.id===laptop.id).restarts.temu.waiting,true);assert.deepEqual(shown.find(d=>d.id===server.id).restarts,{})
  // Une partie qui appelle le site est dite en marche dans Outils, et seulement là.
  assert.deepEqual(shown.find(d=>d.id===laptop.id).parts,{})
  await server.send({action:'phone_next'})
  assert.deepEqual((await admin('GET',undefined,'/api/collector?tools=1')).body.devices.find(d=>d.id===server.id).parts,{phone:{state:'on'}})
  assert.equal((await admin('GET')).body.devices[0].parts,undefined)
  assert.equal(shown[0].journal,undefined,'l’onglet Outils ne charge pas le journal')
  assert.equal((await admin('GET')).body.devices[0].restarts,undefined,'les autres pages ne reçoivent pas les relances')
  assert.deepEqual((await laptop.send({action:'commands'})).body,{restart:['temu']})
  assert.deepEqual((await laptop.send({action:'commands'})).body,{restart:[]})
  assert.equal((await laptop.send({action:'heartbeat',version:'1.24.0'})).body.commands,undefined)
  shown=(await admin('GET',undefined,'/api/collector?tools=1')).body.devices
  assert.equal(typeof shown.find(d=>d.id===laptop.id).restarts.temu.done,'string')
  // Le robot des vêtements peut demander ses relances (il n'a droit qu'à peu d'actions) et n'a pas de partie Temu.
  assert.equal((await admin('POST',{action:'restart_tool',id:server.id,tool:'temu'})).status,400)
  assert.equal((await admin('POST',{action:'restart_tool',id:server.id,tool:'vinted'})).status,200)
  assert.deepEqual((await server.send({action:'commands'})).body,{restart:['vinted']})
  // Refus : PC en pause, PC inconnu, outil inconnu, compte sans droit d'administrateur.
  assert.equal((await admin('POST',{action:'restart_tool',id:paused.id,tool:'all'})).status,409)
  assert.equal((await admin('POST',{action:'restart_tool',id:'99999999-9999-4999-8999-999999999999',tool:'all'})).status,404)
  assert.equal((await admin('POST',{action:'restart_tool',id:laptop.id,tool:'tout'})).status,400)
  assert.equal((await admin('POST',{action:'restart_tool',id:'x',tool:'all'})).status,400)
  role='stock'
  assert.equal((await admin('POST',{action:'restart_tool',id:laptop.id,tool:'all'})).status,403)
  assert.equal((await admin('GET',undefined,'/api/collector?tools=1')).body.devices[0].restarts,undefined)
  role='admin'
  assert.deepEqual((await laptop.send({action:'commands'})).body,{restart:[]},'aucune demande refusée n’arrive au robot')
})

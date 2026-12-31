import test from 'node:test'
import assert from 'node:assert/strict'
import {canRestart,isRobot,partState,restartLine,restartPending,robotCard,robotParts,shownRobots} from './tools.js'

const now=Date.parse('2026-12-31T12:00:00Z'),soon=new Date(now+86400000).toISOString()
const device=(name,more={})=>({id:'d1',name,enabled:true,revoked_at:null,expires_at:soon,last_seen_at:new Date(now-20000).toISOString(),robot:{version:'1.24.0',seen_at:new Date(now-20000).toISOString()},...more})

test('les robots : le robot Windows et celui des vêtements, jamais l’extension du navigateur',()=>{
  assert.deepEqual(['Robot Windows SHEIN','Robot Windows SHEIN · PC portable','Robot vêtements · VPS','Opera GX','Robot Windows SHEINX'].map(name=>isRobot({name})),[true,true,true,false,false])
})
test('les parties d’un robot : cinq sur le PC, deux sur le robot des vêtements (sa fenêtre Vinted et son téléphone)',()=>{
  assert.deepEqual(robotParts(device('Robot Windows SHEIN · PC portable')).map(p=>[p.tool,p.label]),
    [['shein','SHEIN'],['vinted','Vinted articles'],['clothes','Vinted vêtements'],['temu','Temu'],['phone','Téléphone']])
  assert.deepEqual(robotParts(device('Robot vêtements · VPS')).map(p=>[p.tool,p.label]),[['vinted','Vinted vêtements'],['phone','Téléphone']])
})
test('la fiche d’un robot : en marche, éteint, en pause, en attente de toi, mise à jour en attente',()=>{
  const on=robotCard(device('Robot Windows SHEIN · PC portable'),'1.24.0',now)
  assert.deepEqual([on.name,on.state,on.version,on.update,canRestart(on)],['PC portable',{tone:'on',label:'En marche'},'1.24.0',false,true])
  const old=robotCard(device('Robot Windows SHEIN',{robot:{version:'1.23.0'}}),'1.24.0',now)
  assert.deepEqual([old.name,old.update],['Robot Windows',true])
  const off=robotCard(device('Robot vêtements · VPS',{last_seen_at:new Date(now-600000).toISOString()}),'1.24.0',now)
  assert.deepEqual([off.name,off.state,canRestart(off)],['VPS',{tone:'off',label:'Éteint'},false])
  const paused=robotCard(device('Robot Windows SHEIN',{enabled:false}),'1.24.0',now)
  assert.deepEqual([paused.state,canRestart(paused)],[{tone:'off',label:'En pause'},false])
  const wait=robotCard(device('Robot Windows SHEIN',{robot:{version:'1.24.0',needs:'human_check'}}),'1.24.0',now)
  assert.deepEqual([wait.state,wait.need,canRestart(wait)],[{tone:'wait',label:'Attend'},'SHEIN demande une vérification dans la fenêtre du robot.',true])
  // Un robot éteint ne garde pas son ancien message.
  assert.equal(robotCard(device('Robot Windows SHEIN',{last_seen_at:new Date(now-600000).toISOString(),robot:{needs:'human_check'}}),'1.24.0',now).need,'')
})
test('l’état de chaque partie, à côté de son nom',()=>{
  const time=t=>t.slice(11,16),laptop=device('Robot Windows SHEIN',{parts:{vinted:{state:'on'},clothes:{state:'pause',until:'2026-12-31T12:08:00Z',why:'refused'},temu:{state:'wait',why:'login'},phone:{state:'off'}}})
  const said=(d,tool)=>{const s=partState(d,tool,time,now);return s.tone+' '+s.label}
  assert.deepEqual(['shein','vinted','clothes','temu','phone'].map(t=>said(laptop,t)),['on En marche','on En marche','wait En pause : Vinted bloque, reprise à 12:08','wait En pause : connecte-toi à Temu','off À l’arrêt'])
  assert.equal(said({...laptop,parts:{temu:{state:'pause',until:'2026-12-31T20:00:00Z',why:'check'}}},'temu'),'wait En pause : Temu demande une vérification')
  assert.equal(said({...laptop,parts:{phone:{state:'pause',until:'2026-12-31T14:00:00Z'}}},'phone'),'wait En pause : applis bloquées, reprise à 14:00')
  assert.equal(said({...laptop,parts:{}},'phone'),'idle Vérification…');assert.equal(said(device('Robot Windows SHEIN'),'temu'),'idle Vérification…')
  assert.equal(said({...laptop,robot:{needs:'login_required'}},'shein'),'wait En pause')
  // Robot éteint ou en pause : tout est à l'arrêt, même si une partie vient d'appeler.
  for(const d of [{...laptop,enabled:false},{...laptop,last_seen_at:new Date(now-600000).toISOString()}])assert.deepEqual(['shein','vinted','phone'].map(t=>said(d,t)),Array(3).fill('off À l’arrêt'))
})
test('le résultat d’une relance : rien, envoyée, prise par le robot, jamais reçue',()=>{
  const time=t=>t.slice(11,16)
  assert.equal(restartLine(undefined,time),'');assert.equal(restartLine({},time),'')
  assert.equal(restartLine({asked:'2026-12-31T12:00:00Z',waiting:true},time),'Relance en cours…')
  assert.equal(restartLine({asked:'2026-12-31T12:00:00Z',done:'2026-12-31T12:00:02Z'},time),'Relancé à 12:00')
  assert.equal(restartLine({asked:'2026-12-31T09:00:00Z',missed:true},time),'Pas relancé : le robot était éteint.')
  assert.deepEqual([restartPending({restarts:{temu:{asked:'x',waiting:true}}}),restartPending({restarts:{temu:{asked:'x',done:'y'}}}),restartPending({})],[true,false,false])
})
test('un seul robot à l’écran : ceux qui tournent, sinon le dernier vu ; jamais un vieux PC éteint à côté',()=>{
  const at=min=>new Date(now-min*60000).toISOString()
  const laptop=device('Robot Windows SHEIN',{id:'portable'}),old=device('Robot Windows SHEIN',{id:'vieux',last_seen_at:at(14400)}),vps=device('Robot vêtements',{id:'vps',last_seen_at:at(960)}),opera=device('Opera GX',{id:'opera'})
  const ids=list=>shownRobots(list,now).map(d=>d.id)
  assert.deepEqual(ids([vps,laptop,old,opera]),['portable'])
  assert.deepEqual(ids([old,vps,{...laptop,last_seen_at:at(30)}]),['portable'],'portable éteint : il reste affiché, les autres non')
  assert.deepEqual(ids([laptop,{...old,last_seen_at:at(0)}]),['portable','vieux'],'deux robots allumés : les deux')
  assert.deepEqual(ids([{...laptop,enabled:false},vps]),['portable']);assert.deepEqual([ids([opera]),ids([]),ids(undefined)],[[],[],[]])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {canRestart,isRobot,restartLine,restartPending,robotCard,robotParts} from './tools.js'

const now=Date.parse('2026-12-31T12:00:00Z'),soon=new Date(now+86400000).toISOString()
const device=(name,more={})=>({id:'d1',name,enabled:true,revoked_at:null,expires_at:soon,last_seen_at:new Date(now-20000).toISOString(),robot:{version:'1.24.0',seen_at:new Date(now-20000).toISOString()},...more})

test('les robots : le robot Windows et celui des vêtements, jamais l’extension du navigateur',()=>{
  assert.deepEqual(['Robot Windows SHEIN','Robot Windows SHEIN · PC portable','Robot vêtements · VPS','Opera GX','Robot Windows SHEINX'].map(name=>isRobot({name})),[true,true,true,false,false])
})
test('les parties d’un robot : cinq sur le PC, deux sur le robot des vêtements (sa fenêtre Vinted et son téléphone)',()=>{
  assert.deepEqual(robotParts(device('Robot Windows SHEIN · PC portable')).map(p=>[p.tool,p.label]),
    [['shein','SHEIN'],['vinted','Vinted · articles'],['clothes','Vinted · vêtements'],['temu','Temu'],['phone','Téléphone Android']])
  assert.deepEqual(robotParts(device('Robot vêtements · VPS')).map(p=>[p.tool,p.label]),[['vinted','Vinted · vêtements'],['phone','Téléphone Android']])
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
test('le résultat d’une relance : rien, envoyée, prise par le robot, jamais reçue',()=>{
  const time=t=>t.slice(11,16)
  assert.equal(restartLine(undefined,time),'');assert.equal(restartLine({},time),'')
  assert.equal(restartLine({asked:'2026-12-31T12:00:00Z',waiting:true},time),'Relance envoyée à 12:00 : le robot la prend…')
  assert.equal(restartLine({asked:'2026-12-31T12:00:00Z',done:'2026-12-31T12:00:02Z'},time),'Relancé à 12:00.')
  assert.equal(restartLine({asked:'2026-12-31T09:00:00Z',missed:true},time),'Relance de 09:00 non reçue : le robot était éteint.')
  assert.deepEqual([restartPending({restarts:{temu:{asked:'x',waiting:true}}}),restartPending({restarts:{temu:{asked:'x',done:'y'}}}),restartPending({})],[true,false,false])
})

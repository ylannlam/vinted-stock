import test from 'node:test'
import assert from 'node:assert/strict'
import {forgetParts,listParts,notePart,partsKey,partsPace} from './robot-parts.js'

function base(rows={}){
  const saved=new Map(Object.entries(rows)),count={writes:0}
  const from=()=>{
    const q={},api={select:()=>api,eq:(_c,v)=>{q.id=v;return api},in:(_c,ids)=>{q.ids=ids;return api},maybeSingle:async()=>({data:saved.has(q.id)?{value:structuredClone(saved.get(q.id))}:null,error:null}),
      then:(ok,ko)=>Promise.resolve({data:q.ids.filter(id=>saved.has(id)).map(id=>({id,value:structuredClone(saved.get(id))})),error:null}).then(ok,ko),
      upsert:async r=>{count.writes++;saved.set(r.id,structuredClone(r.value));return {error:null}}}
    return api
  }
  return {db:{from},saved,count}
}
const pc={id:'pc',name:'Robot Windows SHEIN',enabled:true},vps={id:'vps',name:'Robot vêtements · VPS',enabled:true}
const t0=Date.parse('2026-12-31T12:00:00Z'),min=60000,iso=t=>new Date(t).toISOString()
const view=async(db,device,now)=>(await listParts(db,now))(device)

test('en marche tant que la partie revient à l’heure dite, à l’arrêt ensuite',async()=>{
  forgetParts();const {db}=base()
  await notePart(db,pc,{action:'phone_next'},{wait:300},t0)
  assert.deepEqual(await view(db,pc,t0+1000),{phone:{state:'on'}})
  assert.equal((await view(db,pc,t0+300000+partsPace.late-1000)).phone.state,'on')
  assert.equal((await view(db,pc,t0+300000+partsPace.late+1000)).phone.state,'off')
  // Un travail donné : le temps de le faire, sans rappel.
  await notePart(db,pc,{action:'phone_next'},{job:{id:'1'}},t0+60*min)
  assert.equal((await view(db,pc,t0+75*min)).phone.state,'on');assert.equal((await view(db,pc,t0+81*min)).phone.state,'off')
})
test('chaque fenêtre à sa place : articles, vêtements, Temu ; le robot des vêtements n’a que « vinted »',async()=>{
  forgetParts();const {db}=base()
  await notePart(db,pc,{action:'rival_next'},{wait:60},t0);await notePart(db,pc,{action:'rival_next',lane:'clothes'},{wait:60},t0)
  await notePart(db,pc,{action:'temu_orders_next'},{wait:3600},t0);await notePart(db,vps,{action:'rival_next',lane:'clothes'},{wait:60},t0)
  // Ce qui n'est pas une partie, et un robot en pause, ne comptent pas.
  await notePart(db,pc,{action:'heartbeat'},{},t0);await notePart(db,{...vps,id:'arrêté',enabled:false},{action:'phone_next'},{wait:60},t0)
  assert.deepEqual(Object.keys(await view(db,pc,t0)),['vinted','clothes','temu']);assert.deepEqual(Object.keys(await view(db,vps,t0)),['vinted'])
  assert.deepEqual(await view(db,{id:'arrêté',name:'x'},t0),{})
})
test('Vinted refuse : en pause avec l’heure de reprise et la raison, puis de nouveau en marche',async()=>{
  forgetParts();const {db}=base({'rival-state':{on:true,reason:'human_check'}})
  await notePart(db,pc,{action:'rival_report'},{saved:true,paused:true,check:[]},t0)
  assert.deepEqual((await view(db,pc,t0+min)).vinted,{state:'pause',until:iso(t0+10*min),why:'human_check'})
  assert.equal((await view(db,pc,t0+11*min)).vinted.state,'on')
  await notePart(db,pc,{action:'rival_status'},{enabled:true,paused:120},t0)
  assert.equal((await view(db,pc,t0+min)).vinted.until,iso(t0+2*min))
  await notePart(db,pc,{action:'rival_next'},{closet:{id:'9'}},t0+min);assert.equal((await view(db,pc,t0+min)).vinted.state,'on')
})
test('suivi éteint sur le site, Temu à reconnecter, applis du téléphone fermées',async()=>{
  forgetParts();const {db,saved}=base({'rival-state':{on:false},'rival-temu':{on:true},'temu-orders':{on:true,waiting:{kind:'login',at:iso(t0-5*min)}},'rival-phone':{shops:{temu:{until:iso(t0+60*min),reason:'login'},shein:{until:iso(t0+30*min),reason:'login'}}}})
  for(const action of ['rival_next','temu_next','phone_next'])await notePart(db,pc,{action},{wait:600},t0)
  assert.deepEqual(await view(db,pc,t0),{vinted:{state:'off'},temu:{state:'wait',why:'login'},phone:{state:'pause',until:iso(t0+30*min),why:'login'}})
  // Une seule appli fermée : le téléphone travaille avec l'autre.
  saved.get('rival-phone').shops.shein.until=iso(t0-min);assert.equal((await view(db,pc,t0)).phone.state,'on')
  saved.set('temu-orders',{on:true,paused_until:iso(t0+90*min),reason:'check'})
  assert.deepEqual((await view(db,pc,t0)).temu,{state:'pause',until:iso(t0+90*min),why:'check'})
  saved.set('temu-orders',{on:false});saved.set('rival-temu',{on:false})
  assert.deepEqual([(await view(db,pc,t0)).temu.state,(await view(db,pc,t0)).phone.state],['off','off'])
})
test('le site redémarre : l’état revient de la base ; une partie jamais vue n’est dite à l’arrêt qu’après une heure',async()=>{
  forgetParts();const {db,saved,count}=base()
  assert.deepEqual(await view(db,pc,t0),{})
  await notePart(db,pc,{action:'rival_next'},{wait:600},t0);await notePart(db,vps,{action:'phone_next'},{wait:600},t0+1000)
  assert.deepEqual(Object.keys(saved.get(partsKey).seen).sort(),['pc','vps'])
  forgetParts();assert.deepEqual(await view(db,pc,t0+min),{vinted:{state:'on'}})
  assert.equal((await view(db,pc,t0+partsPace.learn+1000)).phone.state,'off')
  // Des appels serrés : une écriture au plus toutes les deux minutes, et rien n'est perdu à l'écran.
  forgetParts();await notePart(db,pc,{action:'rival_next'},{wait:60},t0+3*min);const before=count.writes
  for(let k=1;k<=20;k++)await notePart(db,pc,{action:'rival_next'},{wait:60},t0+3*min+k*5000)
  assert.equal(count.writes,before);await notePart(db,pc,{action:'rival_next'},{wait:60},t0+6*min);assert.equal(count.writes,before+1)
  assert.equal(saved.get(partsKey).seen.vps.phone.at,iso(t0+1000),'l’autre robot est gardé')
})

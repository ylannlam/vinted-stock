import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {memoryLevel,memoryReport,memoryStatus,validWatchToken} from './server-memory.js'

const calm={total:2900,available:900,swapTotal:4096,swapFree:4000,pressure:0}

test('le serveur est « saturé » dès que la mémoire manque, que l’échange se remplit ou que les programmes attendent',()=>{
  assert.equal(memoryLevel(calm),'ok')
  assert.equal(memoryLevel({...calm,available:200}),'saturated')
  assert.equal(memoryLevel({...calm,swapFree:1600}),'ok')
  assert.equal(memoryLevel({...calm,swapFree:300}),'saturated')
  assert.equal(memoryLevel({...calm,pressure:6.2}),'saturated')
  assert.equal(memoryLevel({...calm,swapTotal:0,swapFree:0}),'ok')
})

test('une mesure trop ancienne ou absente ne déclenche aucune alerte',()=>{
  const now=Date.parse('2026-12-12T10:00:00Z'),tight={...calm,available:100}
  assert.equal(memoryStatus(null,now).level,'unknown')
  assert.equal(memoryStatus({...tight,at:'2026-12-12T09:30:00Z'},now).level,'unknown')
  assert.deepEqual(memoryStatus({...tight,at:'2026-12-12T09:55:00Z'},now),
    {level:'saturated',total:2900,available:100,swapUsed:96,swapTotal:4096,pressure:0,at:'2026-12-12T09:55:00Z'})
})

test('la mesure reçue est contrôlée et le jeton comparé à son empreinte',()=>{
  const at=new Date('2026-12-12T10:00:00Z')
  assert.deepEqual(memoryReport({...calm,pressure:1.234},at),{...calm,pressure:1.23,at:at.toISOString()})
  for(const bad of [{},{...calm,total:0},{...calm,available:5000},{...calm,swapFree:'1'},{...calm,total:1.5}])assert.throws(()=>memoryReport(bad))
  const token='a'.repeat(43),hash=createHash('sha256').update(token).digest('hex')
  assert.equal(validWatchToken('Bearer svmem_'+token,hash),true)
  assert.equal(validWatchToken('Bearer svmem_'+'b'.repeat(43),hash),false)
  assert.equal(validWatchToken('Bearer svpc_'+token,hash),false)
  assert.equal(validWatchToken(undefined,hash),false)
})

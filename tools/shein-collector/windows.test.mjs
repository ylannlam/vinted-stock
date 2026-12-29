import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {windowOpener} from './collector.mjs'

// 29/12/2026 : trois fenêtres demandées ensemble recevaient toutes la première ouverte. Deux restaient à l'écran pour rien
// à chaque tour, et trois lectures se disputaient la même fenêtre.
test('trois fenêtres demandées ensemble : trois fenêtres différentes, aucune en trop',{timeout:60000},async()=>{
  const context=await chromium.launchPersistentContext('',{executablePath:process.env.GUIDE_BROWSER||chromium.executablePath(),headless:true})
  try{
    const tab=context.pages()[0]||await context.newPage(),ready=[]
    const extra=windowOpener(context,tab,async page=>{ready.push(page)})
    const opened=await Promise.all([extra(),extra(),extra()])
    assert.equal(new Set(opened).size,3)
    assert.ok(!opened.includes(tab))
    assert.equal(context.pages().length,4)
    assert.deepEqual(ready,opened)
    // Une ouverture ratée n'empêche pas la suivante.
    const refused=windowOpener({waitForEvent:()=>new Promise(()=>{}),newCDPSession:async()=>{throw Error('refusée')}},tab)
    await assert.rejects(refused(),/refusée/)
    await assert.rejects(refused(),/refusée/)
    await Promise.all(opened.map(page=>page.close()))
    const again=await extra()
    assert.equal(context.pages().length,2);assert.ok(!again.isClosed())
  }finally{await context.close()}
})

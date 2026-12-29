import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises'
import {randomUUID,randomBytes} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {validateCollection} from '../../server/collector.js'

test('Windows worker resends the same pending result after a lost receipt and confirms the photos only after acknowledgement',async()=>{
  const tmp=await mkdtemp(path.join(os.tmpdir(),'collector-replay-'))
  const profile=path.join(tmp,'Opera Software','Opera GX Stable'),data=path.join(tmp,'data')
  const sku='test-replay',url='https://fr.shein.com/Fiche-p-12345.html',photo='https://img.ltwebstatic.com/replay.webp'
  const job={id:randomUUID(),lease:randomUUID(),expected_sku:sku,expected_supplier_id:'12345',input:url}
  let context
  try{
    await mkdir(profile,{recursive:true});await mkdir(data)
    context=await chromium.launchPersistentContext(profile,{headless:true,
      ...(process.env.GUIDE_BROWSER?{executablePath:process.env.GUIDE_BROWSER}:{channel:'chrome'}),args:['--remote-debugging-port=0']})
    await context.route('**/*',r=>r.request().url()===url?r.fulfill({contentType:'text/html; charset=utf-8',body:
      '<h1>Robe test</h1><button aria-label="Copier le SKU test-replay">SKU</button><h2>Couleur : Noir</h2>'+
      '<strong id="productMainPriceId">20 EUR</strong><img alt="Robe test - Noir - Vue 1" src="'+photo+'">'+
      '<section role="radiogroup" aria-label="Taille"><button role="radio" id="option">S</button></section>'+
      '<table aria-label="Mesures produits"><tr><th>Taille</th><th>Buste (cm)</th></tr><tr><td>S</td><td>82</td></tr></table>'+
      '<script>option.onclick=()=>{option.setAttribute("aria-checked","true");productMainPriceId.textContent="18 EUR"}</script>'}):r.abort())
    const token='svpc_'+randomUUID()+'.'+randomBytes(32).toString('base64url')
    await writeFile(path.join(data,'connection.json'),JSON.stringify({token}))
    const mock=path.join(tmp,'test-api.cjs'),events=path.join(tmp,'events.jsonl')
    await writeFile(mock,`const fs=require('node:fs')
global.fetch=async(url,req)=>{
  if(url!=='https://stock-site.stock-vinted-bd46f562da6a-pc.workers.dev/api/collector')throw Error('Unexpected request')
  const body=JSON.parse(req.body)
  fs.appendFileSync(process.env.TEST_EVENTS,JSON.stringify(body)+'\\n')
  if(body.action==='complete'&&process.env.TEST_LOSE_RECEIPT==='yes')process.exit(21)
  const data=body.action==='claim'?{paused:false,job:JSON.parse(process.env.TEST_JOB)}:
    body.action==='complete'?{saved:true,product_id:process.env.TEST_JOB_ID}:{}
  return Response.json(data)
}`)
    const run=lost=>promisify(execFile)(process.execPath,['--require',mock,fileURLToPath(new URL('./collector.mjs',import.meta.url)),'--once','--opera'],{
      windowsHide:true,timeout:45000,env:{...process.env,APPDATA:tmp,STOCK_SHEIN_DATA_DIR:data,TEST_EVENTS:events,
        TEST_JOB:JSON.stringify(job),TEST_JOB_ID:job.id,TEST_LOSE_RECEIPT:lost?'yes':'no'}})
    await assert.rejects(run(true),e=>e.code===21)
    const pending=JSON.parse(await readFile(path.join(data,'pending.json'),'utf8'))
    const result=validateCollection(pending.result,job)
    assert.deepEqual(result.photos,[photo]);assert.equal(result.price,20);assert.equal(result.sizes[0].price,18)
    assert.equal(result.sizes[0].measures[0].value,'82 cm')
    const second=await run(false)
    assert.match(second.stdout,/Fiche enregistrée sur le site\./);assert.match(second.stdout,/Photos lues : 1/)
    const requests=(await readFile(events,'utf8')).trim().split('\n').map(line=>JSON.parse(line))
    assert.equal(requests.filter(r=>r.action==='claim').length,1)
    assert.deepEqual(requests.filter(r=>r.action==='complete'),[pending,pending])
    await assert.rejects(readFile(path.join(data,'pending.json')),{code:'ENOENT'})
  }finally{await context?.close();await rm(tmp,{recursive:true,force:true,maxRetries:3})}
})

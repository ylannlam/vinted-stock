import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, rm} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {chromium} from 'playwright-core'
import {openOperaTab} from './opera-session.mjs'
import {collect} from './collector.mjs'
import {validateCollection} from '../../server/collector.js'
import {measuresForSize} from '../../src/lib/library.js'

test('Windows robot shares the Opera session, collects five garment rows and closes only its tab', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'robot-gx-test-'))
  let context, session
  try {
    await assert.rejects(openOperaTab(chromium, dir), /opera:\/\/inspect/)
    context = await chromium.launchPersistentContext(dir, {
      ...(process.env.GUIDE_BROWSER ? {executablePath: process.env.GUIDE_BROWSER} : {channel: 'chrome'}),
      headless: true, args: ['--remote-debugging-port=0']
    })
    const original = await context.newPage()
    const url = 'https://fr.shein.com/Test-p-42973367.html'
    await original.route(url, route => route.fulfill({body: 'Onglet déjà ouvert',contentType:'text/plain; charset=utf-8'}))
    await original.goto(url)
    await original.evaluate(() => localStorage.setItem('test-session', 'session-simulee'))
    const initialPages = context.pages()
    session = await openOperaTab(chromium, dir)
    const clicks=[]
    await session.page.context().exposeBinding('recordTestSize',({page},size)=>clicks.push({page,size}))
    const options = ['34 (XS)', '36 (S)', '38 (M)', '40/42 (L)', '44 (XL)']
    const headers = ['Carrure', 'Tour de poitrine', 'Tour de taille', 'Tour de hanches', 'Longueur']
    const rows = [
      ['34','XS',44,79,65,87,153], ['36','S',45,83,69,91,155], ['38','M',46,87,73,95,157],
      ['40/42','L',47,93,79,101,159], ['44','XL',48,99,85,107,161]
    ]
    // Product data is served only to the new robot tab. No request goes to SHEIN.
    const html = `<h1>Robe de test</h1><button aria-label="Copier le SKU robe-test">SKU</button>
      <h2>Couleur : Bleu</h2><strong id="productMainPriceId">40,00 €</strong>
      <section role="radiogroup" aria-label="Taille">${options.map(s=>'<button role="radio" aria-checked="false">'+s+'</button>').join('')}</section>
      <button id="openGuide">Guide des tailles</button>
      <dialog><h2>Guide des tailles</h2><span style="background:#222;color:white">CM</span><span>IN</span>
      <button id="garment" role="tab" aria-selected="false">Mesures produits</button>
      <button id="bodyTab" role="tab" aria-selected="true">Mesures corps</button>
      <table><thead><tr>${['FR','Taille',...headers].map(h=>'<th>'+h+'</th>').join('')}</tr></thead>
      <tbody id="dataRows"><tr><td>38</td><td>M</td><td>20</td><td>200</td><td>200</td><td>200</td><td>200</td></tr></tbody></table>
      <button id="closeGuide">Fermer</button></dialog>
      <script>
        const dialog=document.querySelector('dialog')
        openGuide.onclick=()=>setTimeout(()=>dialog.showModal(),2400)
        garment.onclick=()=>{
          garment.setAttribute('aria-selected','true')
          bodyTab.setAttribute('aria-selected','false')
          setTimeout(()=>dataRows.innerHTML=${JSON.stringify(rows.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join(''))},450)
        }
        closeGuide.onclick=()=>dialog.close()
        document.querySelectorAll('[role=radio]').forEach(button=>button.onclick=()=>{
          window.recordTestSize(button.textContent)
          document.querySelectorAll('[role=radio]').forEach(b=>b.setAttribute('aria-checked','false'))
          button.setAttribute('aria-checked','true')
        })
      </script>`
    await session.page.context().route('**/*', route => route.request().url() === url
      ? route.fulfill({contentType:'text/html; charset=utf-8',body:html}) : route.abort())
    const job = {input:url, expected_supplier_id:'42973367', expected_sku:'robe-test'}
    const start = performance.now()
    const result = await collect(session.page, job)
    t.diagnostic('Cinq tailles sans signal de prix : '+((performance.now()-start)/1000).toFixed(2)+' s')
    assert.equal(result.error, undefined)
    const saved = validateCollection(result, job)
    assert.deepEqual(saved.sizes.map(s=>s.size), options)
    assert.deepEqual(saved.sizes.map(s=>s.price),options.map(()=>40))
    assert.deepEqual(clicks.map(x=>x.size).sort(),[...options].sort())
    assert.equal(new Set(clicks.map(x=>x.page)).size,2)
    for (const [i,row] of rows.entries()) {
      const expected = headers.map((name,j)=>({name,value:row[j+2]+' cm'}))
      assert.deepEqual(measuresForSize(saved, options[i]), expected)
      assert.deepEqual(measuresForSize(saved, row[1]), expected)
    }
    assert.equal(await session.page.evaluate(()=>localStorage.getItem('test-session')), 'session-simulee')
    await session.close()
    session = null
    assert.deepEqual(context.pages(), initialPages)
    assert.equal(await original.locator('body').innerText(), 'Onglet déjà ouvert')
  } finally {
    await session?.close()
    await context?.close()
    await rm(dir, {recursive:true,force:true,maxRetries:4})
  }
})

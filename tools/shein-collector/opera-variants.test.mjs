import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {measuresForSize} from '../../src/lib/library.js'
import {validateCollection} from '../../server/collector.js'

test('installed browser extension reads the owned product tab and separates sizes, garment and body charts',async()=>{
  const dir=fileURLToPath(new URL('../../extensions/shein/',import.meta.url))
  const profile=await mkdtemp(path.join(os.tmpdir(),'stock-guide-test-'))
  let ctx
  try{
    ctx=await chromium.launchPersistentContext(profile,{
      ...(process.env.GUIDE_BROWSER?{executablePath:process.env.GUIDE_BROWSER}:{channel:'chromium'}),
      headless:true,ignoreDefaultArgs:['--disable-extensions'],args:['--disable-extensions-except='+dir,'--load-extension='+dir]
    })
    const worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:10000})
    const page=await ctx.newPage()
    const url='https://fr.shein.com/Test-p-42973367.html',sku='fixture-dress'
    // All values are synthetic. This test never loads the user's browsing profile.
    await ctx.route('https://fr.shein.com/**',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:
      '<h1>Robe de test</h1><button aria-label="Copier le SKU fixture-dress">Copier</button><h2>Couleur : Bleu</h2><strong id="productMainPriceId">40,00 €</strong>'+
      '<section role="radiogroup" aria-label="Taille"><button role="radio" aria-checked="false">38 (M)</button><button role="radio" aria-checked="false">40 (L)</button></section>'+
      '<span id="guide">Guide des tailles</span><dialog aria-label="Guide des tailles"><h2>Guide des tailles</h2><button role="tab" id="garment" aria-selected="false">Mesures du produit</button>'+
      '<table aria-label="Mesures du corps"><tr><th>Taille</th><th>Buste (cm)</th></tr><tr><td>M</td><td>210</td></tr></table>'+
      '<table aria-label="Mesures du produit" id="chart" hidden><tr><th>Mesures (cm)</th><th>M</th><th>L</th></tr><tr><td>Buste</td><td>88</td><td>96</td></tr><tr><td>Longueur</td><td>139</td><td>141</td></tr></table><button id="leave">Fermer</button></dialog>'+
      '<script>guide.onclick=()=>document.querySelector("dialog").showModal();garment.onclick=()=>{chart.hidden=false;garment.setAttribute("aria-selected","true")};leave.onclick=()=>document.querySelector("dialog").close();document.querySelectorAll("[role=radio]").forEach((el,i)=>el.onclick=()=>{document.querySelectorAll("[role=radio]").forEach(b=>b.setAttribute("aria-checked","false"));el.setAttribute("aria-checked","true");setTimeout(()=>productMainPriceId.textContent=i?"44,00 €":"42,00 €",350)});</script>'}))
    await page.goto(url)
    const extension=await ctx.newPage()
    await extension.goto(new URL('popup.html',worker.url()).href)
    const collect=()=>extension.evaluate(async url=>{
      const {readSheinPage}=await import('./extract.mjs')
      const {collectBrowserVariants}=await import('./browser-variants.js')
      const [tab]=await chrome.tabs.query({url})
      const run=async(func,arg)=>(await chrome.scripting.executeScript({target:{tabId:tab.id},func,args:arg===undefined?[]:[arg]}))[0].result
      return collectBrowserVariants(run,await run(readSheinPage))
    },url)
    const result=await collect()
    assert.equal(result.error,undefined)
    const saved=validateCollection(result,{expected_sku:sku,expected_supplier_id:'42973367'})
    assert.deepEqual(saved.sizes.map(s=>s.price),[42,44])
    assert.deepEqual(measuresForSize(saved,'M'),[{name:'Buste',value:'88 cm'},{name:'Longueur',value:'139 cm'}])
    assert.deepEqual(measuresForSize(saved,'L'),[{name:'Buste',value:'96 cm'},{name:'Longueur',value:'141 cm'}])
    // Transcribed from the French screenshot of product 42973367; prices below are test data.
    const options=['34 (XS)','36 (S)','38 (M)','40/42 (L)','44 (XL)']
    const attributes=['Carrure','Tour de poitrine','Tour de taille','Tour de hanches','Longueur']
    const chart=[
      ['34','XS',44,79,65,87,153],['36','S',45,83,69,91,155],
      ['38','M',46,87,73,95,157],['40/42','L',47,93,79,101,159],['44','XL',48,99,85,107,161]
    ]
    await page.setContent(
      '<h1>Robe de test</h1><button aria-label="Copier le SKU fixture-dress">Copier</button><h2>Couleur : Bleu</h2><strong id="productMainPriceId">40,00 €</strong>'+
      '<section role="radiogroup" aria-label="Taille">'+options.map(v=>'<button role="radio" aria-checked="false">'+v+'</button>').join('')+'</section>'+
      '<button id="guide">Guide des tailles</button><dialog><h2>Guide des tailles</h2><div>Changer vers <span>FR Taille</span> <span style="background:#222;color:white">CM</span> <span>IN</span></div>'+
      '<div>Type de coupe · Droit</div><div>Élasticité · Moyen</div><div><span id="garment">Mesures produits</span> <span id="bodyTab" style="border-bottom:3px solid">Mesures corps</span></div>'+
      '<table><thead><tr>'+['FR','Taille',...attributes].map(v=>'<th>'+v+'</th>').join('')+'</tr></thead>'+
      '<tbody id="bodyRows"><tr><td>38</td><td>M</td><td>20</td><td>200</td><td>200</td><td>200</td><td>200</td></tr></tbody>'+
      '<tbody id="productRows" hidden>'+chart.map(row=>'<tr>'+row.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table><button id="leave">Fermer</button></dialog>'+
      '<script>guide.onclick=()=>document.querySelector("dialog").showModal();garment.onclick=()=>{bodyRows.hidden=true;productRows.hidden=false;bodyTab.style.border="none";garment.style.borderBottom="3px solid"};leave.onclick=()=>document.querySelector("dialog").close();document.querySelectorAll("[role=radio]").forEach(el=>el.onclick=()=>{document.querySelectorAll("[role=radio]").forEach(b=>b.setAttribute("aria-checked","false"));el.setAttribute("aria-checked","true")});</script>')
    const screenshotResult=await collect()
    assert.equal(screenshotResult.error,undefined)
    const product=validateCollection(screenshotResult,{expected_sku:sku,expected_supplier_id:'42973367'})
    assert.deepEqual(product.sizes.map(s=>s.size),options)
    for(const [index,row] of chart.entries()){
      const expected=attributes.map((name,i)=>({name,value:row[i+2]+' cm'}))
      assert.deepEqual(measuresForSize(product,options[index]),expected)
      assert.deepEqual(measuresForSize(product,row[1]),expected)
    }
  }finally{if(ctx)await ctx.close();await rm(profile,{recursive:true,force:true,maxRetries:3})}
})

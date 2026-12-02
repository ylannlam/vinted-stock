import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {collect} from './collector.mjs'

// Local rendered pages only. Elapsed time is diagnostic, not a pass/fail threshold.
test('four size prices remain correct when the guide opens directly on the garment table',async t=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage()
    page.on('pageerror',e=>t.diagnostic(e.message))
    const url='https://fr.shein.com/Test-p-260326280.html', sku='sz25092515429445540'
    const sizes=['S','M','L','XL'],prices=['15,99','15,99','16,49','16,49']
    const guide='<dialog><h2>Guide des tailles</h2><table aria-label="Mesures produits"><tr><th>Taille</th><th>Buste (cm)</th></tr>'+
      sizes.map((s,i)=>'<tr><td>'+s+'</td><td>'+(85+i*4)+'</td></tr>').join('')+'</table><button onclick="this.parentNode.close()">Fermer</button></dialog>'
    const html='<h1>Robe de test</h1><h2>Couleur : Bleu</h2><button aria-label="Copier le SKU '+sku+'">SKU</button>'+
      '<strong id="productMainPriceId">15,99 €</strong><section role="radiogroup" aria-label="Taille">'+
      sizes.map(s=>'<button role="radio" aria-checked="false">'+s+'</button>').join('')+'</section>'+
      '<button id="guide">Guide des tailles</button>'+guide+'<script>'+
      'guide.onclick=()=>setTimeout(()=>document.querySelector("dialog").showModal(),100);'+
      'const buttons=[...document.querySelectorAll("[role=radio]")];buttons.forEach((b,i)=>b.onclick=()=>{'+
      'buttons.forEach(x=>x.setAttribute("aria-checked",String(x===b)));productMainPriceId.setAttribute("aria-busy","true");'+
      'setTimeout(()=>{productMainPriceId.textContent='+JSON.stringify(prices)+'[i]+" €";productMainPriceId.setAttribute("aria-busy","false")},i===2?1100:120)});</script>'
    await page.context().route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}))
    const start=performance.now()
    const result=await collect(page,{input:url,expected_sku:sku,expected_supplier_id:'260326280'})
    t.diagnostic('Collecte des quatre tailles : '+((performance.now()-start)/1000).toFixed(2)+' s')
    assert.equal(result.error,undefined)
    assert.deepEqual(result.sizes.map(v=>Number(v.quote?.price)),[15.99,15.99,16.49,16.49])
    assert.deepEqual(result.sizes.map(v=>v.measures?.[0]?.value),['85 cm','89 cm','93 cm','97 cm'])
  }finally{await browser.close()}
})

test('a late garment guide and a silent delayed size price are both retained',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage()
    const input='https://fr.shein.com/Test-p-42973367.html'
    await page.context().route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:
      '<h1>Robe de test</h1><h2>Couleur : Bleu</h2><button aria-label="Copier le SKU sz12345678">SKU</button>'+
      '<strong id="productMainPriceId">15,99 €</strong><section role="radiogroup" aria-label="Taille">'+
      '<button role="radio" aria-checked="false" id="size">L</button></section>'+
      '<dialog id="chart"><h2>Guide des tailles</h2><table aria-label="Mesures produits"><tr><th>Taille</th><th>Buste (cm)</th></tr>'+
      '<tr><td>L</td><td>99</td></tr></table><button onclick="chart.close()">Fermer</button></dialog>'+
      '<script>size.onclick=()=>{size.setAttribute("aria-checked","true");'+
      'setTimeout(()=>productMainPriceId.textContent="18,49 €",1200);'+
      'setTimeout(()=>{const b=document.createElement("button");b.textContent="Guide des tailles";b.onclick=()=>chart.showModal();document.body.append(b)},400)};</script>'}))
    const data=await collect(page,{input,expected_supplier_id:'42973367',expected_sku:'sz12345678'})
    assert.equal(Number(data.sizes[0].quote.price),18.49)
    assert.equal(data.sizes[0].measures[0].value,'99 cm')
  }finally{await browser.close()}
})

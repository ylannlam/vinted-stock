import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {collect} from './collector.mjs'

const job={input:'https://fr.shein.com/Test-p-42973367.html',expected_supplier_id:'42973367',expected_sku:'sz1234567890'}
const fixture='<h1>Robe test</h1><h2>Couleur : Bleu</h2><button aria-label="Copier le SKU sz1234567890">SKU</button>'+
  '<strong id="productMainPriceId">20,00 €</strong><section role="radiogroup" aria-label="Taille">'+
  ['S','M','L','XL'].map(s=>'<button role="radio" aria-checked="false">'+s+'</button>').join('')+'</section>'+
  '<table aria-label="Mesures produits"><tr><th>Taille</th><th>Buste (cm)</th></tr>'+
  ['S','M','L','XL'].map((s,i)=>'<tr><td>'+s+'</td><td>'+(80+5*i)+'</td></tr>').join('')+'</table>'+
  '<script>const bs=[...document.querySelectorAll("[role=radio]")];bs.forEach((b,i)=>b.onclick=()=>{bs.forEach(x=>x.setAttribute("aria-checked",String(x===b)));'+
  'productMainPriceId.setAttribute("aria-busy","true");setTimeout(()=>{productMainPriceId.textContent=(20+i)+",00 €";productMainPriceId.setAttribute("aria-busy","false")},200)});</script>'

test('reads four sizes in the same product tab and leaves the original tab open',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const ctx=await browser.newContext(),original=await ctx.newPage(),page=await ctx.newPage()
    let extraLoads=0
    await ctx.route('**/*',r=>{
      const main=r.request().frame().page()===page
      if(!main)extraLoads++
      return r.fulfill({contentType:'text/html; charset=utf-8',body:main?fixture:fixture.replace('Bleu','Rose')})
    })
    const result=await collect(page,job)
    assert.equal(extraLoads,0)
    assert.deepEqual(result.sizes.map(s=>Number(s.quote.price)),[20,21,22,23])
    assert.deepEqual(result.sizes.map(s=>s.measures[0].value),['80 cm','85 cm','90 cm','95 cm'])
    assert.deepEqual(ctx.pages(),[original,page])
  }finally{await browser.close()}
})

test('a challenge during size selection stops collection and keeps the product tab for the user',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const ctx=await browser.newContext(),page=await ctx.newPage()
    await ctx.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:fixture.replace('productMainPriceId.setAttribute("aria-busy","true");','document.body.innerHTML="<h1>Security verification</h1>";return;')}))
    const result=await collect(page,job)
    assert.equal(result.error,'human_check')
    assert.equal(ctx.pages().length,1)
    assert.equal(await page.locator('h1').innerText(),'Security verification')
    assert.equal(result.sizes,undefined)
  }finally{await browser.close()}
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {collect} from './collector.mjs'

test('one product load reads every size while analytics hangs and a real price response is late',async t=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const ctx=await browser.newContext(),page=await ctx.newPage()
    const job={input:'https://fr.shein.com/Test-p-183096586.html',expected_supplier_id:'183096586',expected_sku:'szTEST123456'}
    const sizes=['S','M','L','XL'],prices=[16,16,19,21]
    let loads=0
    const html='<h1>Robe test</h1><h2>Couleur : Bleu</h2><button aria-label="Copier le SKU szTEST123456">SKU</button>'+
      '<strong id="productMainPriceId">16,00 €</strong><section role="radiogroup" aria-label="Taille">'+
      sizes.map(s=>'<button role="radio" aria-checked="false">'+s+'</button>').join('')+'</section>'+
      '<table aria-label="Mesures produits"><tr><th>Taille</th><th>Buste (cm)</th></tr>'+
      sizes.map((s,i)=>'<tr><td>'+s+'</td><td>'+(85+4*i)+'</td></tr>').join('')+'</table>'+
      '<script>const bs=[...document.querySelectorAll("[role=radio]")];bs.forEach((b,i)=>b.onclick=async()=>{'+
      'bs.forEach(x=>x.setAttribute("aria-checked",String(x===b)));'+
      'fetch("https://www.google-analytics.com/g/collect?i="+i).catch(()=>{});'+
      'const value=await fetch("/size-price?i="+i).then(r=>r.text());productMainPriceId.textContent=value+",00 €"});</script>'
    await ctx.route('**/*',async r=>{
      const u=new URL(r.request().url())
      if(u.hostname==='www.google-analytics.com')return
      if(u.pathname==='/size-price'){
        const i=Number(u.searchParams.get('i'))
        if(i===2)await new Promise(resolve=>setTimeout(resolve,2400))
        return r.fulfill({body:String(prices[i])})
      }
      loads++
      return r.fulfill({contentType:'text/html; charset=utf-8',body:html})
    })
    const timings={}
    const start=performance.now(),data=await collect(page,job,timings)
    const quotes=data.sizes.map(s=>s.quote?Number(s.quote.price):null)
    t.diagnostic('Secondes '+((performance.now()-start)/1000).toFixed(2)+', pages '+loads+', prix '+JSON.stringify(quotes))
    assert.deepEqual(quotes,prices)
    assert.deepEqual(data.sizes.map(s=>s.measures[0].value),['85 cm','89 cm','93 cm','97 cm'])
    assert.equal(loads,1)
    assert.deepEqual([timings.prices,timings.priceTotal,timings.measures,timings.measureTotal],[4,4,4,4])
    assert.ok(timings.sizesMs>=2400&&timings.guideMs>=0)
  }finally{await browser.close()}
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {collect} from './collector.mjs'
import {validateCollection} from '../../server/collector.js'
import {measuresForSize,salePriceOf} from '../../src/lib/library.js'

// Synthetic prices and measurements for a two-piece set. No access to SHEIN or to a user profile.
test('a pasted product URL collects the displayed price and garment measurements for each size',async()=>{
  const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||'chrome',headless:true})
  try{
    const page=await browser.newPage()
    const input='https://fr.shein.com/Test-p-466948305.html'
    const job={input,expected_supplier_id:'466948305',expected_sku:'sz260428162327273415577'}
    await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:
      '<h1>Ensemble deux pièces</h1><button aria-label="Copier le SKU sz260428162327273415577">SKU</button>'+
      '<h2>Couleur : Vert</h2><strong id="productMainPriceId" aria-label="30,00 €">30,00 €</strong><section role="radiogroup" aria-label="Taille">'+
      ['0XL','1XL','2XL'].map((s,i)=>'<button role="radio" aria-checked="false" '+(i===2?'disabled':'')+'>'+s+'</button>').join('')+
      '</section><span id="guide">Guide des tailles</span><dialog aria-label="Guide des tailles"><h2>Guide des tailles</h2>'+
      '<button role="tab" id="bodyTab" aria-selected="true">Mesures du corps</button><button role="tab" id="garment" aria-selected="false">Mesures du produit</button><span class="unit-active">cm</span>'+
      '<table aria-label="Mesures du corps"><tr><th>Taille</th><th>Buste</th></tr><tr><td>0XL</td><td>199</td></tr></table>'+
      '<table id="product" aria-label="Mesures du produit" hidden><tr><th>Taille</th><th>Haut · Poitrine</th><th>Pantalon · Longueur</th></tr>'+
      '<tr><td>0XL</td><td>105</td><td>98</td></tr><tr><td>1XL</td><td>111</td><td>100</td></tr></table><button id="closeBtn">Fermer</button></dialog>'+
      '<script>guide.onclick=()=>document.querySelector("dialog").showModal();closeBtn.onclick=()=>document.querySelector("dialog").close();'+
      'garment.onclick=()=>{garment.setAttribute("aria-selected","true");bodyTab.setAttribute("aria-selected","false");product.hidden=false};'+
      'document.querySelectorAll("[role=radio]").forEach((el,i)=>el.onclick=()=>{document.querySelectorAll("[role=radio]").forEach(b=>b.setAttribute("aria-checked","false"));el.setAttribute("aria-checked","true");'+
      'setTimeout(()=>productMainPriceId.textContent=i?"44,50 €":"32,10 €",700)});</script>'}))
    const raw=await collect(page,job)
    assert.equal(raw.error,undefined)
    const item=validateCollection(raw,job)
    assert.equal(item.price,30)
    assert.deepEqual(item.sizes.map(s=>s.price),[32.1,44.5,undefined])
    assert.deepEqual(measuresForSize(item,'1XL'),[{name:'Haut · Poitrine',value:'111 cm'},{name:'Pantalon · Longueur',value:'100 cm'}])
    assert.equal(measuresForSize(item,'0XL')[0].value,'105 cm')
    assert.deepEqual(measuresForSize(item,'XL'),[])
    assert.equal(salePriceOf(item,{tiers:[{max:35,price:49},{max:50,price:69}]},'1XL').price,69)
    assert.equal(salePriceOf({...item,sale_price:59},null,'1XL').price,59)
    for(const quote of [{size:'0XL',currency:'EUR',price:12,display:'12 €'},{size:'1XL',currency:'EUR',price:12,display:'24 €'},{size:'1XL',currency:'USD',price:12,display:'12 $'}]){
      assert.equal(validateCollection({...raw,sizes:[{...raw.sizes[1],quote}]},job).sizes[0].price,undefined)
    }
  }finally{await browser.close()}
})

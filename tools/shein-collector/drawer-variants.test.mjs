import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {collect} from './collector.mjs'

// Local fixture for SHEIN's size drawer. Its unit switch is outside the table
// section, the close control has only an icon, and the body chart updates late.
test('reads the price buttons independently of the size drawer and waits for garment rows', async () => {
  const browser = await chromium.launch({channel:'chrome', headless:true})
  try {
    const page = await browser.newPage()
    const job = {input:'https://fr.shein.com/Test-p-12345.html', expected_supplier_id:'12345', expected_sku:'sz123456789'}
    const html = `<h1>Robe test</h1><h2>Couleur : Bordeaux</h2><button aria-label="Copier le SKU sz123456789">SKU</button>
      <strong id="productMainPriceId">20,00 EUR</strong>
      <div role="radiogroup" aria-label="Taille"><button role="radio">36 (S)</button><button role="radio">38 (M)</button></div>
      <button id="openGuide">Guide des tailles</button>
      <div class="sui-drawer__ctn" style="position:fixed;inset:0;background:white;z-index:5" hidden>
        <button class="sui-drawer__close-btn"><svg></svg></button>
        <div class="bsc-size-guide__dialog"><div class="bsc-size-unit-switch"><li class="unit-active">CM</li><li>IN</li></div>
          <div class="bsc-size-guide__feature SizeTable">
            <div class="bsc-common-size-table__top_tabs"><div id="garmentTab">Mesures produits</div><div class="active" id="bodyTab">Mesures corps</div></div>
            <table><tr><th>FR</th><th>Taille</th><th>Buste</th></tr>
            <tr><td>36</td><td>S</td><td id="small">120</td></tr><tr><td>38</td><td>M</td><td id="medium">126</td></tr></table>
          </div></div></div>
      <script>
        const drawer = document.querySelector('.sui-drawer__ctn')
        openGuide.onclick = () => drawer.hidden = false
        drawer.querySelector('button').onclick = () => drawer.hidden = true
        garmentTab.onclick = () => {
          bodyTab.className = ''; garmentTab.className = 'active'
          setTimeout(() => {small.textContent = '84'; medium.textContent = '90'}, 350)
        }
        const buttons = [...document.querySelectorAll('[role=radio]')]
        buttons.forEach((b,i) => b.onclick = () => {
          buttons.forEach(x => x.setAttribute('aria-checked', String(x === b)))
          productMainPriceId.textContent = i ? '24,50 EUR' : '21,00 EUR'
        })
      </script>`
    await page.route('**/*', route => route.fulfill({contentType:'text/html; charset=utf-8', body:html}))
    const result = await collect(page,job)
    assert.equal(result.error,undefined)
    assert.deepEqual(result.sizes.map(s => Number(s.quote?.price)), [21,24.5])
    assert.deepEqual(result.sizes.map(s => s.measures), [[{name:'Buste',value:'84 cm'}],[{name:'Buste',value:'90 cm'}]])
    assert.equal(await page.locator('.sui-drawer__ctn').isVisible(),false)
  } finally { await browser.close() }
})

test('a size hidden behind an overlay cannot turn the base price into a size quote', async () => {
  const browser = await chromium.launch({channel:'chrome', headless:true})
  try {
    const page = await browser.newPage()
    const input = 'https://fr.shein.com/Test-p-12345.html'
    await page.route('**/*', route => route.fulfill({contentType:'text/html; charset=utf-8', body:
      '<h1>Robe test</h1><h2>Couleur : Noir</h2><button aria-label="Copier le SKU sz123456789">SKU</button>'+
      '<strong id="productMainPriceId">20 EUR</strong><section role="radiogroup" aria-label="Taille"><button role="radio">S</button></section>'+
      '<div style="position:fixed;inset:0;background:white"></div>'}))
    const result = await collect(page,{input,expected_supplier_id:'12345',expected_sku:'sz123456789'})
    assert.equal(result.error,'size_readings_missing')
    assert.equal(result.sizes,undefined)
  } finally { await browser.close() }
})

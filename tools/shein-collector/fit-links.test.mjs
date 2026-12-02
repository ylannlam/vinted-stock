import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {collect} from './collector.mjs'
import {readSheinPage} from './extract.mjs'
import {validateCollection} from '../../server/collector.js'

const sku='sz260112180061093070148',url='https://fr.shein.com/Elenzga-p-398034287.html'
const labels=['36 (S)','38 (M)','40/42 (L)','44 (XL)']
const other='https://fr.shein.com/Autre-coupe-p-999999.html'
const html='<h1>Robe Elenzga</h1><div data-testid="product-sku">SKU : '+sku+'</div><h2>Couleur : Vert</h2>'+
  '<strong id="productMainPriceId">32 EUR</strong><section role="radiogroup" aria-label="Taille">'+
  '<button class="range" aria-pressed="true">FR Taille</button>'+
  labels.map((s,i)=>'<button role="radio" class="size" aria-checked="'+(i===3)+'">'+s+'</button>').join('')+
  '<button class="range">Tall ›</button><button class="range" role="radio">Curvy</button><button class="range">Petite</button>'+
  '<button class="range">Maternity</button><button class="range">Autre coupe</button>'+
  '<a href="'+other+'"><button role="radio">48 (2XL)</button><span>SKU: Autre</span></a>'+
  '<div hidden><button role="radio">XXS</button></div></section>'+
  '<table aria-label="Mesures produits"><tr><th>Taille</th><th>Buste (cm)</th></tr>'+
  ['S','M','L','XL'].map((l,i)=>'<tr><td>'+l+'</td><td>'+(82+4*i)+'</td></tr>').join('')+'</table>'+
  '<script>globalThis.clicks=[];const buttons=[...document.querySelectorAll(".size")];buttons.forEach((b,i)=>b.onclick=()=>{'+
  'const on=b.getAttribute("aria-checked")==="true";clicks.push(b.textContent);buttons.forEach(n=>n.setAttribute("aria-checked",String(n===b&&!on)));'+
  'setTimeout(()=>productMainPriceId.textContent=(on?25:26+i*2)+" EUR",250)});document.querySelectorAll(".range").forEach(b=>b.onclick=()=>location.href='+JSON.stringify(other)+')</script>'

test('a SKU search that opens a product directly reads four size prices and measurements and never opens a fit',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage(),requests=[]
    await page.route('**/*',r=>{
      requests.push(r.request().url())
      const navigate=r.request().url().includes('/pdsearch/')?'<script>history.replaceState(null,"",'+JSON.stringify(url)+')</script>':''
      return r.fulfill({contentType:'text/html; charset=utf-8',body:navigate+html})
    })
    const job={input:sku,expected_sku:sku}
    const raw=await collect(page,job)
    assert.equal(raw.error,undefined)
    const saved=validateCollection(raw,job)
    assert.equal(saved.price,25)
    assert.deepEqual(saved.sizes.map(s=>s.size),labels)
    assert.deepEqual(saved.sizes.map(s=>s.price),[26,28,30,32])
    assert.deepEqual(saved.sizes.map(s=>s.measures[0].value),['82 cm','86 cm','90 cm','94 cm'])
    assert.deepEqual(await page.evaluate(()=>globalThis.clicks),[labels[3],...labels])
    assert.equal(page.url(),url)
    assert.deepEqual(requests,['https://fr.shein.com/pdsearch/'+sku+'/'])
  }finally{await browser.close()}
})

test('fit navigation cannot become the selected size or a click target, even when labelled like a size',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage()
    await page.route(url,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}))
    await page.goto(url)
    await page.evaluate(()=>document.querySelectorAll('.size').forEach(b=>b.setAttribute('aria-checked','false')))
    const base=await page.evaluate(readSheinPage)
    assert.equal(base.selected_size,'')
    assert.deepEqual(base.sizes.map(s=>s.size),labels)
    assert.deepEqual(await page.evaluate(readSheinPage,{guideSizes:['Tall','Curvy','Petite','Maternity','1XL','2XL','36/38','Taille unique']}),['1XL','2XL','36/38','Taille unique'])
    for(const control of ['Curvy','Tall ›','48 (2XL)','XXS','FR Taille']){
      const handle=await page.evaluateHandle(readSheinPage,{control,sku,url})
      assert.equal(handle.asElement(),null);await handle.dispose()
    }
  }finally{await browser.close()}
})

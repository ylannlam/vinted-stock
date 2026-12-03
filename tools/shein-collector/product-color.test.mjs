import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {collect} from './collector.mjs'
import {readSheinPage} from './extract.mjs'
import {preserveSizeReadings,validateCollection} from '../../server/collector.js'
import {checkVariant} from '../../src/lib/sheinRules.js'

// Public product references from the report. Prices and measurements are fixtures.
const fixtures=[
  {sku:'sz2309147666776887',id:'26551071',field:'Color',color:'Orange',late:false},
  {sku:'sz251112779117464077',id:'379156296',field:'Couleur',color:'Noir',late:true},
]
function spec(sku,field,color){
  return '<table><tbody><tr><th>'+field+'</th><td>'+color+'</td></tr><tr><th>SKU</th><td>'+sku+'</td></tr></tbody></table>'
}
function product(f){
  const content=spec(f.sku,f.field,f.color)
  return '<h1>Robe de test</h1><button aria-label="Copier le SKU '+f.sku+'">SKU</button>'+
    '<strong id="productMainPriceId">20,00 €</strong><section role="radiogroup" aria-label="Taille">'+
    '<button role="radio" aria-checked="false">S</button><button role="radio" aria-checked="false">L</button></section>'+
    '<table aria-label="Mesures produits"><tr><th>Taille</th><th>Buste (cm)</th></tr><tr><td>S</td><td>84</td></tr><tr><td>L</td><td>94</td></tr></table>'+
    '<aside><h2>Couleur : Rose</h2>'+spec('other','Couleur','Rose')+'</aside>'+
    (f.late?'<button id="info" aria-expanded="false">Détails du produit</button><div id="panel"></div>':
      '<h2>Product Details</h2><div class="wrapper"><div>'+content+'</div></div>')+
    '<script>const bs=[...document.querySelectorAll("[role=radio]")];bs.forEach((b,i)=>b.onclick=()=>{bs.forEach(x=>x.setAttribute("aria-checked",String(x===b)));productMainPriceId.textContent=(20+2*i)+",00 €"});'+
    (f.late?'info.onclick=()=>{info.setAttribute("aria-expanded","true");setTimeout(()=>panel.innerHTML='+JSON.stringify(content)+',1100)};':'')+'</script>'
}
test('SKU search saves both product-detail layouts with the exact color, prices and garment measurements',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    for(const f of fixtures){
      const page=await browser.newPage()
      const url='https://fr.shein.com/Test-p-'+f.id+'.html'
      await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:
        r.request().url().includes('/pdsearch/')?'<a href="'+url+'">Robe de test</a>':product(f)}))
      const job={input:f.sku,expected_sku:f.sku}
      const result=await collect(page,job)
      assert.equal(result.error,undefined)
      const saved=validateCollection(result,job)
      assert.deepEqual([saved.supplier_id,saved.supplier_sku,saved.color],[f.id,f.sku,f.color])
      assert.deepEqual(saved.sizes.map(s=>s.price),[20,22])
      assert.deepEqual(saved.sizes.map(s=>s.measures[0].value),['84 cm','94 cm'])
      await page.close()
    }
  }finally{await browser.close()}
})

test('ignores reviews, hidden values, unidentified tables and conflicting product colors',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage(),f=fixtures[0]
    const main='<h1>Robe noire</h1><button aria-label="Copier le SKU '+f.sku+'">SKU</button><strong id="productMainPriceId">20,00 €</strong>'
    const foreign=spec('different','Couleur','Blanc')
    const ignored=foreign+'<section class="customer-reviews"><h3>Couleur : Rose</h3>'+spec(f.sku,'Couleur','Rose')+'</section><div hidden>'+spec(f.sku,'Couleur','Bleu')+'</div>'
    await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:main+ignored}))
    await page.goto('https://fr.shein.com/Test-p-'+f.id+'.html')
    assert.equal((await page.evaluate(readSheinPage)).color,'')
    await page.evaluate(html=>document.body.insertAdjacentHTML('beforeend',html),spec(f.sku,'Couleur','Orange')+spec(f.sku,'Couleur','Vert'))
    assert.equal((await page.evaluate(readSheinPage)).color,'')
  }finally{await browser.close()}
})

test('a confirmed product with no readable color still submits photos, independent size prices and garment measurements',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    for(const [index,f] of fixtures.entries()){
      const page=await browser.newPage()
      const url='https://fr.shein.com/Test-p-'+f.id+'.html'
      const photo='https://img.ltwebstatic.com/'+f.id+'.webp'
      const image=index?'<meta property="og:image" content="'+photo+'">':
        '<div class="product-intro__gallery"><img alt="Robe de test" src="'+photo+'"></div>'
      const html=image+product({...f,late:false}).replace(spec(f.sku,f.field,f.color),'')
      await page.route('**/*',r=>{
        if(r.request().resourceType()==='image')return r.abort()
        return r.fulfill({contentType:'text/html; charset=utf-8',body:r.request().url().includes('/pdsearch/')?'<a href="'+url+'">Robe</a>':html})
      })
      const job=index?{input:url,expected_supplier_id:f.id}:{input:f.sku,expected_sku:f.sku}
      const result=await collect(page,job)
      assert.equal(result.error,undefined)
      assert.equal(result.color_status,'unavailable')
      const saved=validateCollection(result,job)
      assert.deepEqual([saved.supplier_id,saved.supplier_sku,saved.color],[f.id,f.sku,''])
      assert.deepEqual(saved.photos,[photo])
      assert.deepEqual(saved.sizes.map(s=>[s.size,s.price,s.measures[0].value]),[['S',20,'84 cm'],['L',22,'94 cm']])
      assert.throws(()=>validateCollection(result,{expected_sku:'wrong-sku'}))
      assert.throws(()=>validateCollection(result,{expected_supplier_id:'111111'}))
      assert.throws(()=>validateCollection(result,{}))
      const noMeasures={...saved,sizes:[{size:'S',availability:'available'}]}
      assert.deepEqual(preserveSizeReadings(noMeasures,saved).sizes,noMeasures.sizes)
      await page.close()
    }
  }finally{await browser.close()}
})

test('size clicks cannot silently switch between two unnamed color swatches on the same SKU',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage(),f=fixtures[0],url='https://fr.shein.com/Test-p-'+f.id+'.html'
    const swatches='<div role="radiogroup" aria-label="Color options"><button aria-checked="true"></button><button aria-checked="false"></button></div>'
    const html=swatches+product(f).replace(spec(f.sku,f.field,f.color),'')+
      '<script>document.querySelectorAll("[aria-label=Taille] button")[1].addEventListener("click",()=>{const c=document.querySelectorAll("[aria-label=\\"Color options\\"] button");c[0].setAttribute("aria-checked","false");c[1].setAttribute("aria-checked","true")})</script>'
    await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}))
    const result=await collect(page,{input:url,expected_supplier_id:f.id})
    assert.equal(result.error,'sku_mismatch')
  }finally{await browser.close()}
})

test('a late color and accessible XL label produce a verified XL preparation',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const f=fixtures[0],url='https://fr.shein.com/Test-p-'+f.id+'.html'
    for(const withSwatch of [true,false]){
      const page=await browser.newPage()
      const swatch=withSwatch?'<div role="radiogroup" aria-label="Options de couleur"><button aria-checked="true"></button></div>':''
      const html=swatch+product(f).replace(spec(f.sku,f.field,f.color),'')
        .replace('aria-checked="false">L</button>','aria-checked="false" aria-label="Taille XL">XL</button>')
        .replace('<td>L</td>','<td>XL</td>')+
        '<script>const radios=[...document.querySelectorAll("[aria-label=Taille] button")];'+
        'radios.forEach((b,i)=>b.onclick=()=>{const was=b.getAttribute("aria-checked")==="true";'+
        'radios.forEach(r=>r.setAttribute("aria-checked",String(r===b&&!was)));'+
        'productMainPriceId.textContent=(was?20:i?22:20)+",00 €";'+
        'if(!document.querySelector("h3")){const h=document.createElement("h3");h.textContent="Coloris : Orange";document.body.append(h)}})</script>'
      await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}))
      const job={input:url,expected_sku:f.sku,expected_supplier_id:f.id},result=await collect(page,job)
      assert.equal(result.error,undefined)
      const saved=validateCollection(result,job)
      assert.equal(saved.color,'Orange')
      const xl=checkVariant({...saved,last_checked_at:saved.observed_at,collection_status:'completed'},'XL')
      assert.equal(xl.price,22)
      assert.equal(xl.variant.measures[0].value,'94 cm')
      await page.close()
    }
  }finally{await browser.close()}
})

test('only the size whose first click was lost is read again for the same product',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage(),f=fixtures[0],url='https://fr.shein.com/Test-p-'+f.id+'.html'
    const html=product(f)+'<script>window.clicks=[0,0];[...document.querySelectorAll("[aria-label=Taille] button")].forEach((b,i)=>'+
      'b.addEventListener("click",e=>{window.clicks[i]++;if(i===1&&window.clicks[i]===1)e.stopImmediatePropagation()},true))</script>'
    await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}))
    const job={input:url,expected_sku:f.sku,expected_supplier_id:f.id},result=await collect(page,job)
    assert.deepEqual(await page.evaluate(()=>window.clicks),[1,2])
    assert.deepEqual(validateCollection(result,job).sizes.map(s=>s.price),[20,22])
  }finally{await browser.close()}
})

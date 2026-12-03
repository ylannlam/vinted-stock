import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {readGuideTables,readInlineMeasurements,measuresForOption} from './size-guide.mjs'
import {collect} from './collector.mjs'
import {validateCollection} from '../../server/collector.js'
import {measurementAssessment} from '../../src/lib/library.js'

const bust='Tour de poitrine'
const hips='Hanches'
const m=(name,cm)=>({name,value:cm+' cm'})
const table=(caption,rows)=>'<table><caption>'+caption+'</caption><tr><th>Taille</th><th>'+bust+' (cm)</th><th>Hanches (cm)</th></tr>'+
  rows.map(row=>'<tr>'+row.map(value=>'<td>'+value+'</td>').join('')+'</tr>').join('')+'</table>'

test('only the garment table supplies measurements when a drawer wraps several charts',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage()
    await page.setContent('<section role="dialog" aria-label="Guide des tailles"><h2>Guide des tailles</h2>'+
      '<button role="tab" aria-selected="true">Mesures du produit</button><div class="size-table-container" aria-label="Mesures du produit">'+
      table('Mesures du produit',[['S',89,92],['M',97,96],['L',100,99],['XL',104,103]])+
      table('Mesures du corps',[['L',97,100]])+table('Mensurations du mannequin',[['L',89,96]])+'</div></section>')
    const rows=await page.evaluate(readGuideTables)
    assert.deepEqual(measuresForOption('L',rows),[m(bust,100),m(hips,99)])
    assert.equal(rows.length,4)
    await page.setContent('<section data-size="S"><h3>Mesures du produit</h3><div>Poitrine : 88 cm</div></section>'+
      '<section data-size="L"><h3>Mesures du produit</h3><div>Poitrine : 100 cm</div></section>')
    assert.deepEqual(await page.evaluate(readInlineMeasurements,{size:'L',onlyBound:true}),[m('Poitrine',100)])
  }finally{await browser.close()}
})
test('the selected size and its regional number must identify the same garment row',()=>{
  const rows=[{size:'L',fr:'40',measures:[m(bust,100)]},{size:'L',fr:'42',measures:[m(bust,104)]}]
  assert.deepEqual(measuresForOption('L (FR 40)',rows),[m(bust,100)])
  assert.deepEqual(measuresForOption('L',rows),[])
  assert.deepEqual(measuresForOption('L Tall',rows),[])
  assert.deepEqual(measuresForOption('42',rows),[m(bust,104)])
})

test('legacy mixed sizes are recovered only when the garment chart accounts for every value',()=>{
  const details=[{name:'Mesures du vêtement',value:'cm'},
    ...[['S',89,92],['M',97,96],['L',100,99],['XL',104,100]].map(values=>({name:'Taille · Tour de poitrine · Hanches',value:values.join(' · ')})),
    {name:'Mesures corporelles',value:'cm'},{name:'Taille · Tour de poitrine · Hanches',value:'L · 97 · 100'}]
  const measures=[...[100,104,89,97].map(n=>m(bust,n)),m(hips,99),m(hips,100)]
  const product={details,sizes:[{size:'L',measures}]}
  assert.deepEqual(measurementAssessment(product,'L'),{measures:[m(bust,100),m(hips,99)],conflicts:[]})
  assert.equal(measurementAssessment({...product,sizes:[{size:'L',measures:[...measures,m(bust,110)]}]},'L').conflicts.length,1)
  assert.equal(measurementAssessment({...product,details:[]},'L').conflicts.length,2)
  assert.equal(measurementAssessment({...product,details:[...details.slice(0,5),{name:'Taille · Tour de poitrine',value:'L · 104'}]},'L').conflicts.length,1)
})

test('a late body table and hidden size rows never reach the listing through raw product details',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage()
    const job={input:'https://fr.shein.com/Test-p-1234567.html',expected_supplier_id:'1234567',expected_sku:'sz123456789'}
    const rows=[['S',89,92],['M',97,96],['L',100,99],['XL',104,103]]
    await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:
      '<h1>Robe test</h1><h2>Couleur : Vert</h2><button aria-label="Copier le SKU sz123456789">SKU</button>'+
      '<strong id="productMainPriceId">14,07 €</strong><section role="radiogroup" aria-label="Taille">'+
      rows.map(([size])=>'<button role="radio" aria-checked="false">'+size+'</button>').join('')+'</section>'+
      '<section role="group" aria-label="Tailles &amp; Mesures"><div class="bsc-size-unit-switch"><span class="unit-active">cm</span></div>'+
      '<div class="size-table-container" aria-label="Mesures du produit">'+table('Mesures du produit',rows).replace('</table>',
        '<tr hidden><td>L</td><td>104</td><td>100</td></tr></table>')+
      table('Mesures corporelles',[['L',97,100]])+table('Mensurations du mannequin',[['L',89,96]])+'</div></section>'+
      '<script>document.querySelectorAll("[role=radio]").forEach(b=>b.onclick=()=>{document.querySelectorAll("[role=radio]").forEach(a=>a.setAttribute("aria-checked","false"));b.setAttribute("aria-checked","true")})</script>'}))
    const raw=await collect(page,job)
    assert.equal(raw.error,undefined)
    const product=validateCollection(raw,job)
    for(const [size,chest,hip] of rows){
      const assessment=measurementAssessment(product,size)
      assert.deepEqual(assessment.conflicts,[])
      assert.deepEqual(assessment.measures.map(m=>m.value),[chest+' cm',hip+' cm'])
    }
  }finally{await browser.close()}
})

test('un même guide ne peut pas attribuer les mensurations de plusieurs personnes à une taille',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage()
    await page.setContent('<section role="dialog" aria-label="Guide des tailles"><h2>Guide des tailles</h2>'+
      '<button role="tab" aria-selected="true">Mesures du produit</button>'+
      table('Mesures du produit',[['L',100,99]])+
      '<section class="product-comments">'+table('Mesures du produit',[['L',104,110]])+'</section>'+
      table('Mesures du produit',[['L',89,92],['L',97,100]])+
      table('',[['L',92,104]])+'</section>')
    const rows=await page.evaluate(readGuideTables)
    assert.deepEqual(measuresForOption('40/42 (L)',rows),[m(bust,100),m(hips,99)])
  }finally{await browser.close()}
})

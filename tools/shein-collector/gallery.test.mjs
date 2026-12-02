import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {readSheinPage} from './extract.mjs'
import {apiCall,collect} from './collector.mjs'
import {collectGallery} from './gallery.mjs'
import {preserveGallery,validateCollection} from '../../server/collector.js'

const sku='sz2309147666776887',url='https://fr.shein.com/Test-p-26551071.html'
const origin='https://img.ltwebstatic.com'
const path='/images3_pi/2023/11/16/fe/170009664391d69eac17b086f66d09469942829a4a'
const main=origin+path+'_thumbnail_900x.webp',small=origin+path+'_thumbnail_220x293.webp'
const second=origin+'/images3_pi/2023/11/16/97/170009663458dd6737b8b01d8b222a8bf2970d6f2e_thumbnail_220x293.webp'
const start='<h1>Robe Belle</h1><button aria-label="Copier le SKU '+sku+'">SKU</button><strong id="productMainPriceId">20 EUR</strong>'
const fixturePage=async(browser,html)=>{
  const page=await browser.newPage()
  await page.route('**/*',r=>r.request().resourceType()==='document'?
    r.fulfill({contentType:'text/html; charset=utf-8',body:html}):r.abort())
  await page.goto(url)
  return page
}

test('numbered gallery views on unclassified markup, lazy srcset, and exact Product metadata survive missing color',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const graph={'@graph':[
      {'@type':'Product',sku:'unrelated',url,image:origin+'/other.webp'},
      {'@type':'Product',sku,url:'https://fr.shein.com/Test-p-111.html',image:origin+'/wrong.webp'},
      {'@type':'Product',sku,url,image:[{'@type':'ImageObject',contentUrl:second}]}
    ]}
    const page=await fixturePage(browser,start+
      '<div><picture><source data-srcset="'+small+' 220w, '+main+' 900w"><img alt="Robe Belle - Orange - View 1" src="data:image/gif;base64,AAAA"></picture></div>'+
      '<div class="recommendations"><img alt="Robe Belle - Orange - View 2" src="'+origin+'/wrong2.webp"></div>'+
      '<a href="/Test-p-123.html"><img alt="Robe Belle - Orange - View 3" src="'+origin+'/wrong3.webp"></a>'+
      '<script type="application/ld+json">'+JSON.stringify(graph)+'</script>')
    assert.deepEqual((await page.evaluate(readSheinPage)).photos,[main,second])
    await page.setContent(start+'<meta property="og:image" content="'+main.slice(6)+'">')
    assert.deepEqual((await page.evaluate(readSheinPage)).photos,[main])
    await page.setContent(start+'<link rel="canonical" href="https://fr.shein.com/Robe-p-111.html"><meta property="og:image" content="'+main+'">')
    assert.deepEqual((await page.evaluate(readSheinPage)).photos,[])
  }finally{await browser.close()}
})

test('a late supplier gallery is saved with the unselected price, size quote and garment measurement',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const html=start+'<h2>Couleur : Orange</h2><section role="radiogroup" aria-label="Taille"><button role="radio" id="size">S</button></section>'+
      '<table aria-label="Mesures produits"><tr><th>Taille</th><th>Buste (cm)</th></tr><tr><td>S</td><td>84</td></tr></table>'+
      '<div data-testid="product-gallery" id="gallery"></div><script>size.onclick=()=>{size.setAttribute("aria-checked","true");productMainPriceId.textContent="22 EUR";setTimeout(()=>gallery.innerHTML='+
      JSON.stringify('<img alt="Vue de face" data-src="'+main.slice(6)+'"><img alt="" data-original="'+second+'">')+',1250)}</script>'
    const page=await fixturePage(browser,html)
    const job={input:url,expected_sku:sku,expected_supplier_id:'26551071'}
    const result=await collect(page,job)
    const saved=validateCollection(result,job)
    assert.deepEqual(saved.photos,[main,second])
    assert.equal(saved.price,20);assert.equal(saved.sizes[0].price,22)
    assert.deepEqual(saved.sizes[0].measures,[{name:'Buste',value:'84 cm'}])
    const partial={...saved,photos:[small]}
    const prior={...saved,photo_url:main}
    assert.deepEqual(preserveGallery(partial,prior).photos,[main,second])
    assert.deepEqual(preserveGallery({...saved,photos:[second]},prior).photos,[main,second])
    assert.deepEqual(preserveGallery(partial,{...prior,color:'Vert'}).photos,[small])
    assert.deepEqual(preserveGallery(partial,{...prior,supplier_sku:'other'}).photos,[small])
  }finally{await browser.close()}
})

test('a successful HTTP status alone cannot acknowledge a pending collection',async()=>{
  const complete={action:'complete'}
  const reply=body=>async()=>new Response(body,{status:200})
  for(const body of ['','<html>unavailable</html>','{}','{"saved":true}','{"saved":false,"product_id":"x"}']){
    await assert.rejects(apiCall('test',complete,reply(body)))
  }
  for(const product_id of ['11111111-1111-4111-8111-111111111111',null]){
    const receipt={saved:true,product_id}
    assert.deepEqual(await apiCall('test',complete,reply(JSON.stringify(receipt))),receipt)
  }
})

const longGallery=Array.from({length:24},(_,i)=>origin+'/images3_pi/dress-view-'+(i+1)+'.webp')
const product=start+'<h2>Couleur : Orange</h2>'

test('all 24 photos of a two-at-a-time carousel reach the catalogue in supplier order',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await fixturePage(browser,product+
      '<div data-testid="product-gallery"><div id="slides"></div><button id="next" aria-label="Photo suivante">›</button></div>'+
      '<aside class="recommendations"><button onclick="throw Error()">Next</button><img src="'+origin+'/unrelated.webp"></aside>'+
      '<script>const urls='+JSON.stringify(longGallery)+';let i=0;'+
      'function show(){slides.replaceChildren(...urls.slice(i,i+2).map((src,j)=>{const img=new Image();img.src=src;img.alt="Robe Belle - Orange - View "+(i+j+1);return img}));next.disabled=i+2>=urls.length}'+
      'show();next.onclick=()=>{i++;setTimeout(show,65)}</script>')
    const job={input:url,expected_sku:sku,expected_supplier_id:'26551071'}
    const saved=validateCollection(await collect(page,job),job)
    assert.deepEqual(saved.photos,longGallery)
    assert.deepEqual(preserveGallery(saved,{...saved,photos:longGallery.slice(0,2)}).photos,longGallery)
    assert.equal(await page.evaluate(()=>i),22)
  }finally{await browser.close()}
})

test('complete exact-product metadata orders thumbnails and satisfies the gallery counter without clicking',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const metadata={'@type':'Product',sku,url,image:longGallery}
    const page=await fixturePage(browser,product+'<section aria-label="Photos du produit" aria-setsize="24">'+
      longGallery.slice(4,21).map(src=>'<img src="'+src+'">').join('')+
      '<button aria-label="Next image" onclick="window.clicked=true"></button></section>'+
      '<script type="application/ld+json">'+JSON.stringify(metadata)+'</script>')
    const base=await page.evaluate(readSheinPage)
    assert.deepEqual(base.photos,longGallery)
    assert.deepEqual((await collectGallery(page,base,base.photos)).photos,longGallery)
    assert.equal(await page.evaluate(()=>Boolean(window.clicked)),false)
  }finally{await browser.close()}
})

test('a scroll-only thumbnail strip loads later views, and a product change aborts navigation',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await fixturePage(browser,product+
      '<div data-testid="product-gallery" id="strip" style="width:100px;overflow-x:auto"><div id="track" style="width:900px;height:80px"></div></div>'+
      '<script>const urls='+JSON.stringify(longGallery.slice(0,10))+';function paint(){let i=Math.floor(strip.scrollLeft/100);track.innerHTML=urls.slice(i,i+2).map(u=>\'<img src="\'+u+\'">\').join("")}paint();strip.onscroll=()=>setTimeout(paint,50)</script>')
    const base=await page.evaluate(readSheinPage)
    assert.deepEqual((await collectGallery(page,base,base.photos)).photos,longGallery.slice(0,10))
    await page.setContent(product+'<section aria-label="Photos du produit"><img src="'+main+'"><button aria-label="Next image" onclick="document.querySelector(\'button[aria-label*=SKU]\').setAttribute(\'aria-label\',\'Copier le SKU sz1234\')">›</button></section>')
    const changed=await collectGallery(page,base,[main])
    assert.equal(changed.error,'sku_mismatch')
  }finally{await browser.close()}
})

test('numbered gallery buttons reveal photos and a looping next control eventually stops',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const urls=longGallery.slice(0,4)
    const page=await fixturePage(browser,product+'<div class="swiper"><img id="shown" alt="Robe Belle - Orange - View 1" src="'+urls[0]+'">'+
      urls.map((_,i)=>'<button aria-label="Go to slide '+(i+1)+'" onclick="show('+i+')" '+(i===0?'aria-current="true"':'')+'>'+(i+1)+'</button>').join('')+
      '</div><script>window.i=0;const urls='+JSON.stringify(urls)+';function show(n){i=n;shown.src=urls[n];shown.alt="Robe Belle - Orange - View "+(n+1);document.querySelectorAll(".swiper button").forEach((b,j)=>b.setAttribute("aria-current",String(n===j)))}</script>')
    const base=await page.evaluate(readSheinPage)
    assert.deepEqual((await collectGallery(page,base,base.photos)).photos,urls)
    await page.evaluate(()=>{
      document.querySelectorAll('.swiper button').forEach(button=>button.remove())
      const next=document.createElement('button')
      next.setAttribute('aria-label','Image suivante')
      next.onclick=()=>window.show((window.i+1)%4)
      next.textContent='›'
      document.querySelector('.swiper').append(next)
    })
    assert.deepEqual((await collectGallery(page,base,[])).photos,urls)
  }finally{await browser.close()}
})

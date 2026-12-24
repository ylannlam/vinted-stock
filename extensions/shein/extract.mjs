// This function is self-contained so the PC can run it against the rendered product DOM.
// It reads the displayed SKU/price, not recommendations, internal APIs, cookies or account data.
export function readSheinPage(mode) {
  // Panier et clic sur une taille : le prix ne sert pas, une promotion ou un bon de réduction ne doit pas les bloquer.
  const priceless=mode==='cart'||Boolean(mode?.control)
  const text=document.body?.innerText||''
  const blocked=/\/(?:risk\/challenge|captcha|challenge)(?:\/|$)/i.test(location.pathname||'')
    || /vérifi(?:er|cation).{0,40}(?:humain|sécurité)|je (?:ne )?suis (?:pas )?(?:un robot|humain)|verify (that )?you are human|security verification|not a robot|captcha|accès refusé|access denied/i.test(text+' '+(document.title||'')+' '+location.pathname)
    || [...document.querySelectorAll('iframe')].some(e=>e.getClientRects().length&&/captcha|challenge|verification/i.test([e.title,e.src].join(' ')))
  if(blocked)return {error:'human_check'}
  const url=new URL(location.href),id=url.pathname.match(/-p-(\d{1,20})\.html$/i)?.[1]
  if(url.protocol!=='https:'||!['fr.shein.com','www.shein.com'].includes(url.hostname)||!id)return {error:'page_unavailable'}
  const title=document.querySelector('h1')?.innerText?.trim()||''
  const primaryNode=e=>(!e.getClientRects||e.getClientRects().length)&&!e.closest?.('a[href],[role="link"],[hidden],[aria-hidden="true"],[class*="recommend" i],[class*="review" i],[data-fit-link],.product-intro__size-choose,[role="radiogroup"]')
  const labels=[...document.querySelectorAll('button')].filter(primaryNode).map(e=>(e.getAttribute('aria-label')||'').trim())
  const tagged=[...new Set([...document.querySelectorAll('.product-intro__head-sku,.product-intro__sku,[data-testid="product-sku"],[itemprop="sku"]')].filter(primaryNode)
    .map(e=>(e.innerText||'').trim().match(/^(?:SKU\s*[:：]?\s*)?([a-z0-9_-]+)$/i)?.[1]).filter(Boolean))]
  const skuPattern=/^(?:copy (?:the )?sku|copier (?:le )?sku)\s*[:：]?\s+([A-Z0-9_-]+)$/i
  const fromButtons=[...new Set(labels.map(label=>label.match(skuPattern)?.[1]).filter(Boolean))]
  const fromText=[...new Set([...text.matchAll(/\bSKU\s*[:：]\s*([A-Za-z0-9_-]+)/gi)].map(m=>m[1]))]
  const candidates=fromButtons.length||tagged.length?[...new Set([...fromButtons,...tagged])]:fromText
  const sku=candidates.length===1?candidates[0]:''
  const priceNode=document.getElementById('productMainPriceId')
  const label=(priceNode?.getAttribute('aria-label')||'').trim()
  const shown=(priceNode?.innerText||'').trim()
  // A conditional headline is not an ordinary, reproducible price for this size.
  const conditional=/(?:après|avec|after|with)\s+(?:(?:le|un|your|a|the|application du)\s+)?(?:code|coupon|bons? de réduction|points?)|(?:prix|offre|price|deal)\s+(?:(?:de|du|for)\s+)?(?:membre|member|bienvenue|welcome|nouveau client|nouvel utilisateur)|(?:à partir de|starting (?:at|from)|as low as)/i
  const wrapper=priceNode?.parentElement
  const context=[label,shown,priceNode?.getAttribute('title'),wrapper?.innerText?.length<=160?wrapper.innerText:''].filter(Boolean).join(' ')
  if(!priceless&&conditional.test(context))return {error:'price_unreadable'}
  const amount=/^(?:€|EUR)?\s*\d[\d\s]*(?:[.,]\d{1,2})?\s*(?:€|EUR)?$/i
  const priceText=amount.test(shown)&&/€|EUR/i.test(shown)?shown:!/[€\d]|EUR/i.test(shown)&&amount.test(label)?label:shown
  const price=priceText.replace(/\s|\u00a0|\u202f/g,'').replace(/€|EUR/gi,'').replace(',','.')
  if(!title||!sku)return {error:'page_unavailable'}
  if(!priceless&&(!/€|EUR/i.test(priceText)||!/^\d{1,5}(\.\d{1,2})?$/.test(price)||Number(price)<=0))return {error:'price_unreadable'}
  function readDescription() {
    const descriptionButton=[...document.querySelectorAll('button')].find(e=>e.innerText.trim().startsWith('Description')&&e.getAttribute('aria-expanded')==='true')
    const detailName=/^(?:détails (?:du produit|de l['’]article)|description(?: du produit)?|product (?:details|description)|caractéristiques du produit)$/i
    const headed=[...document.querySelectorAll('h2,h3,h4,[role="heading"]')].find(e=>e.getClientRects?.().length&&detailName.test(e.innerText?.trim()||''))
    const controlled=descriptionButton?.getAttribute('aria-controls')
    const descriptionRegion=descriptionButton?.parentElement?.querySelector('[role="group"][aria-label="Description"]')
      ||(controlled&&document.getElementById(controlled))||[...document.querySelectorAll('[role="region"],[role="group"],section')].find(e=>e.getClientRects?.().length&&detailName.test(e.getAttribute('aria-label')||''))
      ||(headed?.nextElementSibling?.matches('table,dl,[class*="attr"],[class*="detail"]')?headed.nextElementSibling:null)
    const description=descriptionRegion?.innerText?.trim().slice(0,20000)||''
    const details=[]
    for(const item of descriptionRegion?.querySelectorAll('[role="listitem"]')||[]) {
      const nameNode=item.querySelector('.product-intro__attr-list-textname'),valueNode=item.querySelector('.product-intro__attr-list-textval')
      // Shein uses display:contents on the row; visibility belongs to its cells.
      if(!nameNode?.getClientRects().length||!valueNode?.getClientRects().length)continue
      const name=nameNode.innerText?.trim().replace(/:\s*$/,'')
      const value=valueNode.innerText?.trim()
      if(name&&value&&name!=='SKU')details.push({name:name.slice(0,100),value:value.slice(0,1000)})
    }
    if(descriptionRegion?.querySelectorAll&&!details.length){
      const pairs=new Map()
      const add=(a,b)=>{
        if(!a?.getClientRects?.().length||!b?.getClientRects?.().length)return
        const k=a.innerText?.trim().replace(/[:：]\s*$/,''),v=b.innerText?.trim()
        if(k&&v&&k.length<=100&&v.length<=1000&&!/^(sku|taille|size)$/i.test(k))pairs.set(k,v)
      }
      for(const row of descriptionRegion.querySelectorAll('tr,[role="row"],[class*="attr-list-item"]')){
        const cells=row.querySelectorAll?.('th,td,[role="rowheader"],[role="cell"],.product-intro__attr-list-textname,.product-intro__attr-list-textval')
        if(cells?.length===2)add(cells[0],cells[1])
      }
      for(const term of descriptionRegion.querySelectorAll('dt'))if(term.nextElementSibling?.matches('dd'))add(term,term.nextElementSibling)
      for(const [name,value] of pairs)details.push({name,value})
    }
    return {description,details}
  }
  const outsideProduct=node=>Boolean(node.closest?.('aside,[class*="review" i],[id*="review" i],[class*="recommend" i],[id*="recommend" i]'))
  const colorField=/^(?:couleurs?|colou?rs?|coloris)$/i
  const colorPrefix=/^(?:couleurs?|colou?rs?|coloris)\s*[:：]\s*/i
  const colors=[...document.querySelectorAll('[role="radiogroup"]')].find(e=>e.getClientRects().length&&!outsideProduct(e)&&
      /^(?:couleurs?|coloris|options? de couleurs?|colou?rs?(?: options)?)$/i.test(e.getAttribute('aria-label')||''))
    || [...document.querySelectorAll('.product-intro__color,.product-intro__color-choose')].find(e=>e.getClientRects().length&&!outsideProduct(e))
  const selectedColor=colors?.querySelector('[aria-checked="true"],[aria-pressed="true"],[aria-selected="true"],.product-intro__color-radio_active')
  const swatches=selectedColor?.parentElement?.children
  const color_choice=swatches?`${Array.prototype.indexOf.call(swatches,selectedColor)}/${swatches.length}`:''
  let color=(selectedColor?.getAttribute('aria-label')||selectedColor?.getAttribute('title')||selectedColor?.innerText||selectedColor?.querySelector?.('img[alt]')?.alt||'').trim().replace(colorPrefix,'').trim()
  if(colorField.test(color)||color.length>100)color=''
  if(!color) {
    // Single-color products may have no swatches. Read an explicit, visible color heading;
    // do not guess from recommendations, descriptions, images or hidden product data.
    const headings=[...document.querySelectorAll('h2,h3,[role="heading"]'),
      ...document.querySelectorAll('.product-intro__color-title,.product-intro__color-name')].filter(e=>e.getClientRects().length&&!outsideProduct(e))
    const values=headings.map(e=>{
      const label=e.getAttribute('aria-label')?.trim()||''
      const value=e.innerText?.trim()||''
      const heading=/^(?:couleur|coloris|colou?r)\s*[:：]\s*([^\n]{1,100})$/i
      return label.match(heading)?.[1]||label.match(/^(?:couleur|coloris|colou?r)\s+(.{1,100})$/i)?.[1]
        ||value.match(heading)?.[1]||''
    }).map(s=>s.trim()).filter(Boolean)
    const unique=[...new Set(values)]
    if(unique.length===1)color=unique[0]
  }
  const descriptionData=mode==='variant'&&color?null:readDescription()
  if(!color) {
    // Product Details can be outside the Description panel. Trust an independent
    // table only when its visible SKU row identifies this exact product.
    const found=new Set()
    let sawIdentifiedTable=false
    for(const block of document.querySelectorAll('table,[role="table"],dl,.product-intro__attr-list')){
      if(!block.getClientRects().length||outsideProduct(block))continue
      const skus=new Set(),values=new Set()
      function pair(keyCell,valueCell){
        if(!keyCell?.getClientRects().length||!valueCell?.getClientRects().length)return
        const key=keyCell.innerText.trim().replace(/\s*[:：]$/,'').trim(),value=valueCell.innerText.trim()
        if(/^sku$/i.test(key)&&value)skus.add(value.toLowerCase())
        if(colorField.test(key)&&value&&value.length<=100)values.add(value)
      }
      for(const row of block.querySelectorAll('tr,[role="row"],[role="listitem"],.product-intro__attr-list-item')){
        if(row.closest('table,[role="table"],dl,.product-intro__attr-list')!==block)continue
        const cells=row.querySelectorAll(':scope > th,:scope > td,:scope > [role="rowheader"],:scope > [role="cell"]')
        if(cells.length===2)pair(cells[0],cells[1])
        else pair(row.querySelector('.product-intro__attr-list-textname'),row.querySelector('.product-intro__attr-list-textval'))
      }
      for(const term of block.querySelectorAll('dt'))if(term.nextElementSibling?.matches('dd'))pair(term,term.nextElementSibling)
      if(skus.size&&values.size)sawIdentifiedTable=true
      if(skus.size===1&&skus.has(sku.toLowerCase()))for(const value of values)found.add(value)
    }
    if(!sawIdentifiedTable)for(const d of descriptionData.details)if(colorField.test(d.name))found.add(d.value)
    if(found.size===1)color=[...found][0]
  }
  // SHEIN mixes actual sizes with links to other fits in this section. The
  // same eligible nodes provide the size list, selected size, and click target.
  const isSize=label=>{
    if(typeof label!=='string'||!label.trim()||label.length>80)return false
    if(/^(?:taille unique|one[\s-]*size(?: fits all)?|TU|OSFA|OS|unique)$/i.test(label.trim()))return true
    const tokens=label.trim().split(/[\s()[\]\/–—-]+/).filter(Boolean)
    const code=/^(?:(?:\d{1,2})?X{1,6}[SL]|[SML]|small|medium|large|(?:[WL])?\d{1,3}(?:[.,]\d{1,2})?(?:[A-K]{1,3}|[YMT]|cm)?)$/i
    return tokens.some(t=>code.test(t))&&tokens.every(t=>code.test(t)||/^(?:FR|EU|EUR|UK|US|IT|DE|CN|ans?|mois|years?|months?|cm)$/i.test(t))
  }
  if(mode?.guideSizes)return mode.guideSizes.filter(isSize)
  const visible=e=>e&&(!e.getClientRects||e.getClientRects().length)&&!e.closest?.('[hidden],[aria-hidden="true"],[inert]')
  const groupName=/^(?:tailles?|sizes?)(?:\s+(?:options?|disponibles?))?$/i
  const groups=[document.querySelector('[role="radiogroup"][aria-label="Taille"]'),document.querySelector('[role="radiogroup"][aria-label="Size"]'),
    ...[...document.querySelectorAll('[role="radiogroup"]')].filter(e=>groupName.test(e.getAttribute('aria-label')||'')),
    ...document.querySelectorAll('.product-intro__size-choose,.product-intro__size-radio-list')]
  const nav='a[href],[role="link"],[data-href],[data-url],[aria-haspopup]:not([aria-haspopup="false"]),[data-fit-link],[class*="fit-switch"],[class*="size-type-switch"]'
  const controls='[role="radio"],button,[role="button"],input[type="radio"],label,.product-intro__size-radio'
  const active='[aria-checked="true"],[aria-pressed="true"],[aria-selected="true"],input:checked,.product-intro__size-radio_active,.product-intro__size-radio.active'
  function option(e,group){
    if(!visible(e)||e.closest?.(nav)||e.querySelector?.(nav))return null
    const owner=e.closest?.('[role="radiogroup"]')
    if(owner&&owner!==group&&!groupName.test(owner.getAttribute('aria-label')||''))return null
    const original=(e.getAttribute('aria-label')||e.innerText||e.value||'').trim()
    const size=original.replace(/^(?:taille|size)(?:\s*[:：]\s*|\s+(?!(?:unique|fits)\b))/i,'')
      .replace(/[\s,:·(-]*(?:épuisé[e]?|indisponible|out of stock|sold out)\)?$/i,'').trim()
    if(!isSize(size))return null
    const unavailable=e.getAttribute('aria-disabled')==='true'||e.disabled===true||e.closest?.('[aria-disabled="true"]')||e.querySelector?.('input:disabled')||/(?:épuisé|indisponible|out of stock|sold out)/i.test(original)||
      /(?:^|[ _-])(?:disabled|soldout)(?:$|[ _-])/i.test(e.className||'')
    const enabled=e.getAttribute('aria-disabled')==='false'||e.tagName==='BUTTON'||e.tagName==='INPUT'||e.getAttribute('tabindex')==='0'
    const ancestor=e.parentElement?.closest(active)
    const selected=Boolean(e.matches?.(active)||e.querySelector?.(active)||(ancestor&&ancestor!==group&&group.contains(ancestor)))
    return {element:e,size,availability:unavailable?'unavailable':enabled?'available':'unknown',selected}
  }
  let choices=[]
  for(const group of new Set(groups.filter(visible))){
    if(group.closest?.('dialog,[role="dialog"],aside,[class*="recommend" i],[class*="review" i]'))continue
    choices=[...group.querySelectorAll(controls)].map(e=>option(e,group)).filter(Boolean)
    choices=choices.filter(c=>!choices.some(child=>child!==c&&child.size===c.size&&c.element.contains?.(child.element)))
    if(!choices.length)choices=[...group.querySelectorAll('span,li,div')].filter(e=>!e.childElementCount).map(e=>option(e,group)).filter(Boolean)
    if(choices.length)break
  }
  if(mode?.control){
    if(mode.sku!==sku||mode.url!==url.origin+url.pathname)return null
    return choices.find(c=>c.size===mode.control&&c.availability!=='unavailable')?.element||null
  }
  const selected_size=choices.find(c=>c.selected)?.size||''
  if(mode==='variant')return {
    supplier_url:url.origin+url.pathname,supplier_sku:sku,color,color_choice,selected_size,price,price_text:priceText,currency:'EUR',
    price_busy:priceNode?.getAttribute('aria-busy')==='true',pending_price:Boolean(priceNode?.closest('[aria-busy="true"]'))
  }
  const {description,details}=descriptionData
  const sizes=[...new Map(choices.map(({size,availability})=>[size,{size,availability}])).values()]
  const photos=new Map()
  function candidate(raw,width=0) {
    if(typeof raw!=='string'||!raw.trim()||raw.length>2000)return null
    try{
      const u=new URL(raw,url)
      if(u.protocol!=='https:'||u.port||u.username||u.password||!/(^|\.)ltwebstatic\.com$/i.test(u.hostname))return null
      if(!/\.(?:webp|jpe?g|png|avif)(?:$|\/)/i.test(u.pathname)||/(?:^|[/_.-])(?:placeholder|sprite|loading|transparent|logo|icon)(?:[/_.-]|$)/i.test(u.pathname))return null
      const thumb=u.pathname.match(/_thumbnail_(\d+)x\d*[^/.]*(?=\.)/i)
      const key=u.origin+u.pathname.replace(/_thumbnail_[^/.]+(?=\.)/i,'')
      return {url:u.href,key,width:thumb?Number(thumb[1]):width||10000}
    }catch{return null}
  }
  function add(photo){
    if(photo&&(!photos.has(photo.key)||photos.get(photo.key).width<photo.width))photos.set(photo.key,photo)
  }
  const norm=s=>(s||'').replace(/\s+/g,' ').trim().toLowerCase()
  const name=norm(title)
  const gallerySelector='.product-intro__gallery,.product-intro__main-image,.product-intro__thumbs,.product-intro__thumbs-item,.product-intro__head-image,[data-testid*="product-gallery" i],[class*="product-gallery" i],[class*="goods-gallery" i],[aria-label="Product images" i],[aria-label="Photos du produit" i]'
  const excludedMedia='[class*="review" i],[id*="review" i],[class*="recommend" i],[id*="recommend" i],[class*="similar" i],[class*="swatch" i],[role="radiogroup"],[class*="product-intro__color" i]'
  const positions=new Map(),unloaded=[],numberedGalleries=new Set()
  for(const img of document.querySelectorAll('img')){
    if(img.closest?.(excludedMedia))continue
    const gallery=img.closest?.(gallerySelector),alt=norm(img.alt)
    const tail=alt.startsWith(name+' - ')?alt.slice(name.length+3):''
    const view=tail.match(/^(?:(.+?)\s+-\s+)?(?:view|vue|voir|photo|image)\s*(?:n[°o]\s*)?(\d+)$/i)
    if(!gallery&&(!view||img.closest?.('aside')))continue
    if(view?.[1]&&color&&norm(view[1])!==norm(color)&&!gallery)continue
    const linked=img.closest?.('a[href]')?.href?.match(/-p-(\d+)\.html/i)?.[1]
    if(linked&&linked!==id)continue
    const carousel=mode?.gallery&&view&&!gallery&&img.closest?.('.swiper,.slick-slider,.splide,[aria-roledescription="carousel" i],[class*="carousel" i]')
    if(carousel)numberedGalleries.add(carousel)
    const choices=[]
    for(const node of [img,...(img.closest?.('picture')?.querySelectorAll('source')||[])]){
      for(const field of ['data-original','data-src','data-lazy-src','data-zoom-image','src']){
        choices.push(candidate(node.getAttribute?.(field)))
      }
      for(const field of ['srcset','data-srcset']){
        for(const entry of (node.getAttribute?.(field)||'').split(',')){
          const [src,size]=entry.trim().split(/\s+/)
          choices.push(candidate(src,/^\d+w$/.test(size)?parseInt(size,10):0))
        }
      }
    }
    choices.push(candidate(img.currentSrc),candidate(img.src))
    const photo=choices.filter(Boolean).sort((a,b)=>b.width-a.width)[0]
    add(photo)
    if(photo){
      const slide=img.closest?.('[data-swiper-slide-index],[aria-posinset]')
      const position=Number(view?.[2]||slide?.getAttribute('aria-posinset')||
        (slide?.hasAttribute('data-swiper-slide-index')?Number(slide.getAttribute('data-swiper-slide-index'))+1:0))
      if(Number.isInteger(position)&&position>0)positions.set(photo.key,position)
    }else if((gallery||carousel)&&img.getClientRects().length&&!img.closest('a[href]'))unloaded.push(img)
  }
  // Merchant-published Product metadata can supply the gallery before lazy images render.
  // Match the exact SKU or product ID and skip other products in the same graph.
  function productId(link){try{return new URL(link,url).pathname.match(/-p-(\d+)\.html$/i)?.[1]}catch{return null}}
  let orderedMetadata=[]
  function structuredProduct(node){
    if(!node||typeof node!=='object')return
    if(Array.isArray(node)){node.forEach(structuredProduct);return}
    if([node['@type']].flat().some(t=>t==='Product'||t==='https://schema.org/Product')){
      const linked=productId(node.url||node['@id']),code=norm(String(node.sku||''))
      if((!linked||linked===id)&&(!code||code===norm(sku))&&(linked===id||code===norm(sku))&&
        (!node.color||typeof node.color!=='string'||!color||norm(node.color)===norm(color))){
        const sequence=[node.image||[]].flat().map(image=>candidate(typeof image==='string'?image:image?.contentUrl||image?.url)).filter(Boolean)
        sequence.forEach(add)
        if(sequence.length>orderedMetadata.length)orderedMetadata=[...new Set(sequence.map(photo=>photo.key))]
      }
    }
    for(const field of ['@graph','mainEntity','hasVariant'])if(node[field])structuredProduct(node[field])
  }
  for(const ld of document.querySelectorAll('script[type="application/ld+json"]')){
    const source=ld.textContent||''
    if(source.length<=500000&&source.includes('Product'))try{structuredProduct(JSON.parse(source))}catch{}
  }
  if(!photos.size){
    const canonical=document.querySelector('link[rel="canonical"]')?.href
    if(!canonical||productId(canonical)===id){
      for(const sel of ['meta[property="og:image"]','meta[name="twitter:image"]'])add(candidate(document.querySelector(sel)?.getAttribute('content')))
    }
  }
  const keys=[...photos.keys()]
  if(orderedMetadata.length===keys.length)orderedMetadata.forEach((key,i)=>positions.set(key,i+1))
  if(keys.every(key=>positions.has(key)))keys.sort((a,b)=>positions.get(a)-positions.get(b))
  const galleryPhotos=keys.map(key=>photos.get(key).url)
  if(mode?.gallery){
    if(mode.sku!==sku||mode.url!==url.origin+url.pathname||mode.color&&color&&mode.color!==color||
      mode.choice&&mode.choice!==color_choice)return {error:'sku_mismatch'}
    const roots=[...document.querySelectorAll(gallerySelector),...numberedGalleries].filter(e=>!e.closest(excludedMedia+',aside')&&e.getClientRects().length)
    const within=selector=>[...new Set(roots.flatMap(root=>[...root.querySelectorAll(selector)]))].filter(e=>
      !e.closest(excludedMedia+',aside,a[href],[role="link"]')&&e.getClientRects().length)
    const buttons=within('button,[role="button"],.swiper-button-next,.slick-next')
    const next=!mode.skip.includes('next')&&buttons.find(e=>!e.disabled&&e.getAttribute('aria-disabled')!=='true'&&
      !e.matches('.swiper-button-disabled,.slick-disabled')&&
      (e.matches('.swiper-button-next,.slick-next')||/^(?:(?:photo|image|vue|diapositive) suivante|suivant[e]?|next(?: (?:photo|image|slide))?)$/i.test((e.getAttribute('aria-label')||e.title||e.innerText||'').trim())))
    const scrollParts=[...new Set([...roots,...within('[class*="thumb" i],[class*="scroll" i],[role="list"]')])]
    const scroller=!mode.skip.includes('scroll')&&scrollParts.find(e=>['x','y'].some(axis=>{
      const horizontal=axis==='x'
      return /^(auto|scroll)$/.test(getComputedStyle(e)[horizontal?'overflowX':'overflowY'])&&
        (horizontal?e.scrollWidth-e.clientWidth-e.scrollLeft:e.scrollHeight-e.clientHeight-e.scrollTop)>2
    }))
    const missing=!mode.skip.includes('reveal')&&unloaded.find(img=>{
      const rect=img.getBoundingClientRect()
      return rect.height>0&&roots.some(root=>root.contains(img))&&(rect.bottom<=0||rect.top>=innerHeight)
    })
    const totals=[...roots,...within('[aria-setsize]')].map(e=>Number(e.getAttribute('aria-setsize'))||0)
    for(const node of within('.swiper-pagination-total,.slick-total'))totals.push(Number(node.textContent.trim())||0)
    const total=Math.max(0,...totals)
    const active=within('[aria-current="true"],.swiper-slide-active,.slick-current')[0]
    const activeId=active&&(active.getAttribute('data-swiper-slide-index')||active.getAttribute('data-slick-index')||
      active.getAttribute('aria-posinset')||active.getAttribute('aria-label')||active.querySelector('img')?.alt)
    const numbered=within('button[aria-label],[role="button"][aria-label],.swiper-pagination-bullet[aria-label]').map(button=>{
      const label=button.getAttribute('aria-label')||''
      const match=label.match(/^(?:(?:go to|show|view|voir|afficher|aller à)(?: la)?\s+)?(?:slide|image|photo|vue|diapositive)\s+(\d+)$/i)
      return match?{button,index:Number(match[1])}:null
    }).filter(Boolean)
    const target=numbered.find(({button,index})=>!mode.skip.includes('image'+index)&&!button.disabled&&
      button.getAttribute('aria-disabled')!=='true'&&button.getAttribute('aria-current')!=='true')
    const action=next?'next':scroller?'scroll':target?'image'+target.index:missing?'reveal':null
    const cursor=JSON.stringify([action,activeId,scroller?.scrollLeft,scroller?.scrollTop,keys,missing?.alt])
    if(mode.advance===cursor){
      if(next)next.click()
      else if(scroller){
        const horizontal=/^(auto|scroll)$/.test(getComputedStyle(scroller).overflowX)&&scroller.scrollWidth-scroller.clientWidth-scroller.scrollLeft>2
        scroller.scrollBy({left:horizontal?Math.max(1,Math.floor(scroller.clientWidth*.85)):0,top:horizontal?0:Math.max(1,Math.floor(scroller.clientHeight*.85)),behavior:'instant'})
      }else if(target)target.button.click()
      else if(missing)missing.scrollIntoView({block:'center',behavior:'instant'})
    }
    return {photos:galleryPhotos,indexed:keys.filter(key=>positions.has(key)).map(key=>[positions.get(key),photos.get(key).url]),
      cursor,action,total,hasGallery:roots.length>0,pending:unloaded.length>0||roots.some(e=>e.getAttribute('aria-busy')==='true')}
  }
  const measures=[...document.querySelectorAll('[role="group"]')].find(e=>e.getClientRects().length&&/^(?:tailles?\s*(?:&|et)\s*mesures?|size\s*(?:&|and)\s*fit)$/i.test(e.getAttribute('aria-label')||''))
    || [...document.querySelectorAll('[role="dialog"]')].find(e=>e.getClientRects().length&&/guide des tailles|size guide/i.test(e.getAttribute('aria-label')||e.querySelector('h2,h3')?.innerText||''))
  const unit=measures?.querySelector('.bsc-size-unit-switch .unit-active')?.innerText?.trim()
  const garment=/(?:mesures?|mensurations?|dimensions?) (?:du |de l['’])(?:produit|vêtement|article)|(?:product|garment|item) measurements/i
  const bodyChart=/corps|corporel|mannequin|\bmodel\b|\bbody\b/i
  const tables=[...(measures?.querySelectorAll('table')||[])].filter(table=>table.getClientRects().length)
  const displayed=e=>(!e.getClientRects||e.getClientRects().length)&&!e.closest?.('[hidden],[aria-hidden="true"]')
  for(const table of tables) {
    if(table.closest?.('[class*="review" i],[class*="comment" i],[class*="model-info" i],[class*="buyer" i],[aria-label*="mannequin" i]'))continue
    if(!table.getClientRects().length||!unit||!/^(cm|in|inch|inches|pouces?)$/i.test(unit))continue
    // Prefer a table's own label. A selected tab is relevant only within the size guide.
    const panel=table.closest?.('[role="tabpanel"]')
    const tabId=panel?.getAttribute('aria-labelledby')
    const label=table.caption?.innerText||table.getAttribute?.('aria-label')||
      (tabId&&document.getElementById(tabId)?.innerText)||panel?.getAttribute('aria-label')||
      (tables.length===1&&measures.querySelector('[role="tab"][aria-selected="true"],button[aria-pressed="true"]')?.innerText)||''
    if(!garment.test(label)||bodyChart.test(label)||bodyChart.test(panel?.getAttribute('aria-label')||''))continue
    const rows=[...table.querySelectorAll('tr')].filter(row=>displayed(row)&&(!row.closest||row.closest('table')===table))
      .map(row=>[...row.querySelectorAll('th,td')].filter(cell=>displayed(cell)&&(!cell.closest||cell.closest('tr')===row)).map(c=>c.innerText.trim()))
    if(rows.length<2||rows.length>50||!rows[0].some(h=>/^(taille|size)$/i.test(h)))continue
    if(rows[0].some(h=>/^(?:poids|weight|stature|taille du mannequin|model height)\b/i.test(h)))continue
    const name=rows[0].join(' · ')
    // The full guide reader retains long headers as individual measurements.
    if(name.length>100)continue
    details.push({name:'Mesures du vêtement',value:unit.toLowerCase()})
    for(const row of rows.slice(1)){
      if(row.some(c=>/^(?:taille|size)$/i.test(c)))break
      if(row.length===rows[0].length&&row.join(' · ').length<=1000)details.push({name,value:row.join(' · ')})
    }
  }
  return {supplier_url:`https://${url.hostname}${url.pathname}`,supplier_sku:sku,title:title.slice(0,500),price,price_text:priceText,
    currency:'EUR',color,color_choice,selected_size,photos:galleryPhotos,sizes,description,details:details.slice(0,50),observed_at:new Date().toISOString()}
}

export function readSheinSearch() {
  if(/\/(?:risk\/challenge|captcha|challenge)(?:\/|$)/i.test(typeof location==='undefined'?'':location.pathname||'')
    || /vérifi(?:er|cation).{0,40}(?:humain|sécurité)|je (?:ne )?suis (?:pas )?(?:un robot|humain)|verify (that )?you are human|security verification|not a robot|captcha|accès refusé|access denied/i.test((document.body?.innerText||'')+' '+(document.title||''))
    || [...document.querySelectorAll('iframe')].some(e=>e.getClientRects?.().length&&/captcha|challenge|verification/i.test([e.title,e.src].join(' '))))return {error:'human_check',urls:[]}
  const urls=[]
  for(const link of document.querySelectorAll('a[href]')) {
    if(link.closest?.('[role="radiogroup"],.product-intro__size-choose,.product-intro__size-radio-list,[data-fit-link]')||
      /^(?:tall|curvy|curve|petite|maternity|plus size|grande taille)\s*[>›»→]?$/i.test((link.innerText||'').trim()))continue
    try {const u=new URL(link.href);if(u.protocol==='https:'&&['fr.shein.com','www.shein.com'].includes(u.hostname)&&/-p-\d{1,20}\.html$/i.test(u.pathname))urls.push(`${u.origin}${u.pathname}`)}catch{}
  }
  return {urls:[...new Set(urls)].slice(0,5)}
}

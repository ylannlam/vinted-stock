import {readSheinPage} from './extract.mjs'

const guideName=/^(?:guide (?:des? )?tailles?|tableau des tailles|size (?:guide|chart)|tailles?\s*(?:&|et)\s*mesures?|size\s*(?:&|and)\s*fit)$/i
const garmentName=/^(?:(?:mesures?|mensurations?|dimensions?|mensurations? et tailles?) (?:du |des |de l['’]|de la |de )(?:produit|vêtement|article|pièce)s?|(?:product|garment|item) (?:measurements?|size))(?:\s*[\(:].*)?$/i
const scopeSelector='[role="dialog"],dialog,[role="group"],[role="tabpanel"],[class*="size-guide"],[class*="sizeGuide"],[class*="sizeguide"],[class*="size-chart"],[class*="sizeChart"],[class*="size-fit"]'
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))

// Runs only against displayed tables. A local caption/panel takes precedence over a global active tab.
export function readGuideTables() {
  const clean=s=>String(s||'').replace(/\s+/g,' ').trim()
  const visible=e=>e?.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&!e.closest('[hidden],[aria-hidden="true"]')
  const txt=e=>clean(e?.innerText)
  const garment=/(mesures?|mensurations?|dimensions?) (?:du |des |de l['’]|de la |de )(produit|vêtement|article|pièce)s?|(?:product|garment|item) measurements?/i
  const body=/corps|corporell?e?s?|body measurements?|body size/i
  const active='[aria-selected="true"],[aria-pressed="true"],.unit-active,[class*="tab"][class*="active"],[class*="unit"][class*="active"]'
  const unitOf=s=>clean(s).match(/(?:^|[\d\s(/:])(?:centim[eè]tres?|centimeters?|cm)(?:$|[\s)/])/i)?'cm':/(?:^|[\d\s(/:])(?:in(?:ch(?:es)?)?|pouces?)(?:$|[\s)/])/i.test(clean(s))?'in':''
  const attrs=e=>clean(e?.getAttribute('aria-label')||txt(document.getElementById(e?.getAttribute('aria-labelledby'))))
  const result=[]
  for(const table of document.querySelectorAll('table,[role="table"],[role="grid"]')){
    if(!visible(table))continue
    const panel=table.closest('[role="tabpanel"]')
    const guide=table.closest('[role="dialog"],dialog')||table.closest('[role="group"],[class*="size-guide"],[class*="sizeGuide"],[class*="size-chart"],[class*="sizeChart"]')||panel?.parentElement
    let nearby=''
    for(let n=table;n&&n!==guide&&!nearby;n=n.parentElement){
      for(let prev=n.previousElementSibling;prev;prev=prev.previousElementSibling){
        if(!visible(prev)||prev.matches('[role="tab"],[role="tablist"]')||prev.querySelector('[role="tab"]'))continue
        const title=txt(prev)
        if(title.length<110&&(body.test(title)||garment.test(title))){nearby=title;break}
        if(prev.matches('table,[role="table"]')||prev.querySelector('table,[role="table"]'))break
      }
    }
    const selected=[...(guide?.querySelectorAll(active)||[])].filter(visible).map(txt)
    const caption=txt(table.caption)||attrs(table)
    const labels=[caption,attrs(panel),nearby,...selected,attrs(guide)]
    const context=labels.find(s=>garment.test(s)||body.test(s))||''
    if(!garment.test(context)||body.test(context)||body.test(attrs(panel)))continue
    const rows=[...table.querySelectorAll('tr,[role="row"]')].filter(visible).map(r=>[...r.querySelectorAll('th,td,[role="columnheader"],[role="rowheader"],[role="cell"],[role="gridcell"]')].filter(visible).map(txt))
    const index=rows.findIndex(row=>row.some(v=>/^(?:taille(?:s)?|size)(?:\s*\((?:FR|EU|SHEIN)\))?$/i.test(v)))
    if(index<0)continue
    const header=rows[index],si=header.findIndex(v=>/^(?:taille(?:s)?|size)\b/i.test(v))
    const guideUnits=selected.map(unitOf).filter(Boolean)
    const labeledUnit=txt(guide?.querySelector('[aria-label="Unit"],[aria-label="Unité"],.size-unit-label'))
    const unit=unitOf(caption)||unitOf(nearby)||(new Set(guideUnits).size===1?guideUnits[0]:'')||(!/\b(?:in|pouces?)\b/i.test(labeledUnit)?unitOf(labeledUnit):'')
    const piece=selected.find(s=>/^(?:hauts?|bas|chemises?|pantalons?|vestes?|jupes?|tops?|shirts?|pants|trousers|bottoms?|skirts?)$/i.test(s))||(/^(?:hauts?|bas|chemises?|pantalons?|vestes?|jupes?|tops?|shirts?|pants|trousers|bottoms?|skirts?)$/i.test(caption)?caption:'')
    for(const row of rows.slice(index+1,index+51)){
      if(!row[si]||row.length!==header.length)continue
      const measures=[]
      header.forEach((name,i)=>{
        if(i===si||!name||/^(?:fr|eu|uk|us|it|de|es|taille|size)\b/i.test(name)&&!/tour de taille/i.test(name))return
        const raw=row[i],u=unitOf(raw)||unitOf(name)||unit
        const val=raw.replace(/\s*(?:cm|in(?:ch(?:es)?)?|pouces?)$/i,'').trim()
        if(!u||!(/^\d{1,3}(?:[.,]\d{1,2})?(?:\s*[-–à~]\s*\d{1,3}(?:[.,]\d{1,2})?)?$/.test(val)))return
        const key=name.replace(/\s*\((?:cm|in|inch|inches|pouces?)\)\s*$/i,'').trim()
        measures.push({name:(piece?piece+' · ':'')+key,value:val+' '+u})
      })
      if(measures.length)result.push({size:row[si],measures})
    }
  }
  return result
}

// Some pages show a short panel for the currently selected size instead of a full chart.
export function readInlineMeasurements(){
  const heading=/^(?:(?:mesures?|mensurations?|dimensions?) (?:du |des |de l['’])(?:produit|vêtement|article)s?|(?:product|garment|item) measurements?)\s*[:：]?$/i
  const rows=[]
  for(const node of document.querySelectorAll('h2,h3,h4,strong,dt,span,[role="heading"]')){
    if(!node.getClientRects().length||!heading.test(node.innerText?.trim()||''))continue
    const box=node.parentElement
    if(!box||box.closest('[role="dialog"],dialog')||box.querySelector('table,[role="table"],[role="tablist"]'))continue
    const text=box.innerText||''
    if(text.length>1800||/mesures du corps|body measurements|guide des tailles|size guide/i.test(text))continue
    for(const match of text.matchAll(/(?:^|[\n,;|])\s*([\p{L}][\p{L} '(’)-]{1,55}?)\s*[:：]\s*(\d{1,3}(?:[.,]\d{1,2})?(?:\s*[-–à~]\s*\d{1,3}(?:[.,]\d{1,2})?)?)\s*(cm|inch(?:es)?|in|pouces?)\b/gimu)){
      rows.push({name:match[1].trim(),value:match[2]+' '+(match[3].toLowerCase()==='cm'?'cm':'in')})
    }
  }
  return rows
}

async function verified(page,base) {
  const state=await page.evaluate(readSheinPage)
  if(state.error)return state
  return state.supplier_sku===base.supplier_sku&&state.supplier_url===base.supplier_url&&(!base.color||state.color===base.color)?state:{error:'sku_mismatch'}
}
async function firstVisible(locator) {
  for(const node of await locator.all())if(await node.isVisible())return node
}
async function chartSnapshot(page) {
  const until=Date.now()+1800
  do{
    const rows=await page.evaluate(readGuideTables)
    if(rows.length)return rows
    await pause(120)
  }while(Date.now()<until)
  return []
}
async function readMeasurements(page,base) {
  let rows=await page.evaluate(readGuideTables)
  const exact=re=>page.getByText(re,{exact:true})
  const chartLink=/^(?:guide (?:des? )?tailles?|tableau des tailles|size (?:guide|chart))$/i
  const guide=await firstVisible(page.getByRole('button',{name:chartLink}))||await firstVisible(exact(chartLink))||await firstVisible(page.getByRole('button',{name:guideName}))||await firstVisible(exact(guideName))
  if(guide&&!rows.length){
    const checked=await verified(page,base)
    if(checked.error)return checked
    const target=guide.locator('xpath=ancestor-or-self::*[@aria-expanded][1]')
    if(!await target.count()||await target.getAttribute('aria-expanded')!=='true'){
      await guide.click({timeout:1800}).catch(()=>{})
    }
  }
  const scope=page.locator(scopeSelector).filter({visible:true})
  if(guide&&!rows.length)await scope.first().waitFor({state:'visible',timeout:850}).catch(()=>{})
  if(guide&&!rows.length)await exact(garmentName).first().waitFor({state:'visible',timeout:1200}).catch(()=>{})
  const garmentTab=await firstVisible(scope.getByRole('tab',{name:garmentName}))||await firstVisible(scope.getByText(garmentName,{exact:true}))||await firstVisible(exact(garmentName))
  if(garmentTab){
    const checked=await verified(page,base)
    if(checked.error)return checked
    if(await garmentTab.getAttribute('aria-selected')!=='true')await garmentTab.click({timeout:1500}).catch(()=>{})
  }
  rows=await chartSnapshot(page)
  // Two-piece sets can have a separate table per garment.
  const guideScopes=page.locator('[role="dialog"],dialog,[class*="size-guide"],[class*="sizeGuide"],[class*="size-chart"],[aria-label="Tailles & mesures"],[aria-label="Size & Fit"]').filter({visible:true})
  const pieces=guideScopes.locator('[role="tab"],button').filter({hasText:/^(?:hauts?|bas|chemises?|pantalons?|tops?|shirts?|pants|trousers|bottoms?)$/i})
  for(const label of [...new Set(await pieces.allTextContents())].slice(0,6)){
    const tab=await firstVisible(pieces.filter({hasText:label}))
    if(!tab||await tab.getAttribute('aria-selected')==='true')continue
    const check=await verified(page,base)
    if(check.error)return check
    await tab.click({timeout:1500}).catch(()=>{})
    await pause(220)
    rows.push(...await chartSnapshot(page))
  }
  let finalCheck=await verified(page,base)
  if(finalCheck.error)return finalCheck
  const dialog=await firstVisible(page.locator('[role="dialog"],dialog').filter({hasText:/size guide|guide (de|des) tailles|product measurements|mesures du produit/i}))
  if(dialog){
    const close=await firstVisible(dialog.getByRole('button',{name:/^(?:fermer|close)(?: (?:le guide|la fenêtre|dialog|window))?$/i}))
    if(close)await close.click({timeout:1500}).catch(()=>{})
    else await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden',timeout:1200}).catch(()=>{})
  }
  if(!rows.length){
    const fit=await firstVisible(page.getByRole('button',{name:/^(?:size (?:&|and) fit|tailles? (?:&|et) mesures?)$/i}))
    if(fit&&await fit.getAttribute('aria-expanded')==='false'){
      finalCheck=await verified(page,base)
      if(finalCheck.error)return finalCheck
      await fit.click({timeout:1500}).catch(()=>{})
      rows=await chartSnapshot(page)
    }
  }
  return {rows}
}

function sizeKey(label){return String(label||'').trim().toUpperCase()}
function sizeMatches(label,chartSize){
  if(sizeKey(label)===sizeKey(chartSize))return true
  const tokens=sizeKey(label).match(/[A-Z0-9]+/g)||[]
  return /^(?:[0-9]*X[SL]|S|M|L|XL|XXL|XXXL)$/.test(sizeKey(chartSize))&&tokens.includes(sizeKey(chartSize))
}
export async function collectVariants(page,base) {
  if(base.selected_size)return {error:'selected_size'}
  const chart=await readMeasurements(page,base)
  if(chart.error)return chart
  const group=page.getByRole('radiogroup',{name:/^(?:tailles?|sizes?)(?:\s+(?:options?|disponibles?))?$/i}).or(page.locator('.product-intro__size-choose, .product-intro__size .product-intro__size-radio-list'))
  const variants=[]
  for(const initial of base.sizes.slice(0,50)){
    const item={...initial,price_checked:true}
    variants.push(item)
    const measures=new Map()
    for(const row of chart.rows.filter(r=>sizeMatches(item.size,r.size))){
      for(const m of row.measures)measures.set(m.name+'\n'+m.value,m)
    }
    if(measures.size)item.measures=[...measures.values()].slice(0,32)
    if(item.availability==='unavailable')continue
    const option=await firstVisible(group.getByRole('radio',{name:item.size,exact:true}).or(group.getByRole('button',{name:item.size,exact:true})))||await firstVisible(group.getByText(item.size,{exact:true}))
    if(!option||!await option.isEnabled())continue
    const before=await verified(page,base)
    if(before.error)return before
    const pending=new Set()
    let lastActivity=0
    const started=r=>{if(['fetch','xhr'].includes(r.resourceType())){pending.add(r);lastActivity=Date.now()}}
    const ended=r=>{if(pending.delete(r))lastActivity=Date.now()}
    page.on('request',started);page.on('requestfinished',ended);page.on('requestfailed',ended)
    try{
      try{await option.click({timeout:1800})}catch{continue}
      const start=Date.now()
      let stableSince=start,lastPrice=null
      while(Date.now()-start<5500){
        await pause(160)
        const state=await verified(page,base)
        if(state.error==='price_unreadable')continue
        if(state.error)return state
        if(state.selected_size!==item.size||state.price_text!==lastPrice){
          stableSince=Date.now();lastPrice=state.price_text;continue
        }
        const minimum=state.price===before.price?1650:950
        if(Date.now()-start<minimum||Date.now()-Math.max(stableSince,lastActivity)<420||pending.size)continue
        if(await page.locator('#productMainPriceId[aria-busy="true"],[aria-busy="true"] #productMainPriceId').count())continue
        item.availability='available'
        item.quote={size:state.selected_size,price:state.price,display:state.price_text,currency:state.currency}
        if(!measures.size){
          const inline=await page.evaluate(readInlineMeasurements)
          if(inline.length)item.measures=inline.slice(0,32)
        }
        break
      }
    }finally{
      page.off('request',started);page.off('requestfinished',ended);page.off('requestfailed',ended)
    }
  }
  return {...base,sizes:variants}
}

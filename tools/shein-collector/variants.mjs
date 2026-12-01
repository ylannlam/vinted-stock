import {readGuideTables,readInlineMeasurements,measuresForOption,chartOptions} from './size-guide.mjs'
import {readSheinPage} from './extract.mjs'

const guideName=/^(?:guide (?:des? )?tailles?|tableau des tailles|size (?:guide|chart)|tailles?\s*(?:&|et)\s*mesures?|size\s*(?:&|and)\s*fit)$/i
const garmentName=/^(?:(?:mesures?|mensurations?|dimensions?|taille|mensurations? et tailles?) (?:du |des |de l['’]|de la |de )?(?:produit|vêtement|article|pièce)s?|(?:product|garment|item) (?:measurements?|size))(?:\s*[\(:].*)?$/i
const scopeSelector='[role="dialog"],dialog,[role="group"],[role="tabpanel"],[class*="size-guide"],[class*="sizeGuide"],[class*="sizeguide"],[class*="size-chart"],[class*="sizeChart"],[class*="size-fit"]'
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))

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

export async function collectVariants(page,base) {
  if(base.selected_size)return {error:'selected_size'}
  const chart=await readMeasurements(page,base)
  if(chart.error)return chart
  const group=page.getByRole('radiogroup',{name:/^(?:tailles?|sizes?)(?:\s+(?:options?|disponibles?))?$/i}).or(page.locator('.product-intro__size-choose, .product-intro__size .product-intro__size-radio-list'))
  const variants=[]
  for(const initial of chartOptions(base.sizes,chart.rows).slice(0,50)){
    const item={...initial,price_checked:true}
    variants.push(item)
    const measures=measuresForOption(item.size,chart.rows)
    if(measures.length)item.measures=measures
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
        if(!measures.length&&Date.now()-start>=950&&!item.measures){
          const inline=await page.evaluate(readInlineMeasurements)
          if(inline.length)item.measures=inline.slice(0,32)
        }
        if(Date.now()-start<minimum||Date.now()-Math.max(stableSince,lastActivity)<420||pending.size)continue
        if(await page.locator('#productMainPriceId[aria-busy="true"],[aria-busy="true"] #productMainPriceId').count())continue
        item.availability='available'
        item.quote={size:state.selected_size,price:state.price,display:state.price_text,currency:state.currency}
        break
      }
    }finally{
      page.off('request',started);page.off('requestfinished',ended);page.off('requestfailed',ended)
    }
  }
  return {...base,sizes:variants}
}

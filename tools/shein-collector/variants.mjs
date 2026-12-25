import {readGuideTables,readInlineMeasurements,measuresForOption,chartOptions} from './size-guide.mjs'
import {readSheinPage} from './extract.mjs'

const guideName=/^(?:guide (?:des? )?tailles?|tableau des tailles|size (?:guide|chart)|tailles?\s*(?:&|et)\s*mesures?|size\s*(?:&|and)\s*fit)$/i
const garmentName=/^(?:(?:mesures?|mensurations?|dimensions?|taille|mensurations? et tailles?) (?:du |des |de l['’]|de la |de )?(?:produit|vêtement|article|pièce)s?|(?:product|garment|item) (?:measurements?|size))(?:\s*[\(:].*)?$/i
const scopeSelector='[role="dialog"],dialog,[role="group"],[role="tabpanel"],[class*="size-guide"],[class*="sizeGuide"],[class*="sizeguide"],[class*="size-chart"],[class*="sizeChart"],[class*="size-fit"]'
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))

async function verified(page,base) {
  const state=await page.evaluate(readSheinPage,'variant')
  if(state.error)return state
  if(state.supplier_sku!==base.supplier_sku||state.supplier_url!==base.supplier_url||
      (base.color&&state.color!==base.color)||(base.color_choice&&state.color_choice!==base.color_choice))return {error:'sku_mismatch'}
  // A label or selected swatch may first appear after the guide opens. Pin it
  // for the remaining size checks without relabelling earlier readings.
  if(!base.color&&state.color)base.color=state.color
  if(!base.color_choice&&state.color_choice)base.color_choice=state.color_choice
  return state
}
// A hidden or unpainted tab never reaches Playwright's "stable" check (it waits for animation frames).
// The same click is then dispatched directly; the readings that follow still verify its effect.
async function tap(target,timeout){
  try{await target.click({timeout});return true}
  catch{try{await target.click({timeout,force:true});return true}catch{return false}}
}
async function firstVisible(locator) {
  for(const node of await locator.all())if(await node.isVisible())return node
}
export async function clickSize(page,base,size,script=false){
  const handle=await page.evaluateHandle(readSheinPage,{control:size,sku:base.supplier_sku,url:base.supplier_url})
  try{
    const option=handle.asElement()
    if(!option||!await option.isVisible()||!await option.isEnabled())return false
    // Clic de secours : il part de la page elle-même, une fenêtre posée devant la taille ne l'arrête pas.
    if(script){await option.evaluate(node=>node.click());return true}
    return await tap(option,1800)
  }catch{return false}finally{await handle.dispose()}
}
export async function clearSelectedSize(page,base){
  if(!await clickSize(page,base,base.selected_size))return {error:'selected_size'}
  const deadline=Date.now()+4500
  let stableSince=0,lastPrice=''
  do{
    const state=await verified(page,{...base})
    if(state.error&&state.error!=='price_unreadable')return state
    if(state.error||state.selected_size||state.pending_price){stableSince=0;lastPrice=''}
    else if(!stableSince||state.price_text!==lastPrice){stableSince=Date.now();lastPrice=state.price_text}
    else if(Date.now()-stableSince>=1650){
      const full=await page.evaluate(readSheinPage)
      if(full.error)return full
      if(full.supplier_url!==base.supplier_url||full.supplier_sku!==base.supplier_sku)return {error:'sku_mismatch'}
      if(!full.selected_size&&full.price_text===lastPrice)return full
      stableSince=0
    }
    await pause(120)
  }while(Date.now()<deadline)
  return {error:'selected_size'}
}
async function chartSnapshot(page,previousBodyTables=[],until=Date.now()+5000,tab=null,stopped=()=>false) {
  do{
    if(stopped())return []
    const rows=await page.evaluate(readGuideTables,previousBodyTables)
    if(rows.length)return rows
    if(tab&&await tab.isVisible())break
    await pause(120)
  }while(Date.now()<until)
  return []
}
async function readMeasurements(page,base,{until,stopped=()=>false}={}) {
  let rows=await page.evaluate(readGuideTables)
  const exact=re=>page.getByText(re,{exact:true})
  const chartLink=/^(?:guide (?:des? )?tailles?|tableau des tailles|size (?:guide|chart))$/i
  const guide=await firstVisible(page.getByRole('button',{name:chartLink}))||await firstVisible(exact(chartLink))||await firstVisible(page.getByRole('button',{name:guideName}))||await firstVisible(exact(guideName))
  const tabLabel=exact(garmentName).filter({visible:true}).first()
  if(guide&&!rows.length){
    const checked=await verified(page,base)
    if(checked.error)return checked
    if(stopped())return {rows}
    const target=guide.locator('xpath=ancestor-or-self::*[@aria-expanded][1]')
    if(!await target.count()||await target.getAttribute('aria-expanded')!=='true'){
      await tap(guide,1800)
    }
  }
  const scope=page.locator(scopeSelector).filter({visible:true})
  // Some guides display the garment table immediately and have no tab at all.
  let rowsUntil=guide?Date.now()+6000:until
  if(guide&&!rows.length)rows=await chartSnapshot(page,[],rowsUntil,tabLabel,stopped)
  if(stopped())return {rows}
  const garmentTab=await firstVisible(scope.getByRole('tab',{name:garmentName}))||await firstVisible(scope.getByText(garmentName,{exact:true}))||await firstVisible(exact(garmentName))
  let previousBodyTables=[]
  if(garmentTab){
    const checked=await verified(page,base)
    if(checked.error)return checked
    if(await garmentTab.getAttribute('aria-selected')!=='true'){
      // Some guides switch the tab label before the old body measurements are replaced.
      previousBodyTables=await page.evaluate(readGuideTables,'body')
      await tap(garmentTab,2500)
      rowsUntil=Date.now()+5000
      rows=[]
    }
  }
  if(!rows.length)rows=await chartSnapshot(page,previousBodyTables,rowsUntil,null,stopped)
  // Two-piece sets can have a separate table per garment.
  const guideScopes=page.locator('[role="dialog"],dialog,[class*="size-guide"],[class*="sizeGuide"],[class*="size-chart"],[aria-label="Tailles & mesures"],[aria-label="Size & Fit"]').filter({visible:true})
  const pieces=guideScopes.locator('[role="tab"],button').filter({hasText:/^(?:hauts?|bas|chemises?|pantalons?|tops?|shirts?|pants|trousers|bottoms?)$/i})
  for(const label of [...new Set(await pieces.allTextContents())].slice(0,6)){
    if(stopped())return {rows}
    const tab=await firstVisible(pieces.filter({hasText:label}))
    if(!tab||await tab.getAttribute('aria-selected')==='true')continue
    const check=await verified(page,base)
    if(check.error)return check
    await tap(tab,1500)
    await pause(220)
    rows.push(...await chartSnapshot(page,previousBodyTables,undefined,null,stopped))
  }
  if(stopped())return {rows}
  let finalCheck=await verified(page,base)
  if(finalCheck.error)return finalCheck
  const drawer=page.locator('.sui-drawer__ctn,.sui-dialog').filter({has:page.locator('.bsc-size-guide__dialog,.bsc-size-guide__content')})
  const dialog=await firstVisible(drawer)||await firstVisible(page.locator('[role="dialog"],dialog,[aria-modal="true"],.bsc-size-guide__dialog').filter({hasText:/size guide|guide (de|des) tailles|product measurements|mesures (?:du )?produits?/i}))
  if(dialog){
    const close=await firstVisible(dialog.getByRole('button',{name:/^(?:fermer|close)(?: (?:le guide|la fenêtre|dialog|window))?$/i}))||
      await firstVisible(dialog.locator('.sui-drawer__close-btn,.sui-dialog__closebtn'))
    if(close)await tap(close,1500)
    else await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden',timeout:1200}).catch(()=>{})
  }
  if(!rows.length){
    const fit=await firstVisible(page.getByRole('button',{name:/^(?:size (?:&|and) fit|tailles? (?:&|et) mesures?)$/i}))
    if(fit&&await fit.getAttribute('aria-expanded')==='false'){
      finalCheck=await verified(page,base)
      if(finalCheck.error)return finalCheck
      await tap(fit,1500)
      rows=await chartSnapshot(page,[],undefined,null,stopped)
    }
  }
  return {rows}
}

async function readSize(page,base,item,measures,stopped) {
  if(stopped())return
  const before=await verified(page,base)
  if(before.error)return before
  if(stopped())return
  const changingSize=before.selected_size!==item.size
  const compareInline=!measures.length&&changingSize&&(base.sizes?.length??0)>1
  const previousInline=compareInline?await page.evaluate(readInlineMeasurements,{size:item.size}):[]
  const pending=new Set()
  let lastActivity=0
  const started=request=>{
    if(!['fetch','xhr'].includes(request.resourceType()))return
    const {hostname,pathname}=new URL(request.url())
    // Ignore analytics collection only. An unknown endpoint may supply a late price.
    if(/(?:^|\.)google-analytics\.com$/i.test(hostname)&&/^\/(?:g\/|j\/|mp\/)?collect\/?$/i.test(pathname))return
    pending.add(request)
    lastActivity=Date.now()
  }
  const ended=r=>{if(pending.delete(r))lastActivity=Date.now()}
  page.on('request',started);page.on('requestfinished',ended);page.on('requestfailed',ended)
  try{
    if(changingSize&&!await clickSize(page,base,item.size))return
    const start=Date.now()
    let stableSince=start,lastPrice=null,sawPriceBusy=false
    while(!stopped()&&Date.now()-start<5500){
      const state=await verified(page,base)
      if(state.error&&state.error!=='price_unreadable')return state
      const now=Date.now()
      if(!before.pending_price&&state.selected_size===item.size&&state.price_busy)sawPriceBusy=true
      if(state.selected_size!==item.size||state.price_text!==lastPrice||state.pending_price){
        stableSince=now
      }
      lastPrice=state.price_text
      // Only the price element's own busy cycle confirms a same-price refresh.
      // Without it retain the longer window for delayed size-specific prices.
      const minimum=sawPriceBusy&&measures.length?0:state.price===before.price?1650:950
      if(!state.error&&state.selected_size===item.size&&!state.pending_price&&!pending.size&&
         now-start>=minimum&&now-Math.max(stableSince,lastActivity)>=420){
        item.availability='available'
        item.quote={size:state.selected_size,price:state.price,display:state.price_text,currency:state.currency}
        break
      }
      await pause(100)
    }
    if(!measures.length){
      const current=await verified(page,base)
      if(current.error&&current.error!=='price_unreadable')return current
      if(current.selected_size===item.size&&!current.pending_price){
        let inline=await page.evaluate(readInlineMeasurements,{size:item.size})
        if(inline.length&&JSON.stringify(inline)===JSON.stringify(previousInline)){
          // An unlabelled panel may still describe the previously selected size.
          inline=await page.evaluate(readInlineMeasurements,{size:item.size,onlyBound:true})
        }
        if(inline.length)item.measures=inline.slice(0,32)
      }
    }
  }finally{
    page.off('request',started);page.off('requestfinished',ended);page.off('requestfailed',ended)
  }
}

export async function collectVariants(page,base,timings={}) {
  if(base.selected_size)return {error:'selected_size'}
  const identity={...base}
  const until=Date.now()+5000
  const started=performance.now()
  // Read the price controls before opening a drawer that can cover the entire
  // product. An already visible table still enables the faster price path.
  let options=base.sizes||[]
  const pricesFirst=options.length>0
  let chart=pricesFirst?{rows:await page.evaluate(readGuideTables)}:await readMeasurements(page,identity)
  if(chart.error)return chart
  if(!options.length&&chart.rows.length){
    const names=await page.evaluate(readSheinPage,{guideSizes:chartOptions([],chart.rows).map(row=>row.size)})
    if(!Array.isArray(names))return names
    options=names.map(size=>({size,availability:'unknown'}))
  }
  const variants=options.slice(0,50).map(s=>({...s,price_checked:true}))
  const guideFinished=performance.now()
  for(const item of variants){
    if(item.availability==='unavailable')continue
    const error=await readSize(page,identity,item,measuresForOption(item.size,chart.rows),()=>page.isClosed())
    if(error)return error
  }
  const sizesFinished=performance.now()
  if(pricesFirst){
    chart=await readMeasurements(page,identity,{until})
    if(chart.error)return chart
  }
  for(const item of variants){
    const measures=measuresForOption(item.size,chart.rows)
    if(measures.length)item.measures=measures
  }
  // A control can be replaced during rendering or covered on the first pass.
  // Revisit only unread prices after the guide closes, with one shared time budget.
  const retryStart=performance.now(),retryUntil=Date.now()+8000
  for(const item of variants){
    if(Date.now()>=retryUntil)break
    if(item.quote||item.availability==='unavailable')continue
    const error=await readSize(page,identity,item,item.measures||[],()=>page.isClosed()||Date.now()>=retryUntil)
    if(error)return error
  }
  const retryMs=performance.now()-retryStart
  // A name can render only after a size is selected. If the initial swatch
  // wasn't observable, confirm the neutral product and take fresh readings.
  let color=base.color
  if(!color&&identity.color){
    if(base.color_choice)color=identity.color
    else{
      const state=await verified(page,identity)
      if(state.error&&state.error!=='price_unreadable')return state
      if(!state.error){
        const neutral=state.selected_size?await clearSelectedSize(page,state):await page.evaluate(readSheinPage)
        if(neutral.error==='sku_mismatch'||neutral.error==='human_check')return neutral
        if(!neutral.error&&!neutral.selected_size&&neutral.color===identity.color&&
           neutral.supplier_sku===base.supplier_sku&&neutral.supplier_url===base.supplier_url){
          return collectVariants(page,neutral,timings)
        }
      }
    }
  }
  timings.guideMs=guideFinished-started+(retryStart-sizesFinished)
  timings.sizesMs=sizesFinished-guideFinished+retryMs
  timings.priceTotal=variants.filter(item=>item.availability!=='unavailable').length
  timings.prices=variants.filter(item=>item.quote).length
  timings.measureTotal=variants.length
  timings.measures=variants.filter(item=>item.measures?.length).length
  if(timings.priceTotal>0 && !timings.prices && !timings.measures)return {error:'size_readings_missing'}
  const {color_choice,...product}=base
  return {...product,color,sizes:variants}
}

import {readGuideTables,readInlineMeasurements,measuresForOption,chartOptions} from './size-guide.mjs'
import {readSheinPage} from './extract.mjs'

const guideName=/^(?:guide (?:des? )?tailles?|tableau des tailles|size (?:guide|chart)|tailles?\s*(?:&|et)\s*mesures?|size\s*(?:&|and)\s*fit)$/i
const garmentName=/^(?:(?:mesures?|mensurations?|dimensions?|taille|mensurations? et tailles?) (?:du |des |de l['’]|de la |de )?(?:produit|vêtement|article|pièce)s?|(?:product|garment|item) (?:measurements?|size))(?:\s*[\(:].*)?$/i
const scopeSelector='[role="dialog"],dialog,[role="group"],[role="tabpanel"],[class*="size-guide"],[class*="sizeGuide"],[class*="sizeguide"],[class*="size-chart"],[class*="sizeChart"],[class*="size-fit"]'
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))

async function verified(page,base) {
  const state=await page.evaluate(readSheinPage,'variant')
  if(state.error)return state
  return state.supplier_sku===base.supplier_sku&&state.supplier_url===base.supplier_url&&(!base.color||state.color===base.color)?state:{error:'sku_mismatch'}
}
async function firstVisible(locator) {
  for(const node of await locator.all())if(await node.isVisible())return node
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
async function readMeasurements(page,base,{defer=false,until,stopped=()=>false}={}) {
  let rows=await page.evaluate(readGuideTables)
  const exact=re=>page.getByText(re,{exact:true})
  const chartLink=/^(?:guide (?:des? )?tailles?|tableau des tailles|size (?:guide|chart))$/i
  const guide=await firstVisible(page.getByRole('button',{name:chartLink}))||await firstVisible(exact(chartLink))||await firstVisible(page.getByRole('button',{name:guideName}))||await firstVisible(exact(guideName))
  const tabLabel=exact(garmentName).filter({visible:true}).first()
  if(defer&&!guide&&!rows.length&&!await tabLabel.isVisible())
    return {rows:[],deferred:true}
  if(guide&&!rows.length){
    const checked=await verified(page,base)
    if(checked.error)return checked
    if(stopped())return {rows}
    const target=guide.locator('xpath=ancestor-or-self::*[@aria-expanded][1]')
    if(!await target.count()||await target.getAttribute('aria-expanded')!=='true'){
      await guide.click({timeout:1800}).catch(()=>{})
    }
  }
  const scope=page.locator(scopeSelector).filter({visible:true})
  // Some guides display the garment table immediately and have no tab at all.
  if(guide&&!rows.length)rows=await chartSnapshot(page,[],Date.now()+6000,tabLabel,stopped)
  if(stopped())return {rows}
  const garmentTab=await firstVisible(scope.getByRole('tab',{name:garmentName}))||await firstVisible(scope.getByText(garmentName,{exact:true}))||await firstVisible(exact(garmentName))
  let previousBodyTables=[]
  if(garmentTab){
    const checked=await verified(page,base)
    if(checked.error)return checked
    if(await garmentTab.getAttribute('aria-selected')!=='true'){
      // Some guides switch the tab label before the old body measurements are replaced.
      previousBodyTables=await garmentTab.evaluate(tab=>{
        const guide=tab.closest('dialog,[role="dialog"],[aria-modal="true"]')
        if(!guide)return []
        const selectedBody=[...guide.querySelectorAll('[aria-selected="true"],[aria-pressed="true"],[data-state="active"],.active')].some(e=>
          e.getClientRects().length&&/^(?:mesures (?:du )?corps|body measurements)$/i.test(e.innerText.trim()))
        if(!selectedBody)return []
        return [...guide.querySelectorAll('table,[role="table"],[role="grid"],.size-table')].filter(e=>e.getClientRects().length)
          .map(e=>e.innerText.replace(/\s+/g,' ').trim())
      })
      await garmentTab.click({timeout:2500}).catch(()=>{})
      rows=[]
    }
  }
  if(!rows.length)rows=await chartSnapshot(page,previousBodyTables,guide||garmentTab?undefined:until,null,stopped)
  // Two-piece sets can have a separate table per garment.
  const guideScopes=page.locator('[role="dialog"],dialog,[class*="size-guide"],[class*="sizeGuide"],[class*="size-chart"],[aria-label="Tailles & mesures"],[aria-label="Size & Fit"]').filter({visible:true})
  const pieces=guideScopes.locator('[role="tab"],button').filter({hasText:/^(?:hauts?|bas|chemises?|pantalons?|tops?|shirts?|pants|trousers|bottoms?)$/i})
  for(const label of [...new Set(await pieces.allTextContents())].slice(0,6)){
    if(stopped())return {rows}
    const tab=await firstVisible(pieces.filter({hasText:label}))
    if(!tab||await tab.getAttribute('aria-selected')==='true')continue
    const check=await verified(page,base)
    if(check.error)return check
    await tab.click({timeout:1500}).catch(()=>{})
    await pause(220)
    rows.push(...await chartSnapshot(page,previousBodyTables,undefined,null,stopped))
  }
  if(stopped())return {rows}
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
      rows=await chartSnapshot(page,[],undefined,null,stopped)
    }
  }
  return {rows}
}

async function readSize(page,base,item,measures,stopped) {
  const group=page.getByRole('radiogroup',{name:/^(?:tailles?|sizes?)(?:\s+(?:options?|disponibles?))?$/i}).or(page.locator('.product-intro__size-choose, .product-intro__size .product-intro__size-radio-list'))
  const option=await firstVisible(group.getByRole('radio',{name:item.size,exact:true}).or(group.getByRole('button',{name:item.size,exact:true})))||await firstVisible(group.getByText(item.size,{exact:true}))
  if(!option||!await option.isEnabled()||stopped())return
  const before=await verified(page,base)
  if(before.error)return before
  if(stopped())return
  const pending=new Set()
  let lastActivity=0
  const started=r=>{if(['fetch','xhr'].includes(r.resourceType())){pending.add(r);lastActivity=Date.now()}}
  const ended=r=>{if(pending.delete(r))lastActivity=Date.now()}
  page.on('request',started);page.on('requestfinished',ended);page.on('requestfailed',ended)
  try{
    try{await option.click({timeout:1800})}catch{return}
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
      if(state.selected_size===item.size&&!state.pending_price&&!measures.length&&now-start>=950&&!item.measures){
        const inline=await page.evaluate(readInlineMeasurements)
        if(inline.length)item.measures=inline.slice(0,32)
      }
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
  }finally{
    page.off('request',started);page.off('requestfinished',ended);page.off('requestfailed',ended)
  }
}

export async function collectVariants(page,base,navigate) {
  if(base.selected_size)return {error:'selected_size'}
  const until=Date.now()+5000
  const variants=(base.sizes||[]).slice(0,50).map(s=>({...s,price_checked:true}))
  const pending=variants.filter(item=>item.availability!=='unavailable')
  const retry=[]
  let chart={rows:[]},failure=null,helper=null,helperReading=false,mainDone=false
  const stopped=()=>Boolean(failure)||page.isClosed()

  async function consume(tab,queue,secondary=false) {
    while(!stopped()&&queue.length){
      const item=queue.shift(),reading={...item}
      const measures=measuresForOption(item.size,chart.rows)
      try{
        const result=await readSize(tab,base,reading,measures,stopped)
        if(result?.error==='human_check'){
          failure=secondary?{error:'human_check',verificationPage:tab}:result
          return
        }
        if(secondary&&(result?.error||!reading.quote)){
          retry.push(item)
          return
        }
        if(result?.error){failure??=result;return}
        Object.assign(item,reading)
      }catch(error){
        if(!secondary)throw error
        retry.push(item)
        return
      }
    }
  }

  async function help() {
    helper=await page.context().newPage()
    if(mainDone||stopped())return
    const interrupted=await navigate(helper,base.supplier_url)
    if(mainDone||stopped())return
    const initial=interrupted||await verified(helper,base)
    if(initial.error==='human_check'){
      failure={error:'human_check',verificationPage:helper}
      return
    }
    if(initial.refused){failure=initial;return}
    // Both views must show the exact same item, colour and initial displayed price.
    if(initial.error||initial.selected_size||Number(initial.price)!==Number(base.price))return
    helperReading=true
    await consume(helper,pending,true)
  }
  // Only one extra tab in the same browser session. Its loading overlaps the size guide.
  const helping=navigate&&pending.length>=4?help().catch(()=>{}):Promise.resolve()
  try{
    chart=await readMeasurements(page,base,{defer:Boolean(variants.length),stopped})
    if(chart.error)failure??=chart
    if(!variants.length&&!failure){
      for(const size of chartOptions([],chart.rows).slice(0,50)){
        const item={...size,price_checked:true}
        variants.push(item)
        pending.push(item)
      }
    }
    await consume(page,pending)
  }catch(error){
    failure??={error:'page_unavailable'}
  }finally{
    mainDone=true
    if(helper&&!helperReading&&helper!==failure?.verificationPage)await helper.close().catch(()=>{})
    await helping
    if(helper&&helper!==failure?.verificationPage)await helper.close().catch(()=>{})
  }
  if(failure)return failure
  await consume(page,retry)
  if(failure)return failure
  if(chart.deferred){
    chart=await readMeasurements(page,base,{until})
    if(chart.error)return chart
  }
  for(const item of variants){
    const measures=measuresForOption(item.size,chart.rows)
    if(measures.length)item.measures=measures
  }
  return {...base,sizes:variants}
}

import {readSheinPage} from './extract.mjs'
import {readGuideTables,readInlineMeasurements,measuresForOption,chartOptions} from './size-guide.mjs'

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))

// Isolated-world actions on the owned SHEIN product tab only.
export function productControl({operation,size,piece,id,sku}){
  const text=document.body?.innerText||''
  if(location.pathname.match(/-p-(\d+)\.html$/i)?.[1]!==id)return {error:'page_unavailable'}
  if(/captcha|je suis humain|vérification de sécurité|not a robot|verify.{0,30}human|security verification/i.test(text)||
    [...document.querySelectorAll('iframe')].some(f=>f.getClientRects().length&&/captcha|challenge|verification/i.test(f.title+' '+f.src)))return {error:'human_check'}
  const labels=[...document.querySelectorAll('button[aria-label]')].map(e=>e.getAttribute('aria-label').match(/^(?:copy (?:the )?|copier (?:le )?)sku\s*[:：]?\s+([\w-]+)$/i)?.[1]).filter(Boolean)
  const skus=new Set(labels.length?labels:[...text.matchAll(/\bSKU\s*[:：]\s*([\w-]+)/gi)].map(m=>m[1]))
  if(skus.size!==1||[...skus][0].toLowerCase()!==sku.toLowerCase())return {error:'sku_mismatch'}
  const visible=e=>e?.getClientRects().length&&!e.closest('[hidden],[aria-hidden="true"]')&&getComputedStyle(e).visibility!=='hidden'
  const name=e=>(e.getAttribute('aria-label')||e.innerText||'').trim().replace(/\s+/g,' ')
  const dialog=[...document.querySelectorAll('dialog,[role="dialog"],[class*="size-guide__dialog"],[class*="sizeGuide-dialog"]')].find(e=>visible(e)&&/guide des tailles|size guide|measurements|mensurations|mesures du produit/i.test(name(e)+' '+e.innerText))
  const selector='button,[role="button"],[role="tab"],summary,a,span,label,div'
  const controls=(root,re)=>[...root.querySelectorAll(selector)].filter(e=>visible(e)&&!e.closest('header,footer,[class*="recommendation"],[class*="customer-review"]')&&name(e).length<120&&re.test(name(e)))
  const product=/^(?:(?:mesures?|mensurations?|dimensions?|taille) (?:du |des |de l['’]|de la |de )?(?:produit|vêtement|article|pièce)s?|(?:garment|product|item) (?:measurements?|size))(?:\s*[\(:].*)?$/i
  const parts=/^(?:hauts?|bas|chemises?|pantalons?|vestes?|jupes?|tops?|shirts?|pants|trousers|bottoms?|skirts?)$/i
  let control
  switch(operation){
    case 'open':
      if(dialog)return {opened:true}
      control=controls(document,/^(?:guide (?:des? )?tailles?|tableau des tailles|size (?:guide|chart))$/i)[0]
      break
    case 'fit':
      control=controls(document,/^(?:tailles? (?:&|et) (?:mesures?|coupe)|size (?:&|and) fit)$/i)[0]
      break
    case 'garment':control=controls(dialog||document,product).find(e=>e.matches('button,[role="tab"],[role="button"]'))||controls(dialog||document,product)[0];break
    case 'pieces':return {pieces:dialog?[...new Set(controls(dialog,parts).filter(e=>e.matches('button,[role="tab"]')).map(name))].slice(0,6):[]}
    case 'piece':control=dialog&&controls(dialog,parts).find(e=>name(e)===piece);break
    case 'close':
      if(dialog)control=[...dialog.querySelectorAll('button,[role="button"],[aria-label],.close-btn')].find(e=>visible(e)&&/^(?:fermer|close|×)(?: (?:le guide|la fenêtre|dialog|window))?$/i.test(name(e)))
      if(!control&&dialog?.matches('dialog[open]')){dialog.close();return {opened:true}}
      break
    case 'size':{
      const group=[...document.querySelectorAll('[role="radiogroup"]')].find(e=>visible(e)&&/^(?:tailles?|sizes?)(?:\s+(?:options?|disponibles?))?$/i.test(e.getAttribute('aria-label')||''))||document.querySelector('.product-intro__size-choose,.product-intro__size .product-intro__size-radio-list')
      if(!dialog&&group)control=[...group.querySelectorAll('[role="radio"],button,.product-intro__size-radio')].find(e=>visible(e)&&name(e)===size)
      break
    }
    default:return {opened:false}
  }
  if(!control||control.disabled||control.closest('[aria-disabled="true"]'))return {opened:false}
  const link=control.closest('a[href]')
  if(link&&link.getAttribute('href')&&!link.getAttribute('href').startsWith('#'))return {opened:false}
  if(!control.closest('[aria-expanded="true"]')||!['open','fit'].includes(operation)){
    if(control.getAttribute('aria-selected')!=='true')control.click()
  }
  return {opened:true}
}

export async function collectBrowserVariants(run,base){
  const id=new URL(base.supplier_url).pathname.match(/-p-(\d+)\.html$/i)?.[1]
  const act=async(operation,options={})=>{
    const reply=await run(productControl,{operation,id,sku:base.supplier_sku,...options})
    if(reply?.error)throw Object.assign(Error(reply.error),{code:reply.error})
    return reply
  }
  const verify=async()=>{
    const s=await run(readSheinPage)
    if(s.error)return s
    return s.supplier_url===base.supplier_url&&s.supplier_sku===base.supplier_sku&&s.color===base.color?s:{error:'sku_mismatch'}
  }
  const readRows=async(timeout,previousBodyTables=[])=>{
    const end=Date.now()+timeout
    do{
      const rows=await run(readGuideTables,previousBodyTables)
      if(rows.length||Date.now()>=end)return rows
      await sleep(200)
    }while(true)
  }
  try{
    let rows=await readRows(0)
    if(!rows.length&&((await act('open'))?.opened||(await act('fit'))?.opened)){
      // The guide may render after the dialog, initially displaying the body chart.
      let previousBodyTables=[]
      for(let i=0;i<8;i++){
        previousBodyTables=await run(readGuideTables,'body')
        if((await act('garment'))?.opened)break
        await sleep(160)
      }
      rows=await readRows(1400,previousBodyTables)
    }
    const {pieces}=await act('pieces')
    for(const piece of pieces){
      if((await act('piece',{piece})).opened){await sleep(300);rows.push(...await readRows(1000))}
    }
    await act('close')
    if(!rows.length&&(await act('fit')).opened)rows=await readRows(1000)
    const sizes=[]
    for(const original of chartOptions(base.sizes,rows).slice(0,50)){
      const item={...original,price_checked:true},measures=measuresForOption(item.size,rows)
      sizes.push(item)
      if(measures.length)item.measures=measures
      if(item.availability==='unavailable')continue
      const compareInline=!item.measures&&base.selected_size!==item.size&&(base.sizes?.length||0)>1
      const previousInline=compareInline?await run(readInlineMeasurements,{size:item.size}):[]
      if(!(await act('size',{size:item.size})).opened)continue
      const start=Date.now()
      let last='',since=start
      while(Date.now()-start<5500){
        await sleep(240)
        const s=await verify()
        if(s.error==='price_unreadable'){last='';continue}
        if(s.error)return s
        if(s.selected_size!==item.size){last='';continue}
        if(!item.measures&&Date.now()-start>=900){
          let inline=await run(readInlineMeasurements,{size:item.size})
          if(compareInline&&inline.length&&JSON.stringify(inline)===JSON.stringify(previousInline)){
            inline=await run(readInlineMeasurements,{size:item.size,onlyBound:true})
          }
          if(inline.length)item.measures=inline.slice(0,32)
        }
        if(s.price_text!==last){last=s.price_text;since=Date.now();continue}
        if(Date.now()-start<1650||Date.now()-since<550)continue
        item.availability='available'
        item.quote={size:s.selected_size,price:s.price,display:s.price_text,currency:s.currency}
        break
      }
    }
    return {...base,sizes}
  }catch(e){if(e.code)return {error:e.code};throw e}
}

// Expand only the product's two information sections. No purchase or variant controls.
// Self-contained for scripting.executeScript; abort before any click on a challenge.
export async function expandProductSection({section,expectedId,expectedSku}) {
  const text=document.body?.innerText||''
  if(/\/(?:risk\/challenge|captcha|challenge)(?:\/|$)/i.test(location.pathname)
    || /captcha|vérification de sécurité|not a robot|verify.{0,20}human|je ne suis pas un robot/i.test(text))return {error:'human_check'}
  const id=location.pathname.match(/-p-(\d+)\.html$/i)?.[1]
  const primaryNode=e=>(!e.getClientRects||e.getClientRects().length)&&!e.closest?.('a[href],[role="link"],[hidden],[aria-hidden="true"],[class*="recommend" i],[class*="review" i],[data-fit-link],.product-intro__size-choose,[role="radiogroup"]')
  const labels=[...document.querySelectorAll('button')].filter(primaryNode).map(e=>(e.getAttribute('aria-label')||'').trim())
  const tagged=[...new Set([...document.querySelectorAll('.product-intro__head-sku,.product-intro__sku,[data-testid="product-sku"],[itemprop="sku"]')].filter(primaryNode)
    .map(e=>(e.innerText||'').trim().match(/^(?:SKU\s*[:：]?\s*)?([a-z0-9_-]+)$/i)?.[1]).filter(Boolean))]
  const skuPattern=/^(?:copy (?:the )?sku|copier (?:le )?sku)\s*[:：]?\s+([A-Z0-9_-]+)$/i
  const fromButtons=[...new Set(labels.map(label=>label.match(skuPattern)?.[1]).filter(Boolean))]
  const fromText=[...new Set([...text.matchAll(/\bSKU\s*[:：]\s*([A-Za-z0-9_-]+)/gi)].map(m=>m[1]))]
  const candidates=fromButtons.length||tagged.length?[...new Set([...fromButtons,...tagged])]:fromText
  const sku=candidates.length===1?candidates[0]:''
  if(id!==expectedId||sku?.toLowerCase()!==expectedSku?.toLowerCase())return {error:'sku_mismatch'}
  const names=section==='description'?/^(?:description(?: du produit)?|détails (?:du produit|de l['’]article)|caractéristiques du produit|product (?:details|description))$/i:/^(?:tailles?\s*(?:&|et)\s*mesures?|size\s*(?:&|and)\s*fit|guide des tailles|size guide)$/i
  const button=[...document.querySelectorAll('button,[role="button"],details > summary')].find(e=>{
    if(!e.getClientRects().length||e.closest('aside,[class*="review" i],[class*="recommend" i]'))return false
    const name=e.querySelector('.head-left .title')?.innerText||e.innerText.split('\n')[0]||e.getAttribute('aria-label')||''
    return names.test(name.trim())&&(e.getAttribute('aria-expanded')==='false'||e.getAttribute('aria-haspopup')==='dialog'||e.matches('details:not([open]) > summary'))
  })
  if(!button)return {opened:false}
  // Observe before the click so panels rendered synchronously are detected too.
  await new Promise(resolve=>{
    let stable
    const done=()=>{clearTimeout(stable);clearTimeout(limit);observer.disconnect();resolve()}
    const settled=()=>{clearTimeout(stable);stable=setTimeout(done,250)}
    const observer=new MutationObserver(records=>{
      if(records.some(r=>r.type!=='attributes'||r.target!==button))settled()
    })
    const limit=setTimeout(done,1800)
    observer.observe(button.parentElement||document.body,{childList:true,subtree:true,attributes:true,characterData:true})
    button.click()
    const panel=document.getElementById(button.getAttribute('aria-controls'))||button.parentElement?.querySelector('[role="group"][aria-label="Description"]')
    if(panel?.getClientRects().length&&panel.innerText.trim())settled()
  })
  return {opened:true}
}

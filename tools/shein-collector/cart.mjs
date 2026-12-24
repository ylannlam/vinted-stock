import {readSheinPage,readSheinSearch} from './extract.mjs'
import {clickSize} from './variants.mjs'
import {sameSize} from './returns.mjs'
import {closeTab} from './diagnostics.mjs'

const home='https://fr.shein.com',cartPage=home+'/cart',pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
export const cartEvery=10*60000
const orderAge=20*60000,orderPatience=15*60000,blockedWait=30*60000
// Garde-fou : dans cet onglet, aucune page de commande ou de paiement ne peut s'ouvrir. L'utilisateur paie lui-même.
export const payPage=url=>{try{const {pathname}=new URL(url);return !/-p-\d+\.html$/i.test(pathname)&&/\/(?:checkout|payment|pay|order\/(?:create|confirm)|cashier)(?:[/_.-]|$)/i.test(pathname)}catch{return true}}

// ——— Dans la page. ———
// Contenu du panier tel que SHEIN le tient lui-même : SKU, taille, quantité. Ni adresse ni moyen de paiement.
export function readCart(){
  if(/captcha|challenge/.test(location.pathname)||[...document.querySelectorAll('iframe')].some(n=>/captcha|challenge/.test(n.src||'')&&n.getClientRects().length))return {error:'human_check'}
  if(/auth|login|signin/.test(location.pathname)||document.querySelector('input[type="password"]')?.getClientRects().length)return {error:'login_required'}
  const s=globalThis.cartVue?.state
  if(!s||!s.cartInfo||!Array.isArray(s.carts)||s.showSkeleton===true)return {error:'cart_unreadable'}
  if(s.loginStatus===false)return {error:'login_required'}
  const items=s.carts.map(c=>{
    const p=c?.product||{},sizes=(Array.isArray(p.sku_sale_attr)?p.sku_sale_attr:[]).filter(a=>String(a?.attr_id)==='87'||/^(?:taille|size)$/i.test(String(a?.attr_name||'').trim()))
    return {sku:String(p.goods_sn||'').trim(),size:String(sizes[0]?.attr_value_name||p.size||'').trim(),quantity:Number(c?.quantity)}
  })
  const total=items.reduce((n,i)=>n+i.quantity,0),shown=Number(s.cartInfo.effectiveProductLineSumQuantity)
  if(items.some(i=>!i.sku||!Number.isInteger(i.quantity)||i.quantity<1)||shown>total)return {error:'cart_unreadable'}
  return {items}
}
function bagCount(){return (document.querySelector('.bsc-cart-num')?.textContent||'').trim()}

const alias=v=>String(v||'').replace(/\b0XL\b/i,'XL').replace(/\b2XL\b/i,'XXL').replace(/\b3XL\b/i,'XXXL')
// La seule taille de la fiche qui correspond à la vente. Deux possibilités ou aucune : le robot n'ajoute rien.
export function pickSize(sizes,wanted){
  const exact=sizes.filter(s=>sameSize(s.size,wanted)),found=exact.length?exact:sizes.filter(s=>sameSize(alias(s.size),alias(wanted)))
  if(found.length!==1)return {error:'size_not_found'}
  return found[0].availability==='unavailable'?{error:'size_unavailable'}:{size:found[0].size}
}

export function createCartRobot({context,allowed,api,orders,log=console.log,now=()=>Date.now(),wait=pause,every=cartEvery,patience=20000,limit=6*60000}){
  let next=0,page=null,waitingSince=0,lastClaim=0,waiting=null
  const open=()=>page&&!page.isClosed()
  const close=async()=>{waiting=null;const tab=page;page=null;await closeTab(tab)}
  // SHEIN attend une connexion ou une vérification : l'onglet reste ouvert, sans y toucher, jusqu'à ce que ce soit fait.
  const freed=async()=>{
    if(!waiting)return true
    if(open()){
      const seen=await Promise.all([page.evaluate(readCart),page.evaluate(readSheinPage,'cart')]).catch(()=>null)
      if(!seen||seen.some(s=>['login_required','human_check'].includes(s?.error)))return false
    }
    waiting=null;next=0
    return true
  }
  async function go(url){
    if(!allowed(url)||payPage(url))throw Error('Adresse refusée pour le panier.')
    if(!open()){
      page=await context().newPage()
      await page.route(u=>payPage(u.href),route=>route.request().isNavigationRequest()?route.abort():route.fallback())
    }
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000})
  }
  async function until(read,ms=patience){
    for(const end=now()+ms;;){const value=await read().catch(()=>null);if(value)return value;if(now()>=end)return null;await wait(300)}
  }
  async function content(){
    await go(cartPage)
    let last={error:'cart_unreadable'}
    const read=async()=>{last=await page.evaluate(readCart);return last.error==='cart_unreadable'?null:last}
    const first=await until(read)
    if(!first||first.error||first.items.length)return first||last
    // Un panier vide se vérifie deux fois : la page l'affiche aussi pendant son chargement.
    await wait(2500)
    return await until(read)||last
  }
  async function openProduct(item){
    const wanted=item.sku.toLowerCase()
    let seen=null
    const look=async()=>until(async()=>{const p=await page.evaluate(readSheinPage,'cart');seen=p.error||seen;return p.error&&p.error!=='human_check'?null:p})
    if(item.url){
      await go(item.url)
      const shown=await look()
      if(shown?.error==='human_check'||shown?.supplier_sku?.toLowerCase()===wanted)return shown
    }
    // Lien absent ou fiche remplacée : la recherche du SKU exact.
    await go(home+'/pdsearch/'+encodeURIComponent(item.sku)+'/')
    const results=await until(async()=>{
      if(/-p-\d+\.html$/i.test(new URL(page.url()).pathname))return {urls:[page.url()]}
      const found=await page.evaluate(readSheinSearch)
      return found.error==='human_check'||found.urls?.length?found:null
    })
    if(results?.error)return results
    for(const url of (results?.urls||[]).slice(0,3)){
      if(page.url()!==url)await go(url)
      const shown=await look()
      if(shown?.error==='human_check'||shown?.supplier_sku?.toLowerCase()===wanted)return shown
      await wait(1500)
    }
    return {error:seen==='page_unavailable'&&results?.urls?.length?'page_unavailable':'sku_not_found'}
  }
  async function add(item){
    const product=await openProduct(item)
    if(product.error)return product.error
    const choice=pickSize(product.sizes||[],item.size)
    if(choice.error)return choice.error
    const same=async()=>{
      const v=await page.evaluate(readSheinPage,'cart')
      return v.supplier_sku===product.supplier_sku&&v.supplier_url===product.supplier_url&&v.selected_size===choice.size
    }
    // La fiche s'affiche avant de réagir aux clics : la taille est recliquée tant que SHEIN ne la montre pas choisie.
    let chosen=await same().catch(()=>false)
    for(let k=0;k<5&&!chosen;k++){
      await clickSize(page,product,choice.size)
      chosen=await until(same,2500)
    }
    if(!chosen)return 'size_not_selected'
    const button=page.locator('#ProductDetailAddBtn')
    if(await button.count()!==1||!/^\s*ajouter au panier/i.test(await button.innerText().catch(()=>''))||!await button.isEnabled())return 'button_missing'
    for(let k=0;k<item.quantity;k++){
      // Le SKU et la taille sont relus juste avant chaque clic. Sans réaction visible, le robot ne reclique pas : il relit le panier.
      if(!await same())return k?'clicked':'size_not_selected'
      const before=await page.evaluate(bagCount)
      await button.click({timeout:5000})
      if(!await until(async()=>await page.evaluate(bagCount)!==before,8000))break
      await wait(1200)
    }
    return 'clicked'
  }
  const problem=async code=>{
    next=now()+(code==='cart_unreadable'?every:blockedWait)
    if(code!=='cart_unreadable')waiting=code
    log(code==='login_required'?'Panier SHEIN : connecte-toi à SHEIN dans la fenêtre du robot.':code==='human_check'?'Panier SHEIN : SHEIN demande une vérification.':'Panier SHEIN illisible. Nouvel essai plus tard.')
    await api({action:'cart_report',problem:code})
  }
  async function work(){
    const cart=await content()
    if(cart.error)return problem(cart.error)
    const plan=await api({action:'cart_sync',cart:cart.items})
    // Des articles ont quitté le panier : sans doute payés. Les commandes sont relues tout de suite.
    if(plan.gone){log('Panier SHEIN : '+plan.gone+' article(s) sorti(s) du panier. Lecture des commandes…');await orders?.soon()}
    if(!plan.add?.length)return
    // Jamais d'ajout sans commandes relues depuis peu : une robe déjà payée serait remise au panier.
    if(orders&&now()-await orders.lastRead()>orderAge){
      if(!waitingSince){waitingSince=now();await orders.soon();next=now();return}
    }
    const results=[]
    for(const item of plan.add){
      let code
      try{code=await add(item)}catch(error){if(!open())throw error;code='page_unavailable'}
      results.push({id:item.id,code})
      log('Panier SHEIN : '+item.sku+' taille '+item.size+' : '+(code==='clicked'?'ajout demandé, vérification…':code)+'.')
      if(code==='human_check')break
      await wait(1500)
    }
    if(results.some(r=>r.code==='human_check'))return problem('human_check')
    const after=await content()
    if(after.error)return problem(after.error)
    const {added}=await api({action:'cart_report',results,cart:after.items})
    if(added)log('Panier SHEIN : '+added+' article(s) ajouté(s). Le paiement reste à faire par toi.')
    if(plan.more)next=now()
  }
  async function turn(){
    if(!await freed()||now()<next)return false
    if(waitingSince){
      if(now()-await orders.lastRead()>orderAge){
        if(now()-waitingSince<orderPatience)return false
        waitingSince=0;next=now()+blockedWait
        log('Panier SHEIN : commandes non relues, aucun ajout pour l’instant.')
        await api({action:'cart_report',problem:'orders_unread'})
        return false
      }
      waitingSince=0
    }
    next=now()+every;lastClaim=now()
    const {work:needed}=await api({action:'cart_claim'})
    if(!needed)return false
    const watchdog=setTimeout(()=>{log('Panier SHEIN : page trop longue, reprise plus tard.');close()},limit)
    try{await work()}finally{clearTimeout(watchdog);if(!waiting)await close()}
    return true
  }
  // Réveil du site (nouvelle vente) : au plus une vérification par minute.
  return {turn,close,needs:()=>open()?waiting:null,soon:()=>{next=Math.min(next,Math.max(now(),lastClaim+60000))}}
}

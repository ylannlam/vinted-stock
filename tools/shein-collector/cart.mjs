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
// Ce que la fiche montre quand un ajout échoue : les tailles (* = choisie, x = épuisée) et ce qui se trouve devant la taille
// voulue ou devant le bouton. Ni nom, ni adresse, ni prix : le site le garde avec la vente pour comprendre la panne à distance.
export function sizeState(wanted){
  const group=document.querySelector('[role="radiogroup"][aria-label="Taille"],[role="radiogroup"][aria-label="Size"],.product-intro__size-choose')
  const label=e=>(e.getAttribute('aria-label')||e.innerText||'').trim()
  const radios=group?[...group.querySelectorAll('[role="radio"],.product-intro__size-radio')].filter(e=>e.getClientRects().length).slice(0,12):[]
  const mark=e=>label(e).slice(0,12)+(e.getAttribute('aria-checked')==='true'||/size-radio_active|(?:^|\s)active(?:\s|$)/.test(String(e.className))?'*':'')+(e.getAttribute('aria-disabled')==='true'?'x':'')
  const front=e=>{
    const r=e.getBoundingClientRect()
    if(r.bottom<=0||r.top>=innerHeight)return 'hors écran'
    const top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
    return !top||e.contains(top)||top.contains(e)?'':(top.tagName.toLowerCase()+'.'+String(top.className||'').trim().split(/\s+/).slice(0,2).join('.')).replace(/[^a-z0-9_.-]/gi,'').slice(0,60)
  }
  const target=radios.find(e=>label(e)===wanted),button=document.querySelector('#ProductDetailAddBtn')
  const cover=target?front(target):'',over=button?front(button):''
  return {cover,over,text:(group?'tailles '+radios.map(mark).join(' '):'tailles absentes')+(target?'':' ; « '+String(wanted).slice(0,12)+' » absente')+(cover?' ; devant la taille : '+cover:'')+
    (button?over?' ; devant le bouton : '+over:'':' ; bouton absent')}
}

const alias=v=>String(v||'').replace(/\b0XL\b/i,'XL').replace(/\b2XL\b/i,'XXL').replace(/\b3XL\b/i,'XXXL')
// La seule taille de la fiche qui correspond à la vente. Deux possibilités ou aucune : le robot n'ajoute rien.
export function pickSize(sizes,wanted){
  const exact=sizes.filter(s=>sameSize(s.size,wanted)),found=exact.length?exact:sizes.filter(s=>sameSize(alias(s.size),alias(wanted)))
  if(found.length!==1)return {error:'size_not_found'}
  return found[0].availability==='unavailable'?{error:'size_unavailable'}:{size:found[0].size}
}

export function createCartRobot({context,allowed,api,orders,failed,log=console.log,now=()=>Date.now(),wait=pause,every=cartEvery,patience=20000,limit=6*60000}){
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
    if(product.error)return {code:product.error}
    const choice=pickSize(product.sizes||[],item.size)
    if(choice.error)return {code:choice.error}
    // SHEIN réécrit parfois les tailles après l'affichage de la fiche : « M » devient « 38 (M) » (25/12/2026, la taille n'était
    // plus retrouvée et rien n'était ajouté). Le libellé de la taille vendue est donc relu sur la fiche à chaque lecture.
    let seen='',label=choice.size
    const same=async()=>{
      const v=await page.evaluate(readSheinPage,'cart'),here=v.supplier_sku===product.supplier_sku&&v.supplier_url===product.supplier_url
      if(here&&Array.isArray(v.sizes)){const again=pickSize(v.sizes,item.size);if(again.size)label=again.size}
      seen=v.error?'fiche '+v.error:here?'taille lue « '+(v.selected_size||'aucune')+' »':'autre fiche affichée'
      return here&&v.selected_size===label
    }
    const why=async(code,more='')=>{
      const state=await page.evaluate(sizeState,label).catch(()=>null)
      const detail=[more,seen,state?.text].filter(Boolean).join(' ; ').slice(0,300)
      await failed?.(page,item,code,detail)
      return {code,detail}
    }
    // La fiche s'affiche avant de réagir aux clics : la taille est recliquée tant que SHEIN ne la montre pas choisie.
    // Un clic sur une taille déjà choisie la retire : la fiche est donc relue avant chaque nouveau clic.
    const select=async()=>{
      for(let k=0;k<5;k++){
        if(await until(same,k?600:0))return true
        // Une fenêtre (promotion, bon de réduction) posée devant la taille : Échap la ferme, comme le ferait une personne.
        // Ensuite le clic part de la page elle-même. Une vérification SHEIN n'arrive jamais ici : la fiche l'aurait signalée.
        const cover=k?(await page.evaluate(sizeState,label).catch(()=>null))?.cover:''
        if(cover&&cover!=='hors écran'){await page.keyboard.press('Escape').catch(()=>{});await wait(600)}
        await clickSize(page,product,label,k>=2)
        if(await until(same,2500))return true
      }
      return false
    }
    if(!await select())return why('size_not_selected')
    const button=page.locator('#ProductDetailAddBtn')
    if(await button.count()!==1||!/^\s*ajouter au panier/i.test(await button.innerText().catch(()=>''))||!await button.isEnabled())return why('button_missing')
    for(let k=0;k<item.quantity;k++){
      // Le SKU et la taille sont relus juste avant chaque clic. SHEIN redessine les tailles juste après un choix : la fiche est
      // attendue quelques secondes, et la taille rechoisie si elle a vraiment disparu (25/12/2026 : l'ajout était abandonné à la
      // première lecture vide). Sans réaction visible après le clic, le robot ne reclique pas : il relit le panier.
      if(!await until(same,3000)&&!await select())return k?{code:'clicked'}:why('size_not_selected','taille perdue avant le clic')
      const before=await page.evaluate(bagCount)
      try{await button.click({timeout:5000})}
      catch{return k?{code:'clicked'}:why('button_missing','clic sur le bouton impossible')}
      if(!await until(async()=>await page.evaluate(bagCount)!==before,8000))break
      await wait(1200)
    }
    return {code:'clicked'}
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
      let code,detail
      try{({code,detail}=await add(item))}catch(error){if(!open())throw error;code='page_unavailable'}
      results.push({id:item.id,code,...(detail&&{detail})})
      log('Panier SHEIN : '+item.sku+' taille '+item.size+' : '+(code==='clicked'?'ajout demandé, vérification…':code+(detail?' ('+detail+')':''))+'.')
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

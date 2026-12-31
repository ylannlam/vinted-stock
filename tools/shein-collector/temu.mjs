// Recherche Temu : pour un article vendu par un concurrent, le robot ouvre une page de recherche Temu France dans une fenêtre
// à lui, lit les premiers résultats (titre, prix, photo) et les rend au site, qui dit lequel est le même produit.
// Il ne clique sur rien, ne tape rien, n'achète rien. Si Temu demande une connexion ou une vérification, il n'y touche pas :
// la fenêtre reste ouverte un moment pour que l'utilisateur le fasse lui-même, puis le site met Temu en pause.
// Rythme : une page toutes les 35 secondes au moins (essai du 28/12/2026 : aucun blocage à une page par 30 secondes).
import {readTemuOrders} from './temu-orders.mjs'

const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
export const pageGap=35000,holdFor=30*60000,most=12

export const temuSearchUrl=text=>'https://www.temu.com/fr/search_result.html?search_key='+encodeURIComponent(String(text||'').slice(0,80))
export function temuPage(value){
  try{
    const u=new URL(value)
    return u.protocol==='https:'&&u.hostname==='www.temu.com'&&!u.port&&!u.username&&!u.password&&u.pathname==='/fr/search_result.html'&&!!u.searchParams.get('search_key')
  }catch{return false}
}

// ——— Dans la page. ———
// « login » : Temu demande de se connecter. « check » : Temu demande une vérification (puzzle). « ready » : des résultats.
// « empty » : aucun résultat. null : la page charge encore.
export function temuState(){
  if(/login/i.test(location.pathname))return 'login'
  const text=(document.title||'')+' '+(document.body?.innerText||'')
  const frame=[...document.querySelectorAll('iframe')].some(e=>/captcha|verif|challenge/i.test([e.title,e.src].join(' '))&&e.getClientRects().length)
  if(frame||/Vérification de (?:la )?sécurité|Security Verification|Glissez pour (?:compléter|terminer)|Faites glisser[^.]{0,60}(?:puzzle|curseur|pièce)/i.test(text))return 'check'
  if(location.pathname!=='/fr/search_result.html')return null
  if(document.querySelector('a[href*="-g-"]'))return 'ready'
  return /aucun résultat|pas de résultat|aucun article|n['’]avons (?:pas )?trouvé/i.test(text.slice(0,4000))?'empty':null
}
// Les premiers résultats : une carte par produit. Le prix est le premier « 9,93€ » de la carte (le prix barré vient après).
export function readTemuSearch(){
  const clean=(v,max)=>String(v||'').replace(/\s+/g,' ').trim().slice(0,max)
  const idOf=a=>{try{const u=new URL(a.href);return u.hostname==='www.temu.com'?u.pathname.match(/-g-(\d{6,20})\.html$/)?.[1]||'':''}catch{return ''}}
  const found=new Map()
  for(const a of document.querySelectorAll('a[href*="-g-"]')){
    const id=idOf(a)
    if(!id||found.has(id))continue
    // On remonte jusqu'à la carte du produit, sans jamais déborder sur celle d'un voisin.
    let card=a
    for(let k=0;k<8&&card.parentElement;k++){
      const up=card.parentElement
      if([...up.querySelectorAll('a[href*="-g-"]')].some(other=>idOf(other)!==id))break
      card=up
      if(/\d\s*,\s*\d\d\s*€/.test(card.innerText))break
    }
    const price=clean(card.innerText,2000).match(/(\d{1,5})\s*,\s*(\d\d)\s*€/)
    const image=[...card.querySelectorAll('img')].map(i=>i.currentSrc||i.src||'').find(s=>/^https:\/\/img\.kwcdn\.com\/product\//.test(s))||''
    found.set(id,{id,title:clean(a.innerText||a.getAttribute('aria-label')||a.getAttribute('title'),200),price:price?Number(price[1]+'.'+price[2]):null,
      image:image.slice(0,500),path:new URL(a.href).pathname.slice(0,500)})
    if(found.size>=12)break
  }
  return [...found.values()]
}

// open : ouvre la fenêtre Temu et rend {page, close}. api : parle au site.
// gap : écart entre deux pages. hold : temps laissé à l'utilisateur devant une connexion ou une vérification. look : à quel
// rythme le robot regarde si la page a changé (sans la recharger).
// orders : lire aussi les commandes passées sur Temu (temu-orders.mjs), dans la même fenêtre, quand le site le demande.
export function createTemuSearch({open,api,log=console.log,now=()=>Date.now(),wait=pause,gap=pageGap,hold=holdFor,look=5000,patience=20000,orders=true}){
  let next=0,asked=0,session=null,ended=false,ordersNext=0,ordersAsked=0,life=0,turnLife=0
  const close=async()=>{const old=session;session=null;await old?.close().catch(()=>{})}
  // Le passage en cours est abandonné : robot arrêté, ou relancé depuis le site pendant ce passage.
  const off=()=>ended||turnLife!==life
  const end=async()=>{ended=true;await close()}
  const page=async()=>{
    if(ended)throw Error('Robot arrêté.')
    if(!session||session.page.isClosed()){await close();session=await open()}
    return session.page
  }
  // Attente coupée en petits morceaux : l'arrêt du robot n'attend pas la fin d'une pause.
  async function rest(ms){for(const stop=now()+ms;!off()&&now()<stop;)await wait(Math.min(1000,stop-now()))}
  async function until(read,ms,step=400){
    for(const stop=now()+ms;!off();){const value=await read().catch(()=>null);if(value)return value;if(now()>=stop)return null;await wait(step)}
    return null
  }
  const state=tab=>until(()=>tab.evaluate(temuState),patience)
  async function load(tab,url){
    const response=await tab.goto(url,{waitUntil:'domcontentloaded',timeout:45000}),status=response?.status()||0
    return status>=500?'down':[403,429].includes(status)?'refused':await state(tab)
  }
  async function search(job){
    const url=temuSearchUrl(job.text)
    if(!temuPage(url))return {problem:'page_unavailable'}
    // La page ouverte est bien la recherche de ces mots-là (après une connexion, Temu peut renvoyer ailleurs).
    const here=tab=>{try{return temuPage(tab.url())&&new URL(tab.url()).searchParams.get('search_key')===new URL(url).searchParams.get('search_key')}catch{return false}}
    const tab=await page();let seen=await load(tab,url)
    // Page refusée sans rien à faire pour l'utilisateur : le site met Temu en pause.
    if(seen==='refused')return {problem:'human_check'}
    if(seen==='login'||seen==='check'){
      // Le robot ne se connecte pas et ne fait pas la vérification. Il prévient le site, laisse la fenêtre ouverte et regarde
      // seulement si la page a changé : l'utilisateur peut le faire lui-même sur ce PC.
      const asked=seen
      await api({action:'temu_report',id:job.id,waiting:asked}).catch(()=>{})
      log('Temu '+(asked==='login'?'demande une connexion':'demande une vérification')+'. Le robot n’y touche pas : la fenêtre Temu reste ouverte '+Math.round(hold/60000)+' minutes pour que tu le fasses toi-même (ne la ferme pas). SHEIN et Vinted continuent.')
      const stuck={problem:asked==='login'?'login':'human_check'},stop=now()+hold
      // Où en est l'utilisateur. « ok » : la page de recherche est revenue (Temu y renvoie après la connexion). « home » :
      // l'accueil de Temu. Tout le reste (code reçu par e-mail, page d'un autre site, page qui charge) fait partie de la
      // connexion : le robot attend et ne recharge rien par-dessus.
      const place=async()=>{
        if(tab.isClosed())return 'closed'
        const u=new URL(tab.url())
        if(u.hostname!=='www.temu.com')return null
        const s=await tab.evaluate(temuState)
        return s==='ready'||s==='empty'?'ok':s===null&&/^\/(?:fr\/?)?$/.test(u.pathname)?'home':null
      }
      for(;;){
        let freed=await until(place,Math.max(0,stop-now()),look)
        // Fenêtre fermée à la main : on n'attend pas pour rien.
        if(freed==='closed'||ended)return stuck
        const last=!freed
        if(last){
          // Délai écoulé. Encore devant la connexion, ou sur un autre site : on s'arrête sans toucher à la page. Ailleurs
          // sur Temu, l'utilisateur est peut-être connecté : un seul essai de la recherche.
          const where=await (async()=>tab.isClosed()||new URL(tab.url()).hostname!=='www.temu.com'?'away':await tab.evaluate(temuState))().catch(()=>'away')
          if(where==='away'||where==='login'||where==='check')return stuck
        }
        await rest(gap)
        if(off())return {problem:'page_unavailable'}
        seen=here(tab)?await state(tab):await load(tab,url)
        if(seen==='refused')return {problem:'human_check'}
        if(seen!=='login'&&seen!=='check'){log('Temu : c’est débloqué, la recherche reprend.');break}
        // De nouveau la connexion ou la vérification : l'attente continue jusqu'à la fin du délai.
        if(last||now()>=stop)return {problem:seen==='login'?'login':'human_check'}
      }
    }
    if(seen==='empty')return {items:[]}
    if(seen!=='ready'||!here(tab))return {problem:'page_unavailable'}
    // Les photos se chargent quand la carte arrive à l'écran.
    await tab.evaluate(()=>window.scrollTo(0,500)).catch(()=>{})
    await wait(1200)
    if(await tab.evaluate(temuState).catch(()=>null)==='check')return {problem:'human_check'}
    return {items:(await tab.evaluate(readTemuSearch)).slice(0,most)}
  }
  const safely=work=>work().catch(()=>({problem:'page_unavailable'}))

  // Les commandes passées sur Temu : le site dit quand les lire. Une panne ici ne gêne jamais la recherche.
  async function ordersTurn(){
    ordersAsked=now();ordersNext=now()+600000
    try{
      const plan=await api({action:'temu_orders_next'}),job=plan?.job
      if(!job){ordersNext=now()+Math.min(6*3600000,Math.max(60000,(Number(plan?.wait)||600)*1000));return}
      const found=await readTemuOrders(await page(),job,{until,rest,wait,now,ended:off,patience,hold,look,log,told:kind=>api({action:'temu_orders_report',waiting:kind}).catch(()=>{})}).catch(()=>({problem:'page_unavailable'}))
      if(off())return
      await api({action:'temu_orders_report',...found})
      log('Commandes Temu : '+(found.problem==='login'?'pas de connexion à Temu, la lecture attend.':found.problem==='human_check'?'Temu demande une vérification, la lecture attend.':found.problem?'page illisible, nouvel essai plus tard.'
        :found.orders.length+' commande(s) lue(s).'))
    }catch(e){if(!off())log('Commandes Temu à relire plus tard : '+e.message)}
    // La fenêtre ne reste pas ouverte pour rien : la recherche la rouvre quand elle en a besoin.
    if(now()<next)await close()
  }
  // Une recherche. Rend true tant qu'il reste un article à chercher.
  async function turn(){
    turnLife=life
    if(orders&&now()>=ordersNext)await ordersTurn()
    if(off())return false
    if(now()<next)return false
    asked=now()
    const plan=await api({action:'temu_next'}),job=plan?.job
    if(!job?.id||!job.text){
      next=now()+Math.min(3600000,Math.max(60000,(Number(plan?.wait)||600)*1000))
      await close()
      return false
    }
    const found=await safely(()=>search(job))
    if(off())return false
    await api({action:'temu_report',id:job.id,text:job.text,...found})
    if(found.problem==='login'||found.problem==='human_check'){
      log('Temu : '+(found.problem==='login'?'toujours pas de connexion':'la vérification est toujours là')+'. La recherche Temu se met en pause ; le site dit quand elle reprend.')
      await close()
      next=now()+600000
      return false
    }
    log('Temu : '+(found.problem?'page illisible pour « '+job.text+' ».':'« '+job.text+' », '+found.items.length+' résultat(s) lu(s).'))
    await rest(gap+Math.random()*10000)
    return true
  }
  // Tourne à côté de SHEIN et de Vinted. Une erreur n'arrête jamais le reste du robot.
  async function run(stopped){
    while(!stopped()){
      let more=false
      const mine=life
      try{more=await turn()}
      catch(e){
        // Relancé pendant ce passage : la fenêtre est déjà refermée, et rien n'attend cinq minutes.
        if(mine===life){
          await close()
          next=now()+300000
          if(!stopped())log('Recherche Temu à reprendre dans 5 minutes : '+e.message)
        }
      }
      if(!more&&!stopped())await wait(5000)
    }
    await close()
  }
  // Le site prévient qu'il y a du nouveau (« Réessayer maintenant », par exemple) : le robot redemande du travail sans finir
  // son attente, mais jamais plus d'une fois par minute. Si la pause tient toujours, le site le redit et l'attente reprend.
  const soon=()=>{next=Math.min(next,Math.max(now(),asked+60000));ordersNext=Math.min(ordersNext,Math.max(now(),ordersAsked+60000))}
  // « Relancer » depuis le site (onglet Outils) : la fenêtre Temu est fermée puis rouverte au passage suivant ; la recherche
  // et la lecture des commandes repartent sans finir une attente.
  const restart=async()=>{
    if(ended)return
    life++;next=0;ordersNext=0
    await close()
    log('Temu : relance demandée depuis le site, la fenêtre Temu se rouvre.')
  }
  return {turn,run,close:end,soon,restart}
}

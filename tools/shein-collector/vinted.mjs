// Suivi des concurrents : le robot lit des dressings Vinted publics, sans compte, dans sa propre fenêtre (l'onglet SHEIN
// reste au premier plan dans la sienne). Il ne se connecte pas, n'écrit à personne et n'achète rien ; il ne clique que
// sur « Cookies requis uniquement » et sur l'onglet « Évaluations » d'un profil. Le site compare les lectures d'une heure à
// l'autre et en tire les ventes.
// Recherche de nouveaux comptes : entre deux dressings, le site peut demander une recherche Vinted, l'annonce d'un vendeur
// inconnu ou le dressing de ce vendeur. C'est le site qui juge si le compte fait du drop.
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
// Écarts entre deux pages. Vinted ne bloque pas ce rythme (réglage du 28/12/2026) ; à la moindre vérification, tout s'arrête.
// lanes : dressings lus en même temps, chacun dans sa fenêtre (un onglet en arrière-plan ne charge pas la suite de la liste).
export const closetGap=2000,itemGap=1500,scoutGap=1500,maxAds=1000,lanes=4

export function vintedPage(value,kind){
  try{
    const u=new URL(value)
    if(u.protocol!=='https:'||u.hostname!=='www.vinted.fr'||u.port||u.username||u.password)return false
    if(kind==='search')return u.pathname==='/catalog'&&[...u.searchParams.keys()].join()==='search_text'
    return (kind==='closet'?/^\/member\/\d{1,15}(-[^/]*)?\/?$/:/^\/items\/\d{1,15}(-[^/]*)?\/?$/).test(u.pathname)
  }catch{return false}
}

// ——— Dans la page. ———
// Vinted demande une vérification « humain » : le robot s'arrête là, il n'y touche pas.
export function vintedCheck(){
  const frame=[...document.querySelectorAll('iframe')].some(e=>/captcha|challenge|datadome/i.test([e.title,e.src].join(' '))&&e.getClientRects().length)
  const text=(document.title||'')+' '+(document.body?.innerText||'').slice(0,3000)
  return frame||!document.querySelector('[data-testid="profile-username"],[data-testid="grid-item"],[data-testid="item-page-summary-plugin"]')&&/captcha|un instant|just a moment|vérifi(?:er|ez|cation).{0,60}(?:humain|robot|sécurité)|verify.{0,40}human|not a robot|access denied|accès refusé/i.test(text)
}
export function readCloset(){
  const clean=(v,max)=>String(v||'').replace(/\s+/g,' ').trim().slice(0,max)
  const amount=v=>{const m=String(v||'').replace(/[\s\u00a0\u202f]/g,'').match(/(\d+(?:[.,]\d{1,2})?)€/);return m?Number(m[1].replace(',','.')):null}
  const found=new Map()
  for(const card of document.querySelectorAll('[data-testid="grid-item"]')){
    const link=card.querySelector('a[href*="/items/"]'),id=link?.pathname.match(/^\/items\/(\d{1,15})/)?.[1]
    if(!id||found.has(id))continue
    const part=name=>card.querySelector('[data-testid$="--'+name+'"]')
    const label=link.getAttribute('title')||link.textContent||card.querySelector('[title]')?.getAttribute('title')||''
    const image=card.querySelector('img')
    // Annonce sans marque : Vinted fait commencer le texte par « ,, » et met le titre à la place de la marque.
    const title=clean(label.replace(/^[\s,]+/,'').split(/, (?:marque|état|taille) ?: /i)[0],200),brand=clean(part('description-title')?.textContent,200)
    found.set(id,{id,title:title||brand,brand:brand===title?'':brand.slice(0,80),
      size:clean((part('description-subtitle')?.textContent||'').split('·')[0],40),price:amount(part('price-text')?.textContent),
      image:/^https:\/\//.test(image?.src||'')?image.src.slice(0,500):'',likes:Number(clean(card.querySelector('[data-testid="favourite-count-text"]')?.textContent,8))||0,
      sold:[...card.querySelectorAll('*')].some(e=>!e.children.length&&/^vendu$/i.test(e.textContent.trim()))})
  }
  const total=(document.querySelector('main')||document.body).innerText.match(/^\s*(\d[\d\s\u00a0\u202f]*) articles?\s*$/m)
  return {login:clean(document.querySelector('[data-testid="profile-username"]')?.textContent,80),
    count:total?Number(total[1].replace(/\D/g,'')):null,items:[...found.values()]}
}
// Une annonce qui n'est plus dans le dressing : vendue (bandeau « Vendu »), réservée, ou encore en vente.
export function readItemState(){
  if(document.querySelector('[data-testid="item-buy-button"]'))return 'online'
  const leaves=[...document.querySelectorAll('main *')].filter(e=>!e.children.length&&!e.closest('[data-testid^="item-page-other_user_items"],[data-testid^="other_user_items"],[data-testid="grid-item"]'))
  const says=word=>leaves.some(e=>e.textContent.trim().toLowerCase()===word)
  return says('vendu')?'sold':says('réservé')?'reserved':null
}
// Fiche d'une annonce vendue : sa rubrique Vinted, sa description, sa couleur, son état et ses photos. Lue sur la page déjà
// ouverte, sans rien cliquer. Elle sert de modèle pour préparer notre propre annonce.
export function readItemDetails(){
  const clean=(v,max)=>String(v||'').replace(/\s+/g,' ').trim().slice(0,max)
  const own=e=>!e.closest('[data-testid^="item-page-other_user_items"],[data-testid^="other_user_items"],[data-testid="grid-item"]')
  // Le dernier lien du fil d'Ariane mêle marque et rubrique (« Lyva Robes longues ») : il ne compte pas.
  const crumbs=[...document.querySelectorAll('a[href*="referrer=item-crumbs"]')].filter(a=>/^\/catalog\/\d/.test(a.pathname)&&!a.pathname.includes('/brand/'))
  const value=name=>{const box=document.querySelector('[data-testid="item-attributes-'+name+'"]');return clean(box?.querySelector('[itemprop="'+name+'"]')?.textContent||box?.children[1]?.textContent,60)}
  const likes=([...document.querySelectorAll('[data-testid="favourite-button"]')].find(own)?.getAttribute('aria-label')||'').match(/(\d+) utilisateur/)
  return {category:crumbs.map(a=>clean(a.textContent,60)).filter(Boolean).slice(0,8),category_id:crumbs.at(-1)?.pathname.match(/^\/catalog\/(\d{1,9})/)?.[1]||'',
    description:String(document.querySelector('[itemprop="description"]')?.innerText||'').replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/ ?\n ?/g,'\n').replace(/\n{3,}/g,'\n\n').trim().slice(0,1500),
    color:value('color'),condition:value('status'),material:value('material'),
    photos:[...new Set([...document.querySelectorAll('[data-testid^="item-photo-"] img')].filter(own).map(i=>i.currentSrc||i.src||'').filter(s=>/^https:\/\//.test(s)).map(s=>s.slice(0,500)))].slice(0,12),
    ...(likes&&{likes:Number(likes[1])})}
}
// Page d'une annonce : qui la vend, et le texte de l'annonce (une description toute faite est un signe de drop).
export function readSeller(){
  const seller=[...document.querySelectorAll('a[href*="/member/"]')].map(a=>a.pathname.match(/^\/member\/(\d{1,15})/)?.[1]).find(Boolean)||''
  return {seller,text:(document.querySelector('[itemprop="description"]')?.innerText||'').slice(0,1200)}
}
// Profil d'un vendeur : l'onglet « Évaluations » liste ses ventes passées, avec leur date.
export function openReviews(){
  window.scrollTo(0,0)
  const tab=[...document.querySelectorAll('a,button,li')].find(e=>/^\s*Évaluations\s*$/.test(e.textContent))
  tab?.click()
  return !!tab
}
// Seules les dates partent vers le site, et si la vente a abouti : ni pseudo, ni commentaire.
export function readReviews(){
  const lines=(document.querySelector('main')||document.body).innerText.split(/Évaluations\n/).pop().split('\n').map(s=>s.trim()).filter(Boolean),out=[]
  lines.forEach((line,k)=>{
    if(!/^il y a /i.test(line))return
    out.push(line.slice(0,40))
    if(/n['’]a pas abouti/i.test(lines[k+1]||''))out.push('la vente n’a pas abouti')
  })
  return out.slice(0,160)
}

// open : ouvre la fenêtre Vinted et rend {page, close, extra}. extra ouvre une fenêtre de plus. api : parle au site.
export function createVintedWatch({open,api,log=console.log,now=()=>Date.now(),wait=pause,patience=15000,settle=6000}){
  let next=0,asked=0,session=null,ended=false,more=[]
  const close=async()=>{const old=session;session=null;more=[];await old?.close().catch(()=>{})}
  // Le robot s'arrête : la fenêtre ne se rouvre plus.
  const end=async()=>{ended=true;await close()}
  const page=async()=>{
    if(ended)throw Error('Robot arrêté.')
    if(!session||session.page.isClosed()){await close();session=await open()}
    return session.page
  }
  // Plus de retard : les fenêtres en plus se ferment, il ne reste que celle du robot.
  const shut=async()=>{const old=more;more=[];await Promise.all(old.map(tab=>tab?.close().catch(()=>{})))}
  // La fenêtre n° k : la première est celle du robot, les suivantes s'ouvrent quand plusieurs dressings sont à lire.
  const lane=async k=>{
    const main=await page()
    if(!k)return main
    if(!more[k]||more[k].isClosed())more[k]=await session.extra()
    return more[k]
  }
  async function until(read,ms){
    for(const end=now()+ms;;){const value=await read().catch(()=>null);if(value)return value;if(now()>=end)return null;await wait(300)}
  }
  async function visit(url,kind,given){
    if(!vintedPage(url,kind))return {problem:'page_unavailable'}
    const tab=given||await page(),response=await tab.goto(url,{waitUntil:'domcontentloaded',timeout:45000}),status=response?.status()||0
    if([403,429].includes(status))return {problem:await tab.evaluate(vintedCheck).catch(()=>false)?'human_check':'refused'}
    if(status===404||status===410)return {gone:true}
    if(status>=500)return {problem:'page_unavailable'}
    return {tab}
  }
  async function closet(job,limit=maxAds,given){
    const seen=await visit(job.url,'closet',given)
    if(seen.gone)return {problem:'account_missing'}
    if(seen.problem)return seen
    const {tab}=seen
    const first=await until(async()=>{
      if(await tab.evaluate(vintedCheck))return {check:true}
      const v=await tab.evaluate(readCloset);return v.login&&(v.items.length||v.count===0)?v:null
    },patience)
    if(first?.check)return {problem:'human_check'}
    if(!first)return {problem:vintedPage(tab.url(),'closet')?'empty':'page_unavailable'}
    // Le choix le plus discret du bandeau de cookies, pour que la page défile normalement.
    await tab.evaluate(()=>document.getElementById('onetrust-reject-all-handler')?.click()).catch(()=>{})
    // La liste se charge en descendant. On s'arrête au nombre d'articles annoncé, ou quand plus rien n'arrive.
    const all=new Map(first.items.map(i=>[i.id,i]));let count=first.count,still=0
    // Presque tout est lu (Vinted annonce parfois une annonce de plus que la liste) : un seul essai de plus, et court.
    const enough=()=>count!==null&&all.size>=Math.floor(count*.95)
    while(all.size<Math.min(count??limit,limit)&&still<(enough()?1:2)){
      const before=all.size
      await tab.evaluate(()=>window.scrollTo(0,document.body.scrollHeight))
      await until(async()=>{
        const v=await tab.evaluate(readCloset)
        for(const i of v.items)all.set(i.id,{...i,image:i.image||all.get(i.id)?.image||''})
        count=v.count??count
        return all.size>before
      },enough()?Math.min(settle,2500):settle)
      still=all.size>before?0:still+1
      await wait(400)
    }
    if(!vintedPage(tab.url(),'closet')||await tab.evaluate(vintedCheck))return {problem:'human_check'}
    return {login:first.login,count,items:[...all.values()].slice(0,limit)}
  }
  // Recherche de nouveaux comptes : une page de résultats, l'annonce d'un vendeur inconnu, ou le dressing de ce vendeur.
  async function scout(job){
    if(job.kind==='seller'){
      const read=await closet(job,Math.min(maxAds,Number(job.limit)||120))
      if(read.problem)return read
      const tab=await page();let reviews=[]
      if(await tab.evaluate(openReviews).catch(()=>false)){
        await until(()=>tab.evaluate(()=>/Évaluations (automatiques|des membres)|Comment fonctionnent/.test(document.body.innerText)),settle)
        await wait(600)
        if(await tab.evaluate(vintedCheck).catch(()=>false))return {problem:'human_check'}
        reviews=await tab.evaluate(readReviews).catch(()=>[])
      }
      return {...read,reviews}
    }
    if(job.kind==='ad'){
      const seen=await visit(job.url,'item')
      if(seen.gone)return {problem:'gone'}
      if(seen.problem)return seen
      const {tab}=seen
      const value=await until(async()=>await tab.evaluate(vintedCheck)?{check:true}:await tab.evaluate(()=>!!document.querySelector('[data-testid="item-page-summary-plugin"]'))?tab.evaluate(readSeller):null,patience)
      if(value?.check)return {problem:'human_check'}
      return value&&vintedPage(tab.url(),'item')?value:{problem:'page_unavailable'}
    }
    const seen=await visit('https://www.vinted.fr/catalog?search_text='+encodeURIComponent(String(job.text||'').slice(0,80)),'search')
    if(seen.gone||seen.problem)return {problem:seen.problem||'page_unavailable'}
    const {tab}=seen
    const value=await until(async()=>{
      if(await tab.evaluate(vintedCheck))return {check:true}
      const v=await tab.evaluate(readCloset);return v.items.length?v:null
    },patience)
    if(value?.check)return {problem:'human_check'}
    await tab.evaluate(()=>document.getElementById('onetrust-reject-all-handler')?.click()).catch(()=>{})
    // Aucun résultat : c'est une réponse, pas une panne.
    return {items:(value?.items||[]).slice(0,120)}
  }
  async function state(url,given){
    const seen=await visit(url,'item',given)
    if(seen.gone)return {state:'gone'}
    if(seen.problem)return seen
    const {tab}=seen
    const value=await until(async()=>await tab.evaluate(vintedCheck)?'check':await tab.evaluate(readItemState),patience)
    if(value==='check')return {problem:'human_check'}
    // Vinted a renvoyé ailleurs (accueil, connexion) : on ne conclut rien.
    const here=value&&vintedPage(tab.url(),'item')
    // Vendue : la fiche de l'annonce part avec le relevé (rubrique, description, couleur, état, photos).
    const details=here&&value==='sold'?await tab.evaluate(readItemDetails).catch(()=>null):null
    // Fiche vide (page à moitié chargée) : rien n'est envoyé.
    const read=details&&(details.category.length||details.description||details.photos.length)
    return {state:here?value:'unknown',...(read&&{details})}
  }
  const safely=work=>work().catch(()=>({problem:'page_unavailable'}))
  const blocked=problem=>problem==='human_check'||problem==='refused'

  // Un lot de dressings, lus à plusieurs en même temps, et pour chacun les annonces qui en ont disparu. Rend true tant qu'il
  // reste un compte à lire.
  async function turn(){
    if(now()<next)return false
    asked=now()
    const plan=await api({action:'rival_next',scout:true,batch:true})
    const jobs=Array.isArray(plan?.closets)&&plan.closets.length?plan.closets.slice(0,40):plan?.closet?[plan.closet]:[]
    if(jobs.length<2&&more.length)await shut()
    if(plan?.scout){
      const task=plan.scout,found=await safely(()=>scout(task))
      if(ended)return false
      await api({action:'rival_scout',kind:task.kind,...found})
      if(blocked(found.problem)){
        log('Recherche de comptes : Vinted '+(found.problem==='human_check'?'demande une vérification':'refuse la page')+'. Vinted se met en pause ; SHEIN continue.')
        next=now()+600000
        return false
      }
      log('Recherche de comptes : '+(found.problem?'page illisible ('+found.problem+').':task.kind==='search'?'« '+task.text+' », '+found.items.length+' annonce(s).'
        :task.kind==='ad'?'une annonce ouverte pour connaître son vendeur.':'dressing de '+found.login+' lu, '+found.items.length+' annonce(s).'))
      await wait(scoutGap+Math.random()*1000)
      return true
    }
    if(!jobs.length){
      next=now()+Math.min(3600000,Math.max(60000,(Number(plan?.wait)||600)*1000))
      if(!plan?.paused)await close()
      return false
    }
    // halted : Vinted demande une vérification ou refuse une page. Plus aucun dressing n'est ouvert, dans aucune fenêtre.
    let halted=null,line=Promise.resolve()
    // Les comptes rendus partent un par un, dans l'ordre : le site n'en reçoit jamais deux à la fois.
    const tell=body=>{const sent=line.then(()=>api(body));line=sent.catch(()=>{});return sent}
    const one=async(job,tab)=>{
      const read=await safely(()=>closet(job,maxAds,tab))
      if(ended)return
      const answer=await tell({action:'rival_report',id:job.id,...read})
      if(read.problem)log('Concurrents : '+(blocked(read.problem)?'Vinted '+(read.problem==='human_check'?'demande une vérification':'refuse la page')+'. Le suivi se met en pause ; SHEIN continue.':'dressing illisible ('+read.problem+').'))
      else log('Concurrents : '+read.login+', '+read.items.length+' annonce(s) lue(s) sur '+(read.count??'?')+'.')
      if(blocked(read.problem)){halted=read.problem;return}
      const results=[];let problem=null
      for(const item of Array.isArray(answer?.check)?answer.check:[]){
        if(halted)break
        await wait(itemGap)
        const found=await safely(()=>state(item.url,tab))
        if(ended)return
        if(blocked(found.problem)){problem=found.problem;break}
        results.push({id:item.id,state:found.state||'unknown',...(found.details&&{details:found.details})})
      }
      if(results.length||problem)await tell({action:'rival_checked',id:job.id,results,...(problem&&{problem})})
      if(problem)halted=problem
    }
    // La fenêtre du robot d'abord ; les autres s'ouvrent ensuite, une par dressing lu en même temps.
    if(ended)return false
    const queue=[...jobs],first=await lane(0)
    const done=await Promise.allSettled(Array.from({length:Math.min(lanes,queue.length)},async(_,k)=>{
      // Une fenêtre de plus qui ne s'ouvre pas n'arrête rien : les autres lisent ses dressings.
      const tab=k?await lane(k).catch(()=>null):first
      if(!tab)return
      for(let job;!halted&&!ended&&(job=queue.shift());){await one(job,tab);await wait(closetGap)}
    }))
    if(ended)return false
    const failed=done.find(d=>d.status==='rejected')
    if(failed)throw failed.reason
    if(halted){next=now()+600000;return false}
    return true
  }
  // Tourne à côté de SHEIN. Une erreur n'arrête jamais le reste du robot.
  async function run(stopped){
    while(!stopped()){
      let more=false
      try{more=await turn()}
      catch(e){
        await close()
        next=now()+300000
        if(!stopped())log('Concurrents à reprendre dans 5 minutes : '+e.message)
      }
      if(!more&&!stopped())await wait(5000)
    }
    await close()
  }
  // Le site prévient qu'il y a du nouveau (« Reprendre maintenant », par exemple) : le robot redemande du travail sans finir
  // son attente, mais jamais plus d'une fois par minute. Si la pause tient toujours, le site le redit et l'attente reprend.
  const soon=()=>{next=Math.min(next,Math.max(now(),asked+60000))}
  return {turn,run,close:end,soon}
}

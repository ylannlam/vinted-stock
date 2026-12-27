// Suivi des concurrents : le robot lit des dressings Vinted publics, sans compte, dans sa propre fenêtre (l'onglet SHEIN
// reste au premier plan dans la sienne). Il ne se connecte pas, n'écrit à personne et n'achète rien ; il ne clique que
// sur « Cookies requis uniquement ». Le site compare les lectures d'une heure à l'autre et en tire les ventes.
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
export const closetGap=20000,itemGap=8000,maxAds=1000

export function vintedPage(value,kind){
  try{
    const u=new URL(value)
    return u.protocol==='https:'&&u.hostname==='www.vinted.fr'&&!u.port&&!u.username&&!u.password&&(kind==='closet'?/^\/member\/\d{1,15}(-[^/]*)?\/?$/:/^\/items\/\d{1,15}(-[^/]*)?\/?$/).test(u.pathname)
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

// open : ouvre la fenêtre Vinted et rend {page, close}. api : parle au site.
export function createVintedWatch({open,api,log=console.log,now=()=>Date.now(),wait=pause,patience=15000,settle=6000}){
  let next=0,session=null,ended=false
  const close=async()=>{const old=session;session=null;await old?.close().catch(()=>{})}
  // Le robot s'arrête : la fenêtre ne se rouvre plus.
  const end=async()=>{ended=true;await close()}
  const page=async()=>{
    if(ended)throw Error('Robot arrêté.')
    if(!session||session.page.isClosed()){await close();session=await open()}
    return session.page
  }
  async function until(read,ms){
    for(const end=now()+ms;;){const value=await read().catch(()=>null);if(value)return value;if(now()>=end)return null;await wait(300)}
  }
  async function visit(url,kind){
    if(!vintedPage(url,kind))return {problem:'page_unavailable'}
    const tab=await page(),response=await tab.goto(url,{waitUntil:'domcontentloaded',timeout:45000}),status=response?.status()||0
    if([403,429].includes(status))return {problem:await tab.evaluate(vintedCheck).catch(()=>false)?'human_check':'refused'}
    if(status===404||status===410)return {gone:true}
    if(status>=500)return {problem:'page_unavailable'}
    return {tab}
  }
  async function closet(job){
    const seen=await visit(job.url,'closet')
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
    while(all.size<Math.min(count??maxAds,maxAds)&&still<2){
      const before=all.size
      await tab.evaluate(()=>window.scrollTo(0,document.body.scrollHeight))
      await until(async()=>{
        const v=await tab.evaluate(readCloset)
        for(const i of v.items)all.set(i.id,{...i,image:i.image||all.get(i.id)?.image||''})
        count=v.count??count
        return all.size>before
      },settle)
      still=all.size>before?0:still+1
      await wait(700)
    }
    if(!vintedPage(tab.url(),'closet')||await tab.evaluate(vintedCheck))return {problem:'human_check'}
    return {login:first.login,count,items:[...all.values()].slice(0,maxAds)}
  }
  async function state(url){
    const seen=await visit(url,'item')
    if(seen.gone)return {state:'gone'}
    if(seen.problem)return seen
    const {tab}=seen
    const value=await until(async()=>await tab.evaluate(vintedCheck)?'check':await tab.evaluate(readItemState),patience)
    if(value==='check')return {problem:'human_check'}
    // Vinted a renvoyé ailleurs (accueil, connexion) : on ne conclut rien.
    return {state:value&&vintedPage(tab.url(),'item')?value:'unknown'}
  }
  const safely=work=>work().catch(()=>({problem:'page_unavailable'}))
  const blocked=problem=>problem==='human_check'||problem==='refused'

  // Un dressing, puis les annonces qui en ont disparu. Rend true tant qu'il reste un compte à lire.
  async function turn(){
    if(now()<next)return false
    const plan=await api({action:'rival_next'}),job=plan?.closet
    if(!job){
      next=now()+Math.min(3600000,Math.max(60000,(Number(plan?.wait)||600)*1000))
      if(!plan?.paused)await close()
      return false
    }
    const read=await safely(()=>closet(job))
    if(ended)return false
    const answer=await api({action:'rival_report',id:job.id,...read})
    if(read.problem)log('Concurrents : '+(blocked(read.problem)?'Vinted '+(read.problem==='human_check'?'demande une vérification':'refuse la page')+'. Le suivi se met en pause ; SHEIN continue.':'dressing illisible ('+read.problem+').'))
    else log('Concurrents : '+read.login+', '+read.items.length+' annonce(s) lue(s) sur '+(read.count??'?')+'.')
    if(blocked(read.problem)){next=now()+600000;return false}
    const results=[];let problem=null
    for(const item of Array.isArray(answer?.check)?answer.check:[]){
      await wait(itemGap)
      const found=await safely(()=>state(item.url))
      if(ended)return false
      if(blocked(found.problem)){problem=found.problem;break}
      results.push({id:item.id,state:found.state||'unknown'})
    }
    if(results.length||problem)await api({action:'rival_checked',id:job.id,results,...(problem&&{problem})})
    if(problem){next=now()+600000;return false}
    await wait(closetGap)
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
  return {turn,run,close:end}
}

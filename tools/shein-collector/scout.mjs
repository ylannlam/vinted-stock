import {readSheinPage} from './extract.mjs'
import {closeTab} from './diagnostics.mjs'

// Recherche de nouvelles robes : le site dit quelle page ouvrir, le robot la lit et la referme. Il ne clique sur rien,
// n'ajoute rien au panier et ne décide de rien : le tri (prix, note, avis, tailles) se fait sur le site.
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
// Jamais plus d'une page de recherche toutes les cinq minutes, quoi que demande le site : SHEIN affiche vite sa vérification.
export const scoutGap=5*60000
const afterCheck=6*3600000,afterRefusal=2*3600000
const section=url=>{try{return new URL(url).pathname.split('/')[1]||''}catch{return ''}}
// Les deux seules sortes de pages que la recherche ouvre : des résultats de recherche et des fiches produit. Jamais le panier ni le paiement.
export function scoutPage(job){
  try{const path=new URL(job.url).pathname;return job.kind==='list'?path.startsWith('/pdsearch/'):job.kind==='fiche'?/-p-\d{1,20}\.html$/i.test(path):false}catch{return false}
}

// ——— Dans la page. ———
// Les robes d'une page de résultats, telles que SHEIN les donne lui-même à sa page : prix, note, avis, catégorie.
export function readSheinList(){
  const path=typeof location==='undefined'?'':location.pathname||''
  if(/\/(?:risk\/challenge|captcha|challenge)(?:\/|$)/i.test(path)
    || [...document.querySelectorAll('iframe')].some(e=>e.getClientRects?.().length&&/captcha|challenge|verification/i.test([e.title,e.src].join(' '))))return {error:'human_check',products:[]}
  if(location.protocol!=='https:'||location.hostname!=='fr.shein.com')return {error:'page_unavailable',products:[]}
  // Le lien de chaque fiche, tel que la page l'affiche.
  const links=new Map()
  for(const a of document.querySelectorAll('a[href]')){
    try{const u=new URL(a.href),id=u.pathname.match(/-p-(\d{1,20})\.html$/i)?.[1];if(id&&u.protocol==='https:'&&u.hostname==='fr.shein.com'&&!links.has(id))links.set(id,u.origin+u.pathname)}catch{}
  }
  const text=(v,max)=>typeof v==='string'?v.trim().slice(0,max):''
  const number=v=>{const n=Number(typeof v==='string'?v.replace(',','.'):v);return Number.isFinite(n)?n:null}
  const image=v=>{
    try{const u=new URL(typeof v==='string'&&v.startsWith('//')?'https:'+v:v);return u.protocol==='https:'&&/(^|\.)ltwebstatic\.com$/i.test(u.hostname)?u.href.slice(0,500):''}catch{return ''}
  }
  const found=new Map(),seen=new WeakSet(),stack=[globalThis.gbRawData]
  // La page range ses robes à des endroits qui changent selon le type de liste : toutes les données sont parcourues.
  for(let visited=0;stack.length&&visited<60000&&found.size<150;visited++){
    const node=stack.pop()
    if(!node||typeof node!=='object'||seen.has(node))continue
    seen.add(node)
    if(Array.isArray(node)){for(let i=node.length-1;i>=0;i--)if(node[i]&&typeof node[i]==='object')stack.push(node[i]);continue}
    const id=/^\d{1,20}$/.test(String(node.goods_id??''))?String(node.goods_id):''
    if(id&&typeof node.goods_sn==='string'&&typeof node.goods_name==='string'){
      if(found.has(id))continue
      const name=/^[A-Za-z0-9-]{1,300}$/.test(node.goods_url_name||'')?node.goods_url_name:'',sale=node.salePrice||{}
      const url=links.get(id)||(name?'https://fr.shein.com/'+name+'-p-'+id+'.html':'')
      if(!url)continue
      found.set(id,{id,sku:text(node.goods_sn,200),title:text(node.goods_name,300),category:text(node.cate_name,120),url,image:image(node.goods_img),
        price:number(sale.amount),currency:/€/.test(String(sale.amountWithSymbol||''))?'EUR':'',rating:number(node.comment_rank_average),reviews:number(node.comment_num),
        store:text(String(node.store_code??''),40),sold_out:node.soldOutStatus===true||String(node.is_on_sale??'1')==='0'||String(node.stock??'1')==='0'})
      continue
    }
    for(const key in node){const value=node[key];if(value&&typeof value==='object')stack.push(value)}
  }
  // Aucune robe lue et la page parle de vérification : c'est SHEIN qui bloque. (Avec des robes à l'écran, un mot dans un titre ne compte pas.)
  // La fenêtre « Je suis humain » de SHEIN vit dans une partie fermée de la page (vue le 27/12/2026 : élément one-pass-custom) :
  // son texte n'est pas dans celui de la page, il faut aller le lire dedans.
  if(!found.size){
    const inner=[...document.querySelectorAll('*')].filter(e=>e.shadowRoot).map(e=>e.shadowRoot.textContent||'').join(' ').slice(0,20000)
    if(/vérifi(?:er|cation).{0,40}(?:humain|sécurité)|je (?:ne )?suis (?:pas )?(?:un robot|humain)|vous êtes humain|verify (that )?you are human|security verification|not a robot|captcha|accès refusé|access denied/i.test((document.body?.innerText||'')+' '+(document.title||'')+' '+inner))return {error:'human_check',products:[]}
  }
  return {products:[...found.values()]}
}

export function createScoutRobot({context,allowed,api,log=console.log,now=()=>Date.now(),wait=pause,gap=scoutGap,patience=20000}){
  let next=0,page=null
  const close=async()=>{const tab=page;page=null;await closeTab(tab)}
  async function until(read,ms=patience){
    for(const end=now()+ms;;){const value=await read().catch(()=>null);if(value)return value;if(now()>=end)return null;await wait(400)}
  }
  async function look(job){
    page=await context().newPage()
    const response=await page.goto(job.url,{waitUntil:'domcontentloaded',timeout:45000})
    if(response&&[403,429].includes(response.status())){
      const seen=await page.evaluate(readSheinList).catch(()=>null)
      return {problem:seen?.error==='human_check'?'human_check':'refused'}
    }
    // SHEIN a renvoyé ailleurs (connexion, autre site) : rien n'est lu.
    if(!allowed(page.url()))return {problem:'page_unavailable'}
    if(job.kind==='fiche'){
      // La fiche sert à une seule chose : voir quelles tailles sont disponibles. Aucun clic.
      // Les tailles s'affichent un instant après le titre : on les attend, sans dépasser la patience.
      let last=null
      const shown=await until(async()=>{const p=await page.evaluate(readSheinPage,'cart');if(!p.error)last=p;return p.error==='human_check'||!p.error&&p.sizes?.length?p:null})||last
      if(!shown)return {problem:'page_unavailable'}
      if(shown.error)return {problem:shown.error}
      return {kind:'fiche',product:{url:shown.supplier_url,sku:shown.supplier_sku,title:shown.title,sizes:shown.sizes,photos:(shown.photos||[]).slice(0,4)}}
    }
    const list=await until(async()=>{const v=await page.evaluate(readSheinList);return v.error||v.products.length?v:null})
    if(list?.error)return {problem:list.error}
    // Aucune robe, et SHEIN a renvoyé ailleurs (connexion, accueil) : ce n'était pas une page de résultats.
    if(!list&&(!allowed(page.url())||section(page.url())!==section(job.url)))return {problem:'page_unavailable'}
    return {kind:'list',products:list?.products||[]}
  }
  async function turn(){
    if(now()<next)return false
    next=now()+gap
    const plan=await api({action:'scout_next'}),job=plan?.page
    // Rien à chercher pour l'instant (recherche éteinte, quota du jour atteint, suggestions pas encore triées) : le site dit quand revenir.
    if(!job){next=now()+Math.min(3600000,Math.max(gap,(Number(plan?.wait)||600)*1000));return false}
    let result
    if(!allowed(job.url)||!scoutPage(job))result={problem:'page_unavailable'}
    else try{result=await look(job)}catch{result={problem:'page_unavailable'}}finally{await close()}
    if(result.problem==='human_check'){
      next=now()+afterCheck
      log('Recherche de robes : SHEIN demande une vérification. La recherche s’arrête ; le reste du robot continue.')
    }else if(result.problem==='refused'){
      next=now()+afterRefusal
      log('Recherche de robes : SHEIN refuse la page. Pause de deux heures.')
    }else if(result.problem)log('Recherche de robes : page illisible ('+result.problem+').')
    else log(job.kind==='fiche'?'Recherche de robes : tailles vérifiées pour '+(result.product.sku||'une fiche')+'.':'Recherche de robes : '+result.products.length+' robe(s) lue(s) sur la page.')
    await api({action:'scout_report',ref:job.ref,...result})
    return true
  }
  return {turn,close,needs:()=>null}
}

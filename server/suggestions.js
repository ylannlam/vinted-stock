// Suggestions de robes : le robot SHEIN parcourt des pages de résultats, le site trie selon les critères, l'utilisateur coche.
// Rien n'entre au Catalogue sans son choix. Tout tient dans scalency_settings (aucune migration) :
//   suggest-config            réglages (allumé, mots à chercher)
//   suggest-state             rythme du robot (pages du jour, pause, page en cours)
//   suggest:<n° de fiche>     une robe vue : candidate (tailles à vérifier), ready (à proposer), unfit, accepted, rejected
import {randomUUID} from 'node:crypto'
import {AppError} from './dotb.js'
import {readAll,readParts} from './paged-read.js'
import {readRules} from './shein-rule-store.js'
import {manualProductIds} from './manual-catalog.js'
import {attachPerformance,parisDay} from './allocation-performance.js'
import {dressPurchaseLimit,moneyCents} from '../src/lib/sheinRules.js'

const check=r=>{if(r.error)throw r.error;return r.data}
const prefix='suggest:',configKey='suggest-config',stateKey='suggest-state'
// Critères convenus le 27/12/2026 : robe, prix sous le plafond, note d'au moins 4,5 avec 100 avis, 3 tailles disponibles parmi S à XL.
export const criteria={minRating:4.5,minReviews:100,minSizes:3,sizes:['S','M','L','XL']}
// Lent exprès : SHEIN affiche sa vérification dès qu'on enchaîne les pages (vu le 27/12/2026 à la troisième page en une minute).
export const pace={spacing:5*60000,dailyPages:40,maxReady:60,perList:8,sourcePages:3,similar:6}
export const defaultWords=['robe de soirée','robe longue','robe cocktail']
const iso=time=>new Date(time).toISOString(),seconds=ms=>Math.max(60,Math.ceil(ms/1000))
const text=(v,max)=>typeof v==='string'?v.trim().slice(0,max):''
const number=v=>typeof v==='number'&&Number.isFinite(v)?v:null

const readSetting=async(db,id)=>check(await db.from('scalency_settings').select('value').eq('id',id).maybeSingle())?.value||null
const saveSetting=async(db,id,value)=>{check(await db.from('scalency_settings').upsert({id,value},{onConflict:'id'}))}

export function suggestionConfig(value){
  const v=value&&typeof value==='object'&&!Array.isArray(value)?value:{}
  const list=typeof v.words==='string'?v.words.split(/[\n,;]+/):Array.isArray(v.words)?v.words:[]
  const words=[...new Set(list.map(w=>String(w??'').toLowerCase().replace(/[^\p{L}\p{N} '-]/gu,' ').replace(/\s+/g,' ').trim()).filter(w=>w.length>=3&&w.length<=40))].slice(0,8)
  return {on:v.on!==false,words:words.length?words:defaultWords}
}
const readConfig=async db=>suggestionConfig(await readSetting(db,configKey))
const readState=async db=>{const v=await readSetting(db,stateKey);return v&&typeof v==='object'?v:{}}

// Le plafond d'achat d'une robe proposée : 20 € (sa consigne du 31/12/2026), jamais au-dessus de la règle du site ni des règles
// de publication. Le filtre de répartition du Catalogue est à part : il décide des robes réparties, pas des robes proposées.
export const suggestionLimit=20
export async function priceCeiling(db){
  const rules=(await readRules(db))?.rules||{}
  return Math.min(dressPurchaseLimit*100,suggestionLimit*100,moneyCents(rules.maxCost)??Infinity,moneyCents(rules.categories?.robe?.maxCost)??Infinity)/100
}

const productUrl=(value,id)=>{
  try{const u=new URL(value);return u.protocol==='https:'&&u.hostname==='fr.shein.com'&&!u.port&&!u.username&&!u.password&&u.pathname.match(/-p-(\d{1,20})\.html$/i)?.[1]===id?u.origin+u.pathname:''}catch{return ''}
}
// La fiche que le robot dit avoir lue : son numéro, pris dans son adresse SHEIN.
const ficheId=value=>{
  try{const u=new URL(value);return u.protocol==='https:'&&['fr.shein.com','www.shein.com'].includes(u.hostname)?u.pathname.match(/-p-(\d{1,20})\.html$/i)?.[1]||'':''}catch{return ''}
}
const imageUrl=value=>{
  try{const u=new URL(value);return u.protocol==='https:'&&!u.port&&!u.username&&/(^|\.)ltwebstatic\.com$/i.test(u.hostname)?u.href.slice(0,500):''}catch{return ''}
}
// Ce que le robot envoie est relu champ par champ : rien d'autre n'est gardé.
function listed(p){
  if(!p||typeof p!=='object')return null
  const id=typeof p.id==='string'&&/^\d{1,20}$/.test(p.id)?p.id:'',url=productUrl(p.url,id),sku=text(p.sku,200),title=text(p.title,300)
  if(!id||!url||!sku||!title)return null
  return {id,sku,title,url,category:text(p.category,120),image:imageUrl(p.image),price:number(p.price),currency:p.currency==='EUR'?'EUR':'',
    rating:number(p.rating),reviews:number(p.reviews),store:/^\d{1,40}$/.test(p.store||'')?p.store:'',sold_out:p.sold_out===true}
}
const otherPublic=/grandes? tailles?|curve|plus size|maternit|grossesse|fille|enfant|b[ée]b[ée]|homme|ado\b/i
// Pourquoi une robe de la liste n'est pas retenue ; null quand elle passe.
export function listVerdict(p,ceiling){
  if(p.sold_out)return 'sold_out'
  const kind=p.category||p.title
  if(!/\brobes?\b/i.test(kind)||otherPublic.test(p.category+' '+p.title))return 'category'
  if(p.currency!=='EUR'||!(p.price>0))return 'price'
  if(ceiling&&p.price>ceiling)return 'max_price'
  if(!(p.rating>=criteria.minRating))return 'rating'
  if(!(p.reviews>=criteria.minReviews))return 'reviews'
  return null
}
// Les tailles disponibles parmi S, M, L, XL (« 38 (M) » compte pour M).
export function fitSizes(sizes){
  const wanted=new Set(criteria.sizes),found=new Set()
  for(const s of Array.isArray(sizes)?sizes.slice(0,40):[]){
    if(!s||typeof s.size!=='string'||s.availability==='unavailable')continue
    for(const token of s.size.toUpperCase().split(/[\s()[\]/–—-]+/))if(wanted.has(token))found.add(token)
  }
  return criteria.sizes.filter(s=>found.has(s))
}

const stop=new Set('de du des la le les un une et en à a au aux avec pour sans sur par dans femme femmes shein nouvelle nouveau nouveaux arrivée arrivage collection style mode tendance taille'.split(' '))
// Les premiers mots utiles d'un titre, pour chercher des robes qui ressemblent.
export function searchWords(title){
  const words=[...new Set(String(title||'').toLowerCase().replace(/[^\p{L}\p{N} ]/gu,' ').split(/\s+/).filter(w=>w.length>1&&!stop.has(w)&&!/^\d+$/.test(w)))]
  if(!words.length)return ''
  if(!words.some(w=>/^robes?$/.test(w)))words.unshift('robe')
  return words.slice(0,5).join(' ')
}
// Les robes du Catalogue qui marchent le mieux (ventes, puis vues et favoris) : on cherche ce qui leur ressemble.
async function similarSources(db,now){
  const ids=await manualProductIds(db)
  if(!ids.length)return []
  const rows=(await readParts(ids,async part=>check(await db.from('catalog_products').select('id,title').in('id',part)))).flat()
  await attachPerformance(db,rows,now)
  return rows.filter(p=>p.performance?.tier===0&&p.title).sort((a,b)=>b.performance.sales-a.performance.sales||b.performance.score-a.performance.score||(a.id<b.id?-1:1))
    .slice(0,pace.similar).map(p=>({key:'like:'+p.id,kind:'similar',words:searchWords(p.title),label:p.title.slice(0,80)})).filter(s=>s.words)
}
// Les pages à visiter, à tour de rôle : les plus populaires, ce qui ressemble aux meilleures ventes, les nouveautés.
export function scoutSources(config,similar=[]){
  const popular=config.words.map(w=>({key:'top:'+w,kind:'popular',words:w,sort:8,label:w}))
  const fresh=config.words.map(w=>({key:'new:'+w,kind:'new',words:w,sort:9,label:w}))
  const out=[]
  for(let i=0;i<Math.max(popular.length,similar.length,fresh.length);i++)for(const list of [popular,similar,fresh])if(list[i])out.push(list[i])
  return out
}
// L'adresse telle que SHEIN l'écrit lui-même : la recherche simple, ou la recherche triée par son menu (vue le 27/12/2026).
// Jamais le filtre de prix de SHEIN (min_price / max_price) dans l'adresse : essayé le 27/12/2026, il déclenche aussitôt
// la vérification « Je suis humain ». Les robes trop chères sont écartées par le tri du site, pas par SHEIN.
export const listUrl=(source,page)=>{
  const base='https://fr.shein.com/pdsearch/'+encodeURIComponent(source.words)
  if(source.sort)return base+'?'+new URLSearchParams({sort:String(source.sort),source:'sort',sourceStatus:'1',page:String(page)})
  return base+'/'+(page>1?'?page='+page:'')
}

const items=db=>db.from('scalency_settings').select('id,value').like('id',prefix+'%')

// La fin de la pause en cours. Une vérification SHEIN n'en crée plus (demandé le 31/12/2026) : celles d'avant ne comptent plus.
const pausedUntil=state=>state.reason==='human_check'?NaN:Date.parse(state.paused_until||'')
export const checkNotice={title:'SHEIN demande une vérification',body:'Fais-la dans la fenêtre SHEIN du robot, sur le PC portable. La recherche de robes reprend aussitôt.',url:'/#suggestions',tag:'shein-check'}
const tellCheck=async(db,now)=>(await import('./robot-watch.js')).tellPhones(db,checkNotice,{now})
// Le robot demande quoi ouvrir. Une page au plus toutes les cinq minutes, quarante par jour, rien pendant une pause.
export async function scoutNext(db,device,body,now=Date.now()){
  if(!device?.enabled)return {wait:1800}
  const [config,state]=await Promise.all([readConfig(db),readState(db)])
  if(!config.on)return {wait:900}
  const day=parisDay(now)
  if(state.day!==day)Object.assign(state,{day,pages:0,found:0})
  const until=pausedUntil(state)
  if(until>now)return {wait:seconds(until-now)}
  const last=Date.parse(state.last_at||''),soon=now-last<pace.spacing?{wait:seconds(pace.spacing-(now-last))}:null
  // Le robot a redémarré pendant une vérification SHEIN : la même page lui est rendue, l'utilisateur la valide, elle est lue.
  if(state.waiting&&state.current){
    if(soon)return soon
    Object.assign(state,{current:{...state.current,ref:randomUUID()},last_at:iso(now)})
    await saveSetting(db,stateKey,state)
    return {page:{ref:state.current.ref,kind:state.current.kind,url:state.current.url}}
  }
  if(state.pages>=pace.dailyPages)return {wait:3600}
  if(soon)return soon
  const [ready,waiting]=await Promise.all([
    items(db).eq('value->>status','ready').limit(pace.maxReady).then(check),
    items(db).eq('value->>status','candidate').order('value->>found_at').limit(1).then(check)])
  // Tu n'as pas encore trié les suggestions : le robot n'en empile pas d'autres.
  state.full=ready.length>=pace.maxReady
  let page=null
  if(!state.full){
    if(waiting[0]?.value?.url)page={kind:'fiche',url:waiting[0].value.url,id:waiting[0].value.id}
    else{
      if(!(now-Date.parse(state.similar?.at||'')<86400000))state.similar={at:iso(now),list:await similarSources(db,now).catch(error=>{console.warn('suggest_similar_failed',{code:error?.code||'unknown'});return []})}
      const all=scoutSources(config,state.similar.list||[]),source=all[(state.cursor||0)%all.length],visits=state.visits?.[source.key]||0
      page={kind:'list',url:listUrl(source,visits%pace.sourcePages+1),source:source.key,from:{kind:source.kind,label:source.label}}
    }
    const at=iso(now)
    Object.assign(state,{current:{...page,ref:randomUUID(),at},last_at:at,pages:(state.pages||0)+1,paused_until:null,reason:null})
  }
  await saveSetting(db,stateKey,state)
  return page?{page:{ref:state.current.ref,kind:page.kind,url:page.url}}:{wait:900}
}

async function knownIds(db,ids){
  if(!ids.length)return new Set()
  // Déjà une fiche du site, déjà dans la file du robot, ou déjà vue ici (proposée, refusée, écartée).
  const [library,jobs,seen]=await Promise.all([
    readParts(ids,async part=>check(await db.from('catalog_products').select('supplier_id').in('supplier_id',part))),
    readParts(ids,async part=>check(await db.from('catalog_collection_jobs').select('expected_supplier_id').in('expected_supplier_id',part).limit(500))),
    readParts(ids.map(id=>prefix+id),async part=>check(await db.from('scalency_settings').select('id').in('id',part)))])
  return new Set([...library.flat().map(r=>r.supplier_id),...jobs.flat().map(r=>r.expected_supplier_id),...seen.flat().map(r=>r.id.slice(prefix.length))])
}

// Le robot rend ce qu'il a lu. waiting : SHEIN demande une vérification, la page reste ouverte chez lui ; l'utilisateur est
// prévenu une fois, et la lecture de cette même page suit dès qu'il l'a validée. Le robot ne fait jamais la vérification.
export async function scoutReport(db,device,body,now=Date.now(),{tell=tellCheck}={}){
  const state=await readState(db),current=state.current
  if(!current||typeof body?.ref!=='string'||current.ref!==body.ref)throw new AppError('Cette recherche a expiré.',409)
  const problem=typeof body.problem==='string'?body.problem.slice(0,40):null,at=iso(now)
  if(body.waiting==='human_check'||problem==='human_check'){
    Object.assign(state,{waiting:state.waiting||{at},paused_until:null,reason:null})
    await saveSetting(db,stateKey,state)
    // La nuit, ou si aucun téléphone n'a répondu : retenté au prochain rappel du robot.
    if(!state.waiting.told&&await tell(db,now).catch(()=>false)){state.waiting={...state.waiting,told:at};await saveSetting(db,stateKey,state)}
    return {saved:true,waiting:true}
  }
  state.current=null;state.waiting=null
  if(problem==='refused'){
    Object.assign(state,{paused_until:iso(now+2*3600000),reason:problem})
    await saveSetting(db,stateKey,state)
    return {saved:true,paused:true}
  }
  if(current.kind==='fiche'){
    const row=check(await db.from('scalency_settings').select('value').eq('id',prefix+current.id).maybeSingle())?.value
    if(row?.status==='candidate'){
      const product=!problem&&body.product&&typeof body.product==='object'?body.product:null
      let patch
      if(!product)patch={status:'unfit',reason:'unreadable'}
      // SHEIN a affiché une autre fiche que celle demandée : rien n'est retenu.
      else if(ficheId(product.url)!==row.id)patch={status:'unfit',reason:'mismatch'}
      else{
        const sizes=fitSizes(product.sizes),photos=(Array.isArray(product.photos)?product.photos.slice(0,4):[]).map(imageUrl).filter(Boolean)
        patch={status:sizes.length>=criteria.minSizes?'ready':'unfit',...(sizes.length<criteria.minSizes&&{reason:'sizes'}),sizes,...(!row.image&&photos[0]&&{image:photos[0]})}
      }
      // Une robe écartée ne garde que de quoi ne pas être relue : la table reste légère.
      await saveSetting(db,prefix+row.id,patch.status==='ready'?{...row,...patch,checked_at:at}:{id:row.id,...patch,checked_at:at})
    }
    await saveSetting(db,stateKey,state)
    return {saved:true}
  }
  state.cursor=(state.cursor||0)+1
  state.visits={...state.visits,[current.source]:(state.visits?.[current.source]||0)+1}
  let read=0,added=0
  // Pourquoi les robes de la page n'ont pas été gardées : affiché dans l'onglet, pour comprendre une page qui ne donne rien.
  const why={}
  if(!problem){
    const byId=new Map((Array.isArray(body.products)?body.products.slice(0,150):[]).map(listed).filter(Boolean).map(p=>[p.id,p]))
    read=byId.size
    const ceiling=await priceCeiling(db),good=[]
    for(const p of byId.values()){const reason=listVerdict(p,ceiling);if(reason)why[reason]=(why[reason]||0)+1;else good.push(p)}
    const known=await knownIds(db,good.map(p=>p.id))
    const seen=good.filter(p=>known.has(p.id)).length
    if(seen)why.known=seen
    // Les plus éprouvées d'abord : beaucoup d'avis, puis la meilleure note. Quelques-unes par page, pour varier.
    const fresh=good.filter(p=>!known.has(p.id)).sort((a,b)=>b.reviews-a.reviews||b.rating-a.rating||(a.id<b.id?-1:1)).slice(0,pace.perList)
    if(fresh.length)check(await db.from('scalency_settings').upsert(fresh.map(({sold_out,...p})=>({id:prefix+p.id,value:{...p,status:'candidate',from:current.from,found_at:at}})),{onConflict:'id',ignoreDuplicates:true}))
    added=fresh.length
    state.found=(state.found||0)+added
  }
  state.last_list={at,read,added,...(problem&&{problem}),...(Object.keys(why).length&&{why})}
  // Une page de résultats sans aucune robe n'est pas normale : le plus souvent, SHEIN a mis sa vérification par-dessus
  // (elle n'est pas toujours reconnue par le robot). Par prudence, la recherche s'arrête six heures.
  if(!problem&&!read)Object.assign(state,{paused_until:iso(now+6*3600000),reason:'empty'})
  await saveSetting(db,stateKey,state)
  return {saved:true,read,added}
}

// L'onglet « Suggestions » : les robes prêtes à être choisies, et où en est le robot.
export async function listSuggestions(db,now=Date.now()){
  const [config,state,rows,ceiling]=await Promise.all([readConfig(db),readState(db),
    readAll(()=>items(db).in('value->>status',['ready','candidate']).order('id')),priceCeiling(db)])
  const ready=rows.map(r=>r.value).filter(v=>v?.status==='ready').sort((a,b)=>Date.parse(b.checked_at||b.found_at)-Date.parse(a.checked_at||a.found_at)||(a.id<b.id?-1:1))
  const paused=pausedUntil(state)>now
  return {
    items:ready.map(v=>({id:v.id,title:v.title,url:v.url,image:v.image||'',price:v.price,rating:v.rating,reviews:v.reviews,category:v.category||'',sizes:v.sizes||[],from:v.from||null,found_at:v.found_at})),
    waiting:rows.length-ready.length,config,criteria:{...criteria,ceiling},
    robot:{pages:state.day===parisDay(now)?state.pages||0:0,found:state.day===parisDay(now)?state.found||0:0,daily:pace.dailyPages,last_at:state.last_at||null,
      paused_until:paused?state.paused_until:null,reason:paused?state.reason||null:null,waiting:state.waiting?.at||null,full:ready.length>=pace.maxReady,last_list:state.last_list||null},
  }
}

// Cocher : la robe entre au Catalogue comme un lien collé à la main (le robot lit ensuite sa fiche complète). Refuser : elle n'est plus proposée.
export async function decideSuggestions(db,user,body,{add,notify}={},now=Date.now()){
  const ids=Array.isArray(body?.ids)?[...new Set(body.ids)]:[]
  if(!ids.length||ids.length>100||ids.some(id=>typeof id!=='string'||!/^\d{1,20}$/.test(id))||!['accept','reject'].includes(body.decision))throw new AppError('Choix invalide.')
  const rows=(await readParts(ids.map(id=>prefix+id),async part=>check(await db.from('scalency_settings').select('id,value').in('id',part)))).flat().filter(r=>r.value?.status==='ready')
  if(!rows.length)throw new AppError('Ces suggestions ont déjà été traitées. Actualise la page.',409)
  let queued
  if(body.decision==='accept'){
    add||=(await import('./library.js')).handleLibraryAction
    notify||=(await import('./collector-wake.js')).notifyCollector
    // Le Catalogue d'abord : si l'ajout échoue, la suggestion reste à l'écran.
    queued=(await add(db,user,{action:'library-add',references:rows.map(r=>r.value.url).join('\n'),source:'manual'})).queued
    await Promise.resolve(notify(db)).catch(()=>{})
  }
  const status=body.decision==='accept'?'accepted':'rejected',at=iso(now)
  check(await db.from('scalency_settings').upsert(rows.map(r=>({id:r.id,value:{...r.value,status,decided_at:at}})),{onConflict:'id'}))
  return {decision:body.decision,count:rows.length,...(queued!==undefined&&{queued})}
}

// Allumer ou éteindre la recherche, changer les mots, reprendre après une pause.
export async function saveSuggestionConfig(db,body){
  const current=await readConfig(db)
  if(body?.on!==undefined&&typeof body.on!=='boolean')throw new AppError('Réglage invalide.')
  const next=suggestionConfig({on:body?.on??current.on,words:body?.words??current.words})
  await saveSetting(db,configKey,next)
  if(body?.resume===true){
    const state=await readState(db)
    await saveSetting(db,stateKey,{...state,paused_until:null,reason:null})
  }
  return next
}

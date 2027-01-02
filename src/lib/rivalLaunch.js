// Répartition des Concurrents : la création des annonces d'une liste, l'une après l'autre. Le bouton « Lancer la répartition »
// et la répartition du matin passent tous deux par ici.
import {catalogRequest} from './api'
import {act,query} from './scalency'
import {startRivalPhotos} from './rivalPhotos'
import {museImages,rivalEngine,rivalEngines} from './rivalPost'
import {aimDefault,aimSteps,postable,shownPrice,shotsFor,sourceOf,spareFor,spreadDay,spreadIssue,spreadPlan,spreadSizes,stepsOf} from './rivalSpread'

// Réglages gardés dans ce navigateur, un jeu par côté (articles, vêtements).
const read=name=>{try{return localStorage.getItem(name)}catch{return null}}
const write=(name,value)=>{try{value===null?localStorage.removeItem(name):localStorage.setItem(name,value)}catch{}}
const key=(name,kind)=>'stock-vinted:rival-'+name+(kind==='clothes'?'-clothes':'')
// Nombre d'annonces. Sans choix : toutes les places du jour (0) pour les articles ; 10 pour les vêtements, dont les places
// servent aussi aux robes du Catalogue. L'ancien réglage, 10 d'office des deux côtés, n'est plus lu.
export const savedSize=kind=>{const raw=read(key('spread-count',kind)),n=Number(raw);return raw!==null&&spreadSizes.includes(n)?n:kind==='clothes'?10:0}
export const saveSize=(kind,n)=>write(key('spread-count',kind),String(n))
// Marge minimum (ratio) et prix trop bas montés (aim : jusqu'à combien de fois le prix d'achat ; ×2,5 tant que rien n'est
// choisi). L'ancienne marge en euros, l'ancienne hausse en pour cent et l'ancienne case « monter à la marge minimum » ne sont
// plus lues.
export function savedPricing(kind){
  const ratio=Number(read(key('ratio',kind))),raw=read(key('aim',kind)),aim=Number(raw)
  // Vêtements : ×2,2 au moins ; un ancien réglage plus bas (×1,8, ×2) n'est plus lu.
  const steps=stepsOf(kind)
  return {ratio:steps.includes(ratio)?ratio:steps[0],aim:raw!==null&&aimSteps.includes(aim)?aim:aimDefault}
}
export const savePricing=(kind,{ratio,aim})=>{write(key('ratio',kind),String(ratio));write(key('aim',kind),String(aim))}

// Ce qu'il faut pour proposer une liste : les ventes des concurrents sur 30 jours, les comptes et leurs places du jour.
export async function readSpread(kind,{now=new Date(),pricing=savedPricing(kind)}={}){
  const window=spreadDay(now)
  const [rivals,drop]=await Promise.all([catalogRequest('GET',undefined,'?view=rivals&period=month'),query('drop-articles',{day:window.day})])
  return {...postable(rivals.accounts,{kind,...pricing}),rivals:rivals.accounts||[],accounts:drop.accounts||[],articles:drop.articles||[],window,kind,pricing}
}
// La même lecture avec d'autres réglages de prix, sans rien redemander au site.
export const withPricing=(inputs,pricing)=>({...inputs,...postable(inputs.rivals,{kind:inputs.kind,...pricing}),pricing})
// La liste proposée, chaque article avec son prix de vente.
export const planRows=(inputs,limit)=>spreadPlan({groups:inputs.ready,accounts:inputs.accounts,prepared:inputs.articles,limit,window:inputs.window,kind:inputs.kind})
  .map(r=>({...r,price:shownPrice(r.group.price)}))

// Crée chaque annonce de la liste : texte, annonce avec son compte et son heure, puis photos dans ChatGPT ou avec Muse.
// note(row,texte,état) : où en est chaque ligne. stopped() : vrai quand il faut s'arrêter après l'annonce en cours.
// idOf(clé) : le même numéro d'annonce si la même ligne est relancée (jamais deux annonces pour une ligne).
// spare(row) : l'article suivant pour une place que son article ne peut pas remplir (spareFor) ; swap(row,suivant) : la ligne change.
// 409 n'en fait pas partie : l'article est déjà prévu sur ce compte (autre onglet), sa place est donc prise.
const lasting=[400,404,422],spares=5
// Connexion coupée : la même demande une fois de plus. L'annonce garde son numéro, elle n'est jamais créée deux fois.
const again=async send=>{try{return await send()}catch(e){if(!e.transient)throw e;return send()}}
// Une seule création à la fois, tous onglets confondus : sinon les places du jour sont dépassées et des photos payées en trop.
// busy : une autre est en cours, rien n'a été fait ici.
export async function launchRows(rows,options){
  const locks=globalThis.navigator?.locks
  return locks?locks.request('stock-vinted-rival-launch',{ifAvailable:true},lock=>lock?createRows(rows,options):{made:0,failed:0,halted:true,busy:true}):createRows(rows,options)
}
async function createRows(rows,{kind='articles',note=()=>{},stopped=()=>false,idOf=()=>crypto.randomUUID(),spare=()=>null,swap=()=>{}}={}){
  let made=0,failed=0,halted=false,series=false
  // Le même article sur deux comptes : deux titres différents, comme pour deux vendeurs.
  const titles=new Map()
  const engine=rivalEngine(),name=rivalEngines[engine]
  // 'next' : l'article lui-même est refusé, sa place est libre.
  const create=async row=>{
    const item=row.item,say=(text,state='run')=>note(row,text,state)
    try{
      say('Écriture du titre et de la description…')
      const text=await catalogRequest('POST',{action:'rival-text',title:item.title,description:item.description||'',category:(item.category||[]).join(' › '),color:item.color||'',condition:item.condition||'',size:String(item.size||'').trim(),sale:String(item.id),avoid:titles.get(String(item.id))||[]})
        .catch(e=>{if(e.status===503)halted=true;throw e})
      titles.set(String(item.id),[...(titles.get(String(item.id))||[]),text.title])
      say('Création de l’annonce…')
      const id=idOf(row.key),article=await again(()=>act('drop-create',{id,sale:String(item.id),sold:String(item.title||'').slice(0,200),title:text.title,description:text.description,price:String(row.price).trim().replace(',','.'),condition:text.condition,
        catalog_id:item.category_id||'',color:item.color||'',temu:item.temu?.url||'',cost:item.temu?.price>0?item.temu.price:0,source:sourceOf(item),plan:{account:row.account,at:new Date(row.at).toISOString()},
        ...(item.size?{size:String(item.size).trim()}:{}),...(kind==='clothes'?{clothes:true}:{})}))
      say('Envoi à '+name+'…')
      try{await startRivalPhotos(article,{series});series=true;say('Photos en cours '+(engine==='muse'?'avec Muse':'dans ChatGPT'),'ok');made++}
      // L'extension ne répond plus, ou Muse n'a plus de crédit : inutile de créer les annonces suivantes sans leurs photos.
      catch(e){say('Annonce créée, mais ses photos n’ont pas pu être lancées : '+e.message,'bad');failed++;halted=true}
    }catch(e){say(e.message||'Échec.','bad');if(!halted&&lasting.includes(e.status))return 'next';failed++}
  }
  for(let row of rows){
    if(halted||stopped())break
    for(let turn=0;await create(row)==='next';turn++){
      const other=turn<spares&&!stopped()?spare(row):null
      if(!other){failed++;break}
      swap(row,other);row=other
    }
  }
  return {made,failed,halted}
}

// Répartition du matin : une fois par jour, le site prépare la liste et la lance seul, sur le navigateur où l'extension
// photo est installée. Éteinte tant que tu ne l'allumes pas ; elle se règle de chaque côté.
const pad=n=>String(n).padStart(2,'0'),dayOf=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())
export const autoOn=kind=>read(key('auto',kind))==='1'
export const setAuto=(kind,on)=>write(key('auto',kind),on?'1':null)
export const autoLast=kind=>{try{const v=JSON.parse(read(key('auto-last',kind)));return v&&typeof v==='object'?v:null}catch{return null}}
// Entre 9 h et 20 h, une seule fois par jour. Un jour sans rien à lancer (aucune place, aucun article) n'est pas retenté.
export const autoDue=(kind,now=new Date())=>autoOn(kind)&&now.getHours()>=9&&now.getHours()<20&&autoLast(kind)?.day!==dayOf(now)
// usable : l'extension photo répond dans ce navigateur. Sans elle, ou si le site ne répond pas, rien n'est noté : le prochain
// passage réessaie. null : rien n'a été tenté.
// Les premières lignes dont les images tiennent dans ce que Muse peut encore payer (chaque annonce en demande de 1 à 3).
const fitting=(rows,images)=>{let used=0;return rows.filter(r=>(used+=shotsFor(r.item))<=images)}
export async function runAuto(kind,{now=new Date(),usable=false}={}){
  const muse=rivalEngine()==='muse'
  if(!autoDue(kind,now)||!usable&&!muse)return null
  const stamp=result=>{const done={day:dayOf(now),at:now.toISOString(),...result};write(key('auto-last',kind),JSON.stringify(done));return done}
  let inputs,room=Infinity
  try{
    inputs=await readSpread(kind,{now})
    // Muse se paie à l'image : jamais plus d'images que ce que le plafond du jour et le crédit permettent.
    if(muse){
      const status=await catalogRequest('GET',undefined,'?view=muse-status')
      if(status?.reason==='gateway')return null
      room=museImages(status)
    }
  }catch{return null}
  if(!room)return stamp({made:0,failed:0,why:'Muse n’a plus de crédit, ou son plafond du jour est atteint.'})
  const issue=spreadIssue(inputs),rows=issue?[]:fitting(planRows(inputs,savedSize(kind)),room)
  if(!rows.length)return stamp({made:0,failed:0,why:issue||'Rien à répartir : tout est déjà préparé.'})
  const before=read(key('auto-last',kind))
  // Noté avant de lancer : la liste du jour ne part qu'une fois, même si la page est fermée en cours de route.
  stamp({running:true,planned:rows.length})
  const {made,failed,busy}=await launchRows(rows,{kind,spare:spareFor(inputs,rows)})
  // Une répartition lancée à la main est en cours dans un autre onglet : nouvel essai au prochain passage.
  if(busy){write(key('auto-last',kind),before);return null}
  return stamp({made,failed})
}

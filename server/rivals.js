// Suivi des concurrents : le robot lit chaque heure des dressings Vinted publics, le site en tire les ventes.
// Tout tient dans scalency_settings (aucune migration) :
//   rival-config                 comptes suivis, suivi allumé ou non
//   rival-state                  rythme du robot et résumé par compte (dernière lecture, annonces en ligne)
//   rival:<compte>               les annonces connues, celles à vérifier, celles déjà vendues
//   rival-log:<compte>:<jour>    les ventes vues ce jour-là (heure de Paris)
import {AppError} from './dotb.js'
import {readParts} from './paged-read.js'
import {parisDay} from './allocation-performance.js'

const check=r=>{if(r.error)throw r.error;return r.data}
const configKey='rival-config',stateKey='rival-state'
const rowKey=id=>'rival:'+id,logKey=(id,day)=>'rival-log:'+id+':'+day
const hour=3600000
export const pace={every:hour,accounts:20,checks:12,ads:1000,closed:800}
const iso=time=>new Date(time).toISOString(),seconds=ms=>Math.max(60,Math.ceil(ms/1000))
const text=(v,max)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,max):''
const isAd=id=>typeof id==='string'&&/^\d{1,15}$/.test(id)
const itemUrl=id=>'https://www.vinted.fr/items/'+id,closetUrl=id=>'https://www.vinted.fr/member/'+id

const readSetting=async(db,id)=>check(await db.from('scalency_settings').select('value').eq('id',id).maybeSingle())?.value||null
const saveSetting=async(db,id,value)=>{check(await db.from('scalency_settings').upsert({id,value},{onConflict:'id'}))}
async function readConfig(db){
  const v=await readSetting(db,configKey)
  return {on:v?.on!==false,accounts:(Array.isArray(v?.accounts)?v.accounts:[]).filter(a=>isAd(a?.id)).slice(0,pace.accounts)}
}
async function readState(db){
  const v=await readSetting(db,stateKey)
  return {...v,accounts:v?.accounts&&typeof v.accounts==='object'?v.accounts:{}}
}
const image=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.port&&!u.username&&/(^|\.)vinted\.net$/i.test(u.hostname)?u.href.slice(0,500):''}catch{return ''}}
// Article sans taille (déco, tapis, bijoux…) : Vinted affiche l'état à la place de la taille.
const conditions=/^(neuf (avec|sans) étiquettes?|(très )?bon état|satisfaisant|pas entièrement fonctionnel)$/i
const size=v=>{const s=text(v,40);return conditions.test(s)?'':s}
// Ce que le robot envoie est relu champ par champ : rien d'autre n'est gardé.
function ad(v){
  if(!v||typeof v!=='object'||!isAd(v.id))return null
  return {id:v.id,title:text(v.title,200),brand:text(v.brand,80),size:size(v.size),price:Number.isFinite(v.price)&&v.price>0&&v.price<100000?v.price:null,
    image:image(v.image),likes:Number.isInteger(v.likes)&&v.likes>=0?v.likes:0,sold:v.sold===true}
}

// Les liens collés par l'utilisateur : « https://www.vinted.fr/member/3152003743-pseudo », un par ligne ou à la suite.
export function rivalLinks(value){
  const found=new Map()
  for(const part of String(value||'').split(/[\s,;]+/).filter(Boolean).slice(0,60)){
    const m=part.match(/^(?:https?:\/\/)?(?:www\.)?vinted\.(?:[a-z]{2,3}|co\.uk)\/member\/(\d{1,15})(?:-([^/?#]{1,80}))?(?:[/?#]|$)/i)
    if(!m)return {error:part.slice(0,80)}
    if(!found.has(m[1]))found.set(m[1],{id:m[1],login:text(m[2]||'',80)})
  }
  return {accounts:[...found.values()]}
}

// Le robot demande quel dressing lire. Chaque compte une fois par heure, le plus ancien d'abord.
export async function rivalNext(db,device,body,now=Date.now()){
  if(!device?.enabled)return {wait:1800}
  const [config,state]=await Promise.all([readConfig(db),readState(db)])
  if(!config.on||!config.accounts.length)return {wait:600}
  const until=Date.parse(state.paused_until||'')
  if(until>now)return {wait:Math.min(600,seconds(until-now)),paused:true}
  const tried=a=>Date.parse(state.accounts[a.id]?.tried_at||'')||0
  const [first]=[...config.accounts].sort((a,b)=>tried(a)-tried(b)||(a.id<b.id?-1:1)),left=tried(first)+pace.every-now
  // Dix minutes au plus : un compte ajouté sur le site est lu sans attendre l'heure suivante.
  if(left>0)return {wait:Math.min(600,seconds(left))}
  state.accounts[first.id]={...state.accounts[first.id],tried_at:iso(now)}
  await saveSetting(db,stateKey,{...state,paused_until:null,reason:null,last_at:iso(now)})
  return {closet:{id:first.id,url:closetUrl(first.id)}}
}

// La lecture d'un dressing comparée à la précédente. Seules les ventes comptent : une annonce qui a quitté le dressing est
// « à vérifier », et sa propre page dira si elle est vendue. « Disparue » ne se dit que si le dressing a été lu en entier, à
// quelques annonces près : Vinted en compte parfois une de plus que la liste, et une annonce crue disparue à tort coûte une
// page ouverte, jamais une fausse vente.
export function compareCloset(before,reading,now){
  const at=iso(now),old=before||{},ads={...old.ads},missing={...old.missing},closed=new Map((old.closed||[]).map(c=>[c[0],c]))
  const seen=new Set(),sold=[],back=[]
  // Mise en ligne entre les deux dernières lectures : la durée de vente sera connue. Il faut que la lecture d'avant ait été
  // complète ; un numéro plus petit que ceux déjà vus est une vieille annonce qui revient (démasquée).
  const top=Math.max(0,...[...Object.keys(ads),...Object.keys(missing),...closed.keys()].map(Number))
  const posted=old.complete?[old.read_at,at]:null
  for(const {sold:gone,...item} of reading.items){
    seen.add(item.id)
    const known=ads[item.id]||missing[item.id]
    if(gone){
      // Déjà vendue à la première lecture : elle ne compte pas. Vendue depuis : elle compte.
      if(known){const {since,tries,...kept}=known;sold.push({...kept,...item,image:item.image||kept.image,since:since||old.read_at});delete ads[item.id];delete missing[item.id]}
      if(!closed.has(item.id))closed.set(item.id,[item.id,parisDay(now)])
      continue
    }
    if(closed.has(item.id)){back.push(closed.get(item.id));closed.delete(item.id)}
    delete missing[item.id]
    const born=known?known.posted:Number(item.id)>top?posted:null
    ads[item.id]={...item,image:item.image||known?.image||'',...(born&&{posted:born})}
  }
  const online=reading.items.filter(i=>!i.sold).length,complete=reading.count!==null&&reading.items.length>=Math.floor(reading.count*.95)
  if(complete)for(const id of Object.keys(ads))if(!seen.has(id)){missing[id]={...ads[id],since:old.read_at||at,tries:0};delete ads[id]}
  return {sold,back,row:{login:reading.login||old.login||'',read_at:at,online,count:reading.count,complete,ads,missing,closed:[...closed.values()].slice(-pace.closed)}}
}

async function readLog(db,id,day){
  const v=await readSetting(db,logKey(id,day))
  return {id,day,sold:Array.isArray(v?.sold)?v.sold:[]}
}
async function addSales(db,id,now,sold){
  if(!sold.length)return
  const day=parisDay(now),log=await readLog(db,id,day)
  // Une même vente n'est comptée qu'une fois, même si le robot renvoie son relevé.
  for(const item of sold)if(!log.sold.some(i=>i.id===item.id))log.sold.push({...item,at:iso(now)})
  await saveSetting(db,logKey(id,day),log)
}
// Une annonce vendue qui revient en ligne (vente annulée) : elle sort des ventes de ce jour-là.
async function undo(db,id,back){
  for(const day of new Set(back.map(b=>b[1]))){
    const ids=new Set(back.filter(b=>b[1]===day).map(b=>b[0])),log=await readLog(db,id,day)
    if(log.sold.some(i=>ids.has(i.id)))await saveSetting(db,logKey(id,day),{...log,sold:log.sold.filter(i=>!ids.has(i.id))})
  }
}
async function stop(db,state,problem,now){
  await saveSetting(db,stateKey,{...state,paused_until:iso(now+(problem==='human_check'?6:2)*hour),reason:problem})
  return {saved:true,paused:true,check:[]}
}
const blocked=problem=>problem==='human_check'||problem==='refused'

// Le robot rend un dressing lu ; le site répond avec les annonces disparues à aller vérifier une par une.
export async function rivalReport(db,device,body,now=Date.now()){
  const id=isAd(body?.id)?body.id:''
  const [config,state]=await Promise.all([readConfig(db),readState(db)])
  if(!config.accounts.some(a=>a.id===id))return {saved:false,check:[]}
  const problem=text(body.problem,40)
  if(blocked(problem))return stop(db,state,problem,now)
  const before=problem?null:await readSetting(db,rowKey(id))
  const items=[...new Map((Array.isArray(body.items)?body.items.slice(0,pace.ads):[]).map(ad).filter(Boolean).map(i=>[i.id,i])).values()]
  const count=Number.isInteger(body.count)&&body.count>=0?body.count:null
  // Un dressing soudain vide (vacances, compte bloqué, page mal chargée) n'est pas une journée où tout s'est vendu.
  const failed=problem||(!items.length&&Object.keys(before?.ads||{}).length>=3?'empty':'')
  if(failed){
    state.accounts[id]={...state.accounts[id],problem:failed}
    await saveSetting(db,stateKey,state)
    return {saved:true,check:[]}
  }
  const {row,sold,back}=compareCloset(before,{login:text(body.login,80),count,items},now)
  if(back.length)await undo(db,id,back)
  // Les ventes d'abord : si l'écriture suivante échoue, la prochaine lecture les retrouve sans les compter deux fois.
  await addSales(db,id,now,sold)
  await saveSetting(db,rowKey(id),row)
  state.accounts[id]={...state.accounts[id],login:row.login,read_at:row.read_at,online:row.online,complete:row.complete,problem:null,
    since:state.accounts[id]?.since||row.read_at,waiting:Object.keys(row.missing).length}
  await saveSetting(db,stateKey,state)
  const list=Object.values(row.missing).sort((a,b)=>a.tries-b.tries||(a.since<b.since?-1:a.since>b.since?1:0)).slice(0,pace.checks)
  return {saved:true,check:list.map(i=>({id:i.id,url:itemUrl(i.id)}))}
}

// Ce que disent les pages des annonces disparues. Vendue : elle compte. Introuvable (masquée ou supprimée) : on l'oublie.
// Encore là, ou page pas lisible : on regarde à nouveau aux passages suivants, puis on l'oublie.
export async function rivalChecked(db,device,body,now=Date.now()){
  const id=isAd(body?.id)?body.id:'',row=id?await readSetting(db,rowKey(id)):null
  if(!row)return {saved:false}
  const sold=[],missing={...row.missing},closed=[...(row.closed||[])]
  for(const r of Array.isArray(body.results)?body.results.slice(0,50):[]){
    const item=isAd(r?.id)?missing[r.id]:null
    if(!item)continue
    const {tries,...kept}=item,again=(tries||0)+1
    if(r.state==='sold'){sold.push(kept);closed.push([r.id,parisDay(now)])}
    // Réservée : l'achat est souvent en cours, on lui laisse une journée.
    if(r.state==='sold'||r.state==='gone'||again>=(r.state==='reserved'?24:6))delete missing[r.id]
    else missing[r.id]={...item,tries:again}
  }
  await addSales(db,id,now,sold)
  await saveSetting(db,rowKey(id),{...row,missing,closed:closed.slice(-pace.closed)})
  const state=await readState(db)
  if(state.accounts[id])state.accounts[id]={...state.accounts[id],waiting:Object.keys(missing).length}
  if(blocked(body.problem))return stop(db,state,body.problem,now)
  await saveSetting(db,stateKey,state)
  return {saved:true,sold:sold.length}
}

// Temps passé en ligne, en heures, du milieu d'un passage du robot au milieu de l'autre. Inconnu si l'annonce était déjà là
// au début du suivi, ou si le robot est resté éteint trop longtemps pour que la durée veuille dire quelque chose.
function hoursOnline({posted,since,at}){
  const [a,b,c,d]=[posted?.[0],posted?.[1],since,at].map(v=>Date.parse(v||'')/hour),long=(c+d-a-b)/2,doubt=(b-a+d-c)/2
  return long>=0&&(doubt<=1.5||long>=doubt*3)?Math.max(1,Math.round(long)):null
}
export function periodDays(period,now=Date.now()){
  const noon=Date.parse(parisDay(now)+'T12:00:00Z'),day=k=>parisDay(noon-k*24*hour)
  return period==='yesterday'?[day(1)]:period==='week'||period==='month'?Array.from({length:period==='week'?7:30},(_,k)=>day(k)):[day(0)]
}
// L'onglet « Concurrents » : les comptes suivis et leurs ventes sur la période.
export async function listRivals(db,period,now=Date.now()){
  const [config,state]=await Promise.all([readConfig(db),readState(db)]),days=periodDays(period,now)
  const keys=config.accounts.flatMap(a=>days.map(d=>logKey(a.id,d)))
  const logs=keys.length?(await readParts(keys,async part=>check(await db.from('scalency_settings').select('id,value').in('id',part)))).flat().map(r=>r.value):[]
  const paused=Date.parse(state.paused_until||'')>now
  return {on:config.on,max:pace.accounts,last_at:state.last_at||null,paused_until:paused?state.paused_until:null,reason:paused?state.reason||null:null,
    accounts:config.accounts.map(a=>{
      const s=state.accounts[a.id]||{},mine=logs.filter(l=>l?.id===a.id)
      const sold=mine.flatMap(l=>Array.isArray(l.sold)?l.sold:[]).sort((x,y)=>x.at<y.at?1:x.at>y.at?-1:x.id<y.id?1:-1)
      return {id:a.id,login:s.login||a.login||a.id,url:closetUrl(a.id),read_at:s.read_at||null,since:s.since||null,online:s.online??null,complete:s.complete!==false,problem:s.problem||null,waiting:s.waiting||0,
        sold:sold.map(({posted,...i})=>({...i,size:size(i.size),hours:hoursOnline({...i,posted}),url:itemUrl(i.id)}))}
    })}
}

export async function saveRivals(db,body,now=Date.now()){
  const config=await readConfig(db)
  if(body?.action==='rival-add'){
    const {accounts,error}=rivalLinks(body.links)
    if(error)throw new AppError('« '+error+' » n’est pas un lien de profil Vinted. Ouvre le profil du vendeur et copie son adresse (vinted.fr/member/…).')
    if(!accounts.length)throw new AppError('Colle le lien du profil Vinted à suivre.')
    const added=accounts.filter(a=>!config.accounts.some(b=>b.id===a.id))
    if(!added.length)throw new AppError(accounts.length>1?'Ces comptes sont déjà suivis.':'Ce compte est déjà suivi.',409)
    if(config.accounts.length+added.length>pace.accounts)throw new AppError('Tu peux suivre '+pace.accounts+' comptes au plus.')
    await saveSetting(db,configKey,{...config,accounts:[...config.accounts,...added.map(a=>({...a,added_at:iso(now)}))]})
    return {added:added.length}
  }
  if(body?.action==='rival-remove'){
    // L'historique reste : remettre le compte le retrouve.
    if(!config.accounts.some(a=>a.id===body.id))throw new AppError('Ce compte n’est plus suivi.',409)
    await saveSetting(db,configKey,{...config,accounts:config.accounts.filter(a=>a.id!==body.id)})
    return {removed:1}
  }
  if(body?.on!==undefined&&typeof body.on!=='boolean')throw new AppError('Réglage invalide.')
  if(body?.on!==undefined)await saveSetting(db,configKey,{...config,on:body.on})
  if(body?.resume===true)await saveSetting(db,stateKey,{...await readState(db),paused_until:null,reason:null})
  return {on:body?.on??config.on}
}

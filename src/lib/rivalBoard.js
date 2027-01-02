import {rivalPhase} from './rivalPost.js'
import {staleDays} from './rivalSpread.js'

// « Mes annonces » de l'onglet Concurrents : chaque annonce est à une seule étape, dans l'ordre de son parcours.
// À faire : elle attend un geste de ta part. En préparation : ses photos se créent, ou elle est prête et part sur son compte.
// Programmées : en file chez Scalency. En ligne, puis vendues.
export const stages=['todo','making','queued','online','sold']
export const stageNames={todo:'À faire',making:'En préparation',queued:'Programmées',online:'En ligne',sold:'Vendues'}
export const stageHelp={todo:'Ces annonces attendent un geste de ta part. Elles sont rangées par geste : un seul bouton règle tout un groupe.',
  making:'Rien à faire : les photos se créent, puis chaque annonce part seule sur son compte.',
  queued:'En file chez Scalency : chacune part à son heure, PC allumé et Scalency ouvert.',
  online:'En ligne sur Vinted.',sold:'Vendues chez toi. Leur place est libre : la prochaine répartition les remet en premier.'}
export const stageEmpty={todo:'Rien à faire : aucune annonce n’attend après toi.',making:'Aucune annonce en préparation.',queued:'Aucune annonce programmée.',online:'Aucune annonce en ligne pour l’instant.',sold:'Aucune vente pour l’instant.'}
// Une annonce d'avant les deux côtés (sans genre) compte avec les articles.
export const kindOf=a=>a?.fields?.drop?.kind||'articles'
export function stageOf(a,job,remote,now=Date.now()){
  if(a.state==='published')return a.sold?'sold':'online'
  // En file sur un compte bloqué depuis : elle ne partira pas, il faut la reprendre.
  if(a.state==='scheduled')return a.lost?'todo':'queued'
  // Envoi en cours : au-delà de dix minutes sans reçu de Scalency, c'est à vérifier.
  if(a.state==='preparing')return a.checkable?'todo':'queued'
  if(a.state!=='draft')return 'todo'
  const phase=rivalPhase(a,job,remote,now)
  if(phase.kind==='working')return 'making'
  if(phase.kind!=='done')return 'todo'
  const plan=a.fields?.drop?.plan
  return a.ready&&plan&&!plan.stopped?'making':'todo'
}
// « À faire », rangé par geste : d'abord ce qu'un seul bouton règle pour tout le groupe, puis ce qui se règle annonce par annonce.
export const todoKinds=['photos','recover','send','fix']
export const todoNames={photos:'Photos à créer',recover:'Photos à récupérer',send:'À programmer',fix:'À régler une par une'}
export const todoHelp={photos:'Ces annonces n’ont pas leurs photos. Un seul bouton les lance toutes, l’une après l’autre.',
  recover:'Les photos sont faites, mais pas arrivées sur l’annonce. Un seul bouton va toutes les chercher.',
  send:'Prêtes, avec leurs photos. Un seul bouton les programme toutes : chacune sur son compte, à sa première heure libre.',
  fix:'Chacune demande un geste différent : la raison est écrite sur sa ligne.'}
export function todoKind(a,job,remote,now=Date.now()){
  if(a.state!=='draft')return 'fix'
  const phase=rivalPhase(a,job,remote,now),can=phase.can||[]
  if(can.includes('recover'))return 'recover'
  if(can.includes('start')||phase.kind==='failed')return 'photos'
  return phase.kind==='done'&&a.ready?'send':'fix'
}
// Les groupes non vides de « À faire », dans l'ordre ; chaque annonce garde sa place dans son groupe.
export function todoGroups(list,photos,now=Date.now()){
  const found=Object.fromEntries(todoKinds.map(k=>[k,[]]))
  for(const a of list||[])found[todoKind(a,photos?.jobs?.[a.id],photos?.states?.[a.id],now)].push(a)
  return todoKinds.filter(k=>found[k].length).map(key=>({key,rows:found[key]}))
}
const time=value=>Date.parse(value||'')||0
// Dans chaque étape, ce qui arrive en premier est en haut : le prochain départ, la dernière mise en ligne.
// À faire : le plus grave d'abord — refusée après l'envoi, départ annulé, sans photos, à compléter, puis celles à programmer.
const worry=a=>a.state!=='draft'?0:a.fields?.drop?.plan?.stopped?1:!a.count?2:!a.ready?3:4
const orders={todo:(a,b)=>worry(a)-worry(b)||time(a.updated_at)-time(b.updated_at),
  making:(a,b)=>time(a.fields?.drop?.plan?.at)-time(b.fields?.drop?.plan?.at),
  queued:(a,b)=>time(a.scheduled_at)-time(b.scheduled_at),
  online:(a,b)=>time(b.published_at)-time(a.published_at),sold:(a,b)=>time(b.published_at)-time(a.published_at)}
// Le compte d'une annonce : celui où elle est partie, sinon celui que la répartition lui a donné.
export const accountOf=a=>a.state==='draft'?(a.fields?.drop?.plan?{id:a.fields.drop.plan.account,login:a.plan_login||a.fields.drop.plan.account}:null)
  :a.fields?.account_id||a.login?{id:a.fields?.account_id||a.login,login:a.login||a.fields.account_id}:null
// prepared : les annonces de « drop-articles » ; photos : l'état des créations de photos (jobs, states).
export function board(prepared,photos,kind='articles',now=Date.now()){
  const rows=Object.fromEntries(stages.map(s=>[s,[]]))
  for(const a of prepared||[]){
    if(!a?.fields?.drop||kindOf(a)!==kind)continue
    rows[stageOf(a,photos?.jobs?.[a.id],photos?.states?.[a.id],now)].push(a)
  }
  for(const s of stages)rows[s].sort(orders[s])
  return {rows,counts:Object.fromEntries(stages.map(s=>[s,rows[s].length])),total:stages.reduce((n,s)=>n+rows[s].length,0)}
}
// Les comptes d'une étape, pour le filtre : ceux qui ont le plus d'annonces d'abord.
export function stageAccounts(list){
  const found=new Map()
  for(const a of list){const acc=accountOf(a);if(acc)found.set(acc.id,{...acc,n:(found.get(acc.id)?.n||0)+1})}
  return [...found.values()].sort((a,b)=>b.n-a.n||a.login.localeCompare(b.login,'fr'))
}
export const gainOf=a=>a.fields?.drop?.cost>0&&Number(a.fields.price)>0?Math.round((Number(a.fields.price)-a.fields.drop.cost)*100)/100:null
export const daysOnline=(a,now=Date.now())=>Math.max(0,Math.floor((now-time(a.published_at))/86400000))
// En ligne depuis longtemps sans vente : elle reste sur Vinted, mais n'est plus repostée ailleurs.
export const slow=(a,now=Date.now())=>a.state==='published'&&!a.sold&&daysOnline(a,now)>=staleDays

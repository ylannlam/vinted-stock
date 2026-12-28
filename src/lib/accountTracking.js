import {parisDate,parisToUtc,addDays} from './publicationPlan.js'

// Pseudo tel que Vinted et Scalency le donnent : sans « @ » devant, sinon la fiche ne retrouve jamais son compte.
export const vintedLogin=value=>String(value||'').trim().replace(/^@+\s*/,'')
// Numéro temporaire : gardé comme une ligne des notes du compte, sans nouvelle colonne dans la base.
const TEMPORARY_PHONE='Numéro temporaire'
const noteLines=notes=>String(notes||'').split('\n')
const isPhoneLine=line=>line.trim()===TEMPORARY_PHONE
export const hasTemporaryPhone=account=>noteLines(account?.notes).some(isPhoneLine)
export const accountNotes=notes=>noteLines(notes).filter(line=>!isPhoneLine(line)).join('\n')
export const notesWithPhone=(notes,temporary)=>[...(temporary?[TEMPORARY_PHONE]:[]),...(accountNotes(notes)?[accountNotes(notes)]:[])].join('\n')
export const CREATION_STAGES = [
  {value:'post1', label:'Jour 1 · 1re annonce après 2 h'},
  {value:'post2', label:'Jour 2 · 2e annonce à poster'},
  {value:'wait', label:'Jour 3 · fin de l’isolement'},
  {value:'ready', label:'Prêt · passage sur proxy possible'},
  {value:'blocked', label:'Bloqué'},
]
// Étapes d'un compte en isolement, dans l'ordre.
export const creationSteps=['post1','post2','wait']
export const finishedCreation=account=>({creation_stage:'ready',creation_next_at:null,is_ready:true,...(account.statut==='en_preparation'?{statut:'actif'}:{})})
// Annonces réellement en ligne (dates croissantes) → l'étape où en est le compte. Rien à changer : null.
// target : 2 ou 3 annonces, l'objectif choisi pour ce compte. L'isolement finit le 3e jour, comme sur la page « Articles réels ».
export function stepFromPosts(account,dates,target=2){
  const count=dates.length,done=count>=target?2:count?1:0,current=creationSteps.indexOf(account.creation_stage)
  if(current<0||done<current||!done)return null
  const last=Date.parse(dates[count-1])
  // 3 annonces : la 2e part le même jour que la 1re, la 3e le lendemain.
  const next=new Date(done===2?parisToUtc(addDays(parisDate(Date.parse(dates[0])),2),0):last+(target===3&&count===1?6:24)*3600000).toISOString()
  if(done===current)return done===1&&count>1&&!(Date.parse(account.creation_next_at)>=Date.parse(next))?{creation_next_at:next}:null
  return {creation_stage:creationSteps[done],creation_next_at:next,is_ready:false}
}
export function accountDeadline(account, now = Date.now()) {
  if (account.is_shadowbanned || ['banni_temp','banni_def','suspendu'].includes(account.statut) || !account.creation_next_at || !['post1','post2','wait'].includes(account.creation_stage)) return null
  if (account.planned_at) return 'Annonce programmée'
  const diff = new Date(account.creation_next_at).getTime() - now
  if (diff <= 0) return account.creation_stage === 'wait' ? 'Délai écoulé · à vérifier' : 'Annonce à poster maintenant'
  const minutes = Math.max(1, Math.floor(diff / 60000))
  return `${Math.floor(minutes/1440)}j ${Math.floor(minutes%1440/60)}h ${minutes%60}min`
}
export function nextCreationStep(account, now = Date.now()) {
  const stage = {post1:'post2', post2:'wait', wait:'ready'}[account.creation_stage]
  if (!stage || account.is_shadowbanned || ['banni_temp','banni_def','suspendu'].includes(account.statut)) return null
  return {creation_stage:stage, creation_next_at:stage==='ready'?null:new Date(now+86400000).toISOString(),
    is_ready:stage==='ready', ...(stage==='ready' && account.statut==='en_preparation' ? {statut:'actif'} : {})}
}
export const localDateInput = value => value ? new Date(new Date(value).getTime()-new Date(value).getTimezoneOffset()*60000).toISOString().slice(0,16) : ''

export function initialCreation(createdAt=Date.now()) {
 const created=new Date(createdAt).toISOString()
 return {created_at:created,creation_stage:'post1',creation_next_at:new Date(Date.parse(created)+7200000).toISOString(),is_ready:false,statut:'en_preparation'}
}

export function readyWithoutTracking(account) {
 if(account.creation_stage || account.is_ready || account.is_shadowbanned || ['banni_temp','banni_def','suspendu'].includes(account.statut))return null
 return {creation_stage:'ready',creation_next_at:null,is_ready:true,statut:'actif'}
}

import {remoteId,ScalencyError} from './scalency-api.js'
import {parisDay} from '../src/lib/publications.js'

export function capacityResult({data,error}){
  if(error?.message==='daily_capacity'){
    const free=Number(error.details)||0
    throw new ScalencyError('Plafond atteint pour cette sélection. Places disponibles pour ce jour : '+free+'. Les autres fiches restent en brouillon.',409)
  }
  if(error)throw error
  return data
}

// The planning function already holds the capacity of every linked account for a day: one request instead of one per
// account. A page far past the end returns the accounts without any publication row.
export async function dailyCapacities(db,owner,day){
  const report=capacityResult(await db.rpc('scalency_publication_planning',{p_owner:owner||null,p_day:day,p_filter:'planned',p_account:null,p_page:100000}))
  return report.accounts.filter(a=>a.capacity?.day===day)
}

export async function cadenceReport(db,owner,day=parisDay()){
  const rows=await dailyCapacities(db,owner,day)
  return rows.map(a=>({account:a.account,login:a.login||a.account,queued:Number(a.queued)||0,...a.capacity}))
    .sort((a,b)=>a.login.localeCompare(b.login,'fr')||a.account.localeCompare(b.account))
}

export async function setCadence(db,b){
  if(!['normal','starter'].includes(b.mode)||![b.starter,b.normal].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=2147483647))
    throw new ScalencyError('Saisis un nombre entier positif ou zéro pour chaque plafond.')
  return capacityResult(await db.rpc('scalency_set_cadence',{p_account:remoteId(b.account),p_mode:b.mode,p_starter:b.starter,p_normal:b.normal}))
}

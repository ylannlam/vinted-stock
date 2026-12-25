// Annonces masquées par Vinted, telles que Scalency les suit (page Annonces › Masquées de Scalency).
// Lecture : les 200 cas les plus récents. Écriture : « Démasquer » un cas, la même action que le bouton de Scalency :
// Scalency Agent refait les photos sur la même annonce, quand le compte est disponible.
import {remote,ScalencyError} from './scalency-api.js'

const text=(value,max)=>typeof value==='string'?value.replace(/\s+/g,' ').trim().slice(0,max):''
const stamp=value=>Number.isFinite(Date.parse(value))?new Date(value).toISOString():null
const limit=value=>Number.isInteger(value)&&value>=0?value:null

export async function hiddenCases(read=remote,now=Date.now()){
  const page=await read('listing-guard'),list=Array.isArray(page?.data)?page.data:[]
  const cases=[]
  for(const c of list){
    // Un cas sans numéro ou sans annonce ne peut ni être affiché ni être démasqué.
    if(!Number.isInteger(c?.id)||c.id<=0||!/^\d{1,20}$/.test(String(c.item_id??'')))continue
    cases.push({id:c.id,status:text(c.status,30),account:text(c.account,80),item:String(c.item_id),title:text(c.title,200),
      reason:text(c.reason_label,80),note:text(c.note,400),created:stamp(c.created_at),updated:stamp(c.updated_at)})
  }
  return {cases,limits:{day:limit(page?.settings?.max_per_day),account:limit(page?.settings?.max_per_account_day)},
    watching:page?.settings?.enabled!==false,checkedAt:new Date(now).toISOString()}
}

export async function unmaskCase(body,send=remote){
  const id=Number(body?.id)
  if(!Number.isInteger(id)||id<=0)throw new ScalencyError('Annonce masquée inconnue.',400)
  // Une écriture n'est jamais rejouée : sans réponse, la demande est peut-être passée.
  const result=await send('listing-guard/'+id+'/unmask',{method:'POST',body:{}})
  return {id,status:text(result?.case?.status,30)||'new',message:text(result?.message,300)}
}

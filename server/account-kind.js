import {remoteId,ScalencyError} from './scalency-api.js'

// Compte « Articles » : il reçoit les articles repris des concurrents (onglet Concurrents), jamais une robe du Catalogue.
// Sans réglage, un compte est un compte Vêtements. Rangé dans scalency_settings (account-kind:<compte>).
export const kindPrefix='account-kind:'
const checked=r=>{if(r.error)throw r.error;return r.data}
export const readKinds=rows=>new Set((rows||[]).filter(r=>r.id?.startsWith(kindPrefix)&&r.value?.kind==='articles').map(r=>r.id.slice(kindPrefix.length)))
export async function saveKind(db,{account,kind}={}){
  if(!['articles','clothes'].includes(kind))throw new ScalencyError('Choisis « Articles » ou « Vêtements ».')
  const id=remoteId(account)
  const row=checked(await db.from('scalency_records').select('remote_id').eq('kind','accounts').eq('remote_id',id).maybeSingle())
  if(!row)throw new ScalencyError('Compte introuvable dans Scalency.',404)
  if(kind==='articles')checked(await db.from('scalency_settings').upsert({id:kindPrefix+id,value:{kind,at:new Date().toISOString()}},{onConflict:'id'}))
  else checked(await db.from('scalency_settings').delete().eq('id',kindPrefix+id))
  return {account:id,kind}
}

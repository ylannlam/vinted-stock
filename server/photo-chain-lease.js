import {AppError,isId} from './dotb.js'

// Only one open Stock Vinted page drives the automatic generation: two computers must never send the same robe twice.
// The page holding the lease renews it every 30 s; a page closed for 90 s frees it for the next one.
const key='photo-chain-lease',ttl=90000
const read=async db=>{const {data,error}=await db.from('scalency_settings').select('value').eq('id',key).maybeSingle();if(error)throw error;return data?.value||null}
export async function claimChainLease(db,{holder,release}={},now=Date.now()){
  if(!isId(holder))throw new AppError('Poste de génération invalide.')
  const current=await read(db)
  if(release){
    if(current?.holder===holder){const {error}=await db.from('scalency_settings').delete().eq('id',key).eq('value->>holder',holder);if(error)throw error}
    return {mine:false}
  }
  if(current&&current.holder!==holder&&now-Date.parse(current.at)<ttl)return {mine:false}
  const {error}=await db.from('scalency_settings').upsert({id:key,value:{holder,at:new Date(now).toISOString()}},{onConflict:'id'})
  if(error)throw error
  // Two pages claiming in the same instant: the last write wins and the other one learns it here.
  return {mine:(await read(db))?.holder===holder}
}

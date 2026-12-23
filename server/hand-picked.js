import {readParts} from './paged-read.js'

// Robes choisies à la main pour un compte : les réglages de prix, de taille et de répartition ne s'appliquent plus à elles,
// de la préparation jusqu'à l'envoi. La marque suit la préparation, puis son brouillon, qui garde le même identifiant.
const check=r=>{if(r.error)throw r.error;return r.data}
const prefix='hand-picked:'
export async function markPicked(db,ids){
  if(ids.length)check(await db.from('scalency_settings').upsert(ids.map(id=>({id:prefix+id,value:true})),{onConflict:'id',ignoreDuplicates:true}))
}
export async function readPicked(db,ids){
  if(!ids.length)return new Set()
  const found=await readParts([...new Set(ids)].map(id=>prefix+id),async keys=>check(await db.from('scalency_settings').select('id').in('id',keys)))
  return new Set(found.flat().map(r=>r.id.slice(prefix.length)))
}
// Une fiche disparue ou dont le SKU a changé reste à corriger : ce n'est plus la robe choisie.
export const liftable=reason=>!!reason&&!['catalog','identity'].includes(reason)

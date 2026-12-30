// Ce que Claude coûte pour écrire les annonces reprises des concurrents : un total par mois, dans scalency_settings.
import {parisDay} from './muse-photos.js'

// Prix de Claude Opus 5.6, en dollars par million de mots-machine (tokens) : lus, puis écrits (réflexion comprise).
const read=4,written=20
export const claudePrice=usage=>((Number(usage?.input_tokens)||0)*read+(Number(usage?.output_tokens)||0)*written)/1e6
const keyOf=now=>'claude-month:'+parisDay(now).slice(0,7)
const check=r=>{if(r.error)throw r.error;return r.data}
const clean=v=>({listings:Math.max(0,Number(v?.listings)||0),usd:Math.max(0,Number(v?.usd)||0)})

// Le site tourne sur un seul serveur : les ajouts passent l'un après l'autre, aucun ne se perd.
let last=Promise.resolve()
export function noteClaude(db,usd,listings=0,now=Date.now()){
  if(!db||!(usd>0))return Promise.resolve()
  const add=async()=>{
    const id=keyOf(now),before=clean(check(await db.from('scalency_settings').select('value').eq('id',id).maybeSingle())?.value)
    check(await db.from('scalency_settings').upsert({id,value:{listings:before.listings+listings,usd:Math.round((before.usd+usd)*1e6)/1e6}},{onConflict:'id'}))
  }
  // Un compteur en panne ne bloque jamais une annonce.
  last=last.then(add).catch(error=>console.warn('claude_cost_failed',{code:error?.code||''}))
  return last
}
// null : pas de clé, Claude n'écrit rien.
export async function claudeMonth(db,{key=process.env.ANTHROPIC_API_KEY,now=Date.now()}={}){
  return key?clean(check(await db.from('scalency_settings').select('value').eq('id',keyOf(now)).maybeSingle())?.value):null
}

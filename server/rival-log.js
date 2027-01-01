// Ce que partagent les deux recherches des articles vendus par les concurrents (par photo : rival-phone.js ; par mots :
// rival-temu.js) : le journal des résultats, un par jour de vente, et quelques outils.
import {parisDay} from './allocation-performance.js'
import {plain,titleKey} from './drop-score.js'

const check=r=>{if(r.error)throw r.error;return r.data}
export const read=async(db,id)=>check(await db.from('scalency_settings').select('value').eq('id',id).maybeSingle())?.value||null
export const save=async(db,id,value)=>{check(await db.from('scalency_settings').upsert({id,value},{onConflict:'id'}))}
export const phoneKey='rival-phone',logKey=day=>'rival-temu-log:'+day
export const readLog=async(db,day)=>{const v=await read(db,logKey(day));return v?.items&&typeof v.items==='object'?v.items:{}}
export const writeLog=(db,day,items)=>save(db,logKey(day),{items})
// Les deux recherches écrivent dans le même journal : l'une après l'autre, pour qu'aucune n'efface le résultat de l'autre.
export const queue=()=>{let last=Promise.resolve();return work=>{const turn=last.then(work);last=turn.catch(()=>{});return turn}}
export const locked=queue()
// Deux robots parlent au site en même temps : ce qui relit puis réécrit les fiches communes du suivi passe aussi une à la fois.
export const oneByOne=queue()

export const iso=time=>new Date(time).toISOString(),list=v=>Array.isArray(v)?v:[]
export const seconds=ms=>Math.max(60,Math.ceil(ms/1000)),ago=(now,t)=>now-(Date.parse(t||'')||0)
export const text=(v,max)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,max):''
export const keyOf=title=>titleKey(title).sort().join(' ')
// Deux ventes sont le même article seulement si leurs titres disent exactement la même chose, couleurs et nombres compris, et en
// disent assez : « Robe longue » ou « Lampe de table » va à cent produits différents. Vide : titre trop court, l'article est
// cherché pour lui-même. Un vêtement demande un mot de plus : « Robe longue satin noire » n'est pas encore un modèle.
const emptyWords=new Set('de du des la le les a en et avec pour sur par dans sans un une d l au aux'.split(' '))
export function copyKey(title,worn=false){
  const words=[...new Set((plain(title).match(/\d+(?:[.,x]\d+)*|[a-z]{2,}/g)||[]).filter(w=>!emptyWords.has(w)).map(w=>/^\d/.test(w)?w:w.replace(/s+$/,'')))]
  return words.length>=(worn?5:4)&&words.filter(w=>/^[a-z]{3,}/.test(w)).length>=3?words.sort().join(' '):''
}
// Les nombres de pièces annoncés par un titre (« lot de 5 », « 2 pièces », « 1/2/4 pcs »). Vide : le titre n'en dit rien.
export function piecesOf(title){
  const t=plain(title),lots=[...t.matchAll(/\b(?:lot|set|ensemble|pack|kit) (?:de |d')?(\d{1,4})\b(?! ?(?:cm|mm|m|ml|l|w|v)\b)/g)],parts=[...t.matchAll(/\b((?:\d{1,4} ?[/,-] ?)*\d{1,4}) ?(?:pieces?|pcs?)\b/g)]
  return [...new Set([...lots,...parts].flatMap(m=>m[1].match(/\d+/g).map(Number)))]
}
export function tick(s,now,field){
  const today=parisDay(now)
  if(s.today.day!==today)s.today={day:today}
  s.today[field]=(s.today[field]||0)+1
}
// Petite version des photos : assez pour reconnaître un produit, et légère pour l'IA.
export async function small(url,request){
  if(!url)return null
  try{
    const response=await request(url,{redirect:'error',signal:AbortSignal.timeout(8000)}),type=(response.headers.get('content-type')||'').split(';')[0].toLowerCase()
    if(!response.ok||!/^image\/(?:jpeg|png|webp)$/.test(type))return null
    const data=Buffer.from(await response.arrayBuffer())
    return data.length&&data.length<=1024*1024?'data:'+type+';base64,'+data.toString('base64'):null
  }catch{return null}
}

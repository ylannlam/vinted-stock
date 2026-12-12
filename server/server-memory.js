import {createHash,timingSafeEqual} from 'node:crypto'
import {createClient} from '@supabase/supabase-js'
import {AppError} from './dotb.js'

// The Ubuntu server (WSL) measures its own memory every minute and sends the figures here.
// Its token never leaves that PC: only this fingerprint is published, and it cannot rebuild the token.
const watchHash='20a1245e92456fce505207b335ba2418c83a10c05fb06c85a78d95c849d09d46'
export const memoryKey='server-memory'
const staleAfter=15*60000

export function validWatchToken(header,hash=watchHash){
  const match=typeof header==='string'&&header.match(/^Bearer svmem_([A-Za-z0-9_-]{20,100})$/)
  if(!match)return false
  return timingSafeEqual(createHash('sha256').update(match[1]).digest(),Buffer.from(hash,'hex'))
}

// « Saturé » = le serveur commence à manquer de mémoire : presque plus de mémoire disponible,
// des programmes ralentis par l’attente de mémoire (pression), ou un espace d’échange presque plein.
// Un échange à moitié rempli ne compte pas : il reste rempli longtemps après un pic, sans gêner personne.
export function memoryLevel(m){
  if(m.pressure>=5||m.available<m.total*0.08||(m.swapTotal>0&&m.swapFree<m.swapTotal*0.1))return 'saturated'
  return 'ok'
}

export function memoryReport(body,now=new Date()){
  const mb=v=>Number.isInteger(v)&&v>=0&&v<=4194304?v:null
  const total=mb(body?.total),available=mb(body?.available),swapTotal=mb(body?.swapTotal),swapFree=mb(body?.swapFree)
  const pressure=typeof body?.pressure==='number'&&body.pressure>=0&&body.pressure<=100?Math.round(body.pressure*100)/100:0
  if(!total||available==null||swapTotal==null||swapFree==null||available>total||swapFree>swapTotal)throw new AppError('Mesure de mémoire invalide.')
  return {total,available,swapTotal,swapFree,pressure,at:now.toISOString()}
}

export async function saveMemoryReport(req){
  if(req.method!=='POST'||req.body?.action!=='server_memory')throw new AppError('Ce jeton ne sert qu’à la mesure de mémoire du serveur.',403)
  if(!validWatchToken(req.headers.authorization))throw new AppError('Jeton de mesure invalide.',401)
  const url=process.env.VITE_SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY
  if(!url||!key)throw new AppError('La connexion au serveur reste à configurer.',503)
  const value=memoryReport(req.body)
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})
  const {error}=await db.from('scalency_settings').upsert({id:memoryKey,value},{onConflict:'id'})
  if(error)throw error
  return {ok:true,level:memoryLevel(value)}
}

// What the site shows. A measure older than 15 minutes says nothing about now: no alert.
export function memoryStatus(value,now=Date.now()){
  const age=now-Date.parse(value?.at)
  if(!value||!(age>=-60000&&age<staleAfter))return {level:'unknown'}
  const {total,available,swapTotal,swapFree,pressure,at}=value
  return {level:memoryLevel(value),total,available,swapUsed:swapTotal-swapFree,swapTotal,pressure,at}
}
export async function readServerMemory(db){
  const {data,error}=await db.from('scalency_settings').select('value').eq('id',memoryKey).maybeSingle()
  if(error)throw error
  return memoryStatus(data?.value)
}

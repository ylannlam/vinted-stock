import {remote} from './scalency-api.js'
import {readAccountHealth} from './scalency-account-health.js'
import {matchFiches,startPrefix,targetOf} from './account-start.js'
import {creationSteps,stepFromPosts} from '../src/lib/accountTracking.js'

const checked=r=>{if(r.error)throw r.error;return r.data}
const ficheColumns='id,pseudo,statut,creation_stage,creation_next_at,is_shadowbanned'
const title=value=>String(value||'').trim().toLowerCase()
export const readFiches=async db=>checked(await db.from('vinted_accounts').select(ficheColumns).is('deleted_at',null).order('id'))

// Scalency ne donne pas toujours la date de mise en ligne : l'âge de l'annonce au moment de la lecture suffit.
export function postDate(item,seen){
  const known=Date.parse(item.published_at||'')
  if(Number.isFinite(known))return new Date(known).toISOString()
  const read=Date.parse(seen)
  return Number.isFinite(read)&&Number.isFinite(item.age_days)&&item.age_days>=0?new Date(read-item.age_days*86400000).toISOString():null
}
// Les annonces d'un compte vues sur Vinted que le site n'a pas publiées lui-même (postées dans Scalency Browser, par exemple).
export function otherPosts(records,drafts){
  const ids=new Set(drafts.map(d=>d.vinted_id).filter(Boolean).map(String))
  // Une annonce qui vient de partir est vue sur Vinted avant la fin de sa demande : même titre, même annonce.
  const waiting=new Set(drafts.filter(d=>!d.vinted_id&&['preparing','scheduled'].includes(d.state)).map(d=>title(d.fields?.title)))
  return records.filter(r=>!r.payload.deleted_at&&r.payload.status!=='draft'&&!ids.has(String(r.remote_id))&&!waiting.has(title(r.payload.title)))
    .map(r=>({account:r.account,state:'published',published_at:postDate(r.payload,r.seen_at)})).filter(r=>r.published_at)
}
export const readPosts=async(db,accounts)=>accounts.length?checked(await db.from('scalency_records').select('account,remote_id,payload,seen_at').eq('kind','items').in('account',accounts)):[]

// Isolement : une étape se coche quand l'annonce est vraiment en ligne, jamais avant, et ne recule jamais.
// account : une seule fiche, sans rien demander à Scalency (à la fin d'une publication, la réponse doit être rapide).
export async function followSteps(db,{account=null,request=remote,health=readAccountHealth,save=null}={}){
  const [fiches,accounts]=await Promise.all([readFiches(db),account
    ?db.from('scalency_records').select('remote_id,payload').eq('kind','accounts').eq('remote_id',String(account)).then(checked).then(rows=>rows.map(r=>({id:String(r.remote_id),login:r.payload.login,linked:true})))
    :health(db).then(h=>h.accounts.filter(a=>a.linked))])
  const pairs=[...matchFiches(fiches,accounts)].filter(([,f])=>creationSteps.includes(f.creation_stage)&&!f.is_shadowbanned&&!['banni_temp','banni_def','suspendu'].includes(f.statut))
  if(!pairs.length)return {accounts:[],updated:[]}
  const ids=pairs.map(([id])=>id)
  let late=false
  if(!account){
    const {saveRecords}=save?{saveRecords:save}:await import('./scalency-workspace.js')
    const stamp=new Date().toISOString()
    const read=await Promise.allSettled(ids.map(id=>request('items',{query:{limit:100,account_id:id},timeoutMs:15000,retries:0})))
    late=read.some(r=>r.status==='rejected')
    const found=read.flatMap((r,i)=>r.status==='fulfilled'?(r.value.data||[]).filter(x=>String(x.account_id)===ids[i]):[])
    if(found.length)await saveRecords(db,'items',found,stamp)
  }
  const [drafts,starts,posts]=await Promise.all([
    db.from('listing_drafts').select('id,state,fields,vinted_id,published_at,scheduled_at').in('fields->>account_id',ids).in('state',['preparing','scheduled','published','attention']).then(checked),
    db.from('scalency_settings').select('id,value').in('id',ids.map(id=>startPrefix+id)).then(checked),
    readPosts(db,ids)])
  const goals=new Map(starts.map(r=>[r.id.slice(startPrefix.length),targetOf(r.value)]))
  const result={accounts:[],updated:[],...(late?{late}:{})}
  for(const [id,fiche] of pairs){
    const own=drafts.filter(d=>d.fields.account_id===id)
    const dates=[...own.filter(d=>d.state==='published'),...otherPosts(posts.filter(p=>p.account===id),own)].map(p=>p.published_at).filter(Boolean).sort()
    const target=goals.get(id)||targetOf(),patch=stepFromPosts(fiche,dates,target)
    if(patch){
      // Une fiche changée entre-temps garde le choix de l'utilisateur.
      const saved=checked(await db.from('vinted_accounts').update(patch).eq('id',fiche.id).eq('creation_stage',fiche.creation_stage).eq('is_shadowbanned',false).is('deleted_at',null).select('id'))
      if(saved.length)result.updated.push(fiche.id)
    }
    const planned=own.filter(d=>d.state==='scheduled').map(d=>d.scheduled_at||new Date().toISOString()).sort()[0]||null
    result.accounts.push({fiche:fiche.id,account:id,online:dates.length,target,planned_at:planned})
  }
  return result
}

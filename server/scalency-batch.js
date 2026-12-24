import {remoteId,ScalencyError} from './scalency-api.js'
import {accountBrand} from './scalency-quick.js'
import {quickIssues,vintedCondition,withBioCondition,sameBrand} from '../src/lib/scalencyQuick.js'
import {ASSET_BUCKET,ownedAsset} from './resources.js'
import {listingCovers} from './listing-covers.js'
import {makeThumbnail} from './resource-thumbnails.js'
import {isId} from './dotb.js'

const checked=r=>{if(r.error)throw r.error;return r.data}
export async function batchImages(db,userId,photos,resize=makeThumbnail){
  if(photos.some(photo=>!ownedAsset(photo.path,userId)))throw new ScalencyError('Cette photo ne fait pas partie de ton envoi.',403)
  const images=[]
  for(const photo of photos.slice(0,3)){
    const file=checked(await db.storage.from(ASSET_BUCKET).download(photo.path))
    const preview=await resize(Buffer.from(await file.arrayBuffer()),896)
    images.push('data:image/webp;base64,'+preview.toString('base64'))
  }
  return images
}
export function reviewMetadata(options,missing,fields){
  return {status:missing.length?'review':'ready',missing,category:options?.catalog?.title||options?.ancestors?.at(-1)?.title||'',
    condition:options?.conditions?.find(c=>c.id===fields?.status_id)?.title||''}
}
export async function reviewEditedDraft(db,fields,photos,options){
  const missing=quickIssues(fields,options)
  if(!photos.length)missing.push('Photos')
  if(fields.account_id){
    try{if(!sameBrand(fields,await accountBrand(db,fields.account_id)))missing.push('Marque du compte')}
    catch(e){if(!(e instanceof ScalencyError)||e.status!==409)throw e;missing.push(e.message)}
  }
  return reviewMetadata(options,missing,fields)
}
export function checkBatchSubmission(row,account){
  if(!account||row.fields.account_id!==account)throw new ScalencyError('Cette annonce appartient à un autre compte.',409)
  if(row.payload?.batch?.status!=='ready')throw new ScalencyError('Vérifie cette fiche avant de l’ajouter au lot.',409)
}
export async function batchDrafts(db,user,q){
  const page=Math.max(0,parseInt(q.page,10)||0),readyOnly=q.ready==='1'&&!!q.account,pageSize=readyOnly?100:36
  // summary=1 (« Poster tous les comptes ») : seuls l'identifiant, le SKU et la taille servent, les couvertures ne sont pas résolues.
  const summary=readyOnly&&q.summary==='1'
  let read=db.from('listing_drafts').select('id,version,fields,photos,batch:payload->batch,updated_at,message',{count:'exact'}).eq('owner_id',user.id).eq('state','draft')
    // Les articles réels ont leur propre page.
    .is('fields->>real',null)
  if(q.account)read=read.eq('fields->>account_id',remoteId(q.account))
  // Reprogrammation depuis le suivi des lots : une seule fiche, avec les mêmes contrôles « prête ».
  if(q.draft!=null){if(!readyOnly||!isId(q.draft))throw new ScalencyError('Brouillon invalide.');read=read.eq('id',q.draft)}
  if(readyOnly)read=read.eq('payload->batch->>status','ready').is('payload->>scalency_job_id',null).is('published_at',null)
    .is('vinted_id',null).is('publication_task_id',null).is('inflight',null).is('dotb_item_id',null)
  const [result,counts]=await Promise.all([
    // « Tout sélectionner » et « Poster tous les comptes » : les fiches qui attendent depuis le plus longtemps partent en premier.
    read.order('updated_at',{ascending:summary}).order('id').range(page*pageSize,(page+1)*pageSize-1),
    q.withCounts==='1'?db.rpc('scalency_draft_counts',{p_owner:user.id}):null
  ])
  const drafts=checked(result)
  const covers=summary?new Map():await listingCovers(db,user.id,drafts.map(d=>d.photos?.[0]?.path))
  return {...(counts?{draftCounts:counts.error?null:counts.data}:{}),rows:drafts.map(d=>({id:d.id,version:d.version,returned:d.message||null,fields:d.batch?.status==='ready'?withBioCondition(d.fields):d.fields,updated_at:d.updated_at,
    photo: covers.get(d.photos?.[0]?.path)?.preview||covers.get(d.photos?.[0]?.path)?.original||null,count:d.photos?.length||0,batch:d.batch?.status==='ready'?{...d.batch,condition:vintedCondition}:d.batch||null})),page,pageSize,total:result.count}
}

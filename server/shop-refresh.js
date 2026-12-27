import {retireOrderTwins,saveOrderPage,shown} from './scalency-order-store.js'
import {remote,remoteId,snapshot,ScalencyError} from './scalency-api.js'
import {preserveShopCovers} from './shop-covers.js'
import {restrictOrderPage,salesStart} from '../src/lib/shopPeriod.js'
import {hiddenCases} from './listing-guard.js'

export const shopSources={ventes:['orders',{state:'all',sort:'order_date'}],annulations:['orders',{state:'cancelled',sort:'order_date'}],articles:['items',{}],retraits:['items',{status:'deleted'}],publications:['jobs',{scope:'closed'}],references:['item-refs',{}]}
const check=r=>{if(r.error)throw r.error;return r.data}

export async function cacheItemRefs(db,items){
  const refs=new Map()
  for(const item of items){
    const stamp=Date.parse(item.updated_at)
    const updatedAt=Number.isFinite(stamp)?new Date(stamp).toISOString():null
    for(const [type,id] of [['listing',item.vinted_id],['line',item.item_id],['job',item.pending_job_id]]){
      if(!id)continue
      const value={type,id:String(id),account:String(item.account_id||''),sku:item.sku||null,updatedAt}
      const key='dressing-ref:'+JSON.stringify([type,value.account,value.id])
      if(!refs.has(key)||(updatedAt||'')>(refs.get(key).value.updatedAt||''))refs.set(key,{id:key,value})
    }
  }
  const rows=[...refs.values()]
  let written=0
  for(let offset=0;offset<rows.length;offset+=40){
    const batch=rows.slice(offset,offset+40)
    // These ids hold double quotes. The client only wraps a value in quotes: without the backslashes the filter matched
    // nothing, every reference looked new and each one was rewritten, one request per listing at every reading.
    const previous=check(await db.from('scalency_settings').select('id,value').in('id',batch.map(row=>row.id.replace(/[\\"]/g,'\\$&'))))
    const existing=new Map(previous.map(row=>[row.id,row.value]))
    const missing=batch.filter(row=>!existing.has(row.id))
    const inserted=new Set()
    if(missing.length){
      const created=check(await db.from('scalency_settings').upsert(missing,{onConflict:'id',ignoreDuplicates:true}).select('id'))
      for(const row of created)inserted.add(row.id)
      written+=created.length
    }
    // A background refresh can finish after the seller has saved a newer SKU.
    for(const {id,value} of batch){
      const prior=existing.get(id)
      // Same SKU: nothing to store. Scalency moves updated_at on every listing all day long,
      // and rewriting each unchanged reference cost one database request per listing at every read.
      if(inserted.has(id)||(prior?.updatedAt && prior.updatedAt>(value.updatedAt||''))||
         (prior && prior.sku===value.sku))continue
      const update=db.from('scalency_settings').update({value}).eq('id',id)
      written+=check(await (value.updatedAt?update.or('value->>updatedAt.is.null,value->>updatedAt.lte.'+value.updatedAt):update.is('value->>updatedAt',null)).select('id')).length
    }
  }
  return written
}

export async function saveListingSku(db,body,request=remote){
  const id=String(body.id??''),sku=typeof body.sku==='string'?body.sku.trim():''
  if(!/^\d{1,30}$/.test(id)||!sku||sku.length>200)throw new ScalencyError('Vérifie le numéro de l’annonce et le SKU (200 caractères maximum).')
  const account=body.accountId?remoteId(body.accountId):null
  const ref=await request('items/'+id,{method:'PATCH',body:{sku,...(account&&{account_id:account})}})
  if(String(ref?.vinted_id)!==id||ref.sku!==sku||(account&&String(ref.account_id)!==account)){
    throw new ScalencyError('Scalency n’a pas confirmé le SKU pour cette annonce. Actualise le dressing avant de réessayer.',502)
  }
  try{
    await cacheItemRefs(db,[ref])
  }catch{
    // The write was confirmed. The references feed will retry the local cache.
    return {sku,cachePending:true}
  }
  return {sku,cachePending:false}
}

// Scalency accepte 60 demandes par minute. Relire les 23 pages de publications terminées à chaque passage épuisait ce
// quota : la lecture s'arrêtait avant la fin et le dressing gardait la date du dernier passage complet.
// Ces deux listes vont du plus récent au plus ancien : on s'arrête à la première page déjà connue, avec un passage
// complet de temps en temps. `open` retient où reprendre un passage interrompu.
const fullEvery={publications:86400000,references:900000}
const twinsKey='orders-twins-v1',twinsEvery=86400000
const jobTypes=['publish','relist','hide','unhide']
async function savePublications(db,jobs,at,save){
  const wanted=jobs.filter(job=>jobTypes.includes(job.type))
  if(!wanted.length)return null
  const saved=check(await db.from('scalency_records').select('account,remote_id,payload').eq('kind','jobs').in('remote_id',wanted.map(job=>String(job.id))))
  const known=new Map(saved.map(row=>[row.account+' '+row.remote_id,shown(row.payload)]))
  const changed=wanted.filter(job=>{const row=snapshot('jobs',job,at);return known.get(row.account+' '+row.remote_id)!==shown(row.payload)})
  return {wanted,changed:changed.length,write:rows=>save(db,'jobs',rows,at)}
}
const saveJobs=async(...args)=>(await import('./scalency-workspace.js')).saveRecords(...args)
// Annonces masquées par Vinted. L'API de Scalency rend ces annonces « inactive », comme une annonce retirée : seule sa liste
// des cas masqués fait la différence (27/12/2026 : 263 masquées chez Scalency, 0 dans le dressing du site).
// Une seule demande par passage, au plus toutes les 15 minutes ; « Actualiser » la refait tout de suite.
// Un cas « done » a été démasqué : son annonce n'est plus comptée. Une panne ici ne doit jamais arrêter la lecture du dressing.
export const hiddenKey='dressing-hidden-v1',hiddenEvery=900000
async function refreshHidden(db,force,request){
  try{
    const old=check(await db.from('scalency_settings').select('value').eq('id',hiddenKey).maybeSingle())?.value
    if(!force&&Date.now()-Date.parse(old?.at)<hiddenEvery)return {next:null,skipped:true}
    const {cases}=await hiddenCases(request)
    const items=[...new Set(cases.filter(c=>c.status!=='done').map(c=>c.item))].sort()
    const changed=JSON.stringify(items)!==JSON.stringify(Array.isArray(old?.items)?old.items:[])
    check(await db.from('scalency_settings').upsert({id:hiddenKey,value:{at:new Date().toISOString(),items}}))
    return {next:null,summary:{changed:changed?1:0}}
  }catch(error){
    console.warn('hidden_listings_read_failed',error?.message||String(error))
    return {next:null,skipped:true}
  }
}
export async function refreshShopPage(db,source,cursor='',force=false,request=remote,save=saveJobs){
  if(source==='masquees'&&cursor==='')return refreshHidden(db,force,request)
  if(!Object.hasOwn(shopSources,source)||typeof cursor!=='string'||cursor.length>1500)throw new ScalencyError('Page de synchronisation invalide.')
  const key='dressing-read-v1:'+source
  // « Actualiser » relit toutes les références ; l'historique des publications ne change pas une fois terminé.
  const short=Object.hasOwn(fullEvery,source)&&!(force&&source==='references')
  // Au début d'un passage des ventes, la même lecture rapporte aussi la date du dernier tri des copies périmées.
  const sweep=!cursor&&!force&&source==='ventes'
  const marks=sweep?check(await db.from('scalency_settings').select('id,value').in('id',[key,twinsKey])):null
  const marker=marks?marks.find(m=>m.id===key)?.value??null
    :short||!cursor&&!force?check(await db.from('scalency_settings').select('value').eq('id',key).maybeSingle())?.value:null
  if(!cursor&&!force){
    if(Date.now()-Date.parse(marker?.at)<(['ventes','annulations'].includes(source)?60000:180000))return {next:null,skipped:true}
  }
  // Une fois par jour : les copies de ventes que Scalency ne renvoie plus sortent des listes. `marker.at` est la fin du
  // dernier passage complet. Un échec ici ne doit jamais empêcher la lecture des ventes.
  if(sweep&&marker?.at&&!(Date.now()-Date.parse(marks.find(m=>m.id===twinsKey)?.value?.at)<twinsEvery)){
    try{
      const retired=await retireOrderTwins(db,marker.at,salesStart)
      check(await db.from('scalency_settings').upsert({id:twinsKey,value:{at:new Date().toISOString(),retired}}))
      if(retired)console.log('orders-twins',JSON.stringify({retired}))
    }catch(error){console.error('orders-twins',error?.message||String(error))}
  }
  const [kind,filters]=shopSources[source]
  const at=new Date().toISOString()
  let page=await request(kind,{query:{...filters,limit:100,cursor}})
  if(!Array.isArray(page.data)||page.has_more&&(!page.next_cursor||page.next_cursor===cursor))throw new ScalencyError('Scalency a renvoyé une page incomplète.',502)
  if(kind==='orders')page=restrictOrderPage(page)
  const recent=short&&Date.now()-Date.parse(marker?.fullAt)<fullEvery[source]
  let summary
  if(kind==='orders'){
    summary=await saveOrderPage(db,page.data,at,{cancelled:source==='annulations'})
  }else if(kind==='item-refs'){
    summary={changed:await cacheItemRefs(db,page.data)}
  }else if(kind==='jobs'){
    // Même enregistrement que le suivi : la fiche du brouillon passe « en ligne » ou « à vérifier » avec sa demande.
    const jobs=await savePublications(db,page.data,at,save)
    if(jobs&&(jobs.changed||!recent))await jobs.write(jobs.wanted)
    summary={changed:jobs?jobs.changed:0}
  }else{
    if(kind==='items')await preserveShopCovers(db,page.data,request,at)
    const rows=page.data.map(r=>snapshot(kind,r,at))
    if(rows.length)check(await db.from('scalency_records').upsert(rows,{onConflict:'kind,account,remote_id'}))
  }
  let next=page.has_more?page.next_cursor:null
  const mark=value=>db.from('scalency_settings').upsert({id:key,value})
  if(!next)check(await mark(Object.hasOwn(fullEvery,source)?{at,fullAt:at}:{at}))
  else if(short){
    const open=marker?.open||null,same=!summary.changed&&page.data.length>0
    if(same&&open&&open!==cursor)next=open
    else if(same&&recent){next=null;check(await mark({at,fullAt:marker.fullAt}))}
    else if(!open||open===cursor)check(await mark({...marker,open:next}))
  }
  return {next,...(summary&&{summary})}
}

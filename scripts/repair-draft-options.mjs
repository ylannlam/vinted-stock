import {workspaceCategoryOptions,CatalogTemporarilyUnavailable} from '../server/scalency-catalogs.js'
import {womensClothingCatalog} from '../server/womens-clothing-catalog.js'
import {garmentCategory} from '../server/listing-studio-core.js'
import {completeDraftOptions,describeDraftCatalogIssues} from '../server/scalency-quick.js'
import {reviewEditedDraft} from '../server/scalency-batch.js'

const checked=result=>{if(result.error)throw result.error;return result.data}
function editable(query){
  return query.eq('state','draft').eq('payload->batch->>status','review')
    .is('payload->>scalency_job_id',null).is('published_at',null).is('vinted_id',null)
    .is('publication_task_id',null).is('inflight',null).is('dotb_item_id',null)
}

export async function repairDraftOptions(db){
  const optionsById=new Map()
  const summary={examined:0,updated:0,ready:0,incomplete:0,concurrent:0,unavailable:0,missing:{}}
  let cursor
  for(;;){
    let query=editable(db.from('listing_drafts').select('id,owner_id,version,fields,payload,photos'))
      .order('id').limit(100)
    if(cursor)query=query.gt('id',cursor)
    const rows=checked(await query)
    if(!rows.length)break
    const entries=checked(await db.from('scalency_lot_entries').select('draft_id').in('draft_id',rows.map(row=>row.id)))
    const inLot=new Set(entries.map(entry=>entry.draft_id))
    for(const row of rows){
      const {fields,payload}=row,batch=payload.batch
      if(inLot.has(row.id)||!fields.title||!fields.description)continue
      if(!batch.catalog_pending&&!batch.missing?.some(issue=>/catégorie|taille|colis/i.test(issue)))continue
      summary.examined++
      const category=fields.catalog_id||womensClothingCatalog.find(c=>c.title===batch.category)?.id||garmentCategory(fields.title)
      if(!category){summary.incomplete++;continue}
      if(!optionsById.has(category)){
        try{optionsById.set(category,await workspaceCategoryOptions(db,category))}
        catch(e){if(!(e instanceof CatalogTemporarilyUnavailable)&&e.status!==404)throw e;optionsById.set(category,null)}
      }
      const options=optionsById.get(category)
      if(!options){summary.unavailable++;continue}
      const next=completeDraftOptions({...fields,catalog_id:category},options)
      const review=await reviewEditedDraft(db,next,row.photos,options)
      const {catalog_pending,catalog_issue,...metadata}=batch
      const reviewed={...metadata,...review,...describeDraftCatalogIssues(next,options,review.missing)}
      if(review.missing.length){
        summary.incomplete++
        for(const issue of review.missing){
          const key=['Catégorie Vinted','Taille sur l’étiquette','Petit colis indisponible pour cette catégorie','État','Couleur','Photos'].includes(issue)?issue:'autre champ'
          summary.missing[key]=(summary.missing[key]||0)+1
        }
      }
      if(JSON.stringify(next)===JSON.stringify(fields)&&Object.keys({...batch,...reviewed}).every(k=>JSON.stringify(reviewed[k])===JSON.stringify(batch[k])))continue
      const saved=checked(await editable(db.from('listing_drafts').update({fields:next,payload:{...payload,batch:reviewed},
        version:row.version+1,updated_at:new Date().toISOString()})).eq('id',row.id).eq('owner_id',row.owner_id)
        .eq('version',row.version).select('id,fields,batch:payload->batch').maybeSingle())
      if(!saved){summary.concurrent++;continue}
      if(['catalog_id','size_id','package_size_id'].some(k=>saved.fields[k]!==next[k])||saved.batch.status!==reviewed.status)
        throw Error('Échec de la vérification des options enregistrées.')
      summary.updated++
      if(saved.batch.status==='ready')summary.ready++
    }
    cursor=rows.at(-1).id
  }
  return summary
}

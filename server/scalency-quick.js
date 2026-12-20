import {ScalencyError,remoteId} from './scalency-api.js'
import {CatalogTemporarilyUnavailable,listingCatalogs,workspaceCategoryOptions} from './scalency-catalogs.js'
import {draftSource} from './scalency-relations.js'
import {garmentCategory,generateListingText,listingFields} from './listing-studio-core.js'
import {readListingSettings} from './listing-settings.js'
import {applyListingPresets} from '../src/lib/listingSettings.js'
import {accountBrandIssue,listingColors,quickIssues,vintedCondition,bioCondition,conditionForCatalog,noBrand,sameBrand} from '../src/lib/scalencyQuick.js'
import {syncDraftMeasures} from '../src/lib/vintedSeo.js'
import {listingFacts,listingSizeLabel} from '../src/lib/library.js'
import {coverColor} from './listing-gemini-free.js'
import {writeAiTitle} from './listing-ai-title.js'

const checked=r=>{if(r.error)throw r.error;return r.data}
const profileKey=id=>'listing-brand:'+remoteId(id)
const sizeKey=id=>'listing-size:'+remoteId(id)
export async function quickProfiles(db,user){
  const [accounts,sizes]=await Promise.all([
    db.from('scalency_records').select('remote_id,login:payload->>login').eq('kind','accounts').eq('payload->>linked','true').order('payload->>login'),
    db.from('scalency_settings').select('id,value').like('id','listing-size:%')])
  const sizeByAccount=new Map(checked(sizes).map(p=>[p.id,p.value.size]))
  return {owner:user.id,accounts:checked(accounts).map(a=>({id:a.remote_id,login:a.login,brand:noBrand,default_size:sizeByAccount.get(sizeKey(a.remote_id))||''}))}
}
async function activeAccount(db,id){
  const account=checked(await db.from('scalency_records').select('payload').eq('kind','accounts').eq('remote_id',remoteId(id)).maybeSingle())
  if(!account?.payload?.linked)throw new ScalencyError('Choisis un compte relié à Scalency.',409)
}
export async function saveQuickBrand(db,id,name){
  await activeAccount(db,id)
  if(typeof name!=='string'||name.trim().length>100||/[\x00-\x1f]/.test(name))throw new ScalencyError('Saisis le nom exact de ta marque.')
  // Left empty: the account goes back to « Sans marque ».
  // Every account now publishes as « Sans marque »: a typed brand is not kept.
  checked(await db.from('scalency_settings').delete().eq('id',profileKey(id)))
  return {brand:noBrand}
}
export async function saveQuickSize(db,id,input){
  if(typeof input!=='string'||input.trim().length>80||/[\x00-\x1f\x7f]/.test(input))throw new ScalencyError('Saisis une taille de 80 caractères maximum.')
  await activeAccount(db,id)
  const label=input.trim()
  const size=/^(?:[2-9]x[sl]|x{0,4}[sl]|m)$/i.test(label)?label.toUpperCase():label
  const settings=db.from('scalency_settings')
  if(size)checked(await settings.upsert({id:sizeKey(id),value:{size}}))
  else checked(await settings.delete().eq('id',sizeKey(id)))
  return {default_size:size}
}
async function accountSize(db,id){
  return checked(await db.from('scalency_settings').select('value').eq('id',sizeKey(id)).maybeSingle())?.value?.size||''
}
export async function accountBrand(db,id,required=true){
  if(required)await activeAccount(db,id)
  // Every account publishes as « Sans marque » (Vinted bans), whatever brand was saved before.
  return noBrand
}
export async function verifyQuickFields(db,fields,options){
  const brand=await accountBrand(db,fields.account_id)
  if(!sameBrand(fields,brand))throw new ScalencyError(accountBrandIssue(fields,brand),409)
  const missing=quickIssues(fields,options)
  if(missing.length)throw new ScalencyError('À compléter : '+missing.join(', ')+'.',409)
}
async function generateQuickFields(db,row,settings,assignedProduct,writer){
  const {fields}=row
  const [catalogs,source,defaultSize]=await Promise.all([
    listingCatalogs(db),
    assignedProduct?{product:assignedProduct}:draftSource(db,row.stock_item_id,row.catalog_product_id,fields.sku),
    fields.size_text?'':accountSize(db,fields.account_id)
  ])
  const product=source.product
  // « 48 (2XL) » from an older preparation is written as XXL, the size Vinted knows.
  let sizeText=listingSizeLabel(fields.size_text||source.stock?.size||defaultSize||'')
  if(!sizeText&&product?.id){
    const units=checked(await db.from('scalency_physical_catalog').select('size').eq('product_id',product.id).eq('status','en_stock'))
    const labels=new Set(units.map(u=>String(u.size||'').trim().toUpperCase()).filter(Boolean))
    if(labels.size===1)sizeText=listingSizeLabel([...labels][0])
  }
  const facts=listingFacts(product,sizeText)
  const writingFields={...fields,size_text:sizeText,seo_condition:bioCondition}
  const write=(color_ids,title)=>generateListingText({...row,fields:{...writingFields,...(color_ids?{color_ids}:{})}},[],catalogs,listingColors,{settings,quick:true,shein:facts,title})
  let result=writer?await writer({row,fields:writingFields,facts}):write(),titleBy=null
  if(!writer&&row.photos?.length&&row.owner_id){
    const loadCover=async()=>{const {batchImages}=await import('./scalency-batch.js');return (await batchImages(db,row.owner_id,row.photos.slice(0,1)))[0]}
    // A title typed by hand is never sent: « writing.title » exists only when the site wrote it.
    const ai=result.writing?.title&&process.env.gemini_vinted?await writeAiTitle(db,{facts,fields:writingFields,draft:result.title,loadCover}):null
    // No colour named anywhere: the same answer gives it, otherwise one short question on the cover photo.
    let colors=result.color_ids?.length?undefined:ai?.color?[ai.color.id]:undefined
    if(!result.color_ids?.length&&!colors){const color=await coverColor({loadCover});if(color)colors=[color.id]}
    // Written again with them, so that the title, the bio and the hashtags agree.
    if(ai?.title||colors)result=write(colors,ai?.title)
    if(ai)titleBy=ai.title?{title_by:'ai',title_model:ai.model}:{title_by:'site',title_reason:ai.failed}
  }
  return {fields:{...fields,title:result.title,description:result.description,seo_condition:bioCondition,
    catalog_id:result.catalog_id,status_id:null,size_id:null,package_size_id:null,size_text:sizeText,color_ids:result.color_ids,item_attributes:[]},
    productId:product?.id||null,model:result.ai_model||null,
    writing:titleBy?{...result.writing,...titleBy}:result.writing}
}

export function describeDraftCatalogIssues(fields,options,issues){
  let field,message
  if(!options&&fields.catalog_id&&issues.includes('Catégorie Vinted')){
    field='Catégorie Vinted'
    message='Texte enregistré. Options de la catégorie Vinted en attente.'
  }else if(options?.source==='confirmed-listings'&&fields.size_text&&issues.includes('Taille sur l’étiquette')){
    field='Taille sur l’étiquette'
    message='La taille '+fields.size_text+' attend la confirmation du référentiel Vinted.'
  }
  if(!field)return {missing:issues}
  return {catalog_pending:true,catalog_issue:message,missing:issues.map(issue=>issue===field?message:issue)}
}

const catalogFields=['Catégorie Vinted','Taille sur l’étiquette','État','Petit colis indisponible pour cette catégorie']
export function needsCatalogRetry(batch){
  return !!batch?.catalog_pending||!!batch?.missing?.length&&batch.missing.every(issue=>catalogFields.includes(issue))
}

// Fill missing IDs from the category selected for this draft, retaining any choices made in the editor.
export function completeDraftOptions(fields,options){
  const inferred=applyListingPresets(fields,options,{condition:vintedCondition,package:'Petit'})
  const next={...fields}
  for(const key of ['size_id','package_size_id','status_id'])if(!next[key]&&inferred[key])next[key]=inferred[key]
  return next
}

export async function prepareQuickDraft(db,user,req,row,photosFor,review,assignedProduct=null,writer=null){
  const {fields}=row
  if(!/^\d{1,5}(?:[.]\d{1,2})?$/.test(fields.price)||Number(fields.price)<=0||!row.photos.length)throw new ScalencyError('Ajoute les photos et un prix positif.')
  const [brand,presets]=await Promise.all([accountBrand(db,fields.account_id,!assignedProduct),readListingSettings(db,fields.account_id)])
  const settings={...presets.effective,condition:vintedCondition,package:'Petit',no_brand:false,description_footer:''}
  const batch=row.payload?.batch
  const savedCategory=fields.catalog_id||garmentCategory(fields.title)
  const reuseCatalogDraft=!writer&&review&&needsCatalogRetry(batch)&&savedCategory&&fields.title&&fields.description
  const generated=reuseCatalogDraft
    ?{fields:savedCategory===fields.catalog_id?fields:{...fields,catalog_id:savedCategory,size_id:null,item_attributes:[]},
      productId:row.catalog_product_id,model:batch.ai_model,writing:batch.writing}
    :await generateQuickFields(db,row,settings,assignedProduct,writer)
  if(reuseCatalogDraft&&(assignedProduct||row.catalog_product_id)){
    const product=assignedProduct||(await draftSource(db,row.stock_item_id,row.catalog_product_id,fields.sku)).product
    const facts=listingFacts(product,fields.size_text)
    generated.fields={...generated.fields,...syncDraftMeasures(generated.fields,facts)}
  }
  let category=generated.fields.catalog_id,options=null
  if(category){
    try{options=await workspaceCategoryOptions(db,category)}
    catch(error){
      if(error.status===404)category=null
      else if(!(error instanceof CatalogTemporarilyUnavailable))throw error
    }
  }
  const next=applyListingPresets({...generated.fields,catalog_id:category,brand_id:null,brand_title:brand,status_id:conditionForCatalog(options)},options,settings)
  const safe=listingFields(next,{scalency:true})
  const catalogReview=describeDraftCatalogIssues(safe,options,quickIssues(safe,options))
  const {missing}=catalogReview
  if(!brand)missing.push('Marque du compte')
  const metadata=review?{payload:{...row.payload,scalency_source:'stock-vinted',batch:{...review(options,missing,safe),...catalogReview,ai_model:generated.model,writing:generated.writing}}}:{}
  const saved=checked(await db.from('listing_drafts').update({...metadata,fields:safe,catalog_product_id:generated.productId,version:row.version+1,updated_at:new Date().toISOString()}).eq('id',row.id).eq('owner_id',user.id).eq('version',row.version).eq('state','draft').select('id,fields,version').maybeSingle())
  if(!saved)throw new ScalencyError('Le brouillon a été modifié. Rouvre-le.',409)
  return {...saved,missing}
}

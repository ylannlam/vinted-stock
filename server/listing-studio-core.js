import {AppError,isId} from './dotb.js'
import {ownedAsset,ASSET_BUCKET} from './resources.js'
import {validateListingPhoto,catalogChoices,listingSizes,missingListingFields} from '../src/lib/listingStudio.js'
import {DEFAULT_LISTING_SETTINGS,tidyListingTitle,composeListingDescription} from '../src/lib/listingSettings.js'
import {composeVintedSeo,listingHashtags,sizedTitle} from '../src/lib/vintedSeo.js'
import {withMeasures} from '../src/lib/library.js'

import {apparelCatalogId,localCopy} from './listing-local-copy.js'

export const check=result=>{if(result.error)throw result.error;return result.data}
export function listingFields(input={},{scalency=false}={}){
 const text=(key,max)=>{const value=input[key]??'';if(typeof value!=='string'||value.length>max)throw new AppError('Un champ de l’annonce est trop long ou invalide.');return value.trim()}
 const integer=key=>{const value=input[key];if(value==null||value==='')return null;if(!Number.isSafeInteger(value)||value<1)throw new AppError('Une option de l’annonce est invalide.');return value}
 const account_id=text('account_id',36)
 if(account_id&&!isId(account_id)&&!(scalency&&/^vt-[0-9]+$/.test(account_id)))throw new AppError('Choisis un compte valide.')
 const color_ids=input.color_ids??[],item_attributes=input.item_attributes??[]
 if(!Array.isArray(color_ids)||color_ids.length>2||color_ids.some(n=>!Number.isSafeInteger(n)||n<1)||new Set(color_ids).size!==color_ids.length)throw new AppError('Choisis au maximum deux couleurs différentes.')
 if(!Array.isArray(item_attributes)||item_attributes.length>30||item_attributes.some(a=>!a||typeof a.code!=='string'||a.code.length>100||!Array.isArray(a.ids)||a.ids.length>30||a.ids.some(n=>!Number.isSafeInteger(n)||n<1)||new Set(a.ids).size!==a.ids.length)||new Set(item_attributes.map(a=>a.code)).size!==item_attributes.length)throw new AppError('Une caractéristique de l’annonce est invalide.')
 const fields={...(Object.hasOwn(input,'seo_condition')?{seo_condition:text('seo_condition',100)}:{}),account_id:account_id.toLowerCase(),sku:text('sku',200),size_text:text('size_text',80),price:text('price',12).replace(',','.'),notes:text('notes',1500),title:text('title',100),description:text('description',2000),brand_title:text('brand_title',120),...Object.fromEntries(['catalog_id','size_id','status_id','brand_id','package_size_id'].map(k=>[k,integer(k)])),color_ids,item_attributes:item_attributes.map(a=>({code:a.code,ids:a.ids}))}
 // Vinted bans: every listing goes out as « Sans marque » (Vinted brand n° 1), whatever was typed.
 fields.brand_id=scalency?null:1;fields.brand_title='Sans marque'
 return fields
}
export async function verifiedPhotos(db,userId,photos){
 if(!Array.isArray(photos)||photos.length>20||new Set(photos.map(p=>p?.path)).size!==photos.length)throw new AppError('Ajoute jusqu’à 20 photos différentes.')
 return Promise.all(photos.map(async p=>{
  if(!ownedAsset(p?.path,userId))throw new AppError('Cette photo n’appartient pas à ton envoi.')
  const info=check(await db.storage.from(ASSET_BUCKET).info(p.path))
  try{validateListingPhoto({type:info?.contentType,size:info?.size})}catch(e){throw new AppError(e.message)}
  return {path:p.path,type:info.contentType,size:info.size}
 }))
}
export async function dotbListingRequest(path,{method='GET',body,fetcher=fetch,token=process.env.DOTB_API_TOKEN}={}){
 if(!token)throw new AppError('La connexion Dotb reste à configurer.',503)
 let response
 try{response=await fetcher(`https://dotb.io/api/public/v1/${path}`,{method,headers:{Authorization:`Bearer ${token}`,Accept:'application/json',...(body instanceof FormData?{}:body?{'Content-Type':'application/json'}:{})},...(body?{body:body instanceof FormData?body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(20000)})}
 catch{const e=new AppError('La réponse de Dotb n’a pas été reçue. Le brouillon est conservé.',504);e.uncertain=method!=='GET';throw e}
 const data=await response.json().catch(()=>null)
 if(!response.ok||!data){
  const messages={401:'La connexion Dotb doit être renouvelée.',402:'Ton abonnement Dotb ne permet pas encore cette opération.',403:'La clé Dotb doit autoriser la création et la publication des annonces (items_write).',404:'Cette annonce n’est plus disponible dans Dotb.',409:'Dotb ne peut pas publier pour le moment. Vérifie que le Bridge du compte est actif et qu’aucun envoi n’est déjà prévu.',422:'Dotb demande de vérifier les informations de cette annonce avant de la publier.',429:'Dotb demande de patienter avant de réessayer.',503:'Dotb est indisponible. Réessaie dans un instant.'}
  const e=new AppError(messages[response.status]||'Dotb n’a pas confirmé cette opération.',response.status===429?429:502)
  e.upstreamStatus=response.status;e.uncertain=method!=='GET'&&(response.status>=500||response.ok&&!data);throw e
 }
 return data
}
const metadataCache=new Map()
export async function listingMetadata(path,read=dotbListingRequest){
 const cached=metadataCache.get(path)
 if(read===dotbListingRequest&&cached?.until>Date.now())return cached.value
 const value=await read(path)
 if(read===dotbListingRequest){if(metadataCache.size>=250)metadataCache.delete(metadataCache.keys().next().value);metadataCache.set(path,{value,until:Date.now()+3600000})}
 return value
}
export function listingAccounts(body){
 if(!Array.isArray(body?.data)||body.has_more||body.data.some(a=>!isId(a.id)||typeof a.login!=='string'))throw new AppError('La liste des comptes est indisponible.',502)
 return body.data.map(a=>({id:a.id.toLowerCase(),login:a.login,country:a.country?.toUpperCase()||null,connected:a.bridge?.connected===true}))
}
export function listingPayload(fields,photos,options,colors,account){
 const missing=missingListingFields(fields,photos,options)
 if(missing.length)throw new AppError(`Complète ${missing.join(', ')}.`)
 if(account?.id!==fields.account_id||account.country!=='FR')throw new AppError('Sélectionne un compte Vinted France. Les autres pays seront ajoutés ensuite.')
 const has=(rows,id)=>(rows||[]).some(r=>r.id===id)
 for(const [id,rows,label] of [[fields.size_id,listingSizes(options),'taille'],[fields.status_id,options.conditions,'état'],[fields.package_size_id,options.package_sizes,'format du colis']])if(id&&!has(rows,id))throw new AppError(`Choisis un ${label} disponible dans cette catégorie.`)
 if(fields.color_ids.some(id=>!has(colors,id)))throw new AppError('Choisis une couleur disponible.')
 for(const entry of fields.item_attributes){
  const attr=options.attributes?.find(a=>a.code===entry.code)
  if(!attr||entry.ids.some(id=>!has(attr.options,id))||entry.ids.length>(attr.selection_limit||1))throw new AppError('Une caractéristique ne correspond plus à cette catégorie.')
 }
 return {vinted_account_id:fields.account_id,title:fields.title,description:fields.description,price:Number(fields.price).toFixed(2),currency:'EUR',catalog_id:fields.catalog_id,brand_id:1,color_ids:fields.color_ids,item_attributes:fields.item_attributes,sku:fields.sku,...Object.fromEntries(['size_id','status_id','package_size_id'].filter(k=>fields[k]).map(k=>[k,fields[k]]))}
}
export function validateRemoteItem(item,row){
 if(!item||!isId(item.id)||row.dotb_item_id&&item.id!==row.dotb_item_id||item.vinted_account_id?.toLowerCase()!==row.fields.account_id||!Array.isArray(item.photos)||item.photos.length>20)throw new AppError('Dotb a renvoyé une annonce différente. L’envoi est suspendu.',502)
 return item
}
export function scheduleResult(schedule,row){
 // « publish » : true = en ligne directement ; false = brouillon créé sur Vinted, à publier soi-même.
 const live=row.dotb_publish!==false
 if(schedule.item_id!==row.dotb_item_id||schedule.vinted_account_id?.toLowerCase()!==row.fields.account_id||schedule.publish!==live)return null
 if(!live&&schedule.status==='done'&&/^\d{1,18}$/.test(String(schedule.vinted_id)))return {state:'vinted_draft',vinted_id:String(schedule.vinted_id),message:'Brouillon créé sur Vinted. Ouvre le compte, vérifie l’annonce dans tes brouillons Vinted et publie-la, puis colle son lien ici.'}
 if(schedule.status==='done'&&/^\d{1,18}$/.test(String(schedule.vinted_id)))return {state:'published',vinted_id:String(schedule.vinted_id),published_at:schedule.finished_at||new Date().toISOString(),message:'Annonce publiée sur Vinted.'}
 if(['failed','cancelled','draft_orphaned'].includes(schedule.status)){
  const reason={ai_photos:'Vinted a refusé les photos. Utilise des photos réelles de l’article.',missing_attributes:'Des caractéristiques manquent dans la fiche.',extension_offline:'Le Bridge du compte était déconnecté.',account_restricted:'Le compte Vinted est restreint.',validation:'Vinted a refusé certaines informations.',rejected:'Vinted a refusé la publication.'}[schedule.error?.code]
  return {state:'attention',message:reason||'La publication n’a pas abouti. Vérifie cette annonce dans Dotb avant de relancer.',vinted_id:schedule.vinted_id?String(schedule.vinted_id):null}
 }
 if(['waiting','running','retrying'].includes(schedule.status))return {state:'scheduled',message:schedule.status==='running'?(live?'Dotb publie l’annonce sur Vinted…':'Dotb crée le brouillon sur Vinted…'):schedule.status==='retrying'?'Dotb va réessayer la publication.':'Annonce transmise. Garde le profil et le Bridge Dotb ouverts.'}
 return null
}
export function listingAiToken(_req,env=process.env){return env.GEMINI_API_KEY||env.gemini_vinted||env.Gemini}

export function catalogRoots(catalogs,ids){
 const map=new Map((catalogs||[]).map(c=>[c.id,c])),roots=new Set()
 for(const id of ids||[]){let node=map.get(Number(id)),guard=0;while(node?.parent_id&&map.has(node.parent_id)&&guard++<12)node=map.get(node.parent_id);if(node)roots.add(node.id)}
 return roots
}
function rootChoices(catalogs,roots){
 const choices=catalogChoices(catalogs)
 if(!roots?.size)return choices
 const map=new Map(catalogs.map(c=>[c.id,c])),rootOf=id=>{let node=map.get(id),guard=0;while(node?.parent_id&&map.has(node.parent_id)&&guard++<12)node=map.get(node.parent_id);return node?.id}
 const kept=choices.filter(c=>roots.has(rootOf(c.id)))
 return kept.length?kept:choices
}

// Les robes sont toujours classées « Robes de bal » (robe volumineuse) ou « Robes de soirée » (toutes les autres).
const plain=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
export function garmentCategory(title,{isDress=false,ball=false,catalogId=null}={}){
 const text=plain(title).trim().replace(/^(?:(?:un|une|le|la|les|des|joli[e]?|elegant[e]?|magnifique|longue|petite)\s+)+/,'')
 // « jeune fille » décrit un style de robe de femme, sauf quand un âge suit.
 if(/\b(?:bebes?|enfants?|(?<!\bjeunes? )filles?|garcons?|hommes?|\d+ ?ans)\b/.test(text)||/^(?:lot|ensemble|maillot)\b/.test(text))return catalogId
 if(/^(?:bodys?|bodies|bodysuits?)\b/.test(text))return 1835
 const dressTitle=/^robes?\b/.test(text)
 if(!dressTitle&&(!isDress||/^(?:jupes?|pantalons?|hauts?|tops?|vestes?|combinaisons?|chemises?|bustiers?|corsets?)\b/.test(text)))return catalogId
 const volume=/\b(?:robe(?:s)? de (?:bal|princesse)|crinoline|jupe (?:tres ample|bouffante|volumineuse)|volume princesse)\b/.test(text)
 return ball||volume?1777:1778
}
export function dressCatalogId(catalogs,{ball,hint=null,roots=null}={}){
 const rows=catalogs||[],map=new Map(rows.map(c=>[c.id,c]))
 const rootOf=id=>{let node=map.get(id),guard=0;while(node?.parent_id&&map.has(node.parent_id)&&guard++<12)node=map.get(node.parent_id);return node?.id}
 const leaves=catalogChoices(rows),hintRoot=hint?rootOf(hint):null
 const pick=test=>{
  const found=leaves.filter(c=>test(plain(c.title)))
  if(!found.length)return null
  return (found.find(c=>hintRoot&&rootOf(c.id)===hintRoot)||found.find(c=>roots?.size&&roots.has(rootOf(c.id)))||found[0]).id
 }
 const evening=pick(t=>/\bsoiree\b/.test(t)&&/\brobes?\b/.test(t)),gown=pick(t=>/\bbal\b/.test(t)&&/\brobes?\b/.test(t))
 return ball?(gown??evening):evening
}
const stemWords=value=>plain(value).replace(/[^a-z0-9]+/g,' ').split(' ').filter(w=>w.length>2&&!['femmes','femme','pour','avec','des','les','vetements','women','shein','article','articles','autre','autres','vetement','taille','produit','produits'].includes(w)).map(w=>w.replace(/s$/,''))
function rankedChoices(choices,title){
 const words=new Set(stemWords(title))
 return choices.map(c=>{
   const leaf=stemWords(c.title),branch=stemWords(c.label)
   const score=leaf.reduce((n,w)=>n+(words.has(w)?4:0),0)+branch.reduce((n,w)=>n+(words.has(w)?1:0),0)
   return {c,score,leafMatch:leaf.some(w=>words.has(w))}
 }).filter(r=>r.score>0).sort((a,b)=>b.score-a.score||a.c.label.length-b.c.label.length)
}

// Titles and descriptions are assembled only from this draft and its supplier facts.
export function generateListingText(row,_photos,catalogs=[],colors=[],{settings=DEFAULT_LISTING_SETTINGS,roots=null,shein=null,quick=false,title:written=''}={}){
 const fields=row.fields||{}
 const leaves=rootChoices(catalogs,roots)
 const staleGeneric=/^article(?: taille .+)?$/i.test(String(fields.title||'').trim())&&row.payload?.batch?.writing?.local
 const selected=staleGeneric?null:leaves.find(c=>c.id===fields.catalog_id)
 // A title this site wrote by itself is written again; a title typed by hand is kept.
 const last=row.payload?.batch?.writing,own=last?.local&&last.title&&last.title===fields.title
 const copy=localCopy(own?{...fields,title:''}:fields,shein,colors,selected?.title)
 if(written)copy.title=written
 let catalog=selected?.id||null
 if(!catalog){
   if(copy.category==='robe'&&!copy.audienceExcluded)catalog=dressCatalogId(catalogs,{ball:copy.ball,roots})??(quick?(copy.ball?1777:1778):null)
   else if(copy.category==='body'&&!copy.audienceExcluded)catalog=leaves.find(c=>c.id===1835)?.id??(quick?1835:null)
   else if(!copy.audienceExcluded&&apparelCatalogId(shein?.title||fields.title||copy.title)){
     const id=apparelCatalogId(shein?.title||fields.title||copy.title)
     catalog=leaves.find(c=>c.id===id)?.id??(quick?id:null)
   }
   else if(!copy.audienceExcluded){
     const [first,second]=rankedChoices(leaves,shein?.title||fields.title||copy.title)
     if(first?.leafMatch&&first.score>(second?.score||0))catalog=first.c.id
   }
 }
 const hashtags=listingHashtags(copy.title,copy.sentences.join(' '),copy.color_ids.map(id=>colors.find(c=>c.id===id)?.title))
 const seoParts={title:copy.title,sentences:copy.sentences,hashtags}
 const size=String(fields.size_text||'').trim()
 const measures=shein&&shein.size===size?shein.measures:undefined
 const condition=fields.seo_condition||settings.condition
 let {title,description}=composeVintedSeo(seoParts,{size:size||'à préciser',condition,measures})
 if(!size){
   title=copy.title
   description=description.replace(/#tailleÀPRÉCISER$/u,'#articleenvente')
 }
 if(!quick){
   title=settings.size_in_title===false||!size?tidyListingTitle(copy.title):sizedTitle(copy.title,size)
   const line='Taille : '+(size||'à préciser')+' | État : '+(condition||DEFAULT_LISTING_SETTINGS.condition)+(shein&&!measures?.length?'':' | Mesures : sur demande')
   const tags=hashtags.map(t=>'#'+t).concat(size?'#taille'+size.replace(/[^\p{L}\p{N}]/gu,'').toUpperCase():'#articleenvente')
   const base=withMeasures([...copy.sentences,line,tags.join(' ')].join('\n\n'),shein?{...shein,measures}:null)
   if(base.length+(settings.description_footer?.length||0)+(settings.description_footer?2:0)>2000)throw new AppError('La bio dépasse la longueur acceptée avec les mesures et le pied de page.',422)
   description=composeListingDescription(base,settings.description_footer)
 }
 return {title,description,catalog_id:catalog,color_ids:copy.color_ids,review_notes:catalog?'':'Catégorie à confirmer dans le brouillon.',seoParts,label_size:'',usage:null,ai_model:null,writing:{local:true,...(copy.own_title?{title}:{}),input:0,output:0}}
}

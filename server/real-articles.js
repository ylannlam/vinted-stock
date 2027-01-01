import {claudeMonth} from './claude-cost.js'
import {remote,remoteId,ScalencyError,draftPayload} from './scalency-api.js'
import {isId} from './dotb.js'
import {findRequest} from './scalency-unconfirmed.js'
import {readAccountHealth,readStoredHealth,requireWorkspaceAccount} from './scalency-account-health.js'
import {defaultTarget} from './account-start.js'
import {otherPosts,readPosts} from './account-steps.js'
import {cadenceReport} from './scalency-cadence.js'
import {parisDay,validDay} from '../src/lib/publications.js'
import {listingFields,verifiedPhotos,generateListingText} from './listing-studio-core.js'
import {listingCatalogs,workspaceCategoryOptions,CatalogTemporarilyUnavailable} from './scalency-catalogs.js'
import {listingCovers} from './listing-covers.js'
import {applyListingPresets,calmListingTitle,tidyListingTitle} from '../src/lib/listingSettings.js'
import {listingSizeLabel} from '../src/lib/library.js'
import {listingColors} from '../src/lib/scalencyQuick.js'
import {MAX_LISTING_PHOTOS,matchingSize} from '../src/lib/listingStudio.js'
import {colorsInText} from './listing-local-copy.js'
import {claimPhotos,keepPhotos,photoUsed,photosClaimed,releasePhotos,distinctPhotos} from './real-photos.js'
import {managePublication} from './scalency-publication-actions.js'
import {canMoveJob} from './scalency-reschedule.js'
import {soldInOrders} from './sold-drops.js'
import {clearHour,takenTimes} from './scalency-slots.js'
import {readAll,readParts} from './paged-read.js'
import {realConditions,realParcel,smallParcel,realIssues,realSku,realText,sentStates,startProgress,lostAccount,isOneSize,oneSize,dropSku,dropParcel,dropSource,soonAt} from '../src/lib/realArticles.js'

const checked=r=>{if(r.error)throw r.error;return r.data}
const fail=(message,status=400)=>{throw new ScalencyError(message,status)}
// La fiche a bougé pendant l'envoi (autre écran, autre clic) : ce n'est pas un refus de l'annonce.
const moved=()=>{throw Object.assign(new ScalencyError('Cet article a changé ou est déjà parti. Actualise la page.',409),{moved:true})}
const columns='id,version,state,fields,photos,published_at,scheduled_at,updated_at,message,vinted_id,payload'
const now=()=>new Date().toISOString()
const text=(v,max,label)=>{const s=String(v??'').trim();if(s.length>max)fail(label+' : '+max+' caractères au maximum.');return s}

// Ce que l'utilisateur sait de sa pièce. La marque et l'état sont les vrais, jamais ceux du catalogue.
export function realFacts(b){
  const what=text(b.what,80,'Description courte').replace(/\s+/g,' ')
  if(what.length<3)fail('Dis en quelques mots ce que c’est (ex. « robe longue fleurie »).')
  if(!realConditions.includes(b.condition))fail('Choisis l’état réel de l’article.')
  return {what,brand:text(b.brand,50,'Marque').replace(/\s+/g,' '),condition:b.condition,parcel:realParcel,
    notes:text(b.notes,600,'Détails'),location:text(b.location,120,'Emplacement')}
}
// « Taille unique » ne s'écrit pas dans le titre : elle n'apprend rien à l'acheteur.
const written=fields=>realText(fields.real,{size:isOneSize(fields.size_text)?'':fields.size_text,color:listingColors.filter(c=>fields.color_ids?.includes(c.id)).map(c=>c.title).join(', ')})
async function optionsOf(db,category){
  if(!category)return null
  try{return await workspaceCategoryOptions(db,category)}
  catch(error){if(error.status===404||error instanceof CatalogTemporarilyUnavailable)return null;throw error}
}
// Taille et état de Vinted viennent de la catégorie choisie ; le colis est toujours le petit.
function complete(fields,options){
  if(!options)return fields
  const status=(options.conditions||[]).find(c=>(c.title||c.name)===fields.real.condition)?.id??null
  // Article Temu : le colis choisi s'il existe dans la catégorie, sinon le plus petit qu'elle accepte.
  const parcel=fields.drop?((options.package_sizes||[]).some(p=>p.id===fields.package_size_id)?fields.package_size_id:dropParcel(options)):smallParcel(options)
  // Titres écrits avant que « Taille unique » en soit retirée.
  fields={...fields,title:String(fields.title||'').replace(/ taille taille unique(?![\p{L}])/iu,'')}
  // Article des concurrents : un titre plein de majuscules serait refusé par Scalency, même préparé avant cette règle.
  if(fields.drop)fields.title=calmListingTitle(fields.title)
  const next={...applyListingPresets(fields,options,{condition:fields.real.condition,package:realParcel}),status_id:status,package_size_id:parcel}
  const unique=next.size_id?null:oneSize(next,options)
  if(!unique)return next
  // Une hauteur tapée dans « Taille » (« 16 cm ») n'est pas une taille Vinted : elle passe dans les détails de l'annonce.
  const said=isOneSize(next.size_text)?'':next.size_text,notes=[next.real.notes,said&&'Dimensions : '+said].filter(Boolean).join('\n').slice(0,600)
  return {...next,size_id:unique,size_text:'',real:{...next.real,notes}}
}
// Texte jamais retouché : il suit la marque, l'état, la taille et la couleur. Retouché, il reste celui de l'utilisateur.
function follow(old,fields){
  const before=written(old),after=written(fields),next={...fields}
  for(const key of ['title','description'])if(next[key]===before[key])next[key]=after[key]
  return next
}
// Figurines ajoutées avant cette règle : elles attendaient « Taille Vinted ». La copie gardée des catégories suffit.
async function settleSizes(db,user,drafts){
  const waiting=drafts.filter(d=>d.state==='draft'&&d.fields.catalog_id&&d.payload?.missing?.includes('Taille Vinted'))
  if(!waiting.length)return drafts
  const saved=checked(await db.from('scalency_settings').select('id,value').in('id',[...new Set(waiting.map(d=>'category-options-fr:'+d.fields.catalog_id))]))
  const known=new Map(saved.map(r=>[r.id,r.value?.options])),done=new Map()
  await Promise.all(waiting.map(async d=>{
    const options=known.get('category-options-fr:'+d.fields.catalog_id)
    if(Number(options?.catalog?.id)!==d.fields.catalog_id||!oneSize(d.fields,options))return
    const fields=follow(d.fields,complete(d.fields,options))
    const row=checked(await db.from('listing_drafts').update({fields,payload:{...d.payload,...noted(fields,options,d.photos?.length||0)},version:d.version+1}).eq('id',d.id).eq('owner_id',user.id)
      .eq('state','draft').eq('version',d.version).select(columns).maybeSingle())
    if(row)done.set(d.id,row)
  }))
  return drafts.map(d=>done.get(d.id)||d)
}
function guessCategory(what,catalogs){
  try{return generateListingText({fields:{title:what}},[],catalogs,listingColors,{quick:true}).catalog_id}catch{return null}
}
const view=(row,photo,urls)=>({id:row.id,version:row.version,state:row.state,fields:row.fields,photo,count:row.photos?.length||0,message:row.message||null,
  published_at:row.published_at,scheduled_at:row.scheduled_at,updated_at:row.updated_at,vinted_id:row.vinted_id||null,
  // Ancien message, écrit avant le petit colis automatique : c'est la catégorie qui est à revoir.
  missing:row.payload?.missing?.map(m=>m==='Taille du colis'?'Catégorie Vinted à revoir':m)||null,category:row.payload?.category||null,ready:row.state==='draft'&&row.payload?.missing?.length===0,...(urls?{urls}:{})})
const unconfirmed=(row,at=Date.now())=>!row.payload?.scalency_job_id&&(row.state==='attention'||row.state==='preparing'&&at-Date.parse(row.updated_at)>600000)
// Ce que la liste affiche sans relire Scalency ; l'envoi refait toujours le contrôle complet.
const noted=(fields,options,count)=>({missing:realIssues(fields,options,count),category:options?.catalog?.title||options?.catalog?.name||null})
async function ownReal(db,user,id){
  if(!isId(id))fail('Article invalide.')
  const row=checked(await db.from('listing_drafts').select(columns).eq('id',id).eq('owner_id',user.id).maybeSingle())
  if(!row?.fields?.real)fail('Article réel introuvable.',404)
  return row
}

// Toutes les fiches, sans limite : les annonces des Concurrents (environ 80 par jour) cachaient sinon les articles réels au
// bout de quelques jours. Elles sont lues à part, et seulement celles d'un compte neuf : elles comptent dans son objectif.
const realRows=(db,user)=>readAll(()=>db.from('listing_drafts').select(columns).eq('owner_id',user.id).not('fields->>real','is',null).is('fields->>drop',null).order('updated_at',{ascending:false}).order('id'))
const dropsOn=(db,user,accounts)=>accounts.length?readAll(()=>db.from('listing_drafts').select(columns).eq('owner_id',user.id).not('fields->>drop','is',null).in('fields->>account_id',accounts).order('updated_at',{ascending:false}).order('id')):[]
export async function realArticles(db,user){
  const [health,found,cadence]=await Promise.all([readAccountHealth(db),realRows(db,user),
    cadenceReport(db,user.id).catch(()=>[])])
  const drafts=await settleSizes(db,user,found).catch(()=>found)
  const covers=await listingCovers(db,user.id,drafts.map(d=>d.photos?.[0]?.path)).catch(()=>new Map())
  const cover=d=>{const c=covers.get(d.photos?.[0]?.path);return c?.preview||c?.original||null}
  const linked=health.accounts.filter(a=>a.linked),starters=linked.filter(a=>a.start)
  const counted=[...drafts,...await dropsOn(db,user,starters.map(a=>a.id))],of=id=>counted.filter(d=>d.fields.account_id===id)
  // Jamais publié par le site et aucune annonce connue : sans doute un compte tout juste créé, proposé en premier.
  const silent=new Set(cadence.filter(c=>c.starter_day==null).map(c=>c.account)),others=linked.filter(a=>!a.start&&!a.block)
  const fresh=new Set((await Promise.all(others.filter(a=>silent.has(a.id)).slice(0,60).map(async a=>
    checked(await db.from('scalency_records').select('remote_id').eq('kind','items').eq('account',a.id).limit(1)).length?null:a.id))).filter(Boolean))
  // Une annonce postée à la main dans Scalency compte aussi dans l'objectif du compte.
  const posts=await readPosts(db,starters.map(a=>a.id)),all=id=>[...of(id),...otherPosts(posts.filter(p=>p.account===id),of(id))]
  const last=id=>all(id).filter(r=>sentStates.includes(r.state)).map(r=>r.published_at||r.scheduled_at||r.updated_at).sort().at(-1)||null
  // Un compte retiré de partout garde son nom sur ses annonces déjà parties, et ses articles en attente reviennent en réserve.
  const byId=new Map([...health.accounts,...(health.retired||[])].map(a=>[a.id,a]))
  return {accounts:starters.map(a=>({id:a.id,login:a.login||a.id,target:a.start.target,since:a.start.at,last:last(a.id),
      blocked:a.block&&a.block.kind!=='starter'?a.block.label:null,banned:a.block?.kind==='banned',...startProgress(all(a.id),a.start.target)})).sort((a,b)=>Number(b.ready)-Number(a.ready)||a.login.localeCompare(b.login,'fr')),
    retired:(health.retired||[]).map(a=>({id:a.id,login:a.login||a.id})).sort((a,b)=>a.login.localeCompare(b.login,'fr')),
    others:others.map(a=>({id:a.id,login:a.login||a.id,fresh:fresh.has(a.id)})).sort((a,b)=>Number(b.fresh)-Number(a.fresh)||a.login.localeCompare(b.login,'fr')),
    articles:drafts.map(d=>({...view(d,cover(d)),login:byId.get(d.fields.account_id)?.login||d.fields.account_id,
      // En attente chez Scalency sur un compte perdu : la page le ramène dans la réserve.
      lost:d.state==='scheduled'&&!!d.payload?.scalency_job_id&&lostAccount(byId.get(d.fields.account_id)?.block?.kind),
      movable:d.state==='scheduled'&&!!d.payload?.scalency_job_id,
      returnable:d.state==='attention'&&!!d.payload?.scalency_job_id,
      // La réponse de Scalency s'est perdue : l'article attend une vérification, sinon il reste bloqué.
      checkable:unconfirmed(d)}))}
}
// Résumé pour l'accueil : la copie locale suffit, Scalency n'est jamais interrogé.
export async function starterSummary(db,user,at=Date.now(),read=readStoredHealth){
  const starters=(await read(db)).accounts.filter(a=>a.linked&&a.start&&(!a.block||a.block.kind==='starter'))
  if(!starters.length)return {accounts:[],ready:0,missing:0}
  const [drafts,drops,posts]=await Promise.all([realRows(db,user),dropsOn(db,user,starters.map(a=>a.id)),readPosts(db,starters.map(a=>a.id))])
  const accounts=starters.map(a=>{
    const own=[...drafts,...drops].filter(d=>d.fields.account_id===a.id),{sent,online,ready,next}=startProgress([...own,...otherPosts(posts.filter(p=>p.account===a.id),own)],a.start.target,at)
    return {id:a.id,login:a.login||a.id,target:a.start.target,sent,online,ready,next}
  })
  const stock=drafts.map(d=>view(d)).filter(d=>d.ready).length,left=accounts.reduce((n,a)=>n+Math.max(0,a.target-a.sent),0)
  return {accounts,ready:stock,missing:Math.max(0,left-stock)}
}
export async function realArticle(db,user,id,photosFor){
  const row=await ownReal(db,user,id),options=await optionsOf(db,row.fields.catalog_id)
  return {...view(row,null,await photosFor(db,row.photos,3600)),paths:row.photos.map(p=>p.path),missing:realIssues(row.fields,options,row.photos.length)}
}
// Pendant l'ajout : dit tout de suite si la photo a déjà servi.
export async function checkPhoto(db,user,b){
  if(!isId(b.draft))fail('Article invalide.')
  const [photo]=await verifiedPhotos(db,user.id,[{path:b.path}])
  return photoUsed(db,photo,b.draft)
}

export async function createReal(db,user,b){
  if(!isId(b.id))fail('Article invalide.')
  const known=checked(await db.from('listing_drafts').select(columns).eq('id',b.id).eq('owner_id',user.id).maybeSingle())
  // Clic répété ou réponse perdue : la fiche déjà créée est rendue, jamais une deuxième.
  if(known)return view(known,null)
  const real=realFacts(b)
  if(!/^\d{1,5}(?:[.,]\d{1,2})?$/.test(String(b.price??''))||!(Number(String(b.price).replace(',','.'))>0))fail('Indique un prix positif.')
  const photos=await verifiedPhotos(db,user.id,b.photos)
  if(!photos.length)fail('Ajoute au moins une photo.')
  const catalogs=await listingCatalogs(db)
  let fields=listingFields({account_id:'',sku:realSku(b.id),price:String(b.price),size_text:listingSizeLabel(String(b.size||'').trim()),color_ids:b.color_ids||[],
    title:'',description:'',notes:'',item_attributes:[]},{scalency:true})
  fields={...fields,real,brand_title:real.brand||'Sans marque',catalog_id:guessCategory(real.what,catalogs)}
  let options=await optionsOf(db,fields.catalog_id)
  // « Boîte GTA » n'est pas une « boîte à rythmes » : une catégorie devinée sans petit colis est fausse, elle reste à choisir.
  if(options?.package_sizes?.length&&!smallParcel(options)){fields.catalog_id=null;options=null}
  fields=complete(fields,options)
  fields={...fields,...written(fields)}
  await claimPhotos(db,b.id,fields.title,photos)
  const saved=await db.from('listing_drafts').insert({id:b.id,owner_id:user.id,state:'draft',fields,photos,payload:{scalency_source:'stock-vinted',...noted(fields,options,photos.length)}}).select(columns).single()
  if(saved.error?.code==='23505')return createReal(db,user,b)
  if(saved.error)await releasePhotos(db,b.id).catch(()=>{})
  return view(checked(saved),null)
}

export async function saveReal(db,user,b){
  const row=await ownReal(db,user,b.id),old=row.fields
  if(row.state!=='draft'||row.version!==b.version)fail('Cet article a changé. Rouvre-le avant de continuer.',409)
  const f=b.fields||{},real=realFacts({...old.real,...f.real})
  let fields={...listingFields({...f,account_id:old.account_id,sku:old.sku,notes:'',item_attributes:f.item_attributes||[]},{scalency:true}),real,brand_title:real.brand||'Sans marque',
    // Titre de l'annonce vendue : noté une fois pour toutes, il sert à refuser un titre recopié.
    ...(old.drop?{drop:{...old.drop,...(!old.drop.sold&&b.sold?{sold:text(b.sold,200,'Titre vendu')}:{})}}:{})}
  const options=await optionsOf(db,fields.catalog_id)
  fields=follow(old,complete(fields,options))
  let photos=row.photos,claimed=null
  if(b.photos!==undefined){
    if(!Array.isArray(b.photos)||!b.photos.length)fail('Garde au moins une photo.')
    if(b.photos.length>MAX_LISTING_PHOTOS||new Set(b.photos.map(p=>p?.path)).size!==b.photos.length)fail('Ajoute jusqu’à '+MAX_LISTING_PHOTOS+' photos différentes.')
    const known=new Map(row.photos.map(p=>[p.path,p])),added=await verifiedPhotos(db,user.id,b.photos.filter(p=>!known.has(p?.path)))
    for(const p of added)known.set(p.path,p)
    photos=b.photos.map(p=>known.get(p.path))
    if(added.length||photos.length!==row.photos.length)claimed=await claimPhotos(db,row.id,fields.title,photos)
  }
  const saved=checked(await db.from('listing_drafts').update({fields,photos,payload:{...row.payload,...noted(fields,options,photos.length)},version:row.version+1,updated_at:now(),message:null}).eq('id',row.id).eq('owner_id',user.id)
    .eq('state','draft').eq('version',row.version).select(columns).maybeSingle())
  if(!saved)fail('Cet article a changé. Rouvre-le avant de continuer.',409)
  if(claimed)await keepPhotos(db,row.id,claimed).catch(()=>{})
  return view(saved,null)
}

// Article repris d'une vente vue chez un concurrent : même rubrique, même couleur et même état que l'annonce vendue, textes
// réécrits, photos faites à partir de la photo du fournisseur. Il arrive dans la réserve ; le compte est choisi à l'envoi.
// Trois couleurs que Vinted affiche sous un autre nom que notre liste.
const otherNames={transparence:'transparent',marine:'bleu marine',fuchsia:'rose'}
const colorIds=value=>String(value||'').split(/,| et |\//).map(part=>part.trim().toLocaleLowerCase('fr')).map(name=>listingColors.find(c=>c.title.toLocaleLowerCase('fr')===(otherNames[name]||name))?.id).filter(Boolean).filter((id,i,all)=>all.indexOf(id)===i).slice(0,2)
// La couleur d'une annonce reprise : celle de l'annonce vendue. Le concurrent l'a souvent laissée vide : la première nommée dans
// les titres puis dans le texte, sinon celle de la matière, sinon « Multicolore ». Une annonce n'attend jamais pour sa couleur.
const matters=[[/\b(?:argent\w*|chrom\w*|inox|acier|aluminium|alu)\b/,13],[/\b(?:dor[ée]\w*|laiton)\b/,14],[/\b(?:bois|rouill\w*|bambou|rotin|osier|cuivr\w*|bronze|noyer|acajou)\b/,2],[/\b(?:transparent\w*|cristal|verre)\b/,32]]
function soldColors(said,titles,description){
  const named=colorIds(said)
  if(named.length)return named
  for(const words of [...titles,description]){
    const found=colorsInText(listingColors,words)
    if(found.length)return found.map(c=>c.id)
  }
  // La matière du titre d'abord : « bois » dans la description peut ne décrire que l'emballage ou un accessoire.
  for(const words of [titles.join(' '),description]){const matter=matters.find(([re])=>re.test(String(words||'').toLocaleLowerCase('fr')));if(matter)return [matter[1]]}
  return [15]
}
// Les annonces préparées avant cette règle : leur couleur est complétée à la lecture de la liste, et elles partent seules.
async function settleColors(db,user,drafts){
  const waiting=drafts.filter(d=>d.state==='draft'&&d.fields.drop&&d.fields.catalog_id&&!d.fields.color_ids?.length&&d.payload?.missing?.includes('Couleur'))
  if(!waiting.length)return drafts
  const saved=checked(await db.from('scalency_settings').select('id,value').in('id',[...new Set(waiting.map(d=>'category-options-fr:'+d.fields.catalog_id))]))
  const known=new Map(saved.map(r=>[r.id,r.value?.options])),done=new Map()
  await Promise.all(waiting.map(async d=>{
    const options=known.get('category-options-fr:'+d.fields.catalog_id)
    if(Number(options?.catalog?.id)!==d.fields.catalog_id)return
    const fields={...d.fields,color_ids:soldColors('',[d.fields.title,d.fields.drop.sold],d.fields.description)}
    const row=checked(await db.from('listing_drafts').update({fields,payload:{...d.payload,...noted(fields,options,d.photos?.length||0)},version:d.version+1}).eq('id',d.id).eq('owner_id',user.id)
      .eq('state','draft').eq('version',d.version).select(columns).maybeSingle())
    if(row)done.set(d.id,row)
  }))
  return drafts.map(d=>done.get(d.id)||d)
}
const temuLink=value=>{try{const u=new URL(value);return u.protocol==='https:'&&['www.temu.com','share.temu.com','onelink.shein.com','fr.shein.com'].includes(u.hostname)&&!u.port&&!u.username?u.href.slice(0,600):''}catch{return ''}}
// Répartition des Concurrents : le compte et l'heure choisis d'avance pour une annonce. Elle part seule une fois ses photos là.
function plannedOn(value){
  if(value==null)return null
  const at=new Date(value.at)
  if(!Number.isFinite(at.getTime())||at.getTime()-Date.now()>30*86400000)fail('Heure de départ invalide.')
  return {account:remoteId(value.account),at:at.toISOString()}
}
// Lesquelles de ces annonces en ligne se sont vendues, d'après la copie locale des annonces Vinted (jamais Scalency).
async function soldOnes(db,drafts){
  const ids=[...new Set(drafts.filter(d=>d.state==='published'&&d.vinted_id).map(d=>String(d.vinted_id)))]
  if(!ids.length)return new Set()
  const rows=(await readParts(ids,part=>db.from('scalency_records').select('remote_id,payload').eq('kind','items').in('remote_id',part).then(checked))).flat()
  return new Set([...rows.filter(r=>r.payload?.sold===true).map(r=>String(r.remote_id)),...await soldInOrders(db,ids)])
}
export async function createDrop(db,user,b){
  if(!isId(b.id))fail('Article invalide.')
  const known=checked(await db.from('listing_drafts').select(columns).eq('id',b.id).eq('owner_id',user.id).maybeSingle())
  if(known)return view(known,null)
  if(!/^\d{1,20}$/.test(String(b.sale??'')))fail('Vente introuvable.')
  const title=tidyListingTitle(text(b.title,100,'Titre')),description=text(b.description,2000,'Description')
  if(title.length<5)fail('Écris un titre d’au moins 5 caractères.')
  if(description.length<5)fail('Écris une description.')
  if(!/^\d{1,5}(?:[.,]\d{1,2})?$/.test(String(b.price??''))||!(Number(String(b.price).replace(',','.'))>0))fail('Indique un prix positif.')
  const real=realFacts({what:title.slice(0,80),brand:'',condition:realConditions.includes(b.condition)?b.condition:'Neuf sans étiquette',notes:'',location:''})
  // Sans photo, l'article attend dans la réserve : elles s'ajoutent à la relecture.
  const photos=await verifiedPhotos(db,user.id,b.photos||[])
  const catalogs=await listingCatalogs(db),wanted=Number(b.catalog_id),cost=Number(b.cost),temu=temuLink(b.temu)
  // D'où viennent ses photos : gardé avec la fiche, pour pouvoir les refaire plus tard depuis n'importe quel navigateur.
  const source=dropSource(b.source),plan=plannedOn(b.plan)
  // Répartition : jamais deux fois la même vente sur le même compte, même si la page redemande.
  if(plan){
    const twins=checked(await db.from('listing_drafts').select('id,state,fields,vinted_id').eq('owner_id',user.id).eq('fields->drop->>sale',String(b.sale)))
      .filter(d=>d.fields?.account_id===plan.account||d.fields?.drop?.plan?.account===plan.account)
    // Sauf si celle d'avant s'y est vendue : un article qui se vend peut repartir sur le même compte.
    const sold=twins.length?await soldOnes(db,twins):new Set()
    if(twins.some(d=>!sold.has(String(d.vinted_id||''))))fail('Cet article est déjà prévu sur ce compte.',409)
  }
  // La taille de l'annonce vendue, que la rubrique traduit en taille Vinted (« M », « 40 x 40 cm », « Autre »).
  const said=text(b.size,40,'Taille').replace(/\s+/g,' '),size=b.clothes===true?said:''
  const colors=soldColors(b.color,[title,b.sold],description)
  let fields=listingFields({account_id:'',sku:dropSku(b.id),price:String(b.price),size_text:size,color_ids:colors,title,description,notes:'',item_attributes:[]},{scalency:true})
  fields={...fields,real,brand_title:'Sans marque',drop:{sale:String(b.sale),...(b.sold?{sold:text(b.sold,200,'Titre vendu')}:{}),kind:b.clothes===true?'clothes':'articles',...(plan?{plan}:{}),...(temu?{temu}:{}),...(cost>0&&cost<100000?{cost:Math.round(cost*100)/100}:{}),...(source.temu||source.sold.length?{source}:{})},
    catalog_id:Number.isSafeInteger(wanted)&&wanted>0?wanted:guessCategory(title,catalogs)}
  let options=await optionsOf(db,fields.catalog_id)
  // Rubrique de l'annonce vendue inconnue ici : celle que le titre laisse deviner, sinon elle reste à choisir.
  if(!options){fields.catalog_id=guessCategory(title,catalogs);options=await optionsOf(db,fields.catalog_id)}
  // Un objet n'a pas de taille à lui : seule compte celle que sa rubrique demande.
  if(!size&&said)fields.size_id=matchingSize(said,options)
  fields=complete(fields,options)
  if(photos.length)await claimPhotos(db,b.id,fields.title,photos)
  const saved=await db.from('listing_drafts').insert({id:b.id,owner_id:user.id,state:'draft',fields,photos,payload:{scalency_source:'stock-vinted',...noted(fields,options,photos.length)}}).select(columns).single()
  if(saved.error?.code==='23505')return createDrop(db,user,b)
  if(saved.error)await releasePhotos(db,b.id).catch(()=>{})
  return view(checked(saved),null)
}

// Les photos créées dans ChatGPT arrivent sur l'annonce préparée : elles remplacent celles d'avant (« Refaire les photos »).
// Le même dépôt reçu deux fois (réponse perdue) ne change rien la seconde fois.
export async function dropPhotos(db,user,b){
  if(!Array.isArray(b.photos)||!b.photos.length||b.photos.length>MAX_LISTING_PHOTOS)fail('Dépôt de photos incomplet.')
  for(let turn=0;;turn++){
    const row=await ownReal(db,user,b.id)
    if(!row.fields.drop)fail('Cette annonce n’est pas un article Temu.',409)
    // Le même dépôt qui revient (accusé perdu) : ses photos sont déjà là, moins les doublons écartés.
    if(row.photos.length&&row.photos.every(p=>b.photos.some(q=>q?.path===p.path)))return {deposited:true,count:row.photos.length}
    if(row.state!=='draft')fail('Cette annonce est déjà partie : ses photos ne changent plus.',409)
    // Deux images identiques livrées par ChatGPT : une seule est gardée, l'annonce n'est pas refusée pour autant.
    const photos=await distinctPhotos(db,await verifiedPhotos(db,user.id,b.photos))
    const claimed=await claimPhotos(db,row.id,row.fields.title,photos)
    const options=await optionsOf(db,row.fields.catalog_id)
    const saved=checked(await db.from('listing_drafts').update({photos,payload:{...row.payload,...noted(row.fields,options,photos.length)},version:row.version+1,updated_at:now(),message:null})
      .eq('id',row.id).eq('owner_id',user.id).eq('state','draft').eq('version',row.version).select(columns).maybeSingle())
    if(saved){await keepPhotos(db,row.id,claimed).catch(()=>{});return {deposited:true,count:photos.length}}
    // La fiche a été corrigée au même instant : une seconde lecture, puis on s'arrête.
    if(turn)fail('Cette annonce a changé pendant le dépôt des photos. Réessaie.',409)
  }
}
// Avant de refaire les photos : une autre photo du produit sur Temu, quand la première n'était pas le bon produit.
export async function saveDropSource(db,user,b){
  const row=await ownReal(db,user,b.id)
  if(!row.fields.drop)fail('Cette annonce n’est pas un article Temu.',409)
  if(row.state!=='draft')fail('Cette annonce est déjà partie : ses photos ne changent plus.',409)
  const wanted=String(b.temu??'').trim(),old=dropSource(row.fields.drop.source),source=dropSource({temu:wanted,sold:old.sold})
  if(wanted&&!source.temu)fail('Photo refusée : colle l’adresse d’une photo du produit sur Temu (elle commence par https://img.kwcdn.com/product/) ou sur SHEIN (https://img.ltwebstatic.com/).')
  const saved=checked(await db.from('listing_drafts').update({fields:{...row.fields,drop:{...row.fields.drop,source}},version:row.version+1,updated_at:now()})
    .eq('id',row.id).eq('owner_id',user.id).eq('state','draft').eq('version',row.version).select(columns).maybeSingle())
  if(!saved)fail('Cette annonce a changé. Actualise la page.',409)
  return view(saved,null)
}
// Toutes les annonces des Concurrents. En oublier une ferait repartir le même article sur un compte où il est déjà.
// En ligne depuis longtemps : seulement ce qui sert à les compter et à les reconnaître, sinon la page deviendrait trop lourde.
const shownOnline=300,light='id,version,state,published_at,updated_at,vinted_id,account:fields->>account_id,title:fields->>title,price:fields->>price,sale:fields->drop->>sale,kind:fields->drop->>kind,cost:fields->drop->>cost,cover:photos->0->>path'
async function dropRows(db,user){
  const mine=what=>db.from('listing_drafts').select(what).eq('owner_id',user.id).not('fields->>drop','is',null),recent=q=>q.order('updated_at',{ascending:false}).order('id')
  const [open,online]=await Promise.all([readAll(()=>recent(mine(columns).in('state',['draft','preparing','scheduled','attention']))),recent(mine(columns).eq('state','published')).limit(shownOnline).then(checked)])
  const known=new Set([...open,...online].map(d=>d.id)),older=online.length<shownOnline?[]:await readAll(()=>recent(mine(light).eq('state','published').lte('updated_at',online.at(-1).updated_at)))
  return [...open,...online,...older.filter(d=>!known.has(d.id)).map(({account,title,price,sale,kind,cost,cover,...d})=>({...d,older:true,photos:cover?[{path:cover}]:[],payload:null,
    fields:{account_id:account||'',title,price,drop:{sale,...(kind?{kind}:{}),...(Number(cost)>0?{cost:Number(cost)}:{})}}}))]
}
// Onglet Concurrents : les annonces préparées avec « Poster », et les comptes normaux qui peuvent les recevoir.
// La copie locale des comptes suffit : l'envoi refait le contrôle complet.
// Chaque compte dit son genre (Articles ou Vêtements) et ses places libres du jour demandé, moins les annonces déjà réparties
// qui attendent encore leurs photos. cap : son nombre d'annonces par jour, et de quoi le changer (« cadence-save »).
export async function dropArticles(db,user,read=readStoredHealth,{day,capacities=cadenceReport}={}){
  const wanted=validDay(day)?day:parisDay()
  const [health,found,places,taken]=await Promise.all([read(db),
    dropRows(db,user),
    capacities(db,user.id,wanted).catch(()=>null),
    // Heures déjà prises : la répartition les évite. Illisibles, la liste s'affiche quand même et l'envoi refait le contrôle.
    takenTimes(db).catch(()=>new Map())])
  const drafts=await settleColors(db,user,found).catch(()=>found)
  // Vendue : la place de l'article se libère, et la page le compte dans tes résultats.
  const sold=await soldOnes(db,drafts).catch(()=>new Set())
  const room=new Map((places||[]).map(c=>[c.account,c]))
  // Une annonce répartie pour un jour plus tard n'occupe pas encore de place ; en retard, elle partira ce jour-là.
  const waiting=id=>drafts.filter(d=>d.state==='draft'&&d.fields?.drop?.plan?.account===id&&!d.fields.drop.plan.stopped&&parisDay(d.fields.drop.plan.at)<=wanted).length
  const covers=await listingCovers(db,user.id,drafts.flatMap(d=>d.older&&!sold.has(String(d.vinted_id||''))?[]:d.state==='published'?[d.photos?.[0]?.path]:(d.photos||[]).map(p=>p.path))).catch(()=>new Map())
  const shot=path=>{const c=covers.get(path);return c?.preview||c?.original||null},cover=d=>shot(d.photos?.[0]?.path)
  const byId=new Map(health.accounts.map(a=>[a.id,a]))
  const claude=await claudeMonth(db).catch(()=>null)
  return {day:wanted,...(claude?{claude}:{}),
    accounts:health.accounts.filter(a=>a.linked&&!a.start&&(!a.block||a.block.kind==='articles')).map(a=>{
      const c=room.get(a.id),left=Number(c?.remaining)
      // Sans le relevé complet (rythme et ses deux nombres), rien à régler : un enregistrement écraserait l'autre nombre.
      const whole=v=>Number.isSafeInteger(v)&&v>=0
      const cap=c&&['normal','starter'].includes(c.mode)&&[c.day_limit,c.starter_limit,c.normal_limit].every(whole)?{limit:c.day_limit,mode:c.mode,starter:c.starter_limit,normal:c.normal_limit}:null
      return {id:a.id,login:a.login||a.id,kind:a.kind==='articles'?'articles':'clothes',free:c&&Number.isFinite(left)?Math.max(0,left-waiting(a.id)):null,...(cap?{cap}:{}),...(taken.has(a.id)?{taken:taken.get(a.id).map(t=>new Date(t).toISOString())}:{})}
    }).sort((a,b)=>a.login.localeCompare(b.login,'fr')),
    articles:drafts.filter(d=>d.fields?.drop).map(d=>({...view(d,cover(d)),login:byId.get(d.fields.account_id)?.login||d.fields.account_id||'',
      // Avant la mise en ligne, toutes les photos se voient d'un coup d'œil : c'est là qu'on les contrôle.
      ...(d.state!=='published'&&d.photos?.length>1?{shots:d.photos.map(p=>{const c=covers.get(p.path);return c?{small:c.preview||c.original,full:c.original||c.preview}:null}).filter(s=>s?.small)}:{}),
      // Une annonce partie se suit dans l'onglet Concurrents : changer son heure, la retirer de la file, la vérifier.
      ...(d.state==='scheduled'&&d.payload?.scalency_job_id?{movable:true}:{}),...(d.state==='attention'&&d.payload?.scalency_job_id?{returnable:true}:{}),...(unconfirmed(d)?{checkable:true}:{}),
      // En file chez Scalency sur un compte qui ne publiera plus : l'onglet la ramène dans « À faire ».
      ...(d.state==='scheduled'&&d.payload?.scalency_job_id&&lostAccount(byId.get(d.fields.account_id)?.block?.kind)?{lost:true}:{}),
      ...(d.state==='published'&&sold.has(String(d.vinted_id||''))?{sold:true}:{}),
      ...(d.state==='draft'&&d.fields.drop.plan?{plan_login:byId.get(d.fields.drop.plan.account)?.login||d.fields.drop.plan.account}:{})}))}
}

// L'article quitte la réserve : le compte n'est choisi qu'ici. Un article réel va sur un compte neuf ; un article Temu, sur
// un compte normal (un compte neuf ne reçoit que des articles réels).
export async function sendReal(db,user,b,{photosFor,queueListing}){
  const row=await ownReal(db,user,b.id)
  if(row.state!=='draft'||row.version!==b.version)moved()
  // Genre noté à la création : « articles » ou « clothes ». Une annonce préparée avant cette séparation n'en a pas et garde le choix du compte.
  const account=remoteId(b.account),drop=!!row.fields.drop,sort=row.fields.drop?.kind,object=sort==='articles'
  const {start,kind}=await requireWorkspaceAccount(db,account,{real:!drop,articles:drop&&sort!=='clothes'})
  // Un article des concurrents part sur un compte Articles ; un vêtement, sur un compte Vêtements. Jamais l'inverse.
  if(object&&kind!=='articles')fail('Ce compte est un compte Vêtements : un article des concurrents part sur un compte Articles. Coche tes comptes Articles dans l’onglet Concurrents.',409)
  if(!drop){
    if(!start)fail('Ce compte n’est plus un compte neuf. Remets-le en « compte neuf » pour lui donner un article réel.',409)
    const own=checked(await db.from('listing_drafts').select('id,state,fields,vinted_id').eq('owner_id',user.id).eq('fields->>account_id',account).not('fields->>real','is',null))
    const gone=[...own.filter(d=>sentStates.includes(d.state)),...otherPosts(await readPosts(db,[account]),own)]
    const target=start.target||defaultTarget
    if(gone.length>=target)fail('Objectif atteint : '+gone.length+' annonce'+(gone.length>1?'s':'')+' sur '+target+' pour ce compte neuf.'+(target<3?' Passe l’objectif à 3 pour en ajouter une.':''),409)
  }
  const at=b.schedule?new Date(b.schedule):null
  if(at&&(!Number.isFinite(at.getTime())||at<=new Date()||at.getTime()-Date.now()>30*86400000))fail('Choisis une date future dans les 30 prochains jours.')
  const options=await workspaceCategoryOptions(db,row.fields.catalog_id)
  row.fields={...complete(row.fields,options),account_id:account}
  const missing=realIssues(row.fields,options,row.photos.length)
  if(missing.length)fail('À compléter : '+missing.join(', ')+'.',409)
  // Contrôlées à l'ajout ; refait ici pour un article ajouté avant cette règle.
  if(await photosClaimed(db,row.id)<row.photos.length)await claimPhotos(db,row.id,row.fields.title,row.photos)
  const payload=draftPayload(row,await photosFor(db,row.photos,35*86400),account,at?.toISOString())
  const preview=await remote('items',{method:'POST',body:{...payload,dry_run:true}})
  if(preview.dry_run!==true||preview.would_queue!==true)fail(preview.reason||'Scalency ne peut pas accepter cette annonce.',409)
  const taken=checked(await db.from('listing_drafts').update({fields:row.fields,version:row.version+1,updated_at:now(),message:null}).eq('id',row.id).eq('owner_id',user.id)
    .eq('state','draft').eq('version',row.version).select(columns).maybeSingle())
  if(!taken)moved()
  return queueListing(db,user,taken,payload,at)
}

// Répartition des Concurrents : l'annonce part seule sur le compte et à l'heure prévus, une fois ses photos arrivées et sa
// fiche complète. Heure déjà passée : elle part dans la demi-heure. Un refus net (compte bloqué, plus de place ce jour-là)
// arrête la répartition de cette annonce, qui reste à programmer à la main ; une panne passagère laisse tout en l'état.
// Le site ouvert sur deux écrans demande le même départ deux fois : une seule exécution à la fois par annonce.
const going=new Map()
// Photos en retard ou non, l'annonce garde 45 minutes d'écart avec tout ce qui est déjà prévu sur son compte, et avec l'autre
// annonce du même article, sur un autre compte.
async function freeHour(db,user,row,account,at){
  const [taken,twins]=await Promise.all([takenTimes(db,{account,except:row.id}),twinTimes(db,user,row)])
  return new Date(clearHour(at.getTime(),[...(taken.get(account)||[]),...twins]))
}
async function twinTimes(db,user,row){
  return checked(await db.from('listing_drafts').select('id,state,scheduled_at,published_at').eq('owner_id',user.id).eq('fields->drop->>sale',String(row.fields.drop.sale)))
    .filter(d=>d.id!==row.id&&d.state!=='draft').map(d=>Date.parse(d.scheduled_at||d.published_at||'')).filter(Number.isFinite)
}
// Deux annonces du même compte prêtes au même instant : l'une après l'autre, sinon elles choisiraient la même heure.
const lanes=new Map()
function inLane(account,run){
  const turn=(lanes.get(account)||Promise.resolve()).then(run,run),tail=turn.catch(()=>{}).finally(()=>{if(lanes.get(account)===tail)lanes.delete(account)})
  lanes.set(account,tail)
  return turn
}
export function sendPlanned(db,user,b,tools,clock=Date.now()){
  const key=user.id+':'+b?.id
  if(!going.has(key))going.set(key,goPlanned(db,user,b,tools,clock).finally(()=>going.delete(key)))
  return going.get(key)
}
async function goPlanned(db,user,b,tools,clock){
  const row=await ownReal(db,user,b.id),plan=row.fields.drop?.plan
  if(!plan||plan.stopped||row.state!=='draft')return {sent:false}
  if(row.payload?.missing?.length!==0)return {sent:false,waiting:true}
  return inLane(plan.account,()=>goNow(db,user,row,plan,tools,clock))
}
async function goNow(db,user,row,plan,tools,clock){
  const due=Date.parse(plan.at),at=await freeHour(db,user,row,plan.account,due-clock>=120000?new Date(due):soonAt(new Date(clock)))
  try{
    await sendReal(db,user,{id:row.id,version:row.version,account:plan.account,schedule:at.toISOString()},tools)
    return {sent:true,account:plan.account,at:at.toISOString()}
  }catch(error){
    // Fiche changée entre-temps par un autre clic : rien n'est refusé, le prochain passage décidera.
    if(error?.moved)return {sent:false}
    if(!(error instanceof ScalencyError)||!(error.status>=400&&error.status<500)||[408,429].includes(error.status))throw error
    const stopped=String(error.message||'Envoi refusé.').slice(0,300)
    // L'envoi a pu changer la fiche avant d'être refusé : c'est la fiche du moment qui est marquée, si elle attend toujours.
    const cur=checked(await db.from('listing_drafts').select(columns).eq('id',row.id).eq('owner_id',user.id).maybeSingle())
    if(cur?.state!=='draft'||!cur.fields?.drop?.plan)return {sent:false}
    checked(await db.from('listing_drafts').update({fields:{...cur.fields,account_id:'',drop:{...cur.fields.drop,plan:{...cur.fields.drop.plan,stopped}}},version:cur.version+1,updated_at:now()})
      .eq('id',cur.id).eq('owner_id',user.id).eq('state','draft').eq('version',cur.version))
    return {sent:false,stopped}
  }
}

// Change l'heure ou le jour d'une annonce encore en file. Sans date : elle part dans la minute.
// La date gardée est celle que Scalency confirme : il peut la repousser au matin (pause de nuit).
export async function moveReal(db,user,b,{saveRecords,request=remote}){
  const row=await ownReal(db,user,b.id),receipt=row.payload?.scalency_job_id,account=row.fields.account_id
  if(row.state!=='scheduled'||!receipt)fail('Cette annonce n’est plus en attente. Actualise la page.',409)
  const at=b.schedule?new Date(b.schedule):null
  if(at&&(!Number.isFinite(at.getTime())||at<=new Date()||at.getTime()-Date.now()>30*86400000))fail('Choisis une date future dans les 30 prochains jours.')
  const path='jobs/'+remoteId(receipt),job=await request(path)
  if(job.type!=='publish'||String(job.id)!==String(receipt)||String(job.account_id)!==account)fail('Cette publication ne correspond plus à l’article.',409)
  if(!canMoveJob(job))fail('Cette annonce est déjà partie ou arrêtée : son heure ne peut plus changer.',409)
  const reply=await request(path+'/schedule',{method:'POST',body:at?{scheduled_at:at.toISOString()}:{delay_minutes:1}})
  const due=Date.parse(reply.job?.not_before)
  if(reply.status!=='scheduled'||!Number.isFinite(due))fail('Scalency n’a pas confirmé la nouvelle heure. Actualise la page avant de recommencer.',502)
  const scheduled_at=new Date(due).toISOString()
  checked(await db.from('listing_drafts').update({scheduled_at,updated_at:now()}).eq('id',row.id).eq('owner_id',user.id).eq('state','scheduled')
    .eq('payload->>scalency_job_id',String(receipt)))
  // L'heure est déjà changée chez Scalency : une copie en retard ne doit pas faire croire à un échec.
  await saveRecords(db,'jobs',[{...job,...reply.job}]).catch(()=>{})
  return {id:row.id,at:scheduled_at,note:reply.note||reply.job.note||null}
}

// Envoi jamais confirmé : Scalency l'a, l'article reprend son suivi ; Scalency ne l'a pas, il revient dans la réserve.
export async function checkReal(db,user,b,{saveRecords,sentKey,request=remote}){
  const row=await ownReal(db,user,b.id),account=row.fields.account_id
  if(!unconfirmed(row)||!account)fail('Cet article n’est plus à vérifier. Actualise la page.',409)
  const job=await findRequest(db,{draft:row.id,account,sku:row.fields.sku,title:row.fields.title,since:row.updated_at},request)
  const change=patch=>db.from('listing_drafts').update({...patch,updated_at:now()}).eq('id',row.id).eq('owner_id',user.id).eq('state',row.state).eq('version',row.version).select(columns).maybeSingle().then(checked)
  if(job){
    if(!await change({state:'scheduled',message:'En file Scalency',payload:{...row.payload,scalency_job_id:String(job.id)}}))fail('L’article vient de changer. Actualise la page.',409)
    await saveRecords(db,'jobs',[job])
    return {found:true}
  }
  checked(await db.from('scalency_commands').delete().eq('request_id',sentKey(row.id)).eq('owner_id',user.id))
  const fields={...row.fields,account_id:''},options=await optionsOf(db,fields.catalog_id)
  if(!await change({state:'draft',fields,scheduled_at:null,version:row.version+1,message:'Revenu dans la réserve : Scalency ne l’avait pas reçu',
    payload:{scalency_source:'stock-vinted',...noted(fields,options,row.photos.length)}}))fail('L’article vient de changer. Actualise la page.',409)
  return {found:false}
}

// Retour dans la réserve, seulement si Scalency confirme que l'annonce n'est pas partie.
export async function returnReal(db,user,b,{saveRecords,sentKey,request=remote}){
  const row=await ownReal(db,user,b.id),receipt=row.payload?.scalency_job_id,account=row.fields.account_id
  if(row.state==='draft')return view(row,null)
  if(!['scheduled','attention'].includes(row.state)||!receipt)fail('Cet article ne peut pas revenir dans la réserve. Vérifie-le dans Scalency.',409)
  const job=await request('jobs/'+remoteId(receipt))
  if(job.type!=='publish'||String(job.id)!==String(receipt)||String(job.account_id)!==account)fail('Cette publication ne correspond plus à l’article.',409)
  if(job.new_item_id||job.status==='done')fail('Cette annonce est déjà en ligne sur Vinted.',409)
  if(!['cancelled','skipped','failed'].includes(job.status))await managePublication(db,user,{operation:'cancel',id:receipt,account},saveRecords,request)
  // Le reçu d'envoi part en premier : sans cela, un nouvel envoi rendrait l'ancienne réponse au lieu de publier.
  checked(await db.from('scalency_commands').delete().eq('request_id',sentKey(row.id)).eq('owner_id',user.id))
  // Une annonce répartie des Concurrents : sortie de la file, elle ne repart pas d'elle-même sur ce compte.
  const plan=row.fields.drop?.plan,fields={...row.fields,account_id:'',...(plan?{drop:{...row.fields.drop,plan:{...plan,stopped:plan.stopped||'Retirée de la file de ce compte.'}}}:{})},options=await optionsOf(db,fields.catalog_id)
  const saved=checked(await db.from('listing_drafts').update({state:'draft',fields,scheduled_at:null,version:row.version+1,updated_at:now(),message:'Revenu dans la réserve',
    payload:{scalency_source:'stock-vinted',...noted(fields,options,row.photos.length)}}).eq('id',row.id).eq('owner_id',user.id).in('state',['scheduled','attention'])
    .eq('payload->>scalency_job_id',String(receipt)).select(columns).maybeSingle())
  if(!saved)fail('Cet article a changé. Actualise la page.',409)
  return view(saved,null)
}

export async function removeReal(db,user,b){
  const row=await ownReal(db,user,b.id)
  const gone=checked(await db.from('listing_drafts').delete().eq('id',row.id).eq('owner_id',user.id).eq('state','draft').eq('version',b.version).select('id'))
  if(!gone.length)fail('Cet article a changé ou est déjà parti. Actualise la page.',409)
  await releasePhotos(db,row.id)
  return {removed:remoteId(row.id)}
}

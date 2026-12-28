// Bibliothèque : catégories, grille tarifaire et regroupement des articles postés sur Dotb.
// Partagé entre le navigateur et l'API (aucune dépendance au DOM).

export const CATEGORIES=[
  ['robe','Robe'],['jupe','Jupe'],['top','Top'],['chemise','Chemise'],['pull','Pull'],['veste','Veste'],
  ['pantalon','Pantalon'],['jean','Jean'],['short','Short'],['combinaison','Combinaison'],['ensemble','Ensemble'],
  ['body','Body'],['maillot','Maillot'],['autre','Autre'],
]
export const categoryLabel=key=>CATEGORIES.find(([k])=>k===key)?.[1]||'Autre'
// Mots-clés des titres Shein / Vinted. Le mot le plus tôt dans le titre l'emporte :
// « Robe chemise » → robe, « Ensemble top et jupe » → ensemble.
const KEYWORDS=[
  ['ensemble',/\b(ensembles?|co-?ord|2 pi[eè]ces|deux pi[eè]ces|tailleur)\b/],
  ['combinaison',/\b(combinaisons?|combi-?shorts?|combishorts?|salopettes?|jumpsuits?|rompers?)\b/],
  ['robe',/\b(robes?|dress(es)?)\b/],
  ['jupe',/\b(jupes?|skirts?)\b/],
  ['body',/\b(bodys?|bodies|bodysuits?)\b/],
  ['maillot',/\b(maillots?|bikinis?|monokinis?|swimsuits?)\b/],
  ['jean',/\b(jeans?|denim)\b/],
  ['short',/\b(shorts?|bermudas?)\b/],
  ['pantalon',/\b(pantalons?|pants|trousers|leggings?|joggers?|jogging)\b/],
  ['veste',/\b(vestes?|manteaux?|manteau|blazers?|blousons?|doudounes?|trench|parkas?|jackets?|coats?)\b/],
  ['pull',/\b(pulls?|pull-over|sweats?|sweat-shirts?|cardigans?|gilets?|sweaters?|hoodies?)\b/],
  ['chemise',/\b(chemises?|chemisiers?|blouses?|shirts?)\b/],
  ['top',/\b(tops?|t-shirts?|tee-shirts?|tees?|d[ée]bardeurs?|crop|bustiers?|corsets?|camisoles?|brassi[eè]res?)\b/],
]
export function guessCategory(title='') {
  const text=String(title).toLowerCase()
  let best=null
  for(const [key,re] of KEYWORDS){const m=re.exec(text);if(m&&(!best||m.index<best.index))best={key,index:m.index}}
  return best?.key||'autre'
}
export const productCategory=p=>p?.category||guessCategory(p?.title)

// Grille : « jusqu'à X € Shein → Y € de vente », puis « au-delà : × coefficient » (facultatif).
export function validatePricing(input) {
  if(!input||typeof input!=='object'||!Array.isArray(input.tiers)||input.tiers.length>20)throw Error('Grille tarifaire invalide (20 paliers au maximum).')
  const number=(v,label,min,max)=>{const n=Number(String(v??'').replace(',','.'));if(!Number.isFinite(n)||n<=min||n>max)throw Error(`${label} invalide.`);return Math.round(n*100)/100}
  const tiers=input.tiers.map(t=>({max:number(t?.max,'Prix Shein du palier',0,10000),price:number(t?.price,'Prix de vente du palier',0,100000)})).sort((a,b)=>a.max-b.max)
  if(new Set(tiers.map(t=>t.max)).size!==tiers.length)throw Error('Deux paliers ont le même prix Shein.')
  const above=input.above===null||input.above===''||input.above===undefined?null:number(input.above,'Coefficient au-delà du dernier palier',0,100)
  return {tiers,above}
}
// Prix de vente conseillé (euros entiers) ; null si la grille ne couvre pas ce prix.
export function gridPrice(sheinPrice,pricing) {
  const price=Number(sheinPrice)
  if(!Number.isFinite(price)||price<=0||!pricing)return null
  const tier=(pricing.tiers||[]).find(t=>price<=t.max)
  if(tier)return tier.price
  return pricing.above?Math.round(price*pricing.above):null
}
export function variantForSize(product,size) {
  const key=String(size||'').trim().toUpperCase()
  if(!key)return null
  const rows=Array.isArray(product?.sizes)?product.sizes:[]
  const exact=rows.filter(s=>String(s.size).trim().toUpperCase()===key)
  if(exact.length)return exact.length===1?exact[0]:null
  const wanted=sizeTokens(key)
  const matching=rows.filter(s=>sameSize(wanted,sizeTokens(s.size)))
  return matching.length===1?matching[0]:null
}
export function supplierPriceForSize(product,size) {
  if(!size)return product?.price??null
  const variant=variantForSize(product,size)
  if(variant?.currency==='EUR'&&Number(variant.price)>0)return Number(variant.price)
  // Older collections have only a product-level price. Display it separately as such.
  return null
}
export function salePriceOf(product,pricing,size) {
  if(product?.sale_price!=null)return {price:Number(product.sale_price),manual:true}
  const quoted=supplierPriceForSize(product,size)
  const legacy=!(product?.sizes||[]).some(s=>s.price_checked||s.currency==='EUR')
  const price=gridPrice(quoted??(legacy?product?.price:null),pricing)
  return price==null?null:{price,manual:false}
}
// Prix d'une nouvelle annonce : le prix manuel de la fiche l'emporte, sinon le prix de grille de la taille.
// Une saisie à la main n'est jamais remplacée (null = ne rien changer).
export function draftPrice({manual=null,grid=null,edited=false}={}) {
  if(edited)return null
  if(manual!=null&&manual!==''&&Number.isFinite(Number(manual)))return {price:String(Number(manual)),origin:'manual'}
  return grid==null||!Number.isFinite(Number(grid))?{price:'',origin:''}:{price:String(Number(grid)),origin:'grid'}
}
export const priceOriginLabel=origin=>origin==='manual'?'Prix manuel':origin==='grid'?'Prix de grille':''

// Articles Dotb présents, regroupés par SKU, sans ceux déjà vendus (ils sont dans « Vendus »).
export function groupPosted(posted=[],{products=[],links=[],sales=[],includeSold=false}={}) {
  const sold=new Set(sales.map(s=>String(s.sku).toLowerCase()))
  const groups=new Map()
  for(const item of posted) {
    const sku=String(item.sku||'').trim()
    const key=sku.toLowerCase()||(includeSold&&item.id?'listing:'+item.account_id+'/'+item.id:'')
    if(!key||(!includeSold&&sold.has(key)))continue
    if(!groups.has(key))groups.set(key,{key,sku,items:[]})
    groups.get(key).items.push(item)
  }
  return [...groups.values()].map(g=>{
    const link=links.find(l=>String(l.sku).toLowerCase()===g.sku.toLowerCase())
    const product=products.find(p=>p.id===g.items[0]?.product_id)||products.find(p=>p.id===link?.product_id)||(g.sku&&products.find(p=>String(p.supplier_sku||'').toLowerCase()===g.sku.toLowerCase()))||null
    const prices=[...new Set(g.items.map(i=>i.price).filter(v=>v!=null).map(Number))].sort((a,b)=>a-b)
    const latest=[...g.items].sort((a,b)=>String(b.synced_at).localeCompare(String(a.synced_at)))[0]
    return {...g,product,prices,title:product?.title||latest.title||g.sku,photo_url:latest.photo_url||product?.photo_url||null,
      accounts:[...new Set(g.items.map(i=>i.account_login).filter(Boolean))],supplier_url:product?.supplier_url||g.items.find(i=>i.supplier_url)?.supplier_url||null}
  })
}
const STATUS={pending:'En attente',draft:'Brouillon',scheduled:'Programmé',published:'En ligne',active:'En ligne',online:'En ligne',sold:'Vendu',reserved:'Réservé',hidden:'Masqué',error:'Erreur',failed:'Erreur'}
export const postedStatus=s=>STATUS[s]||s||'Inconnu'

// Guide des tailles Shein lu par le PC : lignes « FR · Taille · Tour de poitrine · … » → « 36 · S · 88 · … ».
// Le nom est coupé à 100 caractères : la dernière colonne d'un en-tête plus court que ses valeurs est ignorée.
const SIZE_COLUMNS=/^(?:fr|eu|uk|us|it|de|es|tailles?|sizes?)(?:\s*\((?:fr|eu|uk|us|it|de|es)\))?$/i
const garmentUnit=/^(cm|in|inch|inches|pouces?)$/i
const garmentValue=/^(\d+(?:[.,]\d+)?(?:\s*[-–à~]\s*\d+(?:[.,]\d+)?)?)\s*(cm|inches|inch|in|pouces?)$/i
function measuredValue(raw,unit=''){
  const value=String(raw??'').trim().replace(/(\d+)\.0\b/g,'$1')
  const m=value.match(garmentValue)||(unit&&(value+' '+unit).match(garmentValue))
  return m?m[1]+' '+m[2].toLowerCase():null
}
const alphaSize=/^(?:[2-9]X[SL]|X{1,8}[SL]|[SML])$/
// The single letter size of a label, Shein spellings included: « 48 (2XL) » → XXL, « 36 (S) » → S, « 3XL » → XXXL.
export function letterSize(input){
  const {alpha,other}=sizeTokens(input)
  return alpha.length===1&&!other.length?alpha[0]:null
}
// SHEIN spellings of the large sizes become the letters Vinted lists: « 48 (2XL) » → XXL, « 3XL » → XXXL.
// Anything else (« M / 38 », « 4XL », « 38 ») is kept as written.
export function listingSizeLabel(input){
  const text=String(input??'').trim()
  const inner=text.match(/^\d{2}\s*\(\s*([A-Z0-9]+)\s*\)$/i)?.[1]??text
  if(/^[23]XL$/i.test(inner))return 'X'.repeat(Number(inner[0]))+'L'
  return inner!==text&&/^(?:X{0,3}[SL]|M)$/i.test(inner)?inner.toUpperCase():text
}
function sizeTokens(input){
  let text=String(input??'').normalize('NFKC').trim().toUpperCase()
  // Vinted labels are international / FR / UK, with a different scale in the last position.
  text=text.replace(/^([A-Z0-9]+)\s*\/\s*(\d+(?:\/\d+)?)\s*\/\s*\d+$/,(_,alpha,fr)=>alpha+' '+fr)
  const region=text.match(/\b(UK|US|IT|DE|ES)\b/)?.[1]||'FR'
  const tokens=text.replace(/(\d)\s*\/\s*(?=\d)/g,'$1/').match(/[A-Z0-9]+(?:\/[A-Z0-9]+)?/g)||[]
  const alpha=tokens.filter(t=>alphaSize.test(t)).map(t=>t.replace(/^([2-9])X([SL])$/,(_,n,letter)=>'X'.repeat(Number(n))+letter))
  const numeric=tokens.filter(t=>/^\d+(?:\/\d+)?$/.test(t))
  const other=tokens.filter(t=>!alphaSize.test(t)&&!numeric.includes(t)&&!['TAILLE','TAILLES','SIZE','FR','EU','UK','US','IT','DE','ES'].includes(t))
  return {alpha,numeric,region,other}
}
function sameSize(a,b){
  if(a.other.length||b.other.length)return false
  if(a.alpha.length>1||b.alpha.length>1)return false
  if(a.alpha.length&&b.alpha.length&&a.alpha[0]!==b.alpha[0])return false
  const sharedAlpha=a.alpha.length&&a.alpha[0]===b.alpha[0]
  if(a.numeric.length&&b.numeric.length){
    if(a.region!==b.region)return false
    return a.numeric.some(x=>b.numeric.some(y=>x===y||(sharedAlpha&&x.split('/').some(n=>y.split('/').includes(n)))))
  }
  return !!sharedAlpha
}
export function sizeChart(product){
  const rows=[],details=Array.isArray(product?.details)?product.details:[]
  const garment=/^(?:(?:mesures?|mensurations?|dimensions?) (?:du |des |de l['’])?(?:vêtements?|produits?|articles?)|(?:product|garment|item) measurements?)$/i
  const body=/(?:corps|corporel|mannequin|\bbody\b|\bmodel\b)/i
  // Les fiches lues avant décembre 2026 disent seulement « Unité des mesures », sans préciser vêtement ou corps. Leur tableau
  // ne compte que s'il a une colonne « Longueur » : un guide des mesures du corps n'en a pas.
  const older=/^unités? des mesures$/i,length=/^longueur(?:\s*\((?:cm|in|inch|inches|pouces?)\))?$/i
  let unit=null,olderUnit=null
  for(const d of details){
    const title=d?.name?.trim()
    if(older.test(title)){olderUnit=String(d.value).trim().toLowerCase();continue}
    if(garment.test(title)){unit=String(d.value).trim().toLowerCase();continue}
    if(!title?.includes(' · ')&&body.test(title)){unit=olderUnit=null;continue}
    const head=String(d?.name||'').split(/\s+·\s+/),values=String(d?.value||'').split(/\s+·\s+/)
    const measured=unit||(head.some(h=>length.test(h.trim()))?olderUnit:null)
    if(!garmentUnit.test(measured))continue
    if(head.length<2||values.length<head.length||!head.some(h=>/^(?:tailles?|sizes?)(?:\s*\(.*\))?$/i.test(h)))continue
    const usable=head.length<values.length?head.slice(0,-1):head,labels={},measures=[]
    usable.forEach((h,i)=>{
      h=h.trim()
      if(!values[i]?.trim())return
      if(SIZE_COLUMNS.test(h)){
        const key=h.toLowerCase().replace(/^(?:tailles?|sizes?)\s*\((\w+)\)$/,'$1')
        labels[key==='tailles'?'taille':key==='sizes'?'size':key]=values[i].trim()
      }else{
        const value=measuredValue(values[i],measured)
        if(value)measures.push({name:h.replace(/\s*\((?:cm|in|inches|pouces?)\)$/i,''),value})
      }
    })
    rows.push({labels,measures})
  }
  return rows
}
const measurementAliases=new Map([
  ['poitrine',['poitrine','buste','tour de buste','tour de poitrine','bust','chest','bust circumference']],
  ['hanches',['hanches','tour de hanches','tour de hanche','hips','hip size','hip circumference']],
  ['tour de taille',['tour de taille','taille','waist','waist size','waist circumference']],
  ['carrure',['carrure','largeur des epaules','shoulder width']],
].flatMap(([key,labels])=>labels.map(label=>[label,key])))

export function measurementKey(label){
  const key=label.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\s+/g,' ').trim()
  return measurementAliases.get(key)||key
}
function equivalentMeasurement(left,right){
  const parts=value=>{
    const inches=!value.endsWith(' cm')
    return {inches,values:(value.match(/\d+(?:[.,]\d+)?/g)||[]).map(n=>Number(n.replace(',','.'))*(inches?2.54:1))}
  }
  const a=parts(left),b=parts(right)
  const tolerance=a.inches===b.inches?0.00001:0.15
  return a.values.length===b.values.length&&a.values.every((n,i)=>Math.abs(n-b.values[i])<=tolerance)
}
export function measurementAssessment(product,size){
  if(!String(size??'').trim())return {measures:[],conflicts:[]}
  const variant=variantForSize(product,size)
  const fromVariant=(Array.isArray(variant?.measures)?variant.measures:[]).map(m=>({name:String(m?.name||'').trim(),value:measuredValue(m?.value)}))
  const requested=sizeTokens(size)
  const wanted=requested.numeric.length?requested:sizeTokens(variant?.size||size)
  const chart=sizeChart(product)
  const matches=chart.filter(({labels})=>{
    const region=wanted.region.toLowerCase(),regional=labels[region]||(region==='fr'?labels.eu:'')
    return sameSize(wanted,sizeTokens([labels.taille||labels.size,regional&&region.toUpperCase(),regional].filter(Boolean).join(' ')))
  })
  const ambiguous=['fr','eu','taille','size'].some(k=>new Set(matches.map(r=>r.labels[k]?.toUpperCase()).filter(Boolean)).size>1)
  const chartMeasures=ambiguous?[]:matches.flatMap(row=>row.measures)
  // Older collectors could pool several size rows into one variant. Recover a
  // field only when the explicit garment chart explains every conflicting value.
  function recoverMixedField(key){
    const sameField=m=>m.name&&m.value&&measurementKey(m.name)===key
    const direct=fromVariant.filter(sameField)
    const target=chartMeasures.filter(sameField)
    if(!target.length||!target.every(m=>equivalentMeasurement(m.value,target[0].value)))return
    const desired=target[0]
    const agrees=m=>equivalentMeasurement(m.value,desired.value)
    if(!direct.some(agrees)||direct.every(agrees))return
    const others=chart.filter(row=>!matches.includes(row)&&(row.labels.taille||row.labels.size))
      .flatMap(row=>row.measures.filter(sameField))
    if(direct.every(m=>agrees(m)||others.some(other=>equivalentMeasurement(other.value,m.value))))return desired
  }
  const withheld=new Set((variant?.unconfirmed_measures||[]).map(field=>measurementKey(field.name)))
  const groups=new Map(),measures=[],conflicts=[]
  for(const m of [...fromVariant,...chartMeasures]){
    if(!m.name||!m.value)continue
    const key=measurementKey(m.name)
    if(withheld.has(key))continue
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push(m)
  }
  for(const [key,entries] of groups){
    const first=entries[0]
    const resolved=entries.every(e=>equivalentMeasurement(first.value,e.value))?first:recoverMixedField(key)
    if(resolved)measures.push(resolved)
    else conflicts.push({name:first.name,values:[...new Set(entries.map(e=>e.value))]})
  }
  return {measures,conflicts}
}
// Keep disputed evidence for the catalog receipt, outside the measurements used by listings.
export function reconcileCatalogMeasures(product){
  if(!Array.isArray(product?.sizes))return product
  let changed=false
  const sizes=product.sizes.map(row=>{
    if(!row?.size||variantForSize(product,row.size)!==row)return row
    const {measures,conflicts}=measurementAssessment(product,row.size)
    const keys=(row.measures||[]).filter(m=>typeof m?.name==='string').map(m=>measurementKey(m.name))
    if(!conflicts.length&&keys.length===new Set(keys).size)return row
    changed=true
    const result={...row,measures}
    if(conflicts.length)result.unconfirmed_measures=[...(row.unconfirmed_measures||[]),...conflicts]
    return result
  })
  return changed?{...product,sizes}:product
}
export function measuresForSize(product,size){return measurementAssessment(product,size).measures}
// Caractéristiques utiles à la rédaction (le guide des tailles et le marketing Shein sont retirés).
const NOT_FOR_LISTING=/^(festivals|mesures du vêtement|mesures produits?|mesures (?:du )?corps|body measurements|product measurements|unit[ée] des mesures|instructions d'entretien|origine|type)$/i
// The Shein link often names the colour (« …-Women-s-Black-Floral-… ») when the French title does not.
function urlColorWords(url) {
  let words=[]
  try{words=decodeURIComponent(new URL(String(url||'')).pathname.split('/').pop()||'').split(/[-_\s]+/)}catch{return ''}
  return words.filter(w=>/^(?:black|white|red|blue|navy|green|pink|burgundy|wine|brown|purple|lilac|lavender|grey|gray|yellow|gold|golden|silver|light|sky)$/i.test(w)).slice(0,4).join(' ')
}
// The product name inside the Shein link (« …-Off-Shoulder-Ruffle-Long-Sleeve-Dress-… ») often says more than the French title.
function urlTitle(url) {
  try{return decodeURIComponent(new URL(String(url||'')).pathname.split('/').pop()||'').replace(/-p-\d.*$/,'').replace(/[-_\s]+/g,' ').trim().slice(0,300)}catch{return ''}
}
export function listingFacts(product,size) {
  if(!product)return null
  const details=(Array.isArray(product.details)?product.details:[]).filter(d=>d?.name&&d?.value&&!d.name.includes(' · ')&&!NOT_FOR_LISTING.test(d.name.trim())&&
    !/\d\s*(?:cm|mm|in(?:ch(?:es)?)?|pouces?)\b/i.test(d.value))
    .map(d=>({name:String(d.name).slice(0,100),value:String(d.value).slice(0,300)}))
  return {...(product.category?{category:product.category}:{}),title:String(product.title||'').slice(0,300),color:String(product.color||'').trim()||urlColorWords(product.supplier_url),link:urlTitle(product.supplier_url),details,measures:measuresForSize(product,size),size:String(size||'').trim()}
}
export function measuresBlock(facts) {
  if(!facts?.measures?.length)return ''
  return [`Mesures${facts.size?` (taille ${facts.size})`:''} :`,...facts.measures.map(m=>`– ${m.name} : ${m.value}`)].join('\n')
}
// Le bloc des mesures se place juste après la ligne « Taille | État | Mesures » (dont « sur demande » devient « voir ci-dessous »),
// sinon avant la ligne « Mots-clés » ou les hashtags, sinon à la fin.
export function withMeasures(description,facts) {
  const block=measuresBlock(facts),text=String(description||'').trim()
  if(!block)return facts?text.replace(/\s*\|\s*Mesures\s*:\s*sur demande/gi,''):text
  const lines=text.split('\n'),onRequest=/mesures\s*:\s*sur demande/i
  const line=lines.findIndex(l=>onRequest.test(l))
  if(line>=0){
    lines[line]=lines[line].replace(onRequest,'Mesures : voir ci-dessous')
    return [...lines.slice(0,line+1),block,'',...lines.slice(line+1)].join('\n').replace(/\n{3,}/g,'\n\n')
  }
  const at=lines.findIndex(l=>/^mots-cl[ée]s\s*:/i.test(l.trim())||/^#\S+(\s+#\S+){3,}\s*$/.test(l.trim()))
  if(at<0)return `${text}\n\n${block}`
  return [...lines.slice(0,at),block,'',...lines.slice(at)].join('\n').replace(/\n{3,}/g,'\n\n')
}

// Meilleures ventes : ventes regroupées par SKU sur la période (jours, ou null pour tout), les plus vendus d'abord.
export function bestSellers({items=[],products=[],links=[],sales=[]}={},{days=30,now=Date.now()}={}) {
  const since=days?now-days*86400000:-Infinity,groups=new Map()
  // Depuis le début : le total par SKU calculé par la base (toutes devises), complété par la dernière vente connue.
  if(!days)for(const s of sales){
    const sku=String(s.sku||'').trim();if(!sku)continue
    const key=sku.toLowerCase(),g=groups.get(key)||{sku,count:0,revenue:0,priced:0,last:0,photo:null,title:'',total:true}
    g.count+=Number(s.quantity)||0;g.revenue+=Number(s.revenue)||0;g.priced+=Number(s.known_prices)||0;g.last=Math.max(g.last,Date.parse(s.last_sale)||0)
    groups.set(key,g)
  }
  for(const item of items) {
    const sku=String(item.sku||'').trim(),at=Date.parse(item.sold_at)
    if(!sku||!(at>=since))continue
    const key=sku.toLowerCase(),g=groups.get(key)||{sku,count:0,revenue:0,priced:0,last:0,photo:null,title:''}
    if(!g.total){g.count++;if(item.price!=null&&Number.isFinite(Number(item.price))){g.revenue+=Number(item.price);g.priced++}}
    if(at>=g.last||!g.photo){g.last=Math.max(g.last,at);g.photo=item.photo_url||g.photo;g.title=item.title||g.title}
    groups.set(key,g)
  }
  const bySku=new Map(links.map(l=>[String(l.sku).toLowerCase(),l.product_id]))
  return [...groups.entries()].map(([key,g])=>{
    const product=products.find(p=>p.id===bySku.get(key))||products.find(p=>String(p.supplier_sku||'').toLowerCase()===key)||null
    return {...g,product,photo:product?.photo_url||g.photo,title:product?.title||g.title||g.sku}
  }).sort((a,b)=>b.count-a.count||b.last-a.last)
}

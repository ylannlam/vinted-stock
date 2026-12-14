import {categoryLabel,guessCategory} from '../src/lib/library.js'
import {tidyListingTitle} from '../src/lib/listingSettings.js'

export const fold=value=>String(value??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
const colorPatterns={
  'noir':/\b(?:noire?s?|black)\b/, 'bleu marine':/\b(?:bleu marine|navy(?: blue)?)\b/, 'bleu clair':/\b(?:bleu (?:ciel|clair)|light blue|sky blue)\b/,
  'bordeaux':/\b(?:bordeaux|burgundy|wine red)\b/, 'blanc':/\b(?:blancs?|blanches?|white)\b/, 'bleu':/\b(?:bleue?s?|blue)\b/,
  'rouge':/\b(?:rouges?|red)\b/, 'vert':/\b(?:vertes?|verts?|green)\b/, 'rose':/\b(?:roses?|pink)\b/,
  'marron':/\b(?:marron|brun|brown)\b/, 'lilas':/\b(?:lilas|lilac|lavande|lavender)\b/, 'violet':/\b(?:viole(?:t|ts|tte|ttes)|mauves?|purple)\b/, 'gris':/\b(?:grise?|grey|gray)\b/,
  'jaune':/\b(?:jaune|yellow)\b/, 'dore':/\b(?:doree?|gold(?:en)?)\b/, 'argente':/\b(?:argentee?|silver)\b/
}
const feminine=new Set(['robe','jupe','chemise','veste','combinaison'])
const feminineColors={noir:'noire',blanc:'blanche',bleu:'bleue',vert:'verte',violet:'violette',gris:'grise',doré:'dorée',argenté:'argentée'}
const features=[
  [/\b(?:longue|long|maxi)\b/,'longue','long'],[/\b(?:courte?|mini|short dress)\b/,'courte','court'],[/\bmidi\b/,'midi'],
  [/\b(?:moulante?|bodycon)\b/,'moulante','moulant'],[/\b(?:evasee?|a-line)\b/,'évasée','évasé'],
  [/\b(?:plissee?|pleated)\b/,'plissée','plissé'],[/\b(?:asymetrique|asymmetric(?:al)?)\b/,'asymétrique'],
  [/\b(?:dos (?:nue?|ouvert)|backless|open back)\b/,'dos nu'],[/\b(?:dos lace|lace.up back)\b/,'à dos lacé'],
  [/\b(?:sans manches?|sleeveless)\b/,'sans manches'],[/\b(?:manches longues|long sleeves?)\b/,'à manches longues'],
  [/\b(?:manches courtes|short sleeves?)\b/,'à manches courtes'],[/\b(?:col en v|v-neck)\b/,'à col en V'],
  [/\b(?:fines bretelles|bretelles fines|spaghetti straps?)\b/,'à fines bretelles'],
  [/\b(?:dentelle|lace(?![- ]up))\b/,'en dentelle'],[/\b(?:paillettes?|sequins?)\b/,'à sequins'],
  [/\b(?:broderies?|brodee?s?|embroidered|embroidery)\b/,'avec broderies'],[/\b(?:fendue?s?|fentes?|slit)\b/,'avec fente'],
  [/\b(?:bustier|strapless)\b/,'bustier'],[/\b(?:sirene|mermaid)\b/,'sirène'],
  [/\b(?:satin(?:e|ee)?|satin)\b/,'aspect satin'],[/\btulle\b/,'en tulle'],[/\b(?:fleuri(?:e)?|floral)\b/,'à motif floral']
]
const trimText=value=>String(value??'').replace(/\s+/g,' ').trim()
const whole=(text,term)=>(' '+text.replace(/[^a-z0-9]+/g,' ')+' ').includes(' '+term+' ')
function knownColors(colors,source,selected){
 const chosen=colors.filter(c=>selected?.includes(c.id))
 if(chosen.length)return chosen.slice(0,2)
 const found=colors.map(c=>({...c,key:fold(c.title||c.name)})).filter(c=>c.key&&(colorPatterns[c.key]?.test(source)||whole(source,c.key)))
 found.sort((a,b)=>b.key.length-a.key.length)
 return found.filter(c=>!found.some(other=>other!==c&&other.key.startsWith(c.key+' '))).slice(0,2)
}

// Palette colours named in a free text (French or English, any gender or plural), longest names first.
// The first colour named wins (« robe noire, ceinture blanche » → noir), a two-word name included (« bleu marine »).
export function colorsInText(colors,text){
 const words=fold(String(text||'')).split(/\s+/).filter(Boolean)
 for(let k=1;k<=words.length;k++){
  const found=knownColors(colors,words.slice(0,k).join(' '),[])
  if(!found.length)continue
  const longer=knownColors(colors,words.slice(0,k+1).join(' '),[]).find(c=>c.key.startsWith(found[0].key+' '))
  return [longer||found[0]]
 }
 return []
}

export function localCopy(fields,facts,colors,categoryTitle){
 const seller=trimText(fields.title).replace(/\s+taille\s+[^|]+$/i,'').replace(/\bshein\b/ig,'').trim()
 const cleanTitle=fields.sku?seller.split(fields.sku).join('').trim():seller
 const safeTitle=/^(?:articles?|v[eê]tements?|produits?)$/i.test(cleanTitle)?'':cleanTitle
 const source=trimText(facts?.title)||safeTitle
 const details=(facts?.details||[]).filter(d=>d?.name&&d?.value)
 const kind=guessCategory(safeTitle)
 const category=kind!=='autre'?kind:(facts?.category&&facts.category!=='autre'?facts.category:guessCategory(source+' '+(categoryTitle||'')))
 const occasion=category==='robe'?( /\b(?:robe de bal|ball ?gown)\b/.test(fold(source))?' de bal':/\b(?:soiree|evening (?:dress|gown))\b/.test(fold(source))?' de soirée':''):''
 const name=(category==='autre'?(safeTitle||categoryTitle||'Article'):categoryLabel(category))+occasion
 const specific=[source,...details.filter(d=>/coupe|longueur|manche|encolure|motif|tissu|d[eé]tail|style|type|mati[eè]re/i.test(d.name)).map(d=>d.value)].join(' ')
 const normalized=fold(specific).replace(/\b(?:sans|without|no)\s+(?:dentelle|tulle|lace|sequins?|paillettes?)\b/g,'')
 const isFeminine=feminine.has(category)
 const colorSources=[facts?.color,details.find(d=>/^(?:couleur|coloris|colou?r)$/i.test(d.name))?.value,source]
 const matches=colorSources.map(value=>knownColors(colors,fold(value),fields.color_ids)).find(found=>found.length)||[]
 const color=matches.map(c=>String(c.title||c.name).toLowerCase()).join(' et ')
 const colorAdj=matches.map(c=>{const label=String(c.title||c.name).toLowerCase();return isFeminine?(feminineColors[label]||label):label}).join(' et ')
 // Sleeve length is not garment length. Match a standalone garment-length attribute or the supplier title.
 const lengthText=fold([source,...details.filter(d=>/^(?:longueur|length)$/i.test(d.name)).map(d=>d.value)].join(' ')).replace(/manches? (?:longues?|courtes?)|(?:long|short)[ -]sleeves?/g,'')
 const attrs=features.flatMap(([pattern,f,m],i)=>{
   const wording=i<3?lengthText:f==='en dentelle'?normalized.replace(/\b(?:dos|corset|bustier) lace\b|\blace[- ]up\b/g,''):normalized
   return pattern.test(wording)?[isFeminine?f:(m||f)]:[]
 })
 const nouns={'dos nu':'un dos nu','à dos lacé':'un dos lacé','sans manches':'une coupe sans manches','à manches longues':'des manches longues','à manches courtes':'des manches courtes','à col en V':'un col en V','à fines bretelles':'de fines bretelles','en dentelle':'de la dentelle','à sequins':'des sequins','aspect satin':'un aspect satiné','en tulle':'du tulle','à motif floral':'un motif floral','avec broderies':'des broderies','avec fente':'une fente','bustier':'une coupe bustier','sirène':'une coupe sirène'}
 const cuts=attrs.filter(a=>!nouns[a]),detailsText=attrs.filter(a=>nouns[a])
 const title=tidyListingTitle(safeTitle||[name,...cuts,colorAdj,...detailsText].filter(Boolean).join(' '))
 const subject=category==='autre'?'Cet article':(isFeminine?'Cette ':'Ce ')+name.toLowerCase()
 const list=new Intl.ListFormat('fr',{type:'conjunction'})
 const first=subject+(cuts.length?' '+list.format(cuts):'')+(color?' se décline en '+color:' figure sur les photos de l’annonce')+'.'
 const detail=detailsText.length?'Le modèle présente '+list.format(detailsText.slice(0,4).map(a=>nouns[a]))+'.':''
 // Jamais la composition du tissu dans la description (demande du 13/12/2026).
 const sentences=[first,detail].filter(Boolean)
 if(sentences.length===1)sentences.push('La taille et l’état figurent ci-dessous.')
 const ball=/\b(?:robe de (?:bal|princesse)|ball ?gown|crinoline|jupe (?:bouffante|volumineuse|tres ample)|voluminous skirt)\b/.test(normalized)
 const audienceExcluded=/\b(?:enfants?|filles?|garcons?|bebes?|hommes?|kids?|girls?|boys?|baby|men)\b/.test(fold(source+' '+safeTitle))
 return {title,sentences,color_ids:matches.map(c=>c.id),category,ball,audienceExcluded}
}

// Fabric composition never goes in a description: a supplier composition is often wrong and Vinted buyers dispute it.
const compositionWords=/(?<!\p{L})(?:compos(?:ition|[ée]e?s? de)|polyester|[ée]lasthanne|elastane|spandex|lycra|coton|cotton|viscose|nylon|polyamide|acrylique|rayonne|modal|soie|laine|lin)(?!\p{L})|\d+\s?%/iu
export function isCompositionDetail(name){return /composition|mati[eè]re|tissu|fabric|material/i.test(String(name||''))}
export function withoutComposition(sentences){return sentences.filter(s=>!compositionWords.test(String(s||'')))}

// Women's categories sold besides dresses (13/12/2026): wide-leg trousers, cardigans, jackets.
// Ids from server/womens-clothing-catalog.js (Vinted FR, all leaves). A plain « veste » with no
// recognisable type stays to confirm: Vinted has no generic jacket leaf.
const jacketKinds=[
 [/\b(?:jean|denim)\b/,1079],[/\b(?:perfecto|motard|moto|biker|cuir|leather|simili ?cuir)\b/,2527],
 [/\b(?:aviateur|bomber|aviator)\b/,1078],[/\b(?:doudounes?|puffer)\b/,2614],[/\b(?:matelassee?|quilted)\b/,2596],
 [/\b(?:teddy|sherpa|moumoute)\b/,2531],[/\b(?:coupe[- ]vent|windbreaker)\b/,2532],[/\b(?:polaire|fleece)\b/,1086],
 [/\b(?:chemise|shacket|overshirt|surchemise)\b/,2529],[/\b(?:militaire|utilitaire|cargo|utility|saharienne)\b/,2528],
 [/\bsans manches?\b|\bsleeveless\b/,2524]
]
export function apparelCatalogId(title){
 const text=fold(title)
 if(/\b(?:robes?|dress(?:es)?|ensembles?|co-?ord|2 pieces|deux pieces|tailleur|combinaisons?|jumpsuits?)\b/.test(text))return null
 if(/\b(?:cardigans?|gilets?)\b/.test(text)&&!/\b(?:sans manches?|sleeveless|doudoune|matelasse|puffer)\b/.test(text))return 194
 if(/\b(?:pantalons?|trousers|pants)\b/.test(text)&&/\b(?:jambes? larges?|wide[- ]leg|palazzo|large|ample|loose|evase|flare)\b/.test(text))return 1071
 if(/\b(?:vestes?|jackets?|blousons?)\b/.test(text))return jacketKinds.find(([pattern])=>pattern.test(text))?.[1]??null
 return null
}

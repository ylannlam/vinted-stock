import {withMeasures} from './library.js'
import {tidyListingTitle} from './listingSettings.js'

const bundleSentence='Achat en lot possible, je fais un prix.'
const publishedCondition=condition=>{
  const label=condition?.trim()
  if(!label||label==='Neuf avec étiquette'||label==='Neuf sans étiquette')return 'Neuf'
  return label
}
const sizeValue=value=>{
  const size=String(value||'').replace(/\s+/g,' ').trim()||'M'
  return /^(?:[2-9]?x{0,4}[sl]|m)$/i.test(size)?size.toUpperCase():size
}
const sizeTag=size=>'#taille'+size.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'').toUpperCase()

export const listingTitleVersion=1
export const needsSearchTitle=writing=>Boolean(writing?.free_test&&writing.title_version!==listingTitleVersion)

// Keep complete phrases in priority order, reserving room for the label size.
export function searchTitleWords(groups,size){
  if(!Array.isArray(groups)||!groups.length||groups.length>5)throw Error('Titre incomplet.')
  const room=100-(' taille '+size).length
  const sizePattern=String(size).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
  const repeatedSize=new RegExp('\\btaille\\s+'+sizePattern+'(?=$|[\\s,;/])','gi')
  const fold=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\d]+/gu,' ').trim()
  let title=''
  for(const [index,group] of groups.entries()){
    if(typeof group!=='string')throw Error('Groupe de titre invalide.')
    const part=tidyListingTitle(group.replace(repeatedSize,' ').replace(/#[\p{L}\d_]+/gu,' ')
      .replace(/\b(?:shein|magnifique|splendide|sublime|superbe|tendance|must.have)\b/gi,' '))
      .replace(/^[\s,;:/–—-]+|[\s,;:/.!–—-]+$/g,'').trim()
    if(!index&&(!part||/^(?:article|produit|vêtement)(?:\s|$)/i.test(part)))throw Error('Type de pièce manquant.')
    if(!part||(' '+fold(title)+' ').includes(' '+fold(part)+' '))continue
    const next=title?title+' '+part:part
    if(next.length>room&&title)break
    title=next
  }
  if(!title)throw Error('Titre incomplet.')
  return title[0].toLocaleUpperCase('fr')+title.slice(1)
}

export function sizedTitle(base,size){
  const suffix=' taille '+size
  let title=tidyListingTitle(base)
  if(title.toLocaleLowerCase('fr').endsWith(suffix.toLocaleLowerCase('fr')))title=title.slice(0,-suffix.length).trimEnd()
  else title=title.replace(/\s+taille\s+(?:(?:[2-9]?x{0,4}[sl]|m|\d{1,3})(?:\s*\/\s*(?:[2-9]?x{0,4}[sl]|m|\d{1,3}))*|unique)$/i,'').trimEnd()
  const room=100-suffix.length
  let head=title
  if(head.length>room){
    head=head.slice(0,room)
    if(title[room]!==' ')head=head.replace(/\s+\S*$/,'')
    head=head.trimEnd()
  }
  if(!head||head.length<3)throw Error('Titre SEO incomplet.')
  return head+suffix
}

export function composeVintedSeo(parts,{size,condition,measures}={}){
  size=sizeValue(size)
  const sentences=parts?.sentences
  if(!Array.isArray(sentences)||sentences.length<2||sentences.length>3)throw Error('La bio doit contenir deux ou trois phrases.')
  const paragraph=sentences.map(s=>{
    if(typeof s!=='string'||s.trim().length<4||s.length>220||/[\n\r#|]/.test(s)||s.includes(bundleSentence))throw Error('Phrase de bio invalide.')
    const line=s.trim()
    if([...new Intl.Segmenter('fr',{granularity:'sentence'}).segment(line)].length!==1)throw Error('Une phrase par élément est attendue.')
    return /[.!?…]$/.test(line)?line:line+'.'
  }).join(' ')
  const normalize=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr')
 const garmentText=normalize([parts.title,paragraph].join(' '))
 const bridalDress=/\brobe(?:s)?\s+(?:de\s+mariee|nuptiale)\b/.test(garmentText)
 const tags=[],seen=new Set()
  for(const value of Array.isArray(parts.hashtags)?parts.hashtags:[]){
    if(typeof value!=='string')continue
    let tag=value.trim().replace(/^#/,'').normalize('NFC')
    if(!bridalDress&&/^(?:robes?demariees?|weddingdress(?:es)?|bridalgown)$/.test(normalize(tag))){
     if(!/\bmariage\b/.test(garmentText))continue
     tag='inviteemariage'
   }
   const key=tag.toLocaleLowerCase('fr')
    if(!/^[\p{L}\p{N}_]{2,45}$/u.test(tag)||/^taille(?:xxs|xs|s|m|l|xl|xxl|\d)/i.test(tag)||key===sizeTag(size).slice(1).toLowerCase()||seen.has(key))continue
    seen.add(key);tags.push('#'+tag)
    if(tags.length===15)break
  }
  if(tags.length!==15)throw Error('La génération doit fournir quinze hashtags distincts avant le hashtag de taille.')
  tags.push(sizeTag(size))
  const measurements=measures?.map(m=>m.name+' '+m.value).join(', ')??'sur demande'
  const line='Taille : '+size+' | État : '+publishedCondition(condition)+(measurements?' | Mesures : '+measurements:'')
  const description=[paragraph,bundleSentence,line,tags.join(' ')].join('\n\n')
  if(description.length>2000)throw Error('La bio dépasse la longueur acceptée par Vinted.')
  if(typeof parts.title!=='string'||parts.title.trim().length<3)throw Error('Titre SEO manquant.')
  return {title:sizedTitle(parts.title,size),description}
}

// Actualise uniquement les champs du gabarit, sans réécrire le texte édité à la main.
export function updateSeoDetails(fields,{size,condition,measures}){
  const match=fields.description?.match(/^Taille : ([^\n|]+?) \| État : ([^\n|]+?)(?: \| Mesures : ([^\n]+))?$/m)
  if(!match||!fields.description.includes(bundleSentence))return {}
  const nextSize=sizeValue(size===undefined?match[1]:size)
  const nextCondition=condition===undefined?match[2]:publishedCondition(condition)
  const sizeChanged=nextSize!==match[1]
  const measurements=measures?.map(m=>m.name+' '+m.value).join(', ')??(sizeChanged&&match[3]?'sur demande':match[3])
  const nextLine='Taille : '+nextSize+' | État : '+nextCondition+(measurements?' | Mesures : '+measurements:'')
  let description=fields.description.replace(match[0],()=>nextLine)
  if(sizeChanged)description=description.split(/\s+/).includes(sizeTag(match[1]))?description.replace(/#[\p{L}\p{N}_]+/gu,t=>t===sizeTag(match[1])?sizeTag(nextSize):t):description
  const previousSuffix=' taille '+match[1]
  if(sizeChanged&&fields.title?.endsWith(previousSuffix))return {title:sizedTitle(fields.title.slice(0,-previousSuffix.length),nextSize),description}
  return {description}
}

export function syncDraftMeasures(fields,facts,{sameArticle=true}={}){
  if(!facts||!fields.description?.trim())return {}
  // No catalogue measurements for this size: a block written by hand for this same size stays; any other is removed.
  if(!facts.measures?.length){
    const up=v=>String(v||'').trim().toUpperCase(),lineSize=fields.description.match(/^Taille : ([^\n|]+?) \|/m)?.[1]
    const same=label=>sameArticle&&(label?up(label)===up(facts.size):!!lineSize&&up(lineSize)===up(facts.size))
    const kept=fields.description.replace(/(?:^|\n)Mesures(?: \(taille ([^\n]+)\))?\s*:\s*\n(?:[–-] [^\n]+(?:\n|$))+/g,(block,label)=>same(label)?block:'\n').replace(/\n{3,}/g,'\n\n').trim()
    const adjusted=updateSeoDetails({...fields,description:kept},{size:facts.size})
    if(adjusted.description)return adjusted
    return kept!==fields.description.trim()?{description:kept}:{}
  }
  const previous=fields.description.replace(/(?:^|\n)Mesures(?: \(taille [^\n]+\))?\s*:\s*\n(?:[–-] [^\n]+(?:\n|$))+/g,'\n').trim()
  const adjusted=updateSeoDetails({...fields,description:previous},{size:facts.size,measures:facts.measures})
  if(adjusted.description)return adjusted
  return {description:withMeasures(previous,facts).replace(/\s*\|\s*Mesures\s*:\s*voir ci-dessous/gi,'').trim()}
}

const tagWords=[
  'robe','body','jupe','pantalon','short','chemise','chemisier','veste','manteau','pull','combinaison','bustier','corset','top','blouse','gilet','jean','ensemble','midi','mini','maxi','longue','courte','moulante','cintrée','évasée','ajustée','fluide','plissée','drapée','asymétrique','sirène','princesse','fendue','bretelles','bustier','décolleté','dentelle','satin','tulle','jacquard','velours','maille','côtelée','broderie','fleurie','sequins','paillettes','dos nu','col montant','col rond','col en v','manches longues','manches courtes','sans manches','bleu marine','bleu ciel','bordeaux','beige','noir','noire','bleu','bleue','blanc','blanche','vert','verte','rouge','rose','violet','violette','orange','marron','doré','dorée','argenté','argentée','écru','écrue','multicolore','soirée','cérémonie','bal','gala','casual','chic','bohème','y2k','vintage'
]
const fold=text=>String(text||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
export function listingHashtags(title,prose,colors=[]){
  const words=' '+fold([title,prose,...colors].join(' ')).replace(/[^a-z0-9]+/g,' ')+' '
  const found=tagWords.filter(word=>words.includes(' '+fold(word)+' ')).map(word=>fold(word).replace(/ /g,''))
  const kind=found[0]||'vetement'
  const occasion=words.includes(' mariage ')?[words.includes(' robe de mariee ')?'robedemariee':'inviteemariage']:[]
  const descriptors=found.slice(1).filter(w=>w!==kind)
  return [...new Set([kind,...occasion,...descriptors,...descriptors.map(w=>kind+w),
    'tenue','ideetenue','mode','style','look','dressing','vetement','habillement','garderobe','inspirationmode','inspirationlook','lookdujour','tenuedujour','modefrance','dressingmode','ideelook'])].slice(0,15)
}

// Annonce reprise d'une vente vue chez un concurrent : son titre n'est jamais recopié, et les tailles et mesures qu'elle donne
// sont toujours dans notre description.
const plain=value=>String(value||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/œ/g,'oe').replace(/(\d)[.,](\d)/g,'$1p$2').replace(/[^a-z0-9]+/g,' ').trim()
const small=new Set('a au aux avec d de des du en et l la le les ou par pour sans sur un une x'.split(' '))
const words=value=>plain(value).split(' ').filter(w=>w&&!small.has(w)).map(w=>w.length>3?w.replace(/[sx]$/,''):w)
// Le même titre, les mêmes mots dans un autre ordre, ou presque tous les mots en commun : c'est une copie.
export function copiedTitle(mine,theirs){
  const a=new Set(words(mine)),b=new Set(words(theirs))
  if(!a.size||!b.size)return false
  const shared=[...a].filter(w=>b.has(w)).length
  return shared/(a.size+b.size-shared)>=.7||b.size>3&&(' '+words(mine).join(' ')+' ').includes(' '+words(theirs).join(' ')+' ')
}
// Les mots du concurrent repris dans un titre refusé, sauf le nom de l'objet : ceux que l'IA doit remplacer.
const titleTokens=value=>String(value||'').split(/[^\p{L}\p{N}]+/u).filter(Boolean)
export function reusedWords(mine,theirs){
  const has=new Set(words(mine)),name=new Set(words(objectName(theirs)))
  return [...new Set(titleTokens(theirs).map(t=>t.toLocaleLowerCase('fr')).filter(t=>{const w=words(t)[0];return w&&!name.has(w)&&has.has(w)}))]
}
// Ce que l'objet est, d'après l'annonce vendue : le premier nom du titre, sans « superbe », « lot de 3 », ni couleur ; avec ce
// qui en change le sens (« porte manteau », « boucles d’oreilles », « sac à main »).
const before=new Set(('superbe magnifique splendide sublime joli jolie jolis jolies beau bel belle beaux belles tres grand grande grands grandes petit petite petits petites mini maxi nouveau nouvelle neuf neuve neufs neuves ancien ancienne original originale rare unique '+
  'vintage retro moderne design boheme deco decoratif decorative lot set ensemble kit pack paire piece pieces article objet vente vend vends adorable elegant elegante veritable authentique double simple '+
  'blanc blanche noir noire rouge bleu bleue vert verte jaune rose gris grise beige marron dore doree argente argentee orange violet violette multicolore creme').split(' '))
const compound=/^(?:porte|range|chauffe|abat|cache|repose|sous|presse|ouvre|essuie|p[èe]se|tire|lave|s[èe]che|coupe|casse|garde|serre|attrape|passe|couvre|dessus|dessous|mini|anti)$/iu
export function objectName(title){
  const list=String(title||'').split(/[^\p{L}\p{N}’'-]+/u).filter(Boolean),at=list.findIndex(t=>t.length>2&&!/\d/.test(t)&&words(t).length&&!before.has(plain(t)))
  if(at<0)return ''
  const word=i=>/^[\p{L}’'-]{3,}$/u.test(list[i]||'')?list[i]:'',link=list[at+1]||''
  const tail=compound.test(list[at])?word(at+1):/^d[’']\p{L}{3,}$/iu.test(link)?link:/^(?:de|à|a)$/i.test(link)?word(at+2)&&link+' '+word(at+2):''
  const found=(list[at]+(tail?' '+tail:'')).toLocaleLowerCase('fr')
  return compound.test(list[at])&&!tail?'':found.charAt(0).toLocaleUpperCase('fr')+found.slice(1)
}
// La matière de l'objet, jamais un tissu : dite dans le titre, ou annoncée par « Matière : ». « Effet bois » n'est pas du bois.
const matter='bois|bambou|rotin|osier|verre|cristal|céramique|porcelaine|faïence|grès|terre cuite|résine|métal|acier|inox|aluminium|laiton|cuivre|bronze|fer|marbre|pierre|plâtre|béton|plastique|acrylique|silicone|liège|papier|carton'
const inTitle=new RegExp('(?<!(?:effet|imitation|aspect|façon|faux|fausse|style|similis?)\\s+(?:de\\s+|en\\s+)?)(?<![\\p{L}])('+matter+')(?![\\p{L}])','iu')
const inText=new RegExp('mat(?:i[èe]re|[ée]riau)x?\\s*:\\s*('+matter+')(?![\\p{L}])','iu')
const clothesAisle=/^\s*(?:femmes?|hommes?|enfants?)(?![\p{L}])/iu
const side='hauteur|longueur|largeur|diamètre|profondeur|épaisseur',many='(?:\\s*(?:cm|mm))?\\s*[x×*]\\s*\\d+(?:[.,]\\d+)?'
const sizes=new RegExp('\\d+(?:[.,]\\d+)?(?:'+many+'){1,2}\\s*(?:cm|mm)(?![\\p{L}])','iu'),oneSide=new RegExp('('+side+')\\s*:?\\s*(?:environ\\s+)?(\\d+(?:[.,]\\d+)?\\s*(?:cm|mm|m))(?![\\p{L}])','iu')
// Titre de secours, écrit par le site quand celui de l'IA reste trop proche : ce que c'est, sa matière, sa couleur et sa mesure
// ou sa taille. Uniquement des faits de l'annonce. null : rien à dire de plus que le nom, ou toujours trop proche d'un titre
// interdit (avoid : les titres déjà pris pour cet article).
export function siteTitle({title,description='',category='',color='',size='',avoid=[]}){
  const name=objectName(title),clothes=clothesAisle.test(category),aisle=clothes?category.trim().match(/^\p{L}+/u)[0].toLocaleLowerCase('fr').replace(/s$/,''):''
  if(!name)return null
  const said=clothes?'':(String(title).match(inTitle)||String(description).match(inText))?.[1]?.toLocaleLowerCase('fr')
  const shades=String(color||'').split(/,|\/| et /).map(c=>c.trim().toLocaleLowerCase('fr')).filter(c=>/^[\p{L} -]{3,25}$/u.test(c)).slice(0,2).join(' et ')
  const all=clothes?'':soldFacts(description).map(f=>f.match(sizes)?.[0]||(m=>m&&m[1].toLocaleLowerCase('fr')+' '+m[2])(f.match(oneSide))).find(Boolean)||''
  const lot=String(title).match(/(?<![\p{L}])lot\s+de\s+(\d{1,2})(?!\d)/iu),worn=String(size||'').replace(/\s+/g,' ').trim()
  const fit=clothes&&/^[\p{L}\p{N} /.-]{1,15}$/u.test(worn)&&!/^(?:autre|taille unique)$/i.test(worn)?'taille '+worn:''
  const made=said?' en '+said:'',measure=all.replace(/\s+/g,' '),rest=[measure,fit,lot&&'lot de '+lot[1]].filter(Boolean),home=/^\s*maison/i.test(category)
  if(!made&&!shades&&!rest.length)return null
  const line=(start,...parts)=>[start,...parts].filter(Boolean).join(', ')
  const tries=[
    made&&shades?line(name+made,'coloris '+shades,...rest):line(name+made+(shades?' coloris '+shades:''),...rest),
    line(name+(home?' pour la maison':''),shades&&'teinte '+shades,...rest),
    line(name+made+(home?' pour décorer un intérieur':clothes?' pour '+aisle:' à offrir'),shades&&'couleur '+shades,...(rest.length>1?rest.slice(1):[])),
    line(name+(home?' d’intérieur':''),...rest),
  ]
  return tries.find(t=>t.length>=5&&t.length<=100&&![title,...avoid].some(other=>copiedTitle(t,other)))||null
}
// Douze mots de suite identiques : une phrase du vendeur a été reprise.
export function copiedPhrase(mine,theirs,run=12){
  const list=plain(mine).split(' '),source=' '+plain(theirs)+' '
  for(let i=0;i+run<=list.length;i++)if(source.includes(' '+list.slice(i,i+run).join(' ')+' '))return true
  return false
}
const unit='(?:cm|mm|m|kg|g|ml|cl|l|litres?|watts?|w|volts?|v|mah|pouces?)(?![\\p{L}])'
const measure=new RegExp('\\d\\s*[x×*]\\s*\\d|\\d\\s*'+unit,'iu')
// Les nombres d'un texte (« 13.5 » et « 13,5 » sont le même) : de quoi vérifier qu'une mesure y est, ou qu'elle est inventée.
const numbers=value=>new Set((String(value||'').match(/\d+(?:[.,]\d+)?/g)||[]).map(n=>String(Number(n.replace(',','.')))))
const measured=value=>{
  const found=String(value||'').match(new RegExp('\\d+(?:[.,]\\d+)?(?:\\s*'+unit+')?(?:\\s*[x×*]\\s*\\d+(?:[.,]\\d+)?(?:\\s*'+unit+')?)*','giu'))||[]
  return numbers(found.filter(t=>measure.test(t)).join(' '))
}
const label=fact=>plain(fact.split(':')[0]).replace(/s$/,'')
// Les lignes de l'annonce vendue qui donnent une mesure, sans décor ni promesse d'envoi : « Longueur : environ 38 cm ».
export function soldFacts(description,size=''){
  const facts=[],add=line=>{if(line&&!facts.some(f=>plain(f)===plain(line)||f.includes(':')&&line.includes(':')&&label(f)===label(line)))facts.push(line)}
  const said=String(size||'').replace(/\s+/g,' ').trim()
  if(said&&!/^autre$/i.test(said))add('Taille : '+said.slice(0,40))
  const text=String(description||'').replace(/#\S+/g,' ').replace(/[[\]]/g,'')
  for(const part of text.split(/[\n•·;✔✅]|\s\/\s|[.!?](?=\s+\p{Lu}|\s*$)/u)){
    const line=part.replace(/\p{Extended_Pictographic}|️/gu,' ').replace(/^[\s\-–—*›>]+/u,'').replace(/\s+/g,' ').replace(/(\d) ?Cm\b/g,'$1 cm').replace(/[\s.,]+$/,'').trim()
    if(!measure.test(line)||/€|\benvo[iy]|livraison|colis|\bprix\b/i.test(line))continue
    if(line.length<=140){add(line.charAt(0).toLocaleUpperCase('fr')+line.slice(1));continue}
    // Une longue phrase : seulement la mesure et les quelques mots qui la précèdent.
    for(const clause of line.split(/,\s+|\s+(?:avec|pour|et)\s+/))if(measure.test(clause)&&clause.length<=60)add(clause.trim().charAt(0).toLocaleUpperCase('fr')+clause.trim().slice(1))
  }
  return facts.slice(0,8)
}
// Notre description, avec toutes les mesures et la taille : celles que l'IA a oubliées sont ajoutées à la fin.
export function withFacts(description,facts){
  const have=measured(description),text=plain(description)
  const left=facts.filter(f=>/^taille :/i.test(f)?!(' '+text+' ').includes(' '+plain(f)+' '):![...measured(f)].every(n=>have.has(n)))
  return [String(description||'').trim(),left.join('\n')].filter(Boolean).join('\n\n')
}
// Une mesure écrite par l'IA qui n'est nulle part dans l'annonce vendue est inventée.
export const inventedMeasure=(mine,source)=>{const known=numbers(source);return [...measured(mine)].some(n=>!known.has(n))}
export const COPIED_TITLE='Titre trop proche de celui de l’annonce vendue'

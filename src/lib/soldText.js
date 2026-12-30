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

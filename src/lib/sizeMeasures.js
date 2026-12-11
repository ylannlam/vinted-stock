// Every listing must carry, in its bio, the garment measurements of its own size: either the block
// « Mesures (taille L) : » followed by « – Poitrine : 88 cm » lines (a block without size counts only when the
// bio's « Taille : L » line names the same size), or the line « Taille : L | État : … | Mesures : Poitrine 88 cm, … ».
// Body, model or parcel measurements never count, nor a value written for another size.
import {listingSizeLabel} from './library.js'
const norm=s=>String(s??'').normalize('NFKC').replace(/\s+/g,' ').trim().toUpperCase()
const value=/\d{1,3}(?:[.,]\d{1,2})?(?:\s*[-–à~]\s*\d{1,3}(?:[.,]\d{1,2})?)?\s*(?:cm|in|inch(?:es)?|pouces?)\b/i
const notGarment=/mannequin|corps|corporel|body|poids|weight|stature|model|colis|paquet|package|carton|emballage/i
const otherSize=(part,wanted)=>[...part.matchAll(/\btaille\s+([^\s:,]+)/gi)].some(m=>norm(m[1])!==wanted)
// Split on line breaks and on « , » followed by a word, never inside a decimal such as 170,5 cm.
const garmentValue=(text,wanted)=>String(text).split(/\n|,\s+(?=\p{L})/u).some(part=>value.test(part)&&!notGarment.test(part)&&!otherSize(part,wanted))
export function hasSizeMeasures(description,size){
  const text=String(description||''),wanted=norm(size)
  if(!wanted)return false
  const line=text.match(/^Taille : ([^\n|]+?) \| État : [^\n|]+?(?: \| Mesures : ([^\n]+))?$/m)
  if(line&&norm(line[1])!==wanted)return false
  for(const m of text.matchAll(/(?:^|\n)Mesures(?: \(taille ([^\n]+)\))?\s*:\s*\n((?:[–-] [^\n]+(?:\n|$))+)/g)){
    if(m[1]?norm(m[1])!==wanted:!line)continue
    if(garmentValue(m[2],wanted))return true
  }
  return !!(line?.[2]&&garmentValue(line[2],wanted))
}
export const MISSING_MEASURES='Mesures de la taille dans la bio'

// The Vinted size sent with the listing must be the article's size: « M / 38 / 10 » fits M, 38 or « M (FR 38) », never S.
export function vintedSizeMatches(sizes,sizeId,sizeText){
  const chosen=(sizes||[]).find(s=>s.id===sizeId)
  if(!chosen?.title||!String(sizeText||'').trim())return true
  const tokens=s=>String(s).normalize('NFKC').toUpperCase().replace(/[()]/g,' ').split(/[\s/]+/).filter(t=>t&&!['FR','EU','TAILLE'].includes(t))
  const wanted=new Set([...tokens(sizeText),...tokens(listingSizeLabel(sizeText))])
  return tokens(chosen.title).some(t=>wanted.has(t))
}
export const WRONG_VINTED_SIZE='Taille Vinted différente de la taille de l’article'

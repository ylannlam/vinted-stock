// Ce que le robot des Concurrents ne relève plus (consigne de l'utilisateur, 01/01/2027) : il se trompait trop sur les
// chaussures et les sacs.
//   chaussures   aucune
//   sacs         seulement sans vraie marque et avec au moins 30 favoris ; un sac qu'il a déjà vendu lui-même reste
//   bijoux       seulement sans vraie marque
// Une vraie marque n'est pas du drop. Les vêtements et les autres objets ne sont pas concernés.
// Rien n'est effacé : une vente déjà relevée reste dans la base, elle n'est plus montrée, ni cherchée sur Temu, ni reprise
// comme idée de recherche. Changer la règle ici la fait revenir.
import {rivalType} from '../src/lib/rivalCategory.js'
import {brandOf,plain,titleKey} from './drop-score.js'
import {isClothing} from './rival-phone.js'
import {readAll,readParts} from './paged-read.js'
import {soldInOrders} from './sold-drops.js'

// bagLikes : les favoris qu'il faut à un sac. own : durée de vie de la liste des sacs déjà vendus, relue au plus à ce rythme.
export const wantedPace={bagLikes:30,own:600000}
const checked=r=>{if(r.error)throw r.error;return r.data}
const flat=t=>plain(t).replace(/œ/g,'oe').replace(/[^a-z0-9&]+/g,' ').trim()
const crumbs=item=>(Array.isArray(item?.category)?item.category:[]).map(flat).filter(Boolean)

// Le type « Sacs et accessoires » mêle les sacs aux ceintures, montres et foulards : seul un vrai sac est concerné. La rubrique
// Vinted le dit ; sinon le titre, quand le sac y est nommé avant tout autre accessoire (« bijou de sac » reste un bijou de sac).
const bagWord=/\b(?:sacs?|sacoches?|pochettes?|cabas|tote bags?|besaces?|cartables?|valises?|bagages?|bagagerie)\b/
const otherWord=/\b(?:ceintures?|echarpes?|foulards?|bonnets?|chapeaux?|casquettes?|berets?|gants?|moufles?|lunettes?|montres?|parapluies?|barrettes?|chouchous?|serre tetes?|bandeaux?|pinces?|chales?|etoles?|cravates?|noeuds? papillons?|eventails?|chaussettes?|snoods?|cagoules?|portefeuilles?|porte ?monnaies?|porte ?feuilles?|porte cartes?|porte cles?|porte passeports?|trousses?|vanity|charms?|bijoux?)\b/
export function isBag(item){
  if(rivalType(item,'articles')!=='bags')return false
  if(crumbs(item).some(c=>bagWord.test(c)))return true
  const title=flat(item?.title),at=title.search(bagWord),other=title.search(otherWord)
  return at>=0&&(other<0||at<other)
}

// Une vraie marque : celle du champ « marque » de l'annonce, ou un grand nom écrit dans le titre. SHEIN, Temu et les marques
// inventées n'en sont pas : c'est justement du drop. « style Dior », « compatible Pandora » ne sont pas la marque non plus.
const shops=/^(?:shein|temu|aliexpress|ali express|amazon|wish)$/
const more=new Set(('coach|kate spade|furla|hermes|celine|saint laurent|yves saint laurent|ysl|balenciaga|fendi|versace|valentino|givenchy|chloe|bottega veneta|loewe|miu miu|jacquemus|polene|vanessa bruno|nat & nin|'+
  'eastpak|kipling|herschel|fjallraven|samsonite|delsey|david jones|lollipops|mac douglas|texier|paquetage|marc jacobs|karl lagerfeld|liu jo|pinko|steve madden|ted lapidus|pierre cardin|emporio armani|armani exchange|'+
  'love moschino|moschino|coccinelle|rouje|cluse|cartier|tiffany & co|tiffany|thomas sabo|agatha|histoire d or|maty|cleor|julien d orcel|marc orian|dinh van|mauboussin|messika|chopard|bulgari|bvlgari|van cleef & arpels|'+
  'apm monaco|gas bijoux|les nereides|satellite|reminiscence|zag bijoux|daniel wellington|ice watch|balabooste|nature bijoux|morellato|pilgrim|mya bay|hipanema|claire s|lovisa|bijou brigitte|stroili|pdpaola|ana luisa|'+
  'aurelie bidermann|lanvin|fred|tous|swatch|tissot|festina|lotus|seiko|citizen|rolex|omega|tag heuer|guess jeans|michael michael kors|tory burch|see by chloe|sonia rykiel|lulu castagnette|little marcel|hexagona|'+
  'arthur & aston|katana|gerard henon|etrier|fuchsia|mila louise|nanucci|six|parfois|accessorize|stradivarius|jonak|bocage|san marina|kickers|skechers|asics|ugg|veja|le temps des cerises').split('|'))
const loud=new RegExp('\\b(?:louis vuitton|vuitton|gucci|prada|dior|chanel|hermes|cartier|balenciaga|fendi|versace|givenchy|burberry|saint laurent|ysl|bottega veneta|michael kors|longchamp|lancaster|lancel|le tanneur|desigual|'+
  'guess|coach|kate spade|furla|marc jacobs|karl lagerfeld|liu jo|pinko|moschino|armani|hugo boss|calvin klein|tommy hilfiger|ralph lauren|lacoste|zadig & voltaire|zadig voltaire|sezane|vanessa bruno|eastpak|kipling|'+
  'samsonite|delsey|david jones|lollipops|mac douglas|pandora|swarovski|thomas sabo|histoire d or|mauboussin|messika|chopard|bulgari|bvlgari|van cleef|apm monaco|gas bijoux|les nereides|daniel wellington|ice watch|'+
  'fossil|swatch|tissot|festina|seiko|rolex|casio|nike|adidas|puma|new balance|converse|zara|primark|h&m|the kooples|sandro|maje|ba&sh|dr martens|birkenstock|timberland|ugg|skechers|asics|veja)\\b','g')
const hedge=/\b(?:style|type|compatibles?|inspi\w*|facon|genre|dupe|imitation|esprit)\b/,nextTo=/\b(?:pour|comme)(?: (?:bracelets?|colliers?|montres?|sacs?))? $/
const named=text=>[...text.matchAll(loud)].some(m=>{const before=text.slice(0,m.index);return !hedge.test(before)&&!nextTo.test(before)})
export function realBrand(item){
  const brand=flat(item?.brand)
  if(brand&&!shops.test(brand)&&(brandOf(brand)||brandOf(item.brand)||more.has(brand)||named(brand)))return true
  return named(flat(item?.title))
}

// Pourquoi une annonce n'est plus relevée : « shoes », « brand » (bijou de marque), « bag » (sac de marque, ou pas assez aimé).
// « ok » : elle reste. Un vêtement reste toujours, sauf si son titre ne nomme qu'une chaussure (« bottes en jean »).
export function verdict(item){
  if(!item)return 'ok'
  const path=crumbs(item)
  if(path.some(c=>/\bchaussures?\b/.test(c)))return 'shoes'
  if(isClothing(item)&&(path.length||rivalType(item,'clothes')!=='other'))return 'ok'
  const type=rivalType(item,'articles')
  if(type==='shoes')return 'shoes'
  if(type==='jewelry')return realBrand(item)?'brand':'ok'
  if(!isBag(item))return 'ok'
  return !realBrand(item)&&(item.likes||0)>=wantedPace.bagLikes?'ok':'bag'
}
// own(item) : ce sac, l'utilisateur l'a déjà vendu lui-même.
export const wanted=(item,own)=>{const v=verdict(item);return v==='ok'||v==='bag'&&!!own&&own(item)===true}
// Une recherche de chaussures ne sert plus à rien ; une recherche de bijoux compte pour la part réservée aux bijoux.
export const searchable=q=>verdict({title:q})!=='shoes'
export const isJewel=q=>rivalType({title:q},'articles')==='jewelry'

// Les sacs que l'utilisateur a déjà vendus : ses annonces reprises d'un concurrent (fields.drop), en ligne puis vendues.
// Rend own(item), ou null s'il n'en a vendu aucun. Le sac vendu par un autre concurrent sous presque le même titre compte aussi.
const same=(a,b)=>{const n=a.filter(w=>b.includes(w)).length;return a.length>=3&&b.length>=3&&n>=3&&n/Math.min(a.length,b.length)>=.75}
const lists=new WeakMap()
export async function soldBags(db,now=Date.now()){
  const known=lists.get(db)
  if(known&&now-known.at<wantedPace.own)return known.own
  const rows=await readAll(()=>db.from('listing_drafts').select('vinted_id,sale:fields->drop->>sale,sold:fields->drop->>sold,title:fields->>title').eq('state','published').not('fields->>drop','is',null).order('id'))
  const bags=rows.filter(r=>r.vinted_id&&(isBag({title:r.sold})||isBag({title:r.title}))),ids=[...new Set(bags.map(r=>String(r.vinted_id)))]
  let own=null
  if(ids.length){
    const items=(await readParts(ids,part=>db.from('scalency_records').select('remote_id,payload').eq('kind','items').in('remote_id',part).then(checked))).flat()
    const gone=new Set([...items.filter(r=>r.payload?.sold===true).map(r=>String(r.remote_id)),...await soldInOrders(db,ids)])
    const mine=bags.filter(r=>gone.has(String(r.vinted_id))),sales=new Set(mine.map(r=>String(r.sale||'')).filter(Boolean)),keys=mine.map(r=>titleKey(r.sold)).filter(k=>k.length>=3)
    if(mine.length)own=item=>sales.has(String(item?.id))||keys.some(k=>same(k,titleKey(item?.title)))
  }
  lists.set(db,{at:now,own})
  return own
}

// Les journaux de vente sans ce que la consigne écarte. La liste des sacs déjà vendus n'est lue que si un sac en dépend ; sa
// lecture en panne ne cache aucune autre vente.
export async function keepWanted(db,logs,read=soldBags){
  const sales=logs.flatMap(l=>Array.isArray(l?.sold)?l.sold:[]),out=new Map(sales.map(i=>[i,verdict(i)]).filter(([,v])=>v!=='ok'))
  if(!out.size)return logs
  const own=[...out.values()].includes('bag')?await read(db).catch(error=>{console.warn('sold_bags_failed',{code:error?.code||'unknown'});return null}):null
  return logs.map(l=>Array.isArray(l?.sold)&&l.sold.some(i=>out.has(i))?{...l,sold:l.sold.filter(i=>!out.has(i)||out.get(i)==='bag'&&!!own&&own(i)===true)}:l)
}

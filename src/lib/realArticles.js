import {vintedSizeMatches,WRONG_VINTED_SIZE} from './sizeMeasures.js'

// Un article réel est à l'utilisateur : une seule pièce, sa vraie marque, son vrai état. Sa référence commence par REEL-
// et le suit jusqu'à la vente : il n'est donc jamais racheté sur SHEIN.
export const realPrefix='REEL-'
export const isRealSku=sku=>/^REEL-/i.test(String(sku||'').trim())
export const realSku=id=>realPrefix+String(id).replace(/-/g,'').slice(0,10).toUpperCase()
export const realConditions=['Neuf avec étiquette','Neuf sans étiquette','Très bon état','Bon état','Satisfaisant']
export const parcelSizes=['Petit','Moyen','Grand']

const line=v=>String(v||'').replace(/\s+/g,' ').trim()
const has=(text,word)=>!word||text.toLocaleLowerCase('fr').includes(word.toLocaleLowerCase('fr'))
export function realText({what,brand,condition,notes},{size,color}){
  const name=line(what),mark=line(brand),head=name.charAt(0).toLocaleUpperCase('fr')+name.slice(1)+(has(name,mark)?'':' '+mark)
  const title=(head+(size?' taille '+size:'')).slice(0,100).trim()
  const facts=[size&&'Taille : '+size,mark?'Marque : '+mark:'',color&&'Couleur : '+color,'État : '+condition].filter(Boolean)
  const description=[head+'.',facts.join('\n'),String(notes||'').trim(),'N’hésite pas à me poser tes questions.'].filter(Boolean).join('\n\n')
  return {title,description}
}
export function realIssues(fields,options,photos=1){
  const missing=[],real=fields.real||{}
  if(!photos)missing.push('Photos')
  if(!(Number(fields.price)>0))missing.push('Prix')
  if(!(fields.title?.trim().length>=5))missing.push('Titre')
  if(!(fields.description?.trim().length>=5))missing.push('Description')
  else{
    const said=fields.description.match(/(?:^|\n)[ÉE]tat\s*:\s*([^\n|]+)/i)?.[1].trim()
    if(said&&said!==real.condition)missing.push('État écrit dans le texte différent de « '+real.condition+' »')
  }
  if(!fields.catalog_id||options?.catalog?.id!==fields.catalog_id){missing.push('Catégorie Vinted');return missing}
  if(!options.conditions?.length){missing.push('Une catégorie Vinted plus précise');return missing}
  if(!options.conditions.some(c=>c.id===fields.status_id))missing.push('État « '+real.condition+' » indisponible dans cette catégorie')
  const sizes=(options.size_groups||[]).flatMap(g=>g.sizes||[])
  if(sizes.length&&!sizes.some(s=>s.id===fields.size_id))missing.push('Taille Vinted')
  else if(!vintedSizeMatches(sizes,fields.size_id,fields.size_text))missing.push(WRONG_VINTED_SIZE)
  if(!fields.color_ids?.length)missing.push('Couleur')
  if(options.package_sizes?.length&&!options.package_sizes.some(p=>p.id===fields.package_size_id))missing.push('Taille du colis')
  for(const a of options.attributes||[])if(a.required&&!fields.item_attributes?.some(x=>x.code===a.code&&x.ids?.length))missing.push(a.title||a.code)
  return missing
}

const parisDay=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris'}).format(new Date(value))
const dayNumber=day=>Date.parse(day+'T00:00:00Z')/86400000
export const sentStates=['preparing','scheduled','published']
const sentAt=r=>r.published_at||r.scheduled_at||r.updated_at
// Où en est un compte neuf : annonces parties, jour du démarrage, et « prêt » une fois l'objectif en ligne et les 2 jours passés.
export function startProgress(rows,target,now=Date.now()){
  const sent=rows.filter(r=>sentStates.includes(r.state)),online=sent.filter(r=>r.state==='published').length
  const days=sent.map(r=>parisDay(sentAt(r))).sort(),today=parisDay(now)
  const day=days.length?Math.max(0,dayNumber(today)-dayNumber(days[0])+1):0
  return {sent:sent.length,online,day,today:days.filter(d=>d===today).length,ready:online>=target&&day>2}
}

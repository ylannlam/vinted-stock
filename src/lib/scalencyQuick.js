export const vintedCondition='Très bon état'
export const bioCondition='Neuf'
// Un compte sans marque enregistrée publie en « Sans marque », sans rien régler.
export const noBrand='Sans marque'
// A draft left without a brand counts as « Sans marque », and so does Vinted's own « Sans marque » entry (n° 1) picked in the studio.
// Every draft is sent as « Sans marque », so a brand left on an older draft no longer blocks it.
export const sameBrand=(fields,brand)=>brand===noBrand
  ?true
  :!fields.brand_id&&fields.brand_title===brand

export function accountBrandIssue(fields,expected){
  const actual=fields.brand_title|| (fields.brand_id?'n° '+fields.brand_id:'')
  if(!expected)return 'Vérifie la marque configurée pour ce compte.'
  if(!actual)return 'Marque absente du brouillon. Ce compte utilise « '+expected+' ».'
  if(actual!==expected)return 'Ce brouillon indique « '+actual+' ». Ce compte utilise « '+expected+' ».'
  if(fields.brand_id)return 'Pour ce compte, utilise la marque « '+expected+' » enregistrée dans ses réglages.'
  return 'La marque correspond à « '+expected+' ». Enregistre la fiche pour la revérifier.'
}

export function conditionForCatalog(options){
  return options?.conditions?.find(c=>(c.title||c.name)===vintedCondition)?.id??null
}

export function withBioCondition(fields){
  let description=fields.description||''
  if(description.trim()){
    const label=/(^|\|\s*|\n)[ÉE]tat\s*:\s*[^|\r\n]+/i
    if(label.test(description))description=description.replace(label,(_,prefix)=>prefix+'État : '+bioCondition+(prefix.includes('|')?' ':'')).trimEnd()
    else {
      const tags=description.search(/(?:^|\n)\s*#[\p{L}\p{N}_]+/u)
      description=tags<0?description.trimEnd()+'\n\nÉtat : '+bioCondition:description.slice(0,tags).trimEnd()+'\n\nÉtat : '+bioCondition+'\n\n'+description.slice(tags).trimStart()
    }
  }
  return {...fields,seo_condition:bioCondition,description}
}

// Identifiants des couleurs du catalogue Vinted français.
export const listingColors=Object.entries({
  1:'Noir',2:'Marron',3:'Gris',4:'Beige',5:'Rose',6:'Violet',7:'Rouge',8:'Jaune',9:'Bleu',10:'Vert',11:'Orange',12:'Blanc',13:'Argenté',14:'Doré',15:'Multicolore',16:'Kaki',17:'Turquoise',20:'Crème',21:'Abricot',22:'Corail',23:'Bordeaux',24:'Vieux rose',25:'Lilas',26:'Bleu clair',27:'Bleu marine',28:'Vert foncé',29:'Moutarde',30:'Menthe',32:'Transparent'
}).map(([id,title])=>({id:Number(id),title}))

import {hasSizeMeasures,MISSING_MEASURES,vintedSizeMatches,WRONG_VINTED_SIZE} from './sizeMeasures.js'
export {hasSizeMeasures,MISSING_MEASURES,vintedSizeMatches,WRONG_VINTED_SIZE}
export function quickIssues(fields,options){
  const missing=[]
  if(!fields.account_id)missing.push('Compte Vinted')
  if(!(Number(fields.price)>0))missing.push('Prix')
  if(!fields.title?.trim())missing.push('Titre')
  if(!fields.description?.trim())missing.push('Bio')
  else if(!hasSizeMeasures(fields.description,fields.size_text))missing.push(MISSING_MEASURES)
  const categoryValid=!!fields.catalog_id && options?.catalog?.id===fields.catalog_id && !options.offline
  const categoryHasOptions=categoryValid && !!(options.conditions?.length||options.package_sizes?.length)
  if(!categoryValid)missing.push('Catégorie Vinted')
  else if(!categoryHasOptions)missing.push('Choisis une catégorie Vinted plus précise')
  if(categoryHasOptions&&!options.conditions?.some(c=>c.id===fields.status_id))missing.push('État')
  if(options?.size_groups?.some(g=>g.sizes?.length)&&!options.size_groups.some(g=>g.sizes?.some(s=>s.id===fields.size_id)))missing.push('Taille sur l’étiquette')
  else if(!vintedSizeMatches(options?.size_groups?.flatMap(g=>g.sizes||[]),fields.size_id,fields.size_text))missing.push(WRONG_VINTED_SIZE)
  if(!fields.color_ids?.length||fields.color_ids.some(id=>!listingColors.some(c=>c.id===id)))missing.push('Couleur')
  if(categoryHasOptions&&(!fields.package_size_id||!options.package_sizes?.some(p=>p.id===fields.package_size_id&&p.title.toLowerCase()==='petit')))missing.push('Petit colis indisponible pour cette catégorie')
  for(const a of options?.attributes||[])if(a.required&&!fields.item_attributes?.some(x=>x.code===a.code&&x.ids?.length&&x.ids.every(id=>a.options?.some(o=>o.id===id))))missing.push(a.title||a.code)
  return missing
}

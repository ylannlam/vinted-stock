import {vintedSizeMatches,WRONG_VINTED_SIZE} from './sizeMeasures.js'
import {copiedTitle,COPIED_TITLE} from './soldText.js'

// Un article réel est à l'utilisateur : une seule pièce, sa vraie marque, son vrai état. Sa référence commence par REEL-
// et le suit jusqu'à la vente : il n'est donc jamais racheté sur SHEIN.
export const realPrefix='REEL-'
export const isRealSku=sku=>/^REEL-/i.test(String(sku||'').trim())
export const realSku=id=>realPrefix+String(id).replace(/-/g,'').slice(0,10).toUpperCase()
export const realConditions=['Neuf avec étiquette','Neuf sans étiquette','Très bon état','Bon état','Satisfaisant']
// Toujours le petit colis. Une catégorie qui ne l'accepte pas (gros objets : 5, 10, 20 kg) est une catégorie mal choisie.
export const realParcel='Petit'
export const smallParcel=options=>options?.package_sizes?.find(p=>String(p.title||p.name).trim().toLowerCase()==='petit')?.id??null
// Un article « Temu » reprend un article vendu par un concurrent : il n'est pas chez l'utilisateur, qui le commande sur Temu
// une fois vendu. Sa référence commence par TEMU- : jamais au panier SHEIN. Il part sur n'importe quel compte normal.
export const dropPrefix='TEMU-'
export const isDropSku=sku=>/^TEMU-/i.test(String(sku||'').trim())
export const dropSku=id=>dropPrefix+String(id).replace(/-/g,'').slice(0,10).toUpperCase()
// Où l'acheter : le lien gardé avec l'annonce, chez Temu ou chez SHEIN. Toute autre adresse est refusée.
export function dropLink(value){
  try{
    const u=new URL(String(value||'').trim()),name=/(?:^|\.)temu\.com$/i.test(u.hostname)?'Temu':/(?:^|\.)shein\.com$/i.test(u.hostname)?'SHEIN':''
    return name&&u.protocol==='https:'&&!u.port&&!u.username?{name,url:u.href}:null
  }catch{return null}
}
// Son colis : le plus petit que la catégorie accepte (un objet n'entre pas toujours dans un petit colis). Il reste modifiable.
export function dropParcel(options){
  const sizes=options?.package_sizes||[],name=p=>String(p.title||p.name).trim().toLowerCase()
  return (['petit','moyen','grand'].map(t=>sizes.find(p=>name(p)===t)).find(Boolean)||sizes[0])?.id??null
}
// Ses photos sont créées à partir de deux sources, et de rien d'autre : la photo du produit chez Temu ou SHEIN, et les photos de
// l'annonce vendue sur Vinted. Une adresse refusée rend ''.
export const vintedPhoto=value=>{try{const u=new URL(String(value||'').trim());return u.protocol==='https:'&&!u.port&&!u.username&&/(^|\.)vinted\.net$/i.test(u.hostname)?u.href.slice(0,500):''}catch{return ''}}
export const temuPhoto=value=>{try{const u=new URL(String(value||'').trim());return u.protocol==='https:'&&u.hostname==='img.kwcdn.com'&&!u.port&&!u.username&&/^\/product\/[A-Za-z0-9/_.-]{5,200}\.(?:jpe?g|png|webp)$/i.test(u.pathname)?u.origin+u.pathname:''}catch{return ''}}
// La photo du produit chez SHEIN, et la photo du fournisseur, quel qu'il soit.
export const sheinPhoto=value=>{try{const u=new URL(String(value||'').trim().replace(/^\/\//,'https://'));return u.protocol==='https:'&&u.hostname==='img.ltwebstatic.com'&&!u.port&&!u.username&&/^\/[A-Za-z0-9/_.-]{5,250}\.(?:jpe?g|png|webp)$/i.test(u.pathname)?u.origin+u.pathname:''}catch{return ''}}
export const supplierPhoto=value=>temuPhoto(value)||sheinPhoto(value)
// Jusqu'à 3 photos de l'annonce vendue servent d'inspiration : au-delà, ChatGPT s'y perd.
export const dropInspirations=3
// shots : combien d'images créer pour notre annonce. Autant que l'annonce vendue avait de photos, trois au plus (sa consigne du
// 02/01/2027 : « si le concurrent a vendu avec 1 image on fait pareil »). Absent : sa fiche n'a pas été lue, on ne sait pas.
export const dropShotsMax=3
const valid=photos=>[...new Set((Array.isArray(photos)?photos.slice(0,20):[]).map(vintedPhoto).filter(Boolean))]
export const soldShots=photos=>Math.min(dropShotsMax,valid(photos).length)
export function dropSource(value){
  const temu=supplierPhoto(value?.temu),sold=valid(value?.sold).slice(0,dropInspirations),shots=Number.isInteger(value?.shots)&&value.shots>=1&&value.shots<=dropShotsMax?value.shots:0
  return {...(temu?{temu}:{}),sold,...(shots?{shots}:{})}
}

// Figurines : Vinted demande une taille dans ces catégories (la liste des tailles d'enfant), alors qu'elles n'en ont pas.
// « Taille unique » est choisie d'office. Ailleurs (robe, déguisement d'enfant), la taille reste à indiquer.
const figurines=1730
export const isOneSize=value=>/^taille unique$/i.test(String(value||'').trim())
export function oneSize(fields,options){
  const unique=(options?.size_groups||[]).flatMap(g=>g.sizes||[]).find(s=>isOneSize(s.title))
  const figurine=options?.ancestors?.some(a=>Number(a.id)===figurines)||/(?:^|[^\p{L}])figurines?(?![\p{L}])/iu.test((fields.real?.what||'')+' '+(options?.catalog?.title||''))
  return unique&&figurine?unique.id:null
}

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
  // Le titre du concurrent recopié peut faire bannir le compte : l'annonce ne part pas tant qu'il n'est pas réécrit.
  else if(fields.drop?.sold&&copiedTitle(fields.title,fields.drop.sold))missing.push(COPIED_TITLE)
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
  if(fields.drop){if(options.package_sizes?.length&&!options.package_sizes.some(p=>p.id===fields.package_size_id))missing.push('Format du colis')}
  else if(options.package_sizes?.length&&!smallParcel(options))missing.push('Autre catégorie Vinted (« '+(options.catalog.title||'celle-ci')+' » n’accepte pas le petit colis)')
  for(const a of options.attributes||[])if(a.required&&!fields.item_attributes?.some(x=>x.code===a.code&&x.ids?.length))missing.push(a.title||a.code)
  return missing
}

const parisDay=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris'}).format(new Date(value))
const dayNumber=day=>Date.parse(day+'T00:00:00Z')/86400000
// Un compte bloqué pour de bon ne publiera plus : ses annonces encore en attente reviennent dans la réserve.
export const lostAccount=kind=>['banned','temporary','blocked'].includes(kind)

// Les 2 jours d'un démarrage : 1 puis 1 annonce, ou 2 puis 1.
const layout={2:[[0,'18:30'],[1,'18:30']],3:[[0,'12:30'],[0,'18:30'],[1,'18:30']]}
export const slotKey=(target,i)=>target+'-'+i
// La première annonce à partir n'attend pas l'heure du soir : une minute au hasard, 5 à 30 min après.
export function soonAt(now=new Date(),random=Math.random){return new Date(Math.ceil((now.getTime()+(5+random()*24)*60000)/60000)*60000)}
// Heures proposées pour les annonces qui restent à programmer. last : la dernière annonce déjà partie ou programmée.
export function startSlots({target,sent,last},hours={},now=new Date(),random=Math.random){
  const plan=layout[target]||layout[2],rest=plan.slice(sent)
  if(!rest.length)return []
  const at=(day,hour)=>{const d=new Date(now);d.setDate(d.getDate()+day);const [h,m]=hour.split(':');d.setHours(Number(h),Number(m),0,0);return d}
  const first=rest[0][0],hour=i=>/^\d\d:\d\d$/.test(hours[slotKey(target,i)]||'')?hours[slotKey(target,i)]:plan[i][1]
  // Une annonce déjà partie ou prévue aujourd'hui, ou plus tard : la suivante garde son heure habituelle.
  if(!sent||last&&dayNumber(parisDay(last))<dayNumber(parisDay(now))){
    const start=soonAt(now,random)
    return rest.map(([day],i)=>{
      const key=slotKey(target,sent+i)
      if(!i)return {key,at:start,soon:true}
      const usual=at(day-first,hour(sent+i))
      // Deux annonces le même jour restent à 2 h d'écart au moins, sinon la deuxième part le lendemain midi.
      return {key,at:usual-start>=2*3600000?usual:at(day-first+1,plan[0][1])}
    })
  }
  let base=0
  if(last){
    const midnight=d=>{const x=new Date(d);x.setHours(0,0,0,0);return x},gap=Math.round((midnight(last)-midnight(now))/86400000)
    base=Math.max(0,gap+(first>plan[sent-1][0]?1:0))
  }
  while(at(base,hour(sent))-now<10*60000)base++
  return rest.map(([day],i)=>({key:slotKey(target,sent+i),at:at(base+day-first,hour(sent+i))}))
}
// Tous les comptes neufs d'un coup. Réserve trop courte : chaque compte reçoit sa première annonce avant qu'un autre ait sa
// deuxième, et le plus ancien article part d'abord. Un compte bloqué ou déjà servi ne reçoit rien.
export const needing=accounts=>accounts.filter(a=>!a.blocked&&a.sent<a.target)
export function spread(accounts,ready){
  const list=needing(accounts),got=new Map(list.map(a=>[a.id,[]])),queue=[...ready]
  const turns=list.flatMap((a,i)=>Array.from({length:a.target-a.sent},(_,n)=>({id:a.id,rank:a.sent+n,i}))).sort((x,y)=>x.rank-y.rank||x.i-y.i)
  for(const turn of turns){if(!queue.length)break;got.get(turn.id).push(queue.shift())}
  return list.map(account=>({account,articles:got.get(account.id)}))
}
export const sentStates=['preparing','scheduled','published']
const sentAt=r=>r.published_at||r.scheduled_at||r.updated_at
// Où en est un compte neuf : annonces parties, jour du démarrage, et « prêt » une fois l'objectif en ligne et les 2 jours passés.
export function startProgress(rows,target,now=Date.now()){
  const sent=rows.filter(r=>sentStates.includes(r.state)),online=sent.filter(r=>r.state==='published').length
  const days=sent.map(r=>parisDay(sentAt(r))).sort(),today=parisDay(now)
  const day=days.length?Math.max(0,dayNumber(today)-dayNumber(days[0])+1):0
  const next=sent.filter(r=>r.state==='scheduled'&&r.scheduled_at).map(r=>r.scheduled_at).sort()[0]||null
  return {sent:sent.length,online,next,day,today:days.filter(d=>d===today).length,ready:online>=target&&day>2}
}
// Sous « 1 sur 2 en ligne » : ce qui est programmé et pour quand, ou ce qui reste à programmer.
export function waitingText({sent,online,target,next},now=Date.now()){
  const waiting=sent-online,left=target-sent,s=n=>n>1?'s':''
  if(waiting<1)return left>0?left+' à programmer':''
  if(!next||Date.parse(next)<=now)return waiting+' en attente d’envoi'
  const gap=dayNumber(parisDay(next))-dayNumber(parisDay(now)),show=o=>new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',...o}).format(new Date(next))
  const day=gap===0?'aujourd’hui':gap===1?'demain':'le '+show({day:'numeric',month:'short'})
  return waiting+' programmée'+s(waiting)+(waiting>1?', la prochaine ':' ')+day+' à '+show({hour:'2-digit',minute:'2-digit'}).replace(':',' h ')
}

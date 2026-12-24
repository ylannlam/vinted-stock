import {STAGES} from './fulfillment.js'
import {fieldLabels} from './workspace.js'

const accountStates={actif:'Actif',en_preparation:'En préparation',banni_temp:'Banni temporairement',banni_def:'Banni définitivement',suspendu:'Suspendu'}
const creationStages={post1:'Jour 1',post2:'Jour 2',wait:'Jour 3',ready:'Prêt',blocked:'Bloqué'}
const itemStates={en_stock:'En stock',a_recevoir:'À recevoir',vendu:'À envoyer',envoye:'Envoyé',en_attente:'En attente',recue:'Reçue'}
const names={statut:accountStates,creation_stage:creationStages,status:itemStates,stage:Object.fromEntries(STAGES.map(s=>[s.id,s.label]))}
const id=/^[0-9a-f]{8}-[0-9a-f-]{27}$/i,instant=/^\d{4}-\d\d-\d\dT\d\d:\d\d/
const empty=v=>v==null||v===''
const plain=v=>empty(v)?'':String(v)
function text(key,v){
  if(empty(v))return '—'
  if(typeof v==='boolean')return v?'Oui':'Non'
  if(names[key]?.[v])return names[key][v]
  if(id.test(v))return 'autre élément'
  if(instant.test(v))return new Date(v).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})
  return String(v)
}
// Ce qui a changé, en français. À la création, seules les valeurs remplies ; un champ vide resté vide ne dit rien.
export function changeLines(row){
  return Object.entries(row.changes||{}).filter(([,c])=>plain(c.before)!==plain(c.after)).map(([key,c])=>{
    const label=fieldLabels[key]||key.replaceAll('_',' ')
    if(id.test(c.after||'')||id.test(c.before||''))return label+' : '+(empty(c.after)?'retiré':empty(c.before)?'choisi':'changé')
    return label+' : '+(empty(c.before)?text(key,c.after):text(key,c.before)+' → '+text(key,c.after))
  }).filter(line=>row.action!=='created'||!/ : (Non|—|0)$/.test(line))
}
const kinds={vinted_accounts:'Compte',items:'Article de stock',commandes:'Commande de stock',sales_lines:'Vente',creative_accounts:'Fond et prompt'}
export const historyKind=row=>kinds[row.entity]||''

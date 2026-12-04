import {requestPhotoExtension} from './chatPhotoExtension'

const steps={run:'Démarrage',tab:'Ouverture de l’onglet',editor:'Zone de message',price:'Vérification du prix',
  level:'Niveau de réflexion',prompt:'Insertion du prompt',attachments:'Pièces jointes',button:'Bouton Envoyer',
  reservation:'Protection contre le double envoi',send:'Envoi du message',ack:'Confirmation par ChatGPT',generation:'Résultat des images',deposit:'Dépôt sur l’annonce',finish:'Fin du passage'}
const outcomes={start:'En cours',ok:'Validé',blocked:'Bloqué',timeout:'Délai dépassé',changed:'Modifié',
  clicked:'Clic effectué',error:'Erreur',check:'À vérifier',closed:'Fermé'}
const reasons={series_visible:'Série de photos repérée dans ChatGPT',view_saved:'Vue enregistrée sur Stock Vinted',prompt_identity_pending:'Message de cette annonce recherché',result_files_pending:'Fichiers de la réponse attendus',result_read_error:'Lecture du résultat à reprendre',other_sku:'Une autre référence est affichée',other_thread:'Une autre conversation est affichée',
  route_pending:'Adresse de la conversation en attente',operator_stopped:'Arrêt demandé dans ChatGPT',
  generation_error:'Erreur de génération affichée',voice_returned:'Retour du bouton vocal',image_ready:'Image terminée dans la réponse',
  operator_confirmed:'Images confirmées sur Stock Vinted',control_missing:'Réglage introuvable',menu_missing:'Menu introuvable',choice_missing:'Option introuvable',
  value_unchanged:'Le réglage n’a pas changé',level_unknown:'Niveau non reconnu',editor_missing:'Zone de message introuvable',
  existing_draft:'Le chat contenait déjà un brouillon',prompt_changed:'Le prompt a changé',prompt_missing:'Prompt manquant',
  files_changed:'Les pièces jointes ont changé',upload_timeout:'Téléversement trop long',button_missing:'Bouton Envoyer introuvable',
  button_disabled:'Bouton Envoyer désactivé',button_covered:'Bouton Envoyer recouvert',generation_active:'Génération déjà en cours',
  price_unavailable:'Prix non confirmé',first_resource_unavailable:'Vérification du prix ou lecture du fond indisponible',
  photo_unavailable:'Fichier photo indisponible ou illisible',reservation_denied:'Autorisation d’envoi refusée',draft_changed:'Le brouillon a changé',
  no_ack:'ChatGPT n’a pas confirmé la réception',user_message:'Message utilisateur détecté',generation_started:'Génération démarrée',
  tab_open_failed:'Ouverture de l’onglet impossible',source_closed:'Onglet Stock Vinted fermé',chat_closed:'Onglet ChatGPT fermé',chat_stalled:'Onglet ChatGPT sans réponse',
  source_reloaded:'Stock Vinted a été actualisé',chat_reloaded:'ChatGPT a été actualisé',browser_restart:'Navigateur redémarré'}
const flags={present:'Présent',enabled:'Activé',covered:'Recouvert',busy:'Occupé',match:'Conforme',ordered:'Ordre correct'}
const levels={extra:'Très élevé',high:'Élevé',medium:'Moyen',low:'Faible',other:'Autre',unknown:'Inconnu'}
const controls={slider:'Curseur',choice:'Choix dans le menu',none:'Aucun contrôle visible'}
const draftKinds={empty:'Champ vide',matching:'Prompt exact de cette robe',same_sku:'Texte différent pour le même SKU',
  other_stock:'Texte portant un autre SKU',custom:'Autre texte déjà présent'}
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i
export const attemptStates={running:'En cours',depositing:'Dépôt en cours',submitted:'Demande transmise',sent:'Génération en cours',generated:'Images générées',error:'Échec',check:'Envoi à vérifier',blocked:'Bloqué',prepared:'Brouillon préparé'}
const failed=new Set(['blocked','timeout','changed','error','check','closed'])
const dateFormat=new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})
export const diagnosticDate=t=>Number.isFinite(t)&&Number.isFinite(new Date(t).getTime())?dateFormat.format(t):'—'
export const diagnosticStep=event=>steps[event?.step]||'Étape inconnue'
export const diagnosticOutcome=event=>outcomes[event?.outcome]||'État inconnu'

export function failedStep(attempt){
  if(!['check','error','blocked'].includes(attempt?.state))return null
  const recent=[...(attempt.events||[])].reverse()
  const causes=recent.filter(e=>failed.has(e.outcome))
  return causes.find(e=>e.step!=='finish'&&e.details?.reason)||causes.find(e=>e.step!=='finish')||causes[0]||null
}

export function eventDetails({details={}}){
  const parts=[]
  if(reasons[details.reason])parts.push(reasons[details.reason])
  if(levels[details.requested])parts.push('Demandé : '+levels[details.requested])
  if(levels[details.actual])parts.push('Lu : '+levels[details.actual])
  if(controls[details.control])parts.push('Contrôle : '+controls[details.control])
  if(Object.hasOwn(draftKinds,details.draftKind))parts.push(draftKinds[details.draftKind])
  const count=n=>Number.isInteger(n)&&n>=0&&n<=200
  if(count(details.observed)&&count(details.expected))parts.push(details.observed+' / '+details.expected)
  else if(count(details.expected))parts.push('Attendu : '+details.expected)
  else if(count(details.observed))parts.push('Détecté : '+details.observed)
  for(const [key,label] of Object.entries(flags)){
    if(typeof details[key]==='boolean')parts.push(label+' : '+(details[key]?'oui':'non'))
  }
  return parts.join(' · ')
}

export function diagnosticText(attempt,sku){
  const lines=[
    sku?'SKU '+sku:'Article '+(uuid.test(attempt.taskId)?attempt.taskId:'—'),
    'Tentative '+(uuid.test(attempt.attemptId)?attempt.attemptId:'—'),
    'Extension '+(/^\d+(?:\.\d+){0,3}$/.test(attempt.version)?attempt.version:'—'),
    diagnosticDate(attempt.startedAt)+' · '+(attemptStates[attempt.state]||'État inconnu'),
  ]
  for(const event of attempt.events||[]){
    lines.push([diagnosticDate(event.at),diagnosticStep(event),diagnosticOutcome(event),eventDetails(event)].filter(Boolean).join(' · '))
  }
  return lines.join('\n')
}

// Only clear revisions the server has committed. A concurrently growing attempt is still pending.
export async function uploadPhotoDiagnostics(extension,save){
  let uploaded=0,discarded=0
  for(let page=0;page<8;page++){
    const {attempts}=await extension({action:'diagnostics',pendingOnly:true,limit:4})
    if(!attempts.length)break
    const receipts=attempts.map(a=>({attemptId:a.attemptId,seq:a.events.at(-1)?.seq}))
    if(receipts.some(r=>!Number.isSafeInteger(r.seq)))throw Error('Journal local incomplet.')
    const result=await save(attempts)
    if(!Number.isInteger(result?.saved)||result.saved<0)throw Error('Enregistrement du journal non confirmé.')
    if(Array.isArray(result.discarded))discarded+=result.discarded.length
    const ack=await extension({action:'ack-diagnostics',receipts})
    if(ack!==true)throw Error('La réception du journal reste à confirmer.')
    uploaded+=attempts.length
    if(attempts.length<4)break
  }
  return {uploaded,discarded}
}

let flushing=null
export function syncPhotoDiagnostics(save){
  flushing??=uploadPhotoDiagnostics(requestPhotoExtension,save).finally(()=>{flushing=null})
  return flushing
}

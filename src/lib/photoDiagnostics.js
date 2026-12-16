import {requestPhotoExtension} from './chatPhotoExtension'

const steps={run:'Démarrage',tab:'Ouverture de l’onglet',editor:'Zone de message',price:'Vérification du prix',
  level:'Niveau de réflexion',prompt:'Insertion du prompt',attachments:'Pièces jointes',button:'Bouton Envoyer',
  reservation:'Protection contre le double envoi',send:'Envoi du message',ack:'Confirmation par ChatGPT',generation:'Résultat des images',deposit:'Dépôt sur l’annonce',finish:'Fin du passage'}
const outcomes={start:'En cours',ok:'Validé',blocked:'Bloqué',timeout:'Délai dépassé',changed:'Modifié',
  clicked:'Clic effectué',error:'Erreur',check:'À vérifier',closed:'Fermé'}
const reasons={completion_marker:'FINI reconnu pour cette annonce',series_visible:'Série de photos repérée dans ChatGPT',view_saved:'Vue enregistrée sur Stock Vinted',prompt_identity_pending:'Message de cette annonce recherché',result_files_pending:'Fichiers de la réponse attendus',result_read_error:'Lecture du résultat à reprendre',other_sku:'Une autre référence est affichée',other_thread:'Une autre conversation est affichée',
  wrong_finish_marker:'FINI d’une autre tentative détecté',route_pending:'Adresse de la conversation en attente',operator_stopped:'Arrêt demandé dans ChatGPT',
  generation_error:'Erreur de génération affichée',voice_returned:'Retour du bouton vocal',image_ready:'Image terminée dans la réponse',
  operator_confirmed:'Images confirmées sur Stock Vinted',control_missing:'Réglage introuvable',menu_missing:'Menu introuvable',choice_missing:'Option introuvable',
  value_unchanged:'Le réglage n’a pas changé',level_unknown:'Niveau non reconnu',editor_missing:'Zone de message introuvable',
  auto_retry:'Nouvel essai automatique',usage_limit:'Limite ChatGPT atteinte',existing_draft:'Le chat contenait déjà un brouillon',prompt_changed:'Le prompt a changé',prompt_missing:'Prompt manquant',
  files_changed:'Les pièces jointes ont changé',upload_timeout:'Téléversement trop long',button_missing:'Bouton Envoyer introuvable',
  button_disabled:'Bouton Envoyer désactivé',button_covered:'Bouton Envoyer recouvert',generation_active:'Génération déjà en cours',
  price_unavailable:'Prix non confirmé',first_resource_unavailable:'Vérification du prix ou lecture du fond indisponible',
  photo_unavailable:'Fichier photo indisponible ou illisible',reservation_denied:'Autorisation d’envoi refusée',draft_changed:'Le brouillon a changé',
  no_ack:'ChatGPT n’a pas confirmé la réception',user_message:'Message utilisateur détecté',generation_started:'Génération démarrée',
  tab_open_failed:'Ouverture de l’onglet impossible',source_closed:'Onglet Stock Vinted fermé',chat_closed:'Onglet ChatGPT fermé',chat_stalled:'Onglet ChatGPT sans réponse',
  source_reloaded:'Stock Vinted a été actualisé',chat_reloaded:'ChatGPT a été actualisé',browser_restart:'Navigateur redémarré',editor_timeout:'Zone de message ChatGPT absente (connexion ?)'}
Object.assign(reasons,{result_verify_pending:'Images repérées, fin de génération à confirmer',view_read:'Lecture de l’original dans ChatGPT',
  view_upload:'Transfert vers Stock Vinted',commit_start:'Confirmation du dépôt sur l’annonce',deposit_confirmed:'Dépôt confirmé par Stock Vinted'})
const flags={present:'Présent',enabled:'Activé',covered:'Recouvert',busy:'Occupé',match:'Conforme',ordered:'Ordre correct',userSeen:'Message utilisateur visible',foreground:'Onglet au premier plan'}
const generationFlags={...flags,present:'Conversation ouverte',match:'Réponse rattachée à l’article',busy:'Signal de génération en cours'}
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

export function eventDetails({step,details={}}){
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
  if(count(details.view))parts.push('Photo n° '+details.view)
  if(count(details.replyCount))parts.push('Réponses repérées : '+details.replyCount)
  if(count(details.candidates))parts.push('Médias candidats : '+details.candidates)
  if(count(details.imageNodes))parts.push('Images affichées après le message : '+details.imageNodes)
  if(details.canvasNodes>0)parts.push('Surfaces de dessin : '+details.canvasNodes)
  if(details.frameNodes>0)parts.push('Cadres intégrés : '+details.frameNodes)
  for(const [key,label] of Object.entries(step==='generation'?generationFlags:flags)){
    if(typeof details[key]==='boolean')parts.push(label+' : '+(details[key]?'oui':'non'))
  }
  return parts.join(' · ')
}

export function progressLabel(attempt){
  const last=attempt?.events?.at(-1)
  if(!last)return 'En attente du premier événement'
  const {reason,observed,expected,view}=last.details||{}
  const count=Number.isInteger(expected)?observed+' / '+expected:String(observed)
  if(reason==='completion_marker')return reasons[reason]+(Number.isInteger(observed)&&Number.isInteger(expected)?' · '+count+' photos détectées':'')
  if(reason==='prompt_identity_pending')return 'Repère de l’article recherché dans le chat'
  if(reason==='result_files_pending')return 'Message reconnu · '+(Number.isInteger(observed)?'photos détectées : '+count:'recherche des photos')
  if(reason==='series_visible')return 'Série repérée dans ChatGPT'+(observed?' · '+observed+' photos':'')
  if(reason==='view_saved')return 'Photos enregistrées sur Stock Vinted · '+count
  if(['view_read','view_upload','commit_start'].includes(reason))return [reasons[reason],view?'photo n° '+view:'',last.outcome==='check'?'nouvelle tentative en attente':''].filter(Boolean).join(' · ')
  if(attempt.state==='generated'&&attempt.events.some(e=>e.details?.reason==='deposit_confirmed'))return 'Photos déposées sur l’annonce'
  return reasons[reason]||attemptStates[attempt.state]||diagnosticStep(last)
}

export function diagnosticTiming(attempt){
  const events=attempt.events||[]
  const sent=events.find(e=>e.step==='send'&&e.outcome==='clicked')
  const found=events.find(e=>e.details?.reason==='series_visible')
  const marker=events.find(e=>e.details?.reason==='completion_marker')
  const saved=events.find(e=>e.details?.reason==='deposit_confirmed'||e.step==='deposit'&&e.outcome==='ok'&&!e.details?.reason&&e.details?.observed>0)
  const interval=(from,to)=>{
    if(!from||!to||to.at<from.at)return ''
    const seconds=Math.floor((to.at-from.at)/1000)
    if(!seconds)return 'moins de 1 s'
    return seconds>=60?Math.floor(seconds/60)+' min '+seconds%60+' s':seconds+' s'
  }
  const detection=interval(sent,found),deposit=interval(found,saved),afterMarker=interval(marker,saved)
  return [detection&&'Envoi → série repérée : '+detection,deposit&&'Série repérée → dépôt confirmé : '+deposit,
    afterMarker&&'FINI → dépôt confirmé : '+afterMarker].filter(Boolean).join(' · ')
}

export function diagnosticText(attempt,sku){
  const lines=[
    sku?'SKU '+sku:'Article '+(uuid.test(attempt.taskId)?attempt.taskId:'—'),
    'Tentative '+(uuid.test(attempt.attemptId)?attempt.attemptId:'—'),
    'Extension '+(/^\d+(?:\.\d+){0,3}$/.test(attempt.version)?attempt.version:'—'),
    diagnosticDate(attempt.startedAt)+' · '+(attemptStates[attempt.state]||'État inconnu'),
    progressLabel(attempt),
    'Dernier événement · '+diagnosticDate(attempt.updatedAt),
  ]
  const timing=diagnosticTiming(attempt)
  if(timing)lines.push(timing)
  for(const event of attempt.events||[]){
    lines.push([diagnosticDate(event.at),diagnosticStep(event),diagnosticOutcome(event),eventDetails(event),event.firstCheckAt?'Même observation depuis '+diagnosticDate(event.firstCheckAt):''].filter(Boolean).join(' · '))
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

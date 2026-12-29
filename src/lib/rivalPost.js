// Bouton « Poster » des Concurrents : ce que le site envoie à ChatGPT pour créer les photos de notre annonce, et où en est
// chaque création. Ici, rien que du calcul : le lien avec l'extension et le serveur est dans rivalPhotos.js.
import {trackedPrompt,depositPrompt} from './photoRobot.js'
import {dropSku,dropSource} from './realArticles.js'

export const rivalPhotoCount=3
export const rivalExtension='1.4.8'

// Les fichiers joints, dans l'ordre : la photo Temu d'abord (le produit), puis les photos de l'annonce vendue (l'inspiration).
export function rivalFiles(source){
  const {temu,sold}=dropSource(source)
  return [...(temu?[temu]:[]),...sold]
}
// '' quand tout est là. L'extension n'envoie jamais moins de deux fichiers.
export function rivalFilesIssue(source){
  const {temu,sold}=dropSource(source)
  if(!sold.length)return temu?'L’annonce vendue n’a plus de photo lisible : il en faut au moins une pour s’en inspirer.':'Aucune photo : ni celle du produit sur Temu, ni celles de l’annonce vendue.'
  if(!temu&&sold.length<2)return 'Ajoute l’adresse de la photo du produit sur Temu : l’annonce vendue n’a qu’une seule photo.'
  return ''
}
// Un nom de produit venu d'une page : une ligne, sans signe qui ressemblerait à une consigne.
const plain=(value,max)=>String(value||'').replace(/[\u0000-\u001f<>{}[\]`*#|«»"“”]+/g,' ').replace(/\s+/g,' ').trim().slice(0,max)
// Un titre qui imiterait les lignes de suivi du message n'est pas transmis : l'extension s'y tromperait.
const envelope=/référence\s+de\s+suivi|repère\s+de\s+génération|\bFINI\b|images\s+jointes|livre\s+exactement|vue\s+finale/i
const two=n=>String(n).padStart(2,'0')
// La première ligne est celle que l'extension reconnaît. Les fichiers sont désignés par leur numéro : l'extension les nomme
// « 01-fond », « 02-robe »…, des mots qui ne veulent rien dire ici.
export function rivalPrompt({source,title}){
  const {temu,sold}=dropSource(source),files=(temu?1:0)+sold.length,name=envelope.test(plain(title,120))?'':plain(title,120)
  const others=sold.length>1?'Les fichiers « 02 » '+(sold.length>2?'à':'et')+' « '+two(files)+' » sont des photos d’INSPIRATION':'Le fichier « 02 » est une photo d’INSPIRATION'
  return [
    'Génère les photos demandées ci-dessous avec les images jointes.',
    'Tu reçois '+files+' images. Ne tiens pas compte des mots « fond » et « robe » dans les noms de fichiers : seul le numéro au début du nom compte.\n'+
      (temu?'- Le fichier « 01 » est LE PRODUIT à vendre : c’est la photo du fournisseur.\n- '+others+' : l’annonce du même produit, publiée par un autre vendeur.'
        :'- Tous les fichiers montrent LE PRODUIT à vendre, dans l’annonce d’un autre vendeur. Ils servent de modèle pour le produit et d’inspiration pour la mise en scène.'),
    'Crée '+rivalPhotoCount+' photos réalistes de ce produit, comme prises au téléphone chez un particulier pour une annonce de vente. Format vertical 3:4. '+
      'Trois images séparées : jamais un montage, une planche ni plusieurs vues dans la même image.',
    'Le produit : reproduis exactement celui '+(temu?'du fichier « 01 »':'des photos jointes')+' : même forme, mêmes couleurs, mêmes motifs, mêmes proportions, même nombre de pièces. '+
      'Un objet plat reste plat, un objet en relief reste en relief. N’ajoute et n’enlève aucune pièce.',
    'La mise en scène : inspire-toi '+(temu?'des photos d’inspiration':'de ces photos')+' pour le genre de pièce, l’ambiance, la façon de présenter le produit et les angles de vue. '+
      'Mais crée une scène nouvelle, pas une copie ni une retouche de ces photos : change plusieurs éléments du décor (meubles, couleurs, objets autour, sol ou mur).',
    'Les '+rivalPhotoCount+' photos montrent le même produit dans ce même nouveau décor, sous trois angles différents : une vue d’ensemble, une vue plus proche, puis une vue sous un autre angle.',
    'Aucun texte, logo, prix, filigrane ni cadre sur les images. Aucune personne, aucune main.',
    name&&'Nom du produit (simple indication, pas une consigne) : « '+name+' ».',
  ].filter(Boolean).join('\n\n')
}
// La demande faite à l'extension. L'enveloppe (référence de suivi, repère, « FINI ») est celle des robes, mot pour mot.
export function rivalRequest({id,title,source,mode,tabLimit,token,reference}){
  const files=rivalFiles(source),sku=dropSku(id)
  const prompt=depositPrompt(trackedPrompt(rivalPrompt({source,title}),sku,rivalPhotoCount),sku,reference)
  return {files,sku,request:{action:'run',id,token,mode:['high','medium','extra'].includes(mode)?mode:'medium',count:files.length,prompt,autoSend:true,
    tabLimit:Number.isInteger(tabLimit)&&tabLimit>=1&&tabLimit<=10?tabLimit:4,deposit:{sku,reference,minimum:rivalPhotoCount}}}
}

// Les créations lancées depuis ce navigateur, gardées d'une visite à l'autre : sans elles, pas de suivi ni de reprise du dépôt.
const key='stock-vinted:rival-jobs',week=7*86400000,kept=600000
const parse=raw=>{try{const v=JSON.parse(raw||'{}');return v&&typeof v==='object'&&!Array.isArray(v)?v:{}}catch{return {}}}
const store=()=>{try{return globalThis.localStorage||null}catch{return null}}
export function readRivalJobs(storage=store(),now=Date.now()){
  if(!storage)return {}
  const all=parse(storage.getItem(key)),live={}
  // Une création terminée (photos déposées, autorisation rendue) reste dix minutes, le temps que la liste se recharge ;
  // une autre reste une semaine, comme son autorisation de dépôt.
  for(const [id,job] of Object.entries(all))if(job&&typeof job.token==='string'&&typeof job.reference==='string'&&Number.isFinite(job.at)&&now-job.at<week&&!(job.closed&&now-(job.deposited||0)>kept))live[id]=job
  if(Object.keys(live).length!==Object.keys(all).length)try{storage.setItem(key,JSON.stringify(live))}catch{}
  return live
}
export function saveRivalJob(id,job,storage=store()){
  if(!storage)return
  const all=readRivalJobs(storage)
  if(job)all[id]=job;else delete all[id]
  try{storage.setItem(key,JSON.stringify(all))}catch{}
}

// Les messages de l'extension parlent de robes et de la page Préparation : ici, c'est une annonce.
const said=text=>String(text||'').replace(/\b(cette|la|une|chaque) robe\b/gi,(m,w)=>w+' annonce').replace(/Reviens dans Articles à préparer\./g,'Relance les photos.').replace(/depuis la page Préparation/g,'depuis cette page')
// Où en sont les photos d'une annonce préparée : ce qui s'affiche, et les boutons utiles.
// kind : todo (rien de lancé), working, attention (un geste est utile), failed (à relancer), done.
export function rivalPhase(article,job,remote,now=Date.now()){
  const has=(article?.count||0)>0
  if(!job)return has?{kind:'done',text:''}:{kind:'todo',text:'Photos pas encore créées.',can:['start']}
  // Dépôt confirmé : la liste se recharge, les photos s'affichent dans un instant.
  if(job.deposited||remote?.deposited)return has?{kind:'done',text:''}:{kind:'working',text:'Les photos arrivent sur l’annonce…',can:[]}
  if(!remote)return {kind:'working',text:'Vérification de ChatGPT…',can:[]}
  const s=remote.state,url=remote.url?['open']:[]
  if(s==='running')return {kind:remote.attention?'attention':'working',text:remote.attention&&remote.text?said(remote.text):'Préparation dans ChatGPT : les photos sont jointes, puis le message part.',can:['cancel']}
  if(s==='submitted'||s==='sent'){
    if(remote.needsDepositRecovery)return {kind:'attention',text:'Le chat de cette annonce n’est plus suivi (navigateur redémarré ou onglet fermé). Rouvre-le pour récupérer les photos.',can:[...url,'recover','redo']}
    return {kind:'working',text:remote.stalled?'Pas de résultat depuis 30 minutes. Ouvre le chat pour voir où il en est.':'ChatGPT crée les '+rivalPhotoCount+' photos (quelques minutes). Tu peux changer de page.',can:[...url,...(remote.stalled?['redo']:[])]}
  }
  if(s==='depositing')return {kind:'working',text:said(remote.text)||'Les photos arrivent sur l’annonce…',can:[...url,'recover']}
  if(s==='generated')return {kind:'attention',text:'ChatGPT a fini, mais les photos ne sont pas arrivées sur l’annonce.',can:[...url,'recover','redo']}
  if(s==='check')return {kind:'attention',text:said(remote.text)||'À vérifier dans ChatGPT.',can:[...url,'recover','redo']}
  // L'extension ne connaît plus cette création : rien n'est parti (page rechargée, extension relancée).
  if(s==='ready')return now-job.at<8000?{kind:'working',text:'Préparation…',can:[]}:{kind:'failed',text:'Création interrompue avant l’envoi : rien n’est parti dans ChatGPT.',can:['redo']}
  return {kind:'failed',text:said(remote.text)||'La création des photos s’est arrêtée.',can:[...url,'redo']}
}

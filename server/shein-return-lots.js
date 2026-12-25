import {randomUUID} from 'node:crypto'
import {AppError} from './dotb.js'
import {readBoardRows} from './team-board.js'
import {notifyCollector} from './collector-wake.js'
import {returnReasons} from '../src/lib/returnLots.js'

// Un lot = une demande SHEIN = un colis = un bon d'envoi. Rangé dans scalency_settings : aucune migration.
export const lotPrefix='shein-return-lot:'
const bucket='bordereaux',leaseMs=10*60000
const check=r=>{if(r.error)throw r.error;return r.data}
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const text=(v,max=300)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,max):''
const stamp=(now,ms=0)=>new Date(now+ms).toISOString()
const closed=new Set(['cancelled'])
// Parti, ou peut-être parti, chez SHEIN : la robe n'est plus sur l'étagère. Avant cela elle y est encore et peut servir une vente.
export const goneStates=new Set(['submitting','submitted','ready','deposited','uncertain'])
const ignoreConflict=error=>{if(error.status!==409)throw error}
export async function readLots(db){
  return (await readBoardRows(()=>db.from('scalency_settings').select('id,value',{count:'exact'}).like('id',lotPrefix+'%').order('id')))
    .map(r=>({...r.value,id:r.id.slice(lotPrefix.length)})).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))
}
// Ce que l'écran reçoit : ni bail du robot, ni chemin du fichier.
export const publicLot=({lease,lease_until,baseline,label_path,collector,...lot})=>({...lot,has_label:!!label_path})
async function readLot(db,id){
  if(!uuid.test(id||''))throw new AppError('Lot de retour invalide.')
  const row=check(await db.from('scalency_settings').select('id,value').eq('id',lotPrefix+id).maybeSingle())
  if(!row)throw new AppError('Ce lot de retour n’existe plus. Actualise la page.',404)
  return {...row.value,id}
}
// Une écriture ne passe que si le lot n'a pas changé depuis sa lecture.
async function writeLot(db,lot,patch,now){
  const {id,...old}=lot,value={...old,...patch,rev:old.rev+1,updated_at:stamp(now)}
  const rows=check(await db.from('scalency_settings').update({value}).eq('id',lotPrefix+id).eq('value->>rev',String(old.rev)).select('id'))
  if(!rows?.length)throw new AppError('Ce lot vient de changer. Actualise la page.',409)
  return {...value,id}
}
export async function createLot(db,body,user,{readRows,now=Date.now(),auto=false}){
  const wanted=Array.isArray(body.items)?body.items:[]
  if(!wanted.length||wanted.length>40||new Set(wanted.map(i=>i?.id)).size!==wanted.length)throw new AppError('Choisis entre 1 et 40 articles à retourner.')
  const {rows,sales_unavailable}=await readRows()
  if(sales_unavailable)throw new AppError('Les ventes sont illisibles pour l’instant : impossible de vérifier que ces articles ne sont pas vendus. Réessaie.',503)
  const items=wanted.map(w=>{
    const row=rows.find(r=>r.id===w.id),name=row?.title||'Article'
    if(!row)throw new AppError('Un article choisi n’est plus dans tes commandes livrées. Actualise la liste.',409)
    if(row.lot)throw new AppError(name+' : déjà dans un lot de retour.',409)
    if(!['toReturn','decide','sold','kept'].includes(row.group)||row.refused||row.expired||row.daysLeft!=null&&row.daysLeft<0)throw new AppError(name+' : le retour n’est plus possible.',409)
    const units=Number(w.units||row.quantity)
    if(!Number.isInteger(units)||units<1||units>row.quantity)throw new AppError(name+' : quantité invalide.')
    if(units>row.quantity-row.linked&&w.confirm_sold!==true)throw new AppError(name+' : cet article est vendu. Confirme que tu veux quand même le retourner.',409)
    const details=returnReasons[w.reason]
    if(!details||(details.length?!details.includes(w.detail):!!w.detail))throw new AppError(name+' : choisis un motif et sa précision.')
    return {id:row.id,ref:row.ref,sku:row.sku,size:row.size||'',color:row.color||'',title:row.title||'',photo:row.photo||null,units,expected:row.expected,quantity:row.quantity,
      reason:w.reason,detail:w.detail||'',comment:text(w.comment,200),...(units>row.quantity-row.linked&&{sold_ok:true})}
  })
  const id=randomUUID(),value={rev:1,state:'queued',mode:body.mode==='check'?'check':'submit',items,attempts:0,message:'',returns:[],created_at:stamp(now),updated_at:stamp(now),by:user?.id||null,...(auto&&{auto:true})}
  check(await db.from('scalency_settings').insert({id:lotPrefix+id,value}))
  await notifyCollector(db).catch(()=>{})
  return publicLot({...value,id})
}
// Actions de l'utilisateur : state de départ autorisés → changement.
const actions={
  return_lot_cancel:{from:['queued','review','checked'],patch:()=>({state:'cancelled',message:''})},
  return_lot_submit:{from:['checked','review'],wake:true,patch:(now,lot,body)=>{
    // Des frais ne sont acceptés que pour le montant exact affiché à l'utilisateur : s'il a changé, il décide à nouveau.
    if(body.accept_fee!=null&&!(lot.fee>0&&Math.abs(Number(body.accept_fee)-lot.fee)<.005))throw new AppError('Le montant des frais a changé. Actualise la page.',409)
    return {state:'queued',mode:'submit',attempts:0,next_at:null,message:'',fee:null,max_fee:body.accept_fee!=null?lot.fee:0}
  }},
  return_lot_deposited:{from:['ready','submitted'],patch:now=>({state:'deposited',deposited_at:stamp(now),message:''})},
  // Le retour a été annulé chez SHEIN (par SHEIN ou à la main) : le lot se ferme et ses robes reviennent dans la liste.
  return_lot_gone:{from:['submitted','ready','deposited'],patch:now=>({state:'cancelled',gone_at:stamp(now),message:'Retour annulé sur SHEIN : les robes sont revenues dans la liste.',next_at:null,lease:null,lease_until:null})},
  // Envoi incertain : soit le robot relit l'historique SHEIN, soit l'utilisateur confirme que rien n'est parti.
  return_lot_recheck:{from:['uncertain'],wake:true,patch:()=>({state:'submitting',attempts:0,next_at:null,lease_until:null,message:''})},
  return_lot_not_sent:{from:['uncertain'],patch:()=>({state:'review',message:'Tu as confirmé que ce retour n’est pas parti.'})},
}
export const lotActions=new Set(['return_lot_create','return_lot_label',...Object.keys(actions)])
export async function changeLot(db,op,body,now=Date.now()){
  const lot=await readLot(db,body.id),action=actions[op]
  if(!action?.from.includes(lot.state))throw new AppError('Cette action n’est plus possible : le lot a changé. Actualise la page.',409)
  const next=await writeLot(db,lot,action.patch(now,lot,body),now)
  if(action.wake)await notifyCollector(db).catch(()=>{})
  return publicLot(next)
}
export async function lotLabel(db,id){
  const lot=await readLot(db,id)
  if(!lot.label_path)throw new AppError('Le bon d’envoi n’est pas encore récupéré.',409)
  return {url:check(await db.storage.from(bucket).createSignedUrl(lot.label_path,300)).signedUrl}
}

// ——— Robot ———
// Avant de remplir la demande : une robe vendue depuis la création du lot reste pour sa vente, le lot part sans elle.
// Ventes illisibles : le lot attend. Rend le lot à remplir, ou null s'il ne doit pas partir maintenant.
export async function dropSold(db,lot,readRows,now=Date.now()){
  let data
  try{data=await readRows()}catch(error){console.warn('shein_return_recheck_failed',{code:error.code||error.status||'unknown'});data={sales_unavailable:true}}
  if(data.sales_unavailable||!Array.isArray(data.rows)){
    await writeLot(db,lot,{state:'queued',next_at:stamp(now,5*60000),message:'Les ventes sont illisibles pour l’instant : le retour attend, pour ne pas renvoyer une robe vendue.',lease:null,lease_until:null},now).catch(ignoreConflict)
    return null
  }
  const rows=new Map(data.rows.map(r=>[r.id,r]))
  const sold=lot.items.filter(i=>{const row=rows.get(i.id);return row&&!i.sold_ok&&(i.units>row.quantity-row.linked||lot.auto&&row.maybe?.length>0)})
  if(!sold.length)return lot
  const left=[...(lot.left||[]),...sold.map(({id,title,size,color})=>({id,title,size,color,why:'sold',message:'Vendue entre-temps : elle reste pour sa vente.'}))].slice(-40)
  const items=lot.items.filter(i=>!sold.includes(i))
  try{
    if(!items.length){await writeLot(db,lot,{state:'cancelled',gone_at:stamp(now),left,message:'Toutes les robes de ce retour ont été vendues entre-temps : il est annulé, garde-les pour leurs ventes.',lease:null,lease_until:null},now);return null}
    return await writeLot(db,lot,{items,left},now)
  }catch(error){ignoreConflict(error);return null}
}
export async function claimLot(db,device,now=Date.now(),{readRows}={}){
  if(!device.enabled)return {lot:null}
  const due=l=>!l.next_at||Date.parse(l.next_at)<=now,free=l=>!l.lease_until||Date.parse(l.lease_until)<=now
  const lots=(await readLots(db)).reverse().filter(l=>due(l)&&free(l))
  // Ce qui est peut-être déjà parti chez SHEIN passe avant toute nouvelle demande.
  let lot=lots.find(l=>l.state==='submitting')||lots.find(l=>l.state==='submitted')||lots.find(l=>['queued','running'].includes(l.state))
  if(!lot)return {lot:null}
  const phase=lot.state==='submitting'?'verify':lot.state==='submitted'?'label':'fill'
  if(phase==='fill'&&readRows&&!(lot=await dropSold(db,lot,readRows,now)))return {lot:null}
  let taken
  try{taken=await writeLot(db,lot,{...(phase==='fill'&&{state:'running'}),lease:randomUUID(),lease_until:stamp(now,leaseMs),collector:device.id},now)}
  catch(error){if(error.status===409)return {lot:null};throw error}
  return {lot:{id:taken.id,lease:taken.lease,phase,mode:taken.mode,baseline:taken.baseline||[],returns:taken.returns||[],max_fee:taken.max_fee||0,
    items:taken.items.map(({id,ref,sku,size,color,title,units,reason,detail,comment})=>({id,ref,sku,size,color,title,units,reason,detail,comment}))}}
}
const free={lease:null,lease_until:null}
const cleanReturns=(list,lot)=>(Array.isArray(list)?list:[]).slice(0,40).filter(r=>lot.items.some(i=>i.ref===r?.ref)&&/^[A-Z0-9_-]{4,60}$/i.test(r.return_order_id||''))
  .map(r=>({ref:r.ref,return_order_id:r.return_order_id,tracking:/^[A-Z0-9-]{4,40}$/i.test(r.tracking||'')?r.tracking:'',method:text(r.method,80)}))
export async function reportLot(db,device,body,now=Date.now()){
  const lot=await readLot(db,body.id)
  if(!body.lease||lot.lease!==body.lease||lot.collector!==device.id)throw new AppError('Ce lot n’est plus attribué à ce PC.',409)
  const message=text(body.message),attempts=(lot.attempts||0)+1
  const only=(...states)=>{if(!states.includes(lot.state))throw new AppError('Étape de retour refusée.',409)}
  const patch=(()=>{switch(body.event){
    case 'step':return {message,lease_until:stamp(now,leaseMs)}
    // Articles que SHEIN ne montre plus : ils sortent du lot et reviennent dans la liste, les autres partent quand même.
    case 'left':{only('running');const why=new Map((Array.isArray(body.items)?body.items:[]).map(i=>[i?.id,text(i?.message)])),gone=lot.items.filter(i=>why.has(i.id))
      if(!gone.length||gone.length===lot.items.length)throw new AppError('Étape de retour refusée.',409)
      return {items:lot.items.filter(i=>!why.has(i.id)),left:[...(lot.left||[]),...gone.map(({id,title,size,color})=>({id,title,size,color,message:why.get(id)}))].slice(-40),lease_until:stamp(now,leaseMs)}}
    case 'checked':only('running');if(lot.mode!=='check')throw new AppError('Étape de retour refusée.',409);return {state:'checked',checked_at:stamp(now),message,...free}
    // Reçu durable écrit AVANT le clic final : après lui, le robot ne remplit plus jamais ce lot.
    case 'submitting':only('running');if(lot.mode!=='submit')throw new AppError('Étape de retour refusée.',409)
      return {state:'submitting',submitting_at:stamp(now),attempts:0,message,lease_until:stamp(now,leaseMs),baseline:(Array.isArray(body.baseline)?body.baseline:[]).filter(v=>typeof v==='string').slice(0,200)}
    case 'submitted':{only('submitting');const returns=cleanReturns(body.returns,lot);if(!returns.length)throw new AppError('Retour SHEIN non confirmé.',409)
      return {state:'submitted',submitted_at:stamp(now),attempts:0,message,returns,lease_until:stamp(now,leaseMs)}}
    case 'label_wait':only('submitted');return {attempts,message,next_at:stamp(now,attempts<8?15*60000:3*3600000),...free}
    // Rien n'est parti : nouvel essai plus tard, puis arrêt. Une connexion demandée n'use pas les essais.
    case 'retry':only('running','submitting');if(body.waiting===true)return {state:lot.state==='running'?'queued':lot.state,message,next_at:stamp(now,5*60000),...free}
      if(attempts<4)return {state:lot.state==='running'?'queued':lot.state,attempts,message,next_at:stamp(now,2*60000),...free}
      return {state:lot.state==='running'?'review':'uncertain',message,...free}
    case 'review':{only('running');const fee=Number(body.fee);return {state:'review',fee:fee>0&&fee<100?Math.round(fee*100)/100:null,message:message||'Le robot s’est arrêté avant l’envoi.',...free}}
    default:throw new AppError('Étape de retour inconnue.')
  }})()
  return {saved:true,state:(await writeLot(db,lot,patch,now)).state}
}
export async function saveLotLabel(db,device,body,now=Date.now()){
  const lot=await readLot(db,body.id)
  if(!body.lease||lot.lease!==body.lease||lot.collector!==device.id||lot.state!=='submitted')throw new AppError('Ce lot n’est plus attribué à ce PC.',409)
  if(typeof body.file!=='string'||body.file.length>4000000||!/^[A-Za-z0-9+/]+={0,2}$/.test(body.file))throw new AppError('Bon d’envoi illisible.')
  let bytes=Buffer.from(body.file,'base64'),pdf=bytes.subarray(0,5).toString()==='%PDF-'
  const png=bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a',jpg=bytes.subarray(0,3).toString('hex')==='ffd8ff'
  if(!pdf&&!png&&!jpg)throw new AppError('Le bon d’envoi reçu n’est ni un PDF ni une image.')
  // Depuis le 25/12/2026 SHEIN donne l'étiquette en image JPG : elle est rangée en PDF de 100 mm de large, prête à imprimer.
  if(jpg){try{bytes=await jpegPdf(bytes);pdf=true}catch{throw new AppError('Bon d’envoi illisible.')}}
  const path='retours-shein/'+lot.id+(pdf?'.pdf':'.png')
  check(await db.storage.from(bucket).upload(path,bytes,{contentType:pdf?'application/pdf':'image/png',upsert:true}))
  return {saved:true,state:(await writeLot(db,lot,{state:'ready',label_path:path,label_at:stamp(now),message:'',next_at:null,...free},now)).state}
}
async function jpegPdf(bytes){
  const {PDFDocument}=await import('pdf-lib'),doc=await PDFDocument.create(),image=await doc.embedJpg(bytes)
  const width=100*72/25.4,height=width*image.height/image.width
  doc.addPage([width,height]).drawImage(image,{x:0,y:0,width,height})
  return Buffer.from(await doc.save())
}
// Lot noté « déposé » à tort : SHEIN écrit « en route » dès la création du retour, le lot passait à « déposé » dans la minute
// et son bon d'envoi n'était plus récupéré. SHEIN dit que rien n'est parti, le lot n'a pas de bon d'envoi et il a été noté
// déposé moins de dix minutes après l'envoi (personne n'a cliqué « Colis déposé ») : il repart chercher son bon d'envoi.
export async function unmarkDropped(db,ids,now=Date.now()){
  for(const lot of await readLots(db)){
    if(lot.state!=='deposited'||lot.label_path||!lot.returns?.length||!lot.returns.every(r=>ids.has(r.return_order_id)))continue
    if(!(Date.parse(lot.deposited_at)-Date.parse(lot.submitted_at)<600000))continue
    await writeLot(db,lot,{state:'submitted',deposited_at:null,attempts:0,message:'',next_at:null,...free},now).catch(error=>{if(error.status!==409)throw error})
  }
}
// SHEIN a scanné le colis : le lot est déposé, sans attendre un clic.
export async function markDropped(db,ids,now=Date.now()){
  for(const lot of await readLots(db)){
    if(!['submitted','ready'].includes(lot.state)||!lot.returns?.some(r=>ids.has(r.return_order_id)))continue
    await writeLot(db,lot,{state:'deposited',deposited_at:stamp(now),message:'',next_at:null,...free},now).catch(error=>{if(error.status!==409)throw error})
  }
}
// SHEIN ne montre plus le retour d'un lot : il a été annulé là-bas. Une seule lecture ne suffit pas (page mal chargée) :
// il faut deux lectures de la même commande, à une heure d'écart au moins, puis le lot se ferme et ses robes reviennent dans la liste.
export async function closeVanished(db,ref,ids,now=Date.now()){
  for(const lot of await readLots(db)){
    const mine=(lot.returns||[]).filter(r=>r.ref===ref)
    if(!['submitted','ready'].includes(lot.state)||!mine.length||now-Date.parse(lot.submitted_at||0)<30*60000)continue
    const missing={...lot.missing}
    if(mine.some(r=>ids.has(r.return_order_id))){
      if(!missing[ref])continue
      delete missing[ref]
    }else if(!missing[ref])missing[ref]=stamp(now)
    const all=[...new Set(lot.returns.map(r=>r.ref))].every(r=>missing[r]&&now-Date.parse(missing[r])>=3600000)
    await writeLot(db,lot,all?{state:'cancelled',gone_at:stamp(now),missing,message:'SHEIN ne montre plus ce retour : il a été annulé là-bas. Les robes sont revenues dans la liste.',next_at:null,lease:null,lease_until:null}:{missing},now).catch(ignoreConflict)
  }
}
// Un retour du robot a déjà abouti : la preuve que le parcours marche, avant de le laisser partir seul.
// Un lot en cours ou arrêté : pas de deuxième envoi automatique tant qu'il n'est pas réglé.
export const lotFacts=lots=>({proven:lots.some(l=>['submitted','ready','deposited'].includes(l.state)),busy:lots.some(l=>['queued','running','submitting','review','uncertain','checked'].includes(l.state))})
export const heldByLot=lots=>new Map(lots.filter(l=>!closed.has(l.state)).flatMap(l=>l.items.map(i=>[i.id,{id:l.id,state:l.state}])))

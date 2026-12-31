import {claimChainOpen} from '../server/photo-chain-lease.js'
import {meter} from '../server/db-meter.js'
import {saveMemoryReport} from '../server/server-memory.js'
import {wakeSettings,notifyCollector} from '../server/collector-wake.js'
import {retryManualColorFailures,unreadableColorMessage} from '../server/manual-catalog.js'
import { authorize } from '../server/auth.js'
import { AppError, isId } from '../server/dotb.js'
import { authorizeCollector, newCollectorToken, seenPatch, validateCollection, preserveSizeReadings, preserveGallery, resumeOpenCollection, retryCollections } from '../server/collector.js'
import {reconcileCatalogMeasures} from '../src/lib/library.js'
import {recordCollection,requestPriceCheck} from '../server/shein-quotes.js'
import {queueDuePriceChecks,recordNextPriceCheck} from '../server/shein-price-cadence.js'
import { collectionReferences, isClothesRobot } from '../src/lib/collector.js'
import {askRestart,hasCommands,listCommands,takeCommands} from '../server/robot-tools.js'
import {listParts,notePart} from '../server/robot-parts.js'
import {importSheinOrder} from '../server/shein-orders.js'
import {sheinSyncContext,reportSheinSync,finishSheinSync,assistantSummary} from '../server/shein-assistant.js'

export const config={maxDuration:30}
const check=error=>{if(error)throw error}
let retryManualClaimAt=0
let priceSweep=null,nextPriceSweep=0
const robotNotes=new Map()
async function maintainPriceQueue(db){
  if(Date.now()<nextPriceSweep)return
  if(!priceSweep){
    priceSweep=queueDuePriceChecks(db).catch(error=>{
      console.warn('Vérification périodique SHEIN à reprendre au prochain passage.',error.code||'database')
    }).finally(()=>{nextPriceSweep=Date.now()+300000;priceSweep=null})
  }
  await priceSweep
}
export async function freshSales(db,{load=()=>import('../server/shop-refresh.js'),limit=12000}={}){
  let timer
  const read=load().then(({refreshShopPage})=>Promise.allSettled(['ventes','annulations'].map(source=>refreshShopPage(db,source)))).then(results=>{
    for(const r of results)if(r.status==='rejected')console.warn('cart_sales_refresh_failed',{code:r.reason?.code||r.reason?.status||'unknown'})
  }).catch(error=>console.warn('cart_sales_refresh_failed',{code:error?.code||'unknown'}))
  await Promise.race([read,new Promise(done=>{timer=setTimeout(done,limit)})])
  clearTimeout(timer)
}
async function claimQueued(db,id){
  if(Date.now()>=retryManualClaimAt){
    const first=await db.rpc('claim_manual_catalog_collection',{p_device:id})
    if(first.error?.code==='PGRST202'||first.error?.code==='42883')retryManualClaimAt=Date.now()+60000
    else{check(first.error);if(first.data)return first.data}
  }
  const normal=await db.rpc('claim_catalog_collection',{p_device:id})
  check(normal.error)
  return normal.data
}

// Robot health, without a schema change: version, last contact and last failure per PC.
const statusKey=id=>'collector-status:'+id
const shortText=(v,max=40)=>typeof v==='string'?v.slice(0,max):null
// Ce que le robot attend de l'utilisateur, ou de SHEIN. Un ancien robot n'envoie rien.
export const robotNeeds=v=>['login_required','human_check','refused'].includes(v)?v:null
async function noteRobot(db,device,patch){
  const key=statusKey(device.id)
  const old=(await db.from('scalency_settings').select('value').eq('id',key).maybeSingle()).data?.value||{}
  await db.from('scalency_settings').upsert({id:key,value:{...old,...patch}},{onConflict:'id'})
}
// Contrôle de démarrage du robot : chaque point vérifié (site, travail, fenêtre Vinted, Vinted, téléphone, démarrage
// automatique), son résultat et une phrase courte. La page Concurrents l'affiche à côté du robot.
const checkSteps=['site','work','window','vinted','phone','autostart'],checkStates=['ok','warn','fail','skip']
export function robotCheck(input){
  const steps=(Array.isArray(input?.steps)?input.steps:[]).filter(s=>s&&checkSteps.includes(s.k)&&checkStates.includes(s.s)).slice(0,8)
    .map(s=>({k:s.k,s:s.s,t:(shortText(s.t,220)||'').replace(/svpc_\S+/g,'svpc_…')}))
  return steps.length?{at:new Date().toISOString(),ok:!steps.some(s=>s.s==='fail'),steps}:null
}
// Dernier mot du robot avant de s'arrêter : sa fenêtre noire a été fermée, ou il redémarre de lui-même.
export const robotBye=v=>['closed','stopped'].includes(v)?{why:v,at:new Date().toISOString()}:null
// Les dernières lignes du journal du robot, pour comprendre une panne depuis le site. Lignes courtes, ni jeton ni adresse e-mail.
const journalKey=id=>'collector-journal:'+id
// lines : les dernières lignes. events : les faits marquants des dernières 24 h (démarrages, redémarrages, vérifications).
export function robotJournal(input){
  const clean=(list,max)=>{
    const lines=(Array.isArray(list)?list:[]).filter(l=>typeof l==='string'&&l.trim()).slice(-max)
      .map(l=>l.replace(/svpc_\S+/g,'svpc_…').replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g,'…@…').slice(0,300))
    while(lines.length>1&&lines.reduce((n,l)=>n+l.length+1,0)>60000)lines.shift()
    return lines
  }
  return {at:new Date().toISOString(),version:shortText(input?.version,20),lines:clean(input?.lines,400),events:clean(input?.events,200)}
}
export function robotDiagnostic(input,job){
  const d=input&&typeof input==='object'?input:{}
  const flag=v=>typeof v==='boolean'?v:null
  return {at:new Date().toISOString(),code:shortText(d.code),sku:shortText(job.expected_sku||job.expected_supplier_id,80),version:shortText(d.version,20),
    hidden:flag(d.hidden),focused:flag(d.focused),first_attempt_hidden:flag(d.first_attempt_hidden),retried:flag(d.retried)}
}
const deviceActions=new Set(['commands','wake_config','claim','retry_missing_colors','preparation_tick','heartbeat','journal','complete','fail','resume_blocked','orders_context','orders_import','orders_finish','orders_report','assistant_summary','returns_claim','returns_track','returns_report','returns_label','cart_claim','cart_sync','cart_report','scout_next','scout_report','rival_next','rival_report','rival_checked','rival_scout','rival_status','temu_next','temu_report','temu_orders_next','temu_orders_report','phone_next','phone_report'])
// Le robot des vêtements n'a pas de session SHEIN : il ne prend ni fiche, ni commande, ni retour, ni panier. Ce que tout robot
// demande au passage reçoit une réponse vide, le reste est refusé.
const clothesWork=/^(?:commands|wake_config|heartbeat|journal|temu_\w+|phone_\w+|rival_\w+)$/,clothesIdle={claim:{paused:false,job:null},retry_missing_colors:{queued:0},preparation_tick:{ok:true}}

async function handler(req,res) {
  res.setHeader('Cache-Control','no-store')
  if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');return res.status(405).end()}
  try {
    if(req.headers.authorization?.startsWith('Bearer svwk_'))return res.status(410).json({error:'Ce connecteur est en pause.'})
    if(req.headers.authorization?.startsWith('Bearer svmem_'))return res.json(await saveMemoryReport(req))
    if(req.headers.authorization?.startsWith('Bearer svpc_')) {
      if(req.method!=='POST' || !deviceActions.has(req.body?.action))throw new AppError('Ce PC ne peut accéder qu’à ses récupérations Shein.',403)
      const {db,device}=await authorizeCollector(req), body=req.body,clothes=isClothesRobot(device)
      if(clothes&&!clothesWork.test(body.action)){
        if(!clothesIdle[body.action])throw new AppError('Ce robot ne s’occupe que des vêtements des concurrents.',409)
        return res.json(clothesIdle[body.action])
      }
      if(body.action==='wake_config')return res.json({wake:wakeSettings()})
      // « Relancer » depuis l'onglet Outils : le robot prend ses demandes, chacune une seule fois.
      if(body.action==='commands')return res.json(device.enabled?await takeCommands(db,device.id):{restart:[]})
      if(body.action==='retry_missing_colors')return res.json({queued:device.enabled?await retryManualColorFailures(db,device.id):0})
      if(body.action==='preparation_tick'){
        if(!device.enabled)return res.json({paused:true})
        const {allocatePreparations}=await import('../server/shein-preparations.js')
        await allocatePreparations(db,null,null)
        return res.json({ok:true})
      }
      if(body.action==='claim') {
        if(!device.enabled)return res.json({paused:true,job:null})
        if(body.queued_only!==true){
          await maintainPriceQueue(db)
        }else{
          const waiting=await db.from('catalog_collection_jobs').select('id').eq('status','queued').limit(1)
          check(waiting.error)
          if(!waiting.data.length)return res.json({paused:false,job:null})
        }
        return res.json(await claimQueued(db,device.id))
      }
      // Chaque partie qui appelle est notée « en marche » pour l'onglet Outils. Une panne ici ne coûte rien au robot.
      const answer=result=>{void notePart(db,device,body,result).catch(e=>console.warn('robot_part_unnoted',{code:e?.code||'unknown'}));return res.json(result)}
      const seen=await db.from('catalog_collectors').update(seenPatch(device)).eq('id',device.id);check(seen.error)
      if(body.action==='journal'){
        const saved=await db.from('scalency_settings').upsert({id:journalKey(device.id),value:robotJournal(body)},{onConflict:'id'});check(saved.error)
        return res.json({saved:true})
      }
      if(body.action==='orders_context')return res.json(await sheinSyncContext(db,device,body))
      if(body.action==='orders_report')return res.json(await reportSheinSync(db,device,body))
      if(body.action==='assistant_summary')return res.json(await assistantSummary(db,{day:body.day,include_earlier:body.include_earlier}))
      if(body.action==='orders_import')return res.json(await importSheinOrder(db,device,body.order))
      // Recherche de nouvelles robes : le site dit quelle page ouvrir, puis trie ce que le robot a lu.
      if(body.action.startsWith('scout_')){
        const scout=await import('../server/suggestions.js')
        return res.json(await (body.action==='scout_next'?scout.scoutNext:scout.scoutReport)(db,device,body))
      }
      // Concurrents : le site dit quel dressing Vinted lire, puis en tire les ventes.
      // Recherche Temu des articles vendus : le site dit quels mots chercher, puis compare les photos.
      // Suivi des commandes passées sur Temu : lu par le robot des articles, dans sa fenêtre Temu. Le robot des vêtements n'en lit pas.
      if(body.action==='temu_orders_next'||body.action==='temu_orders_report'){
        const asks=body.action==='temu_orders_next'
        if(!device.enabled||isClothesRobot(device))return res.json(asks?{wait:21600}:{saved:false})
        const orders=await import('../server/temu-orders.js')
        return answer(await (asks?orders.ordersJob(db,Date.now()):orders.ordersResult(db,body,Date.now())))
      }
      if(body.action.startsWith('temu_')){
        const rivals=await import('../server/rivals.js')
        return answer(await (body.action==='temu_next'?rivals.temuNext:rivals.temuReport)(db,device,body))
      }
      if(body.action.startsWith('phone_')){
        const rivals=await import('../server/rivals.js')
        return answer(await (body.action==='phone_next'?rivals.phoneNext:rivals.phoneReport)(db,device,body))
      }
      if(body.action.startsWith('rival_')){
        const rivals=await import('../server/rivals.js')
        return answer(await ({rival_next:rivals.rivalNext,rival_report:rivals.rivalReport,rival_checked:rivals.rivalChecked,rival_scout:rivals.rivalScout,rival_status:rivals.rivalStatus})[body.action](db,device,body))
      }
      if(body.action.startsWith('cart_')){
        const [cart,{readCartContext}]=await Promise.all([import('../server/shein-cart.js'),import('../server/parcel-logistics.js')])
        // Site fermé, personne ne relit Scalency : le robot demande lui-même les dernières ventes et annulations avant d'acheter.
        if(body.action==='cart_claim')await freshSales(db)
        return res.json(await cart.robotCart(db,device,body,()=>readCartContext(db,{id:device.created_by})))
      }
      if(body.action.startsWith('returns_')){
        const lots=await import('../server/shein-return-lots.js')
        const track=()=>import('../server/shein-return-track.js')
        if(body.action==='returns_claim'){
          // Le lot d'abord : le robot n'attend pas le calcul du retour automatique. Avant de remplir une demande, les ventes
          // sont relues : une robe vendue depuis sort du lot.
          const auto=await import('../server/shein-return-auto.js'),owner={id:device.created_by}
          const claimed=await lots.claimLot(db,device,Date.now(),{readRows:auto.returnRowsFor(db,owner)})
          // Retour automatique : s'il est allumé et que le jour est venu, le lot est créé ici et pris au passage suivant.
          if(!claimed.lot&&device.enabled)await auto.autoReturnTick(db,owner)
          // Rien à remplir : le robot en profite pour relire le suivi des retours déjà partis.
          if(!claimed.lot&&device.enabled)claimed.read=await (await track()).refsToRead(db).catch(error=>{console.warn('shein_return_refs_failed',{code:error.code||'unknown'});return []})
          return res.json(claimed)
        }
        if(body.action==='returns_track')return res.json(await (await track()).saveReturnTrack(db,device,body))
        return res.json(await (body.action==='returns_report'?lots.reportLot:lots.saveLotLabel)(db,device,body))
      }
      if(body.action==='orders_finish') {
        return res.json(await finishSheinSync(db,device,body))
      }
      if(body.action==='heartbeat') {
        if(body.job_id) {
          if(!isId(body.job_id)||!isId(body.lease))throw new AppError('Récupération invalide.')
          const r=await db.from('catalog_collection_jobs').update({lease_expires_at:new Date(Date.now()+180000).toISOString()})
            .eq('id',body.job_id).eq('collector_id',device.id).eq('lease',body.lease).eq('status','running').gt('lease_expires_at',new Date().toISOString()).select('id').maybeSingle()
          check(r.error);if(!r.data)throw new AppError('Cette récupération a expiré.',409)
        }
        // The robot's version and last contact are for display: one write every 5 minutes is enough (2 requests saved per heartbeat).
        const noted=robotNotes.get(device.id)
        const needs=robotNeeds(body.attention)
        // Un battement qui ne porte que le contrôle de démarrage ou le dernier mot ne touche pas au reste de la fiche.
        if((typeof body.photos==='boolean'||!body.check&&!body.bye)&&typeof body.version==='string'&&(noted?.version!==body.version||noted.needs!==needs||noted.photos!==(body.photos===true)||Date.now()-noted.at>300000)){
          await noteRobot(db,device,{version:shortText(body.version,20),seen_at:new Date().toISOString(),photos:body.photos===true,needs})
            .then(()=>robotNotes.set(device.id,{version:body.version,photos:body.photos===true,needs,at:Date.now()})).catch(()=>{})
        }
        // Contrôle de démarrage et dernier mot : écrits tout de suite, ils ne passent qu'une fois.
        const told={...(body.check&&{check:robotCheck(body.check)}),...(body.bye&&{bye:robotBye(body.bye)})}
        if(Object.values(told).some(Boolean))await noteRobot(db,device,Object.fromEntries(Object.entries(told).filter(([,v])=>v))).catch(()=>{})
        // A failure here must not cost the robot its heartbeat: the request stays for the next one.
        const open_photos=body.photos===true&&device.enabled&&!clothes?await claimChainOpen(db).catch(()=>false):false
        return res.json({enabled:device.enabled,...(clothes&&{clothes}),...(open_photos&&{open_photos}),...(device.enabled&&await hasCommands(db,device.id).catch(()=>false)&&{commands:true})})
      }
      if(!isId(body.job_id)||!isId(body.lease))throw new AppError('Récupération invalide.')
      const {data:job,error}=await db.from('catalog_collection_jobs').select('*').eq('id',body.job_id).eq('collector_id',device.id).eq('lease',body.lease).maybeSingle()
      check(error);if(!job)throw new AppError('Cette récupération a expiré.',409)
      if(body.action==='resume_blocked') {
        if(job.status!=='blocked')throw new AppError('Cette récupération n’est plus bloquée.',409)
        if(body.keep_page===true)return res.json({job:await resumeOpenCollection(db,device,job)})
        const r=await db.rpc('enqueue_catalog_collection',{p_refs:[{reference_key:job.reference_key,input:job.input,expected_sku:job.expected_sku,expected_supplier_id:job.expected_supplier_id}]});check(r.error)
        return res.json({queued:r.data})
      }
      if(job.status==='completed')return res.json({saved:true,product_id:job.product_id})
      let result=null,failure=null,message=null
      if(body.action==='complete'){
        result=validateCollection(body.result,job)
        const prior=await db.from('catalog_product_summary').select('id,supplier_id,supplier_sku,color,price_scope,sizes,details,photo_url,photos').eq('supplier_id',result.supplier_id).maybeSingle()
        check(prior.error)
        result=preserveGallery(result,prior.data)
        result=await recordCollection(db,reconcileCatalogMeasures(preserveSizeReadings(result,prior.data)),prior.data)
      }
      else {
        failure=body.status==='blocked'?'blocked':'failed'
        const messages={human_check:'Vérification Shein requise : clique sur Ouvrir Shein, termine la vérification puis reprends ici.',
          sku_not_found:'Aucun produit correspondant exactement à ce SKU n’a été confirmé.',
          price_unreadable:'Le prix affiché en euros n’a pas pu être lu. Aucun ancien prix n’a été remplacé.',
          sku_mismatch:'La fiche ne porte pas le SKU attendu. Vérifie le lien et le SKU.',
          selected_size:'Une taille est sélectionnée. Désélectionne-la dans l’onglet puis reprends le relevé du prix de fiche.',
          color_unreadable:unreadableColorMessage,
          size_readings_missing:'Aucun prix par taille ni aucune mesure du vêtement n’a pu être lu. Vérifie le guide des tailles puis relance la fiche.',
          page_hidden:'L’onglet du robot était caché (fenêtre réduite ou autre onglet au premier plan) : SHEIN n’a pas réagi aux clics. Garde la fenêtre du robot ouverte puis relance la fiche.',
          photos_unreadable:'Photos non récupérées sur cette fiche. Vérifie ce produit puis relance-le.',
          result_rejected:'Le site n’a pas pu valider ce relevé. Le robot affiche le motif retourné par le site.',
          page_unavailable:'La fiche Shein est inaccessible. Clique sur Ouvrir Shein puis reprends ici après vérification.'}
        message=messages[body.code]||'Cet article n’a pas pu être récupéré. Vérifie sa fiche puis relance-le.'
        if(body.diagnostic)await noteRobot(db,device,{last_failure:robotDiagnostic({...body.diagnostic,code:body.code},job)}).catch(()=>{})
      }
      const r=await db.rpc('finish_catalog_collection',{p_job:job.id,p_device:device.id,p_lease:job.lease,p_result:result,p_failure:failure,p_message:message});check(r.error)
      if(r.data&&result)await recordNextPriceCheck(db,r.data,result.observed_at)
      if(result?.sizes.some(s=>s.confirm_price))await requestPriceCheck(db,result,{user:device.created_by,confirmation:true})
      return res.json({saved:true,product_id:r.data})
    }
    const auth=await authorize(req,res,['admin','stock']);if(!auth)return
    const {db,user,role}=auth
    if(req.method==='GET') {
      // Les demandes en cours sont lues à part : au-delà des 100 dernières, « En cours » affichait 1 avec une liste vide.
      const jobColumns='id,input,expected_sku,product_id,status,created_at,started_at,finished_at,message'
      const [devices,jobs,counts,progress]=await Promise.all([
        db.from('catalog_collectors').select('id,name,created_at,last_seen_at,enabled,revoked_at,expires_at').is('revoked_at',null).order('created_at',{ascending:false}),
        db.from('catalog_collection_jobs').select(jobColumns).neq('status','excluded').order('created_at',{ascending:false}).limit(100),
        db.from('catalog_collection_jobs').select(jobColumns,{count:'exact'}).in('status',['queued','running']).order('created_at',{ascending:false}).limit(50),
        db.rpc('catalog_collection_progress')
      ]);[devices,jobs,counts,progress].forEach(x=>check(x.error))
      const statuses=devices.data.length?await db.from('scalency_settings').select('id,value').in('id',devices.data.map(d=>statusKey(d.id))):{data:[]}
      const health=new Map((statuses.data||[]).map(r=>[r.id,r.value]))
      // Journal du robot : seulement sur demande (?journal=1) et pour un administrateur. ?tools=1 : l'onglet Outils, avec où en est chaque relance.
      const asks=new URL(req.url||'/','http://site').searchParams,tools=role==='admin'&&asks.get('tools')==='1'
      const wanted=role==='admin'&&asks.get('journal')==='1'&&devices.data.length
      const [restarts,parts]=tools?await Promise.all([listCommands(db).catch(()=>({})),listParts(db).catch(()=>()=>({}))]):[null]
      const logs=wanted?await db.from('scalency_settings').select('id,value').in('id',devices.data.map(d=>journalKey(d.id))):{data:[]}
      check(logs.error)
      const journals=new Map((logs.data||[]).map(r=>[r.id,r.value]))
      return res.json({devices:devices.data.map(d=>({...d,robot:health.get(statusKey(d.id))||null,...(wanted&&{journal:journals.get(journalKey(d.id))||null}),...(restarts&&{restarts:restarts[d.id]||{},parts:parts(d)})})),jobs:[...jobs.data,...counts.data.filter(a=>!jobs.data.some(j=>j.id===a.id))],pending:counts.count,progress:progress.data})
    }
    if(role!=='admin')throw new AppError('Seul un administrateur peut piloter la récupération.',403)
    const body=req.body
    if(!body||typeof body!=='object')throw new AppError('Formulaire invalide.')
    if(body.action==='enqueue') {
      let refs;try{refs=collectionReferences(body.references)}catch(e){throw new AppError(e.message)}
      const {data,error}=await db.rpc('enqueue_catalog_collection',{p_refs:refs});check(error);await notifyCollector(db);return res.json({queued:data})
    }
    if(body.action==='queue_due') {
      const {data,error}=await db.rpc('queue_catalog_sources');check(error);return res.json({queued:data})
    }
    if(body.action==='retry') {
      const result=await retryCollections(db,body.ids===undefined?[body.id]:body.ids)
      if(result.queued)await notifyCollector(db)
      return res.json(result)
    }
    if(body.action==='create_device') {
      const name=typeof body.name==='string'?body.name.trim():''
      if(!name||name.length>80)throw new AppError('Donne un nom à ce PC.')
      const existing=await db.from('catalog_collectors').select('id',{count:'exact',head:true}).is('revoked_at',null).gt('expires_at',new Date().toISOString());check(existing.error)
      if(existing.count>=5)throw new AppError('Cinq PC sont déjà associés. Déconnecte un ancien PC pour en ajouter un autre.')
      const credential=newCollectorToken()
      const r=await db.from('catalog_collectors').insert({id:credential.id,name,token_hash:credential.token_hash,created_by:user.id});check(r.error)
      return res.json({token:credential.token,id:credential.id})
    }
    // Onglet Outils, « Relancer » : tout le robot d'un PC, ou une de ses parties.
    if(body.action==='restart_tool') {
      if(!isId(body.id))throw new AppError('PC invalide.')
      const found=await db.from('catalog_collectors').select('id,name,enabled,revoked_at').eq('id',body.id).is('revoked_at',null).maybeSingle();check(found.error)
      if(!found.data)throw new AppError('Ce PC n’est plus associé.',404)
      if(!found.data.enabled)throw new AppError('Ce PC est en pause : réactive-le avant de le relancer.',409)
      return res.json(await askRestart(db,{device:found.data.id,tool:body.tool,clothesRobot:isClothesRobot(found.data)}))
    }
    if(['pause_device','revoke_device'].includes(body.action)) {
      if(!isId(body.id)||body.action==='pause_device'&&typeof body.enabled!=='boolean')throw new AppError('PC invalide.')
      const patch=body.action==='revoke_device'?{revoked_at:new Date().toISOString(),enabled:false}:{enabled:body.enabled}
      const r=await db.from('catalog_collectors').update(patch).eq('id',body.id).is('revoked_at',null);check(r.error)
      return res.json({saved:true})
    }
    throw new AppError('Action inconnue.')
  } catch(error) {
    if(error.message?.includes('unsold_reference'))return res.status(409).json({error:'Cette référence ne correspond à aucune vente suivie. Les fiches sont préparées automatiquement depuis les ventes.'})
    console.error('collector_request_failed',{code:error.code||'unknown',status:error.status||500})
    const conflict=/collection_lease_expired|collection_product_mismatch|device_revoked|agent_lease_expired/.test(error.message||'')
    return res.status(conflict?409:error.status||500).json({error:conflict?'Cette récupération ou l’association du PC a expiré. Actualisez le site.':error instanceof AppError?error.message:String(req.body?.action||'').startsWith('agent_')?'YlaVint est momentanément indisponible. Réessaie dans un instant.':'La récupération est momentanément indisponible. Les fiches existantes sont conservées.'})
  }
}
export default meter(handler)

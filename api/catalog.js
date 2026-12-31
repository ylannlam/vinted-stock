import {meter} from '../server/db-meter.js'
import {readPhotoDiagnostics,savePhotoDiagnostics,confirmGeneratedPhotos} from '../server/photo-extension-diagnostics.js'
import {refreshPreparationLot} from '../server/preparation-refresh.js'
import {readPreparationImage} from '../server/preparation-image.js'
import {collectionReferences} from '../src/lib/collector.js'
import {notifyCollector} from '../server/collector-wake.js'
import { authorize } from '../server/auth.js'
import { AppError, isId } from '../server/dotb.js'
import { validateObservation, validateSupplierAssociation } from '../server/catalog.js'
import {manualProductIds,manualCatalogRows,registerCatalogRefs} from '../server/manual-catalog.js'
import {readTrackingPeriod} from '../server/tracking.js'
import {removalPage,removeCatalogDresses} from '../server/catalog-removal.js'
import {handleLibraryAction,missingRelation} from '../server/library.js'

import {ScalencyError} from '../server/scalency-api.js'
import {allocatePreparations,clearPreparations,retryGeneration,redoGeneration,distribute,preparationAll,preparationGoals,preparationList,taskDetails,taskResources,taskAction,removePreparation,replacePreparation,movePreparation} from '../server/shein-preparations.js'

import {readAllocationFilters,saveAllocationFilters} from '../server/catalog-allocation-filters.js'
import {readRules,saveRules,saveExclusion} from '../server/shein-rule-store.js'
import {pickChoices,pickForAccount,dailyGoals,distributeToday,previewToday,saveAccountCategory,saveAccountStock,warmListings} from '../server/preparation-allocation.js'

import {chooseDressViews,readDressViews} from '../server/dress-views.js'
export const config = { maxDuration: 180 }
const check = error => { if (error) throw error }
const check2 = result => { if (result.error) throw result.error; return result.data }
async function handler(req, res) {
  if (!['GET','POST','PATCH'].includes(req.method)) { res.setHeader('Allow','GET, POST, PATCH'); return res.status(405).end() }
  try {
    const auth = await authorize(req,res,['admin','stock'])
    if (!auth) return
    const { db,user,role } = auth
    if(req.method==='POST'&&req.body?.action==='confirm-generated-photos')return res.json(await confirmGeneratedPhotos(db,auth,req.body))
    if(req.method==='GET'&&req.query?.view==='photo-diagnostics')return res.json(await readPhotoDiagnostics(db,auth,req.query))
    if(req.method==='POST'&&req.body?.action==='photo-diagnostics')return res.json(await savePhotoDiagnostics(db,auth,req.body))
    if(req.method==='GET'&&req.query?.view==='task-image'){
      const image=await readPreparationImage(db,req.query.id,req.query.image)
      res.setHeader('Cache-Control','private, no-store');res.setHeader('Content-Type',image.type)
      return res.status(200).send(image.data)
    }
    if(req.method==='POST'&&req.body?.action==='refresh-preparation-lot')return res.json(await refreshPreparationLot(db,req.body.account,req.body.lot,user.id))
    if(req.method==='POST'&&req.body?.action==='prepare-listing'){
      const {fillPreparedDraft}=await import('../server/scalency-workspace.js')
      return res.json(await fillPreparedDraft(db,req.body.id))
    }
    if(req.method==='GET'&&req.query?.view==='pricing'){
      const settings=check2(await db.from('catalog_settings').select('pricing').eq('id',true).maybeSingle())
      return res.json({pricing:settings?.pricing||null,editable:role==='admin'})
    }
    if(req.method==='GET'&&req.query?.view==='photo-chain'){
      const {chainStatus,chainRestartAt}=await import('../server/photo-chain-lease.js')
      return res.json(req.query.light?await chainRestartAt(db):await chainStatus(db))
    }
    if(req.method==='POST'&&req.body?.action==='photo-chain-restart'){
      const {requestChainRestart}=await import('../server/photo-chain-lease.js')
      return res.json(await requestChainRestart(db,req.body))
    }
    if(req.method==='POST'&&req.body?.action==='photo-chain-stop'){
      const {requestChainStop}=await import('../server/photo-chain-lease.js')
      return res.json(await requestChainStop(db,req.body))
    }
    if(req.method==='POST'&&req.body?.action==='photo-claims'){
      const {claimPhotos}=await import('../server/photo-chain-lease.js')
      return res.json(await claimPhotos(db,req.body))
    }
    if(req.method==='POST'&&req.body?.action==='photo-chain-lease'){
      const {claimChainLease}=await import('../server/photo-chain-lease.js')
      return res.json(await claimChainLease(db,req.body))
    }
    if(req.method==='GET'&&req.query?.view==='muse-status'){
      const {museStatus}=await import('../server/muse-photos.js')
      res.setHeader('Cache-Control','private, no-store')
      return res.json(await museStatus(db,req))
    }
    if(req.method==='POST'&&req.body?.action==='muse-photo'){
      const {musePhoto}=await import('../server/muse-photos.js')
      return res.json(await musePhoto(db,req,req.body))
    }
    if(req.method==='POST'&&req.body?.action==='warm-listings')return res.json(await warmListings(db,user))
    if(req.method==='POST'&&req.body?.action==='reset-unfinished'){
      if(role!=='admin')return res.status(403).json({error:'Réservé à l’administrateur.'})
      const {resetUnfinished}=await import('../server/reset-unfinished.js')
      return res.json(await resetUnfinished(db,user,req.body))
    }
    if(req.method==='POST'&&req.body?.action==='clear-preparations')return res.json(await clearPreparations(db,req.body))
    if(req.method==='POST'&&req.body?.action==='retry-generation')return res.json(await retryGeneration(db,req.body))
    if(req.method==='POST'&&req.body?.action==='redo-generation')return res.json(await redoGeneration(db,req.body))
    if(req.method==='POST'&&req.body?.action==='remove-preparation')return res.json(await removePreparation(db,req.body))
    if(req.method==='GET'&&req.query?.view==='tasks-all')return res.json(await preparationAll(db))
    if(req.method==='GET'&&req.query?.view==='tasks')return res.json(await preparationList(db,req.query.account,Number(req.query.page||0),req.query.stage,role==='admin'?user.id:null,req.query.lot))
    if(req.method==='GET'&&req.query?.view==='task'){
      res.setHeader('Cache-Control','private, no-store')
      return res.json(await taskDetails(db,req.query.id,req.query.resources!=='lazy',req.query.photos==='staged'))
    }
    if(req.method==='GET'&&req.query?.view==='task-views'){
      res.setHeader('Cache-Control','private, no-store')
      return res.json(await readDressViews(db,req.query.id,{peek:req.query.peek==='1'}))
    }
    if(req.method==='POST'&&req.body?.action==='dress-views')return res.json(await chooseDressViews(db,req.body))
    if(req.method==='GET'&&req.query?.view==='task-resources')return res.json(await taskResources(db,req.query.id))
    if(req.method==='POST'&&['task-upload','task-submit','task-stage-photos','task-recheck'].includes(req.body?.action))return res.json(await taskAction(db,req,req.body))
    if(req.method==='GET'&&req.query?.view==='allocation-filters'){
      if(role!=='admin')throw new AppError('Accès administrateur requis.',403)
      res.setHeader('Cache-Control','private, no-store');return res.json(await readAllocationFilters(db))
    }
    if(req.method==='GET'&&req.query?.view==='distribution-rules'){
      if(role!=='admin')throw new AppError('Accès administrateur requis.',403)
      res.setHeader('Cache-Control','private, no-store');return res.json(await readRules(db))
    }
    if(req.method==='GET'&&req.query?.view==='daily-goals'){
      if(role!=='admin')throw new AppError('Accès administrateur requis.',403)
      res.setHeader('Cache-Control','private, no-store')
      // Scalency may take 20 s or more: the first display does not wait for it.
      if(req.query.quick==='1')return res.json(await dailyGoals(db,user,{quick:true}))
      const {syncPage}=await import('../server/scalency-workspace.js')
      let sync_delayed=false
      const ready=syncPage(db,'jobs').catch(()=>{sync_delayed=true})
      const goals=await dailyGoals(db,user,{ready})
      return res.json({...goals,sync_delayed})
    }
    // Suggestions de robes trouvées par le robot SHEIN : la liste, le choix (Catalogue ou refus), les réglages.
    if(req.method==='GET'&&req.query?.view==='suggestions'||req.method==='POST'&&['suggestion-decide','suggestion-config'].includes(req.body?.action)){
      if(role!=='admin')throw new AppError('Accès administrateur requis.',403)
      const suggestions=await import('../server/suggestions.js')
      res.setHeader('Cache-Control','private, no-store')
      if(req.method==='GET')return res.json(await suggestions.listSuggestions(db))
      return res.json(req.body.action==='suggestion-decide'?await suggestions.decideSuggestions(db,user,req.body):await suggestions.saveSuggestionConfig(db,req.body))
    }
    // Bouton « Poster » d'une vente d'un concurrent : notre texte (une seule demande à l'IA), et les photos de l'annonce
    // vendue et du produit Temu relayées à la page, qui les joint dans ChatGPT.
    if(req.method==='POST'&&req.body?.action==='rival-muse'){
      if(role!=='admin')throw new AppError('Accès administrateur requis.',403)
      const {rivalMuse}=await import('../server/rival-muse.js')
      res.setHeader('Cache-Control','private, no-store')
      return res.json(await rivalMuse(db,user,req,req.body))
    }
    if(req.method==='POST'&&req.body?.action==='rival-text'||req.method==='GET'&&req.query?.view==='rival-image'){
      if(role!=='admin')throw new AppError('Accès administrateur requis.',403)
      const post=await import('../server/rival-post.js')
      res.setHeader('Cache-Control','private, no-store')
      if(req.method==='POST')return res.json(await post.rivalText(req.body,{db,user}))
      const image=await post.rivalImage(req.query.url)
      res.setHeader('Content-Type',image.type);res.setHeader('X-Content-Type-Options','nosniff')
      return res.status(200).send(image.data)
    }
    // Concurrents suivis sur Vinted : leurs ventes, et la liste des comptes à suivre.
    if(req.method==='GET'&&['rivals','rival-reviews','rival-sort','rival-train','rival-photo-trial'].includes(req.query?.view)||req.method==='POST'&&['rival-add','rival-remove','rival-reject','rival-keep','rival-train','rival-train-add','rival-config'].includes(req.body?.action)){
      if(role!=='admin')throw new AppError('Accès administrateur requis.',403)
      const rivals=await import('../server/rivals.js')
      res.setHeader('Cache-Control','private, no-store')
      if(req.method==='GET'&&req.query?.view==='rival-sort')return res.json(await rivals.listSort(db,{limit:req.query.limit,skip:req.query.skip}))
      if(req.method==='GET'&&req.query?.view==='rival-photo-trial')return res.json(await (await import('../server/photo-trial.js')).listTrial(db,{shot:req.query.shot}))
      if(req.method==='GET'&&req.query?.view==='rival-train')return res.json(await rivals.listTrain(db,{limit:req.query.limit,skip:req.query.skip}))
      return res.json(req.query?.view==='rival-reviews'&&req.method==='GET'?await rivals.listReviews(db):req.method==='GET'?await rivals.listRivals(db,req.query.period):await rivals.saveRivals(db,req.body))
    }
    // Suivi des commandes passées sur Temu : la liste lue par le robot, et son interrupteur.
    if(req.method==='GET'&&req.query?.view==='temu-orders'||req.method==='POST'&&req.body?.action==='temu-orders-config'){
      if(role!=='admin')throw new AppError('Accès administrateur requis.',403)
      const orders=await import('../server/temu-orders.js')
      res.setHeader('Cache-Control','private, no-store')
      if(req.method==='POST'){
        const saved=await orders.configTemuOrders(db,{on:req.body.on,now:req.body.now})
        // « Relire maintenant » : le robot est prévenu, il n'attend pas la fin de sa pause.
        if(req.body.now===true)await notifyCollector(db)
        return res.json(saved)
      }
      const {readShare}=await import('../server/rival-phone.js')
      return res.json(await orders.listTemuOrders(db,user,Date.now(),{resolve:link=>readShare('temu',link,fetch).then(share=>share?.goods||'')}))
    }
    if(req.method==='GET'&&req.query?.view==='pick-choices'){
      if(role!=='admin')throw new AppError('Accès administrateur requis.',403)
      res.setHeader('Cache-Control','private, no-store')
      return res.json(await pickChoices(db,req.query))
    }
    if(req.method==='GET'&&req.query?.view==='goals'){
      if(role!=='admin')throw new AppError('Accès administrateur requis.',403)
      return res.json(await preparationGoals(db,user))
    }
    if(req.method==='GET'&&req.query?.view==='collection-status'){
      let ref
      try{[ref]=collectionReferences(req.query.reference,1)}catch{throw new AppError('Référence SHEIN invalide.')}
      res.setHeader('Cache-Control','no-store')
      const result=await db.from('catalog_collection_jobs').select('status,message,product_id,started_at,finished_at').eq('reference_key',ref.reference_key).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1).maybeSingle()
      check(result.error)
      return res.json({job:result.data})
    }
    if (req.method === 'GET') {
      if (req.query?.product_id) {
        if (!isId(req.query.product_id)) throw new AppError('Produit invalide.')
        if(!(await manualProductIds(db)).includes(req.query.product_id))throw new AppError('Cette fiche ne figure pas dans le catalogue fournisseur.',404)
        const { data,error,count } = await db.from('catalog_observations').select('*',{count:'exact'})
          .eq('product_id',req.query.product_id).order('observed_at',{ascending:false}).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(200)
        check(error); return res.json({ observations:data,count })
      }
      const offset=Number(req.query?.offset || 0)
      if (!Number.isSafeInteger(offset) || offset<0 || offset>1000000) throw new AppError('Page invalide.')
      // The fiches need the list of ids; nothing else has to wait for it.
      const listed=manualProductIds(db)
      const [ids,rows,removals,settings,tracking]=await Promise.all([
        listed,listed.then(found=>manualCatalogRows(db,found.slice(offset,offset+250))),removalPage(db,offset),
        offset?{data:null}:db.from('catalog_settings').select('pricing').eq('id',true).maybeSingle(),
        offset?null:readTrackingPeriod(db),
      ])
      check(settings.error)
      return res.json({...rows,...removals,tracking,pricing:settings.data?.pricing||null,library_ready:true,
        product_count:ids.length,item_count:rows.items.length,posted_count:rows.posted.length,
        link_count:rows.links.length,sales_count:rows.sales.length,
        sales_only:false,connected:!!process.env.SCALENCY_API_KEY})
    }
    if (role!=='admin') throw new AppError('Seul un administrateur peut modifier le catalogue.',403)
    const body=req.body
    if(req.method==='POST'&&body?.action==='save-allocation-filters')return res.json(await saveAllocationFilters(db,body.filters))
    if(req.method==='POST'&&body?.action==='save-distribution-rules')return res.json(await saveRules(db,body.rules))
    if(req.method==='POST'&&body?.action==='supplier-exclusion')return res.json(await saveExclusion(db,body))
    if(req.method==='POST'&&body?.action==='distribute-today')return res.json(await distributeToday(db,user,body))
    if(req.method==='POST'&&body?.action==='pick-for-account')return res.json(await pickForAccount(db,user,body))
    if(req.method==='POST'&&body?.action==='distribute-preview')return res.json(await previewToday(db,body))
    if(req.method==='POST'&&body?.action==='account-category')return res.json(await saveAccountCategory(db,body))
    if(req.method==='POST'&&body?.action==='account-stock')return res.json(await saveAccountStock(db,body,user))
    if(req.method==='POST'&&body?.action==='replace-preparation')return res.json(await replacePreparation(db,user,body))
    if(req.method==='POST'&&body?.action==='move-preparation')return res.json(await movePreparation(db,body))
    if(req.method==='POST'&&body?.action==='distribute')return res.json(await distribute(db,user,body))
    if(req.method==='POST'&&body?.action==='allocate')return res.json(await allocatePreparations(db,user,body.goals))
    if(body?.action==='library-sync')return res.status(410).json({error:'Ouvre le dressing Scalency pour synchroniser les annonces.'})
    if (!body || typeof body!=='object') throw new AppError('Formulaire invalide.')
    if(req.method==='POST'&&['catalog-preview-dresses','catalog-remove-dresses'].includes(body.action))
      return res.json(await removeCatalogDresses(db,user,body))
    if(req.method==='POST' && body.action==='supplier') {
      const product=validateSupplierAssociation(body)
      const {data,error}=await db.rpc('scalency_create_catalog_product_for_sku',{p_sku:product.sku,p_supplier_id:product.supplier_id,p_supplier_url:product.supplier_url,p_updated:body.updated_at})
      if(error?.message?.includes('link_conflict'))throw new AppError('Cette association a changé. Actualisez avant de recommencer.',409)
      if(error?.message?.includes('sku_missing'))throw new AppError('Ce SKU ne correspond à aucune vente suivie.',409)
      check(error);await registerCatalogRefs(db,collectionReferences(product.supplier_url,1));return res.json({saved:true,product_id:data})
    }
    if (req.method==='POST') {
      try {
        const done=await handleLibraryAction(db,user,body)
        if(body.action==='library-add'||(body.action==='library-verify'&&done.queued))await notifyCollector(db)
        if(done!==undefined)return res.json(done)
      }
      catch(e) { if(missingRelation(e))throw new AppError('La bibliothèque doit d’abord être activée dans Supabase (migration 20261106130000_library.sql).',503); throw e }
    }
    if (req.method==='POST' && body.action==='observe') {
      const {product,observation}=validateObservation(body)
      const {data,error}=await db.rpc('record_catalog_observation',{p_product:product,p_observation:observation,p_user:user.id})
      check(error);await registerCatalogRefs(db,collectionReferences(product.supplier_url,1));return res.json({saved:true,product_id:data})
    }
    if (req.method==='POST' && body.action==='sync') throw new AppError('Le catalogue se remplit automatiquement à partir des ventes. L’import de toutes les annonces a été retiré.',410)
    if (req.method==='PATCH' && body.action==='link') {
      if (typeof body.sku!=='string' || !body.sku.trim() || body.sku.length>200 || (body.product_id!==null && !isId(body.product_id)) ||
        (body.updated_at!==null && !Number.isFinite(Date.parse(body.updated_at)))) throw new AppError('Association invalide.')
      const {error}=await db.rpc('scalency_link_catalog_sku',{p_sku:body.sku.trim(),p_product:body.product_id,p_updated:body.updated_at})
      if (error?.message?.includes('link_conflict')) throw new AppError('Cette association a changé. Actualisez avant de recommencer.',409)
      if (error?.message?.includes('sku_missing')) throw new AppError('Ce SKU ne correspond à aucune vente suivie.',409)
      check(error)
      return res.json({saved:true})
    }
    throw new AppError('Action inconnue.')
  } catch (error) {
    if(error.message?.includes('unsold_reference'))return res.status(409).json({error:'Seuls les articles ayant une vente depuis le début du suivi peuvent être enregistrés.'})
    const setup=['42P01','PGRST202','PGRST205'].includes(error.code)
    console.error('catalog_request_failed',{code:error.code||'unknown',status:error.status||500})
    return res.status(setup?503:error.status||500).json({error:setup?'Le catalogue est en cours d’activation. Réessayez dans un instant.':(error instanceof AppError||error instanceof ScalencyError)?error.message:'Impossible d’enregistrer. Vos données existantes sont conservées.'})
  }
}
export default meter(handler)

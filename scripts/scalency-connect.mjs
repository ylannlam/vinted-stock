import {resetPendingAllocations} from './reset-pending-allocations.mjs'
import {repairDraftOptions} from './repair-draft-options.mjs'
import {writeSaleSku} from '../server/scalency-sale-sync.js'
import {enableWebhook} from '../server/scalency-webhook.js'
import {createClient} from '@supabase/supabase-js'
import {remote,collections,snapshot} from '../server/scalency-api.js'
import {refreshListingCatalogs} from '../server/scalency-catalogs.js'
import {finishHistory} from '../server/scalency-history.js'
import {restrictOrderPage} from '../src/lib/shopPeriod.js'
import {refreshShopPage,shopSources} from '../server/shop-refresh.js'

// Populate an empty workspace once. Later refreshes and history imports run in the app.
if(process.env.VERCEL_ENV==='production' && process.env.SCALENCY_API_KEY){
  const db=createClient(process.env.VITE_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
  const check=r=>{if(r.error)throw Error(r.error.code||'database');return r.data}
  console.log('Catalogue · anciennes demandes clôturées',JSON.stringify(await resetPendingAllocations(db)))
  // Inspect only the supplier size labels and dimensions of the reported product.
  const sample=check(await db.from('catalog_products').select('details,sizes').eq('supplier_sku','sz260112180061093070148').limit(1))[0]
  if(sample){
    const show=m=>[m.name,m.value]
    for(const row of sample.sizes||[])console.log('Guide SHEIN · variante',JSON.stringify([row.size,(row.measures||[]).map(show)]))
    for(const row of sample.details||[])if(/ · |mesures|measurements/i.test(row.name))console.log('Guide SHEIN · tableau',JSON.stringify(show(row)))
  }
  const me=await remote('me')
  if(!me.subscription?.active)throw Error('Abonnement Scalency inactif.')
  for(const kind of collections){
    const old=check(await db.from('scalency_sync').select('kind').eq('kind',kind).maybeSingle())
    if(old&&kind!=='accounts')continue
    const response=await remote(kind,{query:{limit:100,...(kind==='orders'?{state:'all',sort:'order_date'}:{})}})
    const page=kind==='orders'?restrictOrderPage(response):response
    const rows=(page.data||[]).map(r=>snapshot(kind,r))
    if(rows.length)check(await db.from('scalency_records').upsert(rows,{onConflict:'kind,account,remote_id'}))
    if(!old)check(await db.from('scalency_sync').upsert({kind,cursor_value:page.next_cursor||null,complete:!page.has_more},{onConflict:'kind',ignoreDuplicates:true}))
    console.log('Scalency · '+kind+' · '+rows.length+' entrées vérifiées')
  }
  try{await enableWebhook(db);console.log('Scalency · notifications connectées')}catch(e){console.warn('Scalency · notifications à vérifier dans Comptes (',e.status||'connexion',')')}
  console.log('Catégories Scalency disponibles',await refreshListingCatalogs(db))
  const optionRepair='draft-options-public-catalog-v1'
  if(!check(await db.from('scalency_settings').select('id').eq('id',optionRepair).maybeSingle())){
    const audit=await repairDraftOptions(db)
    console.log('Brouillons · vérification des options',JSON.stringify(audit))
    if(!audit.concurrent&&!audit.unavailable)check(await db.from('scalency_settings').upsert({id:optionRepair,value:{...audit,at:new Date().toISOString()}}))
  }
  await finishHistory(db)
  // Reconcile existing sales after upgrading the sync, including earlier seller-entered references.
  const reconciliation='sales-reconcile-v2'
  const previous=check(await db.from('scalency_settings').select('id').eq('id',reconciliation).maybeSingle())
  if(!previous){
    const audit={}
    for(const source of ['ventes','annulations']){
      const totals={read:0,added:0,statusChanged:0},seen=new Set()
      let cursor=''
      do{
        const result=await refreshShopPage(db,source,cursor,true)
        for(const key of Object.keys(totals))totals[key]+=result.summary[key]
        cursor=result.next
        if(cursor&&seen.has(cursor))throw Error('Page de ventes Scalency répétée.')
        seen.add(cursor)
      }while(cursor)
      audit[source]=totals
    }
    const sku={confirmed:0,transmitted:0,conflicts:0,pending:0}
    for(let offset=0;;offset+=100){
      const links=check(await db.from('scalency_settings').select('value').like('id','sku-link:%').order('id').range(offset,offset+99))
      for(const {value} of links){
        try{
          const result=await writeSaleSku(db,value,remote,{backfill:true})
          if(result.conflict)sku.conflicts++
          else if(result.cachePending)sku.pending++
          else if(result.already)sku.confirmed++
          else sku.transmitted++
        }catch(e){if(e.status===429)throw e;sku.pending++}
      }
      if(links.length<100)break
    }
    audit.sku=sku
    console.log('Rapprochement ventes Scalency',JSON.stringify(audit))
    if(!sku.pending)check(await db.from('scalency_settings').upsert({id:reconciliation,value:{...audit,at:new Date().toISOString()}}))
  }
  // Warm the photo gallery once; subsequent refreshes run from the authenticated site.
  for(const source of Object.keys(shopSources)){
    const marker=check(await db.from('scalency_settings').select('id').eq('id','dressing-read-v1:'+source).maybeSingle())
    if(marker)continue
    try{
      let cursor=''
      const seen=new Set()
      do{
        const result=await refreshShopPage(db,source,cursor)
        cursor=result.next
        if(cursor&&seen.has(cursor))throw Error('Repeated cursor')
        seen.add(cursor)
      }while(cursor)
    }catch{console.warn('Dressing · actualisation disponible dans le site pour '+source)}
  }
  check(await db.rpc('scalency_import_references'))
  check(await db.rpc('scalency_connect_pieces'))
}

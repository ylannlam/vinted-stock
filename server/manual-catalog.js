// Membership is explicit. Collector observations, sales and historical library
// rows do not create an entry, even when they arrive after the catalog reset.
const prefix='supplier-catalog-entry:'
const check=r=>{if(r.error)throw r.error;return r.data}
const unique=values=>[...new Set(values.filter(Boolean))]
const normalize=v=>String(v||'').trim().toLowerCase()
export const unreadableColorMessage='Couleur non reconnue sur cette fiche. Les autres articles peuvent continuer ; vérifie ce produit puis relance-le.'

export async function retryManualColorFailures(db,deviceId){
  const recent=new Date(Date.now()-48*60*60*1000).toISOString()
  const failed=check(await db.from('catalog_collection_jobs').select('id,reference_key,input,expected_sku,expected_supplier_id')
    .eq('collector_id',deviceId).eq('status','failed').eq('message',unreadableColorMessage)
    .gte('finished_at',recent).order('finished_at',{ascending:false}).limit(25))
  const keys=unique(failed.map(r=>r.reference_key))
  if(!keys.length)return 0
  const [registered,jobs]=await Promise.all([
    db.from('scalency_settings').select('id').in('id',keys.map(k=>prefix+k)),
    db.from('catalog_collection_jobs').select('id,reference_key').in('reference_key',keys)
      .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(100),
  ])
  const allowed=new Set(check(registered).map(row=>row.id.slice(prefix.length)))
  const latest=new Map()
  for(const job of check(jobs))if(!latest.has(job.reference_key))latest.set(job.reference_key,job.id)
  const refs=failed.filter(row=>allowed.has(row.reference_key)&&latest.get(row.reference_key)===row.id)
    .map(({reference_key,input,expected_sku,expected_supplier_id})=>({reference_key,input,expected_sku,expected_supplier_id}))
  if(!refs.length)return 0
  return check(await db.rpc('enqueue_catalog_collection',{p_refs:refs}))
}

export async function registerCatalogRefs(db,refs){
  if(!refs.length)return
  check(await db.from('scalency_settings').upsert(refs.map(r=>({
    id:prefix+r.reference_key,value:{input:r.input},
  })),{onConflict:'id',ignoreDuplicates:true}))
}

async function all(query){
  const rows=[]
  for(let offset=0;;offset+=250){
    const r=await query().range(offset,offset+249)
    if(offset&&r.error?.code==='PGRST103')return rows
    const page=check(r)
    rows.push(...page)
    if(page.length<250)return rows
  }
}

async function matching(db,table,columns,column,values,order,bySku=false){
  const keys=unique(bySku?values.map(normalize):values)
  // Fewer, larger lookups sent together: each one is a request through the relay, and they used to wait for each other.
  // A batch is bounded by its count and by the length of its filter in the address (long SKUs, escaped « _ »).
  const size=bySku?60:80,room=3500,batches=[]
  let batch=[],used=0
  for(const key of keys){
    const cost=new URLSearchParams({v:bySku?column+'.ilike.'+JSON.stringify(String(key).replace(/[\\%_]/g,c=>'\\'+c)):String(key)}).toString().length+3
    if(batch.length&&(batch.length>=size||used+cost>room)){batches.push(batch);batch=[];used=0}
    batch.push(key);used+=cost
  }
  if(batch.length)batches.push(batch)
  const pages=await Promise.all(batches.map(async batch=>{
    const found=await all(()=>{
      let q=db.from(table).select(columns)
      // Quote PostgREST filter operands and escape SQL LIKE wildcards in literal SKUs.
      if(bySku)q=q.or(batch.map(v=>column+'.ilike.'+JSON.stringify(v.replace(/[\\%_]/g,c=>'\\'+c))).join(','))
      else q=q.in(column,batch)
      for(const field of order)q=q.order(field)
      return q
    })
    return found.filter(r=>batch.includes(bySku?normalize(r[column]):r[column]))
  }))
  // One order for the whole result, whatever the batches: callers that keep the first row get the same one every time.
  const rank=(a,b)=>a==null?(b==null?0:1):b==null?-1:typeof a==='number'&&typeof b==='number'?a-b:String(a)<String(b)?-1:String(a)>String(b)?1:0
  return pages.flat().sort((a,b)=>{for(const field of order){const d=rank(a[field],b[field]);if(d)return d}return 0})
}

async function manualReferences(db){
  const entries=await all(()=>db.from('scalency_settings').select('id').like('id',prefix+'%').order('id'))
  const keys=entries.map(r=>r.id.slice(prefix.length))
  const ids=keys.filter(k=>k.startsWith('product:')).map(k=>k.slice(8))
  const skus=keys.filter(k=>k.startsWith('sku:')).map(k=>k.slice(4))
  const [direct,bySku,links]=await Promise.all([
    matching(db,'catalog_products','id,supplier_id','supplier_id',ids,['id']),
    matching(db,'catalog_products','id,supplier_sku','supplier_sku',skus,['id'],true),
    matching(db,'catalog_sku_links','product_id,sku','sku',skus,['sku'],true),
  ])
  const resolved=new Map(keys.map(key=>[key,null]))
  for(const p of direct)resolved.set('product:'+p.supplier_id,p.id)
  const primary=new Map(),aliases=new Map()
  function add(map,sku,id){
    if(!id)return
    const key=normalize(sku)
    if(!map.has(key))map.set(key,new Set())
    map.get(key).add(id)
  }
  for(const p of bySku)add(primary,p.supplier_sku,p.id)
  for(const l of links)add(aliases,l.sku,l.product_id)
  for(const sku of skus){
    const candidates=primary.get(sku)||aliases.get(sku)
    if(candidates?.size===1)resolved.set('sku:'+sku,[...candidates][0])
    else if(candidates?.size>1)resolved.delete('sku:'+sku)
  }
  return resolved
}

export async function manualProductIds(db){
  return unique([...(await manualReferences(db)).values()]).sort()
}

// Inspect only explicit catalogue members. Keep unresolved SKU/link entries so a first
// failed read can be retried alongside products that already have a catalogue row.
export async function manualPriceCheckInputs(db,cutoff){
  const refs=await manualReferences(db)
  if(!refs.size)return {refs,products:[],jobs:[]}
  const [products,jobs]=await Promise.all([
    matching(db,'catalog_products','id,supplier_id,supplier_sku,supplier_url,last_checked_at','id',[...refs.values()],['id']),
    all(()=>db.from('catalog_collection_jobs').select('id,reference_key,product_id,expected_sku,expected_supplier_id,status,created_at,finished_at')
      .or('status.in.(queued,running),finished_at.gt.'+cutoff+',created_at.gt.'+cutoff).order('id')),
  ])
  return {refs,products,jobs}
}

const dedupe=(rows,key)=>[...new Map(rows.map(r=>[key(r),r])).values()]
export async function manualCatalogRows(db,ids){
  const [products,links]=await Promise.all([
    matching(db,'scalency_product_library','*','id',ids,['id']),
    matching(db,'catalog_sku_links','*','product_id',ids,['sku']),
  ])
  const skus=unique([...products.map(p=>p.supplier_sku),...links.map(l=>l.sku)])
  const [postedById,postedBySku,itemBySku,itemBySupplier,sales]=await Promise.all([
    matching(db,'scalency_posted_catalog','*','product_id',ids,['account_id','id']),
    matching(db,'scalency_posted_catalog','*','sku',skus,['account_id','id'],true),
    matching(db,'scalency_catalog_sales','*','sku',skus,['id'],true),
    matching(db,'scalency_catalog_sales','*','supplier_id',products.map(p=>p.supplier_id),['id']),
    matching(db,'scalency_sales_by_sku','*','sku',skus,['sku','currency'],true),
  ])
  return {products,links,sales,items:dedupe([...itemBySku,...itemBySupplier],r=>r.id),
    posted:dedupe([...postedById,...postedBySku.filter(r=>!r.product_id||ids.includes(r.product_id))],r=>JSON.stringify([r.account_id,r.id]))}
}

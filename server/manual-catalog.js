// Membership is explicit. Collector observations, sales and historical library
// rows do not create an entry, even when they arrive after the catalog reset.
const prefix='supplier-catalog-entry:'
const check=r=>{if(r.error)throw r.error;return r.data}
const unique=values=>[...new Set(values.filter(Boolean))]
const normalize=v=>String(v||'').trim().toLowerCase()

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
  const rows=[]
  const keys=unique(bySku?values.map(normalize):values)
  for(let i=0;i<keys.length;i+=20){
    const batch=keys.slice(i,i+20)
    const found=await all(()=>{
      let q=db.from(table).select(columns)
      // Quote PostgREST filter operands and escape SQL LIKE wildcards in literal SKUs.
      if(bySku)q=q.or(batch.map(v=>column+'.ilike.'+JSON.stringify(v.replace(/[\\%_]/g,c=>'\\'+c))).join(','))
      else q=q.in(column,batch)
      for(const field of order)q=q.order(field)
      return q
    })
    rows.push(...found.filter(r=>batch.includes(bySku?normalize(r[column]):r[column])))
  }
  return rows
}

export async function manualProductIds(db){
  const entries=await all(()=>db.from('scalency_settings').select('id').like('id',prefix+'%').order('id'))
  const keys=entries.map(r=>r.id.slice(prefix.length))
  const ids=keys.filter(k=>k.startsWith('product:')).map(k=>k.slice(8))
  const skus=keys.filter(k=>k.startsWith('sku:')).map(k=>k.slice(4))
  const [direct,bySku,links]=await Promise.all([
    matching(db,'catalog_products','id,supplier_id','supplier_id',ids,['id']),
    matching(db,'catalog_products','id,supplier_sku','supplier_sku',skus,['id'],true),
    matching(db,'catalog_sku_links','product_id,sku','sku',skus,['sku'],true),
  ])
  const resolved=new Set(direct.map(p=>p.id))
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
    if(candidates?.size===1)resolved.add([...candidates][0])
  }
  return [...resolved].sort()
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

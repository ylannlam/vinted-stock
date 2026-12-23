import {useState} from 'react'
import {collectionReferences} from '../lib/collector'
import ArticlePhotos from './ArticlePhotos'
import {CATEGORIES,categoryLabel,postedStatus,productCategory,salePriceOf,validatePricing} from '../lib/library'
import {observationChange} from '../lib/catalog'
import {safeUrl,money} from '../lib/fulfillment'

const button='rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-40'
const primary='rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-40'
const field='rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm'
const euros=v=>`${Number(v).toLocaleString('fr-FR',{maximumFractionDigits:2})} €`

export function CategoryChips({value,onChange,counts}) {
  // Une catégorie choisie reste visible (avec « Toutes ») même si la recherche ne trouve rien dedans :
  // sinon le filtre continue d'agir sans qu'on puisse l'enlever.
  const used=CATEGORIES.filter(([k])=>counts[k]||k===value)
  if(used.length<2&&value==='all')return null
  return <div className="library-chips" role="group" aria-label="Catégories">
    <button aria-pressed={value==='all'} onClick={()=>onChange('all')}>Toutes <span>{Object.values(counts).reduce((a,b)=>a+b,0)}</span></button>
    {used.map(([k,label])=><button key={k} aria-pressed={value===k} onClick={()=>onChange(k)}>{label} <span>{counts[k]||0}</span></button>)}
  </div>
}

function CopyLine({label,value}) {
  const [done,setDone]=useState(false)
  if(!value)return null
  return <div className="library-copy"><span className="card-eyebrow">{label}</span><span className="library-copy-value">{value}</span>
    <button type="button" onClick={()=>navigator.clipboard?.writeText(value).then(()=>{setDone(true);setTimeout(()=>setDone(false),1200)})}>{done?'Copié':'Copier'}</button></div>
}

function SalePrice({product,pricing,isAdmin,busy,onMeta}) {
  const [editing,setEditing]=useState(false),[value,setValue]=useState('')
  const sale=salePriceOf(product,pricing)
  if(editing)return <form className="library-sale-edit" onSubmit={e=>{e.preventDefault();onMeta({product_id:product.id,category:product.category||null,sale_price:value||null}).then(()=>setEditing(false),()=>{})}}>
    <input aria-label="Prix de vente" inputMode="decimal" autoFocus className={field+' w-20'} value={value} onChange={e=>setValue(e.target.value)} placeholder="€"/>
    <button className={button} disabled={busy}>OK</button><button type="button" className={button} onClick={()=>setEditing(false)}>×</button>
  </form>
  return <div><span className="card-eyebrow">Prix de vente</span>
    <span className="library-sale">{sale?euros(sale.price):'—'}</span>
    <span className="library-sale-note">{sale?.manual?'choisi':sale?'grille':'grille à définir'}{isAdmin&&<button type="button" className="ml-1 underline" onClick={()=>{setValue(sale?.manual?String(sale.price):'');setEditing(true)}}>modifier</button>}</span>
  </div>
}

export function CategorySelect({product,isAdmin,busy,onMeta}) {
  const current=productCategory(product),detected=productCategory({...product,category:null})
  if(!isAdmin)return <span className="library-category">{categoryLabel(current)}</span>
  // "Automatique" gives the choice back to detection. A dress follows the dress price rules in the allocation.
  return <select aria-label="Catégorie" className="library-category" disabled={busy} value={product.category?current:''}
    title="La catégorie Robe applique le plafond d’achat des robes à la répartition et à la publication."
    onChange={e=>onMeta({product_id:product.id,category:e.target.value||null,sale_price:product.sale_price??null})}>
    <option value="">{categoryLabel(detected)} (automatique)</option>
    {CATEGORIES.map(([k,label])=><option key={k} value={k}>{label}</option>)}
  </select>
}

// Carte d'un produit Shein (vendu ou ajouté).
export function LibraryCard({product,sales=0,skus=[],pricing,isAdmin,busy,onDetails,onMeta,onCreateListing,selected,onSelect,pickLabel='Répartir',refused=''}) {
  const delta=observationChange(product),photos=Array.isArray(product.photos)?product.photos:[]
  const sku=product.supplier_sku||skus[0]||''
  const pending=['queued','running'].includes(product.collection_status)
  const sale=salePriceOf(product,pricing),gain=sale&&product.price!=null?Math.round((sale.price-product.price)*100)/100:0
  return <article className={'catalog-card'+(selected?' is-picked':'')}>
    <ArticlePhotos photos={[product.photo_url,...photos]} title={product.title} onOpen={()=>onDetails(product)} badge={pending?'Récupération…':['blocked','failed'].includes(product.collection_status)?'À vérifier':undefined}/>
    {onSelect&&(refused&&!selected?<span className="catalog-pick is-refused">{refused}</span>:<label className="catalog-pick"><input type="checkbox" aria-label={pickLabel==='Répartir'?'Sélectionner '+(product.title||'cet article')+' pour la répartition':pickLabel+' '+(product.title||'cet article')} checked={!!selected} onChange={e=>onSelect(product.id,e.target.checked)}/> {refused||pickLabel}</label>)}
    <div className="catalog-card-body">
      <button className="article-title-button" onClick={()=>onDetails(product)}><h2 className="article-title">{product.title||'Article Shein'}</h2></button>
      <div className="catalog-sizes" aria-label="Tailles proposées">{(product.sizes||[]).slice(0,8).map(s=><span key={s.size} className={s.availability==='unavailable'?'is-unavailable':s.availability==='unknown'?'is-unknown':''}>{s.size}</span>)}{!product.sizes?.length&&<span className="sizes-pending">{pending?'Récupération en cours…':'Tailles à récupérer'}</span>}</div>
      <div className="catalog-price-row library-prices">
        <SalePrice product={product} pricing={pricing} isAdmin={isAdmin} busy={busy} onMeta={onMeta}/>
        <div><span className="card-eyebrow">Achat</span><strong className="library-shein">{product.price==null?'—':money(product.price)}</strong>{delta&&delta.amount!==0&&<span className={'price-change '+(delta.amount>0?'is-up':'is-down')}>{delta.amount>0?'en hausse, ':'en baisse, '}avant {money(product.previous_price)}</span>}{gain>0&&<span className="library-gain">gain {money(gain)}</span>}</div>
      </div>
      <div className="catalog-card-meta"><CategorySelect product={product} isAdmin={isAdmin} busy={busy} onMeta={onMeta}/><span className={sales?'is-sold':undefined}>{sales?`${sales} vente${sales>1?'s':''}`:product.sold?'Vendu':'Jamais vendu'}</span></div>
      <p className="text-xs text-gray-600">{product.last_checked_at?'Vérifié le '+new Date(product.last_checked_at).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):'En attente du premier relevé'}{['failed','blocked'].includes(product.collection_status)&&' · Prix à revérifier'}</p>
      <CopyLine label="SKU" value={sku}/>
      <div className="catalog-card-footer">
        {onCreateListing&&sku?<button className="article-open-button" onClick={()=>onCreateListing(sku)}>Créer une annonce</button>:<button className="article-open-button" onClick={()=>onDetails(product)}>Ouvrir la fiche</button>}
        {safeUrl(product.supplier_url)&&<a className="article-details-link" href={product.supplier_url} target="_blank" rel="noreferrer">Shein ↗</a>}
      </div>
    </div>
  </article>
}

// Carte d'un SKU posté sur Dotb mais pas encore vendu.
export function PostedCard({group,pricing,isAdmin,busy,onDetails,onMeta,onCollect,onCreateListing}) {
  const p=group.product,statuses=[...new Set(group.items.map(i=>postedStatus(i.status)))]
  const vinted=group.prices.length?group.prices.length>1?`${euros(group.prices[0])} – ${euros(group.prices.at(-1))}`:euros(group.prices[0]):'—'
  const pending=['queued','running'].includes(p?.collection_status)
  return <article className="catalog-card">
    <ArticlePhotos photos={[group.photo_url,p?.photo_url]} title={group.title} onOpen={()=>p&&onDetails(p)} badge={`${group.items.length} annonce${group.items.length>1?'s':''}`}/>
    <div className="catalog-card-body">
      <div className="catalog-card-meta">{p?<CategorySelect product={p} isAdmin={isAdmin} busy={busy} onMeta={onMeta}/>:<span className="library-category">{categoryLabel(productCategory({title:group.title}))}</span>}<span>{statuses.join(' · ')}</span></div>
      <h2 className="article-title">{group.title}</h2>
      <div className="catalog-price-row library-prices">
        <div><span className="card-eyebrow">Shein</span><strong className="library-shein">{p?.price==null?'—':money(p.price)}</strong></div>
        <div><span className="card-eyebrow">Sur Vinted</span><span className="library-sale">{vinted}</span>{p&&salePriceOf(p,pricing)&&<span className="library-sale-note">conseillé {euros(salePriceOf(p,pricing).price)}</span>}</div>
      </div>
      {!!group.accounts.length&&<p className="text-xs text-slate-500">Comptes : {group.accounts.slice(0,4).join(', ')}{group.accounts.length>4?` +${group.accounts.length-4}`:''}</p>}
      {group.sku?<CopyLine label="SKU" value={group.sku}/>:<p className="text-xs text-slate-500">SKU à renseigner</p>}
      <div className="flex flex-wrap gap-2">{group.items.filter(i=>i.id&&i.account_id).map(i=><a key={i.account_id+"/"+i.id} className="article-details-link" href={"#dressing?"+new URLSearchParams({id:i.id,account:i.account_id})}>Annonce · {i.account_login||i.account_id}</a>)}</div>
      <div className="catalog-card-footer">
        {p?<button className="article-open-button" onClick={()=>onDetails(p)}>Fiche Shein</button>
          :isAdmin&&group.sku?<button className="article-open-button" disabled={busy} onClick={()=>onCollect(group)}>{pending?'Récupération…':'Récupérer sur Shein'}</button>:<span className="text-xs text-slate-400">Fiche Shein à récupérer</span>}
        {onCreateListing&&group.sku&&<button className="article-details-link" onClick={()=>onCreateListing(group.sku)}>Reposter</button>}
      </div>
    </div>
  </article>
}

export function AddReferencesPanel({busy,onAdd}) {
  const [text,setText]=useState(''),[error,setError]=useState('')
  const lines=text.split(/\r?\n/).filter(line=>line.trim()).length
  async function submit(value){
    setError('')
    try{
      collectionReferences(value,250)
      await onAdd(value)
      setText('')
    }catch(e){setError(e.message)}
  }
  function paste(event){
    const value=event.clipboardData.getData('text/plain')
    const field=event.currentTarget
    if(busy||!value||field.selectionEnd-field.selectionStart!==field.value.length)return
    event.preventDefault()
    setText(value)
    void submit(value)
  }
  return <section className="catalog-add-form">
    <label htmlFor="supplier-references" className="block font-semibold">Ajouter des modèles</label>
    <textarea id="supplier-references" aria-describedby="supplier-references-help" rows={lines>1?4:1} spellCheck={false} readOnly={busy} className={field+' w-full font-mono text-xs'} placeholder="Colle des liens SHEIN ou des SKU, un par ligne" value={text} onPaste={paste} onChange={e=>{setText(e.target.value);setError('')}}/>
    <button className={button} disabled={busy||!lines||lines>250} onClick={()=>submit(text)}>{busy?'Mise en file…':lines>0?`Ajouter ${lines} article${lines>1?'s':''}`:'Ajouter'}</button>
    <p id="supplier-references-help" className="text-xs text-slate-600">Collées, les références (250 au maximum) s’ajoutent toutes seules. Écrites au clavier, clique sur Ajouter.</p>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  </section>
}

// One coefficient for every robe: sale price = purchase price × coefficient, rounded to the euro.
export function PricingPanel({pricing,busy,onSave,onClose}) {
  const [above,setAbove]=useState(pricing?.above==null?'':String(pricing.above).replace('.',',')),[error,setError]=useState('')
  const tiers=pricing?.tiers?.length||0
  function save(){
    try{if(!String(above).trim())throw Error('Indique le coefficient, par exemple 2,5.');const valid=validatePricing({tiers:[],above});setError('');onSave(valid)}
    catch(e){setError(e.message)}
  }
  const n=Number(String(above).replace(',','.'))
  return <section className="rounded-2xl border border-teal-100 bg-white p-4 space-y-3">
    <div className="flex items-start justify-between gap-3"><div><h2 className="font-semibold">Prix de vente</h2><p className="text-xs text-slate-500 mt-1">Un seul coefficient pour toutes les robes : prix de vente = prix d’achat × coefficient, arrondi à l’euro. Un prix choisi à la main sur un article reste prioritaire.{tiers>0&&' L’enregistrement remplace les '+tiers+' paliers de l’ancienne grille.'}</p></div><button className={button} onClick={onClose}>Fermer</button></div>
    <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-slate-500">Prix d’achat ×</span>
      <input aria-label="Coefficient du prix de vente" inputMode="decimal" className={field+' w-20'} value={above} onChange={e=>setAbove(e.target.value)} placeholder="2,5"/>
      {n>0&&<span className="text-slate-500">ex. 15 € d’achat → {Math.round(15*n)} € de vente</span>}</div>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="flex justify-end"><button className={primary} disabled={busy} onClick={save}>Enregistrer le coefficient</button></div>
  </section>
}

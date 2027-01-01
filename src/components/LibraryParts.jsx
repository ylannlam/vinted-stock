import {useState} from 'react'
import {collectionReferences} from '../lib/collector'
import ArticlePhotos from './ArticlePhotos'
import {CATEGORIES,categoryLabel,postedStatus,productCategory,salePriceOf,validatePricing} from '../lib/library'
import {observationChange} from '../lib/catalog'
import {safeUrl,money} from '../lib/fulfillment'
import MoreMenu from './MoreMenu'
import './Catalogue.css'

const button='rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-40'
const primary='rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-40'
const field='rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm'
const euros=v=>`${Number(v).toLocaleString('fr-FR',{maximumFractionDigits:2})} €`

export function CategoryFilter({value,onChange,counts}) {
  // Une catégorie choisie reste visible (avec « Toutes ») même si la recherche ne trouve rien dedans :
  // sinon le filtre continue d'agir sans qu'on puisse l'enlever.
  const used=CATEGORIES.filter(([k])=>counts[k]||k===value)
  if(used.length<2&&value==='all')return null
  return <select className="lb-select" aria-label="Catégorie" value={value} onChange={e=>onChange(e.target.value)}>
    <option value="all">Toutes les catégories</option>{used.map(([k,label])=><option key={k} value={k}>{label} ({counts[k]||0})</option>)}
  </select>
}

// La fiche SHEIN n'a pas pu être lue, ou son prix manque : le modèle est à contrôler avant de le proposer.
export const reading=p=>['queued','running'].includes(p?.collection_status)
export const needsCheck=p=>!reading(p)&&(['blocked','failed'].includes(p?.collection_status)||p?.price==null)
// Copie le SKU depuis « ⋯ » ; la carte le confirme un instant sur sa ligne d'état.
function useCopy(){
  const [copied,setCopied]=useState(false)
  return [copied,value=>navigator.clipboard?.writeText(value).then(()=>{setCopied(true);setTimeout(()=>setCopied(false),1500)},()=>{})]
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

// Prix de vente et catégorie d'un modèle : réglés dans sa fiche, plus sur chaque carte.
export function ProductSettings({product,pricing,isAdmin,busy,onMeta}) {
  const sale=salePriceOf(product,pricing),gain=sale&&product.price!=null?Math.round((sale.price-product.price)*100)/100:0
  return <section className="lb-settings" aria-label="Prix de vente et catégorie"><SalePrice product={product} pricing={pricing} isAdmin={isAdmin} busy={busy} onMeta={onMeta}/>
    <div><span className="card-eyebrow">Achat</span><span className="library-sale">{product.price==null?'—':money(product.price)}</span>{gain>0&&<span className="library-gain">gain {money(gain)}</span>}</div>
    <div><span className="card-eyebrow">Catégorie</span><CategorySelect product={product} isAdmin={isAdmin} busy={busy} onMeta={onMeta}/></div></section>
}

// Carte d'un modèle SHEIN : une grande photo, son prix d'achat, une ligne d'état, un seul bouton. La deuxième photo apparaît au survol.
export function LibraryCard({product,sales=0,skus=[],pricing,onDetails,onCreateListing,selected,onSelect,picking,note='',refused='',rank}) {
  const delta=observationChange(product),photos=Array.isArray(product.photos)?product.photos:[],title=product.title||'cet article'
  const sku=product.supplier_sku||skus[0]||'',sale=salePriceOf(product,pricing),check=needsCheck(product)
  const [copied,copy]=useCopy(),open=()=>onDetails(product),toggle=()=>onSelect(product.id,!selected)
  const [tone,state]=copied?['ok','SKU copié']:refused?['warn',refused]:reading(product)?['','Lecture de la fiche en cours…']:check?['warn',product.price==null?'Prix à relever':'Lien à vérifier']
    :delta?.amount>0?['up',`+${money(delta.amount)} · avant ${money(product.previous_price)}`]:delta?.amount<0?['ok',`−${money(-delta.amount)} · avant ${money(product.previous_price)}`]
    :note?['',note]:sales?['',`${sales} vente${sales>1?'s':''}`]:['',product.sold?'Déjà vendue':'Pas encore vendue']
  const verify=check&&!picking&&!selected
  return <article className={'lb-card'+(selected?' is-picked':'')} title={product.title||undefined}>
    <ArticlePhotos photos={[product.photo_url,...photos]} title={product.title} onOpen={open} badge={rank?'n° '+rank:undefined}/>
    <div className="lb-body">
      <div className="lb-price"><strong>{product.price==null?'—':money(product.price)}</strong>{sale&&<span>revente {euros(sale.price)}</span>}
        <MoreMenu label={'Autres actions : '+title}>
          <button type="button" onClick={open}>Fiche, prix et catégorie</button>
          {onSelect&&verify&&<button type="button" onClick={toggle}>Choisir pour la répartition</button>}
          {onCreateListing&&sku&&<button type="button" onClick={()=>onCreateListing(sku)}>Créer une annonce</button>}
          {sku&&<button type="button" onClick={()=>copy(sku)}>Copier le SKU</button>}
          {safeUrl(product.supplier_url)&&<a href={product.supplier_url} target="_blank" rel="noreferrer">Voir sur SHEIN ↗</a>}
        </MoreMenu></div>
      <p className={'lb-state '+tone} role={copied?'status':undefined}>{state}</p>
      {verify?<button type="button" className="lb-button amber" onClick={open}>Vérifier</button>
        :onSelect?<button type="button" className="lb-button" aria-pressed={!!selected} aria-label={(selected?'Choisie : ':'Choisir ')+title} disabled={!!refused&&!selected} onClick={toggle}>{selected?'✓ Choisie':'Choisir'}</button>
        :<button type="button" className="lb-button" onClick={open}>Voir la fiche</button>}
    </div>
  </article>
}

// Carte d'un SKU en ligne sur Vinted.
export function PostedCard({group,pricing,isAdmin,busy,onDetails,onCollect,onCreateListing}) {
  const p=group.product,statuses=[...new Set(group.items.map(i=>postedStatus(i.status)))],count=group.items.length,[copied,copy]=useCopy()
  const vinted=group.prices.length?group.prices.length>1?`${euros(group.prices[0])} – ${euros(group.prices.at(-1))}`:euros(group.prices[0]):'—'
  const advised=p&&salePriceOf(p,pricing),ads=group.items.filter(i=>i.id&&i.account_id)
  return <article className="lb-card" title={group.title}>
    <ArticlePhotos photos={[group.photo_url,p?.photo_url]} title={group.title} onOpen={()=>p&&onDetails(p)}/>
    <div className="lb-body">
      <div className="lb-price"><strong>{vinted}</strong>{advised&&<span>conseillé {euros(advised.price)}</span>}
        <MoreMenu label={'Autres actions : '+group.title}>
          {p&&<button type="button" onClick={()=>onDetails(p)}>Fiche, prix et catégorie</button>}
          {onCreateListing&&group.sku&&<button type="button" onClick={()=>onCreateListing(group.sku)}>Reposter</button>}
          {group.sku&&<button type="button" onClick={()=>copy(group.sku)}>Copier le SKU</button>}
          {!!ads.length&&<><hr/><p>Ses annonces</p></>}
          {ads.slice(0,8).map(i=><a key={i.account_id+'/'+i.id} href={'#dressing?'+new URLSearchParams({id:i.id,account:i.account_id})}>{i.account_login||i.account_id}</a>)}
        </MoreMenu></div>
      <p className={'lb-state'+(group.sku?'':' warn')} role={copied?'status':undefined}>{copied?'SKU copié':group.sku?`${count} annonce${count>1?'s':''} · ${statuses.join(', ')}`:'SKU à renseigner'}</p>
      {p?<button type="button" className="lb-button" onClick={()=>onDetails(p)}>Voir la fiche</button>
        :isAdmin&&group.sku?<button type="button" className="lb-button" disabled={busy} onClick={()=>onCollect(group)}>Récupérer sur SHEIN</button>:<button type="button" className="lb-button" disabled>Fiche à récupérer</button>}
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

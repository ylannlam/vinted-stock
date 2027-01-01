import {useState} from 'react'
import {bestSellers,measuresForSize} from '../lib/library'
import ArticlePhotos from './ArticlePhotos'
import {missingProductFields} from '../lib/catalog'
import {safeUrl,money} from '../lib/fulfillment'
import SmallPhoto from './SmallPhoto'
import MoreMenu from './MoreMenu'
import './Catalogue.css'
const date=value=>value?new Date(value).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):'Pas encore vérifié'
const button='rounded-lg border px-3 py-2 text-sm bg-white hover:bg-gray-50 disabled:opacity-40'
export function ProductDetails({product,items,onPreparePhoto,onRefresh,refreshing=false,progress,settings}) {
  const photos=[...new Set([product.photo_url,...(Array.isArray(product.photos)?product.photos:[])].filter(safeUrl))]
  const sizeCount=product.sizes?.length||0
  const measured=product.sizes?.filter(s=>measuresForSize(product,s.size).length).length||0
  return <div className="space-y-4">{settings}{onPreparePhoto&&<button className={button} onClick={onPreparePhoto}>Préparer les photos avec la DA d’un compte</button>}
    {!!missingProductFields(product).length&&<p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">Non récupéré : {missingProductFields(product).join(', ')}. Ces informations restent à compléter.</p>}
    <p className="text-sm font-mono break-all">{product.supplier_sku||'SKU non récupéré'}</p>
    <div className="bg-slate-50 p-4 rounded-xl"><p className="text-sm">Prix affiché sur Shein : <strong>{product.price==null?'À récupérer':money(product.price)}</strong></p><p className="text-xs text-gray-500 mt-1">{date(product.observed_at)} · {product.color||'Couleur non précisée'}{product.price_scope==='product'?' · avant sélection de taille, hors coupons':''}</p></div>
    <div><div className="flex items-center justify-between gap-2 mb-2"><h3 className="font-semibold text-sm">Prix et mesures par taille</h3>{onRefresh&&<button type="button" className={button} disabled={refreshing} onClick={onRefresh}>Relire les mesures</button>}</div>
      {sizeCount>0&&measured<sizeCount&&<p className="mb-2 text-sm text-amber-900">{measured===0?'Aucune mesure du vêtement relevée.':`Mesures relevées pour ${measured} taille(s) sur ${sizeCount}.`}</p>}
      {progress&&<p role="status" className="mb-2 text-sm text-teal-800">{progress}</p>}
      {product.sizes?.length?<div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr className="border-b"><th className="p-2">Taille</th><th className="p-2">Prix SHEIN</th><th className="p-2">Mesures du vêtement</th></tr></thead>
        <tbody>{product.sizes.map(s=><tr key={s.size} className="border-b align-top"><th className="p-2">{s.size}{s.availability==='unavailable'&&<small className="block font-normal">Épuisée</small>}</th><td className="p-2 whitespace-nowrap">{s.price!=null&&s.currency==='EUR'?money(s.price):'Non relevé'}{s.price_observed_at&&<small className="block text-slate-500">{date(s.price_observed_at)}</small>}</td><td className="p-2">{measuresForSize(product,s.size).map(m=>m.name+' : '+m.value).join(' · ')||'Non relevées'}</td></tr>)}</tbody>
      </table></div>:<p className="text-sm text-gray-500">Tailles à récupérer.</p>}</div>
    {photos.length>0&&<section aria-label="Photos du produit"><h3 className="font-semibold text-sm mb-2">Photos ({photos.length})</h3>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">{photos.map((url,i)=><a key={url} href={url} target="_blank" rel="noreferrer"><SmallPhoto src={url} className="w-full aspect-[3/4] rounded-lg object-cover" alt={`${product.title||'Article'} · Photo ${i+1} sur ${photos.length}`} referrerPolicy="no-referrer"/></a>)}</div>
    </section>}
    {product.description&&<div><h3 className="font-semibold text-sm mb-2">Description Shein</h3><p className="text-sm whitespace-pre-wrap text-gray-600">{product.description}</p></div>}
    <div><h3 className="font-semibold text-sm mb-2">Détails du produit</h3>{product.details?.length?<dl className="text-sm divide-y">{product.details.map((d,i)=><div key={i} className="py-2"><dt className="text-gray-500">{d.name}</dt><dd>{d.value}</dd></div>)}</dl>:<p className="text-sm text-gray-500">Aucun détail supplémentaire récupéré.</p>}</div>
    <div><h3 className="font-semibold text-sm mb-2">Ventes reliées · {items.length}</h3>{items.map(item=><div key={item.id} className="border-t py-2 text-sm"><p>{item.title}</p><p className="text-xs text-gray-500">{item.sku} · {item.status==='pending'?'En attente de publication':item.status==='imported'?'Importée depuis Vinted':item.status||'Statut inconnu'} · {money(item.price,item.currency||'EUR')}</p></div>)}{!items.length&&<p className="text-sm text-gray-500">Aucune vente portant ce SKU.</p>}</div>
    <a className="text-sm text-teal-700 underline" href={product.supplier_url} target="_blank" rel="noreferrer">Ouvrir la fiche Shein ↗</a>
  </div>
}
const PERIODS=[[7,'7 jours'],[30,'30 jours'],[90,'90 jours'],[null,'Depuis le début']]
const ago=ms=>{const d=Math.floor((Date.now()-ms)/86400000);return d<1?'aujourd’hui':d===1?'hier':`il y a ${d} j`}
// Les SKU les plus vendus (annulations et retours exclus), les premiers en haut. Mêmes cartes que le reste du catalogue.
export function BestSellerList({data,search,onDetails,onCreateListing,selection=[],onSelect,picking,refused={}}) {
  const [days,setDays]=useState(30)
  const all=bestSellers(data,{days}),q=search.trim().toLowerCase()
  const rows=all.filter(r=>!q||`${r.sku} ${r.title}`.toLowerCase().includes(q)),sales=all.reduce((n,r)=>n+r.count,0)
  const said=r=>`${r.count} vente${r.count>1?'s':''} · dernière ${ago(r.last)}`
  return <section>
    <div className="lb-title"><h2>Meilleures ventes</h2><p>{sales} vente{sales>1?'s':''}, les plus vendues en haut.</p>
      <div className="lb-tools"><div className="lb-pills" role="group" aria-label="Période">{PERIODS.map(([d,label])=><button key={label} type="button" aria-pressed={days===d} onClick={()=>setDays(d)}>{label}</button>)}</div></div></div>
    {rows.length?<div className="lb-grid">{rows.slice(0,60).map((r,i)=>{const p=r.product,chosen=!!p&&selection.includes(p.id),no=p&&refused[p.id]
      return <article key={r.sku} className={'lb-card'+(chosen?' is-picked':'')} title={r.title}>
        <ArticlePhotos photos={[r.photo]} title={r.title} onOpen={()=>p&&onDetails(p)} badge={'n° '+(i+1)}/>
        <div className="lb-body"><div className="lb-price"><strong>{p?.price!=null?money(p.price,'EUR'):r.priced?money(r.revenue/r.priced,'EUR'):'—'}</strong>{p?.price==null&&r.priced>0&&<span>vendu en moyenne</span>}
            <MoreMenu label={'Autres actions : '+r.title}>{p&&<button type="button" onClick={()=>onDetails(p)}>Fiche, prix et catégorie</button>}
              {onCreateListing&&<button type="button" onClick={()=>onCreateListing(r.sku)}>Reposter</button>}
              {r.priced>0&&<p>{money(r.revenue,'EUR')} encaissés{r.priced<r.count?' (partiel)':''}</p>}<p>SKU {r.sku}</p></MoreMenu></div>
          <p className={'lb-state'+(no?' warn':'')}>{no||said(r)}</p>
          {p&&onSelect?<button type="button" className="lb-button" aria-pressed={chosen} aria-label={(chosen?'Choisie : ':'Choisir ')+r.title} disabled={!!no&&!chosen} onClick={()=>onSelect(p.id,!chosen)}>{chosen?'✓ Choisie':'Choisir'}</button>
            :onCreateListing&&!picking?<button type="button" className="lb-button" onClick={()=>onCreateListing(r.sku)}>Reposter</button>
            :<button type="button" className="lb-button" disabled={!p} onClick={()=>onDetails(p)}>{p?'Voir la fiche':'Fiche à récupérer'}</button>}</div>
      </article>})}</div>
    :<p className="lb-empty">{q?'Aucune vente pour cette recherche.':days?`Aucune vente avec SKU sur ${days} jours. Essaie une période plus longue.`:'Aucune vente avec SKU pour l’instant. Les prochaines ventes portant tes SKU alimenteront ce classement.'}</p>}
  </section>
}

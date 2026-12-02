import {useState} from 'react'
import {collectionReceipt} from '../lib/collectionReceipt'

function Receipt({product,busy,retry}){
  const r=collectionReceipt(product),at=Date.parse(product.last_checked_at)
  return <li className="space-y-1 border-t py-3">
    <strong>{product.supplier_sku||product.supplier_id}</strong> · {product.title}
    <p>{r.photos} photo{r.photos===1?'':'s'} en galerie · Prix relevés {r.sizes-r.missingPrice.length}/{r.sizes} · Tailles avec mesures utilisables {r.sizes-r.missingMeasures.length}/{r.sizes}</p>
    <p className="text-xs">{Number.isFinite(at)?'Dernière lecture le '+new Date(at).toLocaleString('fr-FR'):'En attente d’une première lecture'}{product.collection_message?' · '+product.collection_message:''}</p>
    {!r.sizes&&<p>Aucune taille standard disponible ou identifiée.</p>}
    {!!r.missingPrice.length&&<p>Prix à relire · {r.missingPrice.join(', ')}</p>}
    {!!r.missingMeasures.length&&<p>Mesures manquantes · {r.missingMeasures.join(', ')}</p>}
    {!!r.conflicts.length&&<p>Mesures contradictoires · {r.conflicts.join(' ; ')}</p>}
    <button className="text-teal-800 underline" type="button" disabled={busy||!product.supplier_url} onClick={()=>retry(product)}>Relire cette fiche</button>
  </li>
}
export default function CollectionReceipts({products,busy,retry,progress}){
  const [query,setQuery]=useState(''),[page,setPage]=useState(0),[open,setOpen]=useState(false)
  const needle=query.trim().toLowerCase()
  const matches=open?products.filter(p=>[p.supplier_sku,p.supplier_id,p.title].some(v=>String(v||'').toLowerCase().includes(needle))):[]
  const last=Math.max(0,Math.ceil(matches.length/10)-1),index=Math.min(page,last)
  return <details className="text-sm" onToggle={e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open)}}>
    <summary className="cursor-pointer font-semibold">Relevés du robot par SKU</summary>
    {open&&<div className="space-y-2 py-3">
      <input className="rounded border px-3 py-2" aria-label="Rechercher un relevé par SKU" placeholder="Rechercher un SKU ou un article" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/>
      {progress&&<p role="status">{progress}</p>}
      <ul>{matches.slice(index*10,index*10+10).map(p=><Receipt key={p.id} product={p} busy={busy} retry={retry}/>)}</ul>
      {!matches.length&&<p>Aucun relevé trouvé.</p>}
      {last>0&&<div className="flex items-center gap-3"><button disabled={!index} onClick={()=>setPage(index-1)}>Précédent</button><span>{index+1} / {last+1}</span><button disabled={index>=last} onClick={()=>setPage(index+1)}>Suivant</button></div>}
    </div>}
  </details>
}

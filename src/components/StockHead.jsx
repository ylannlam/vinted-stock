import MoreMenu from './MoreMenu'

const order=['XS','S','M','L','XL','XXL'],rank=s=>order.includes(s)?order.indexOf(s):order.length
// Haut de l'écran Stock (refonte épurée) : recherche, tailles, un seul bouton ; tri, lien SHEIN, plan des rayons et lots sont dans « ⋯ ».
// Les filtres repartent à zéro à chaque visite : aucun article ne reste caché.
export default function StockHead({items,sizes,onSizesChange,searchQuery,onSearchChange,sheinFilter,onSheinFilterChange,sortByEmplacement,onSortToggle,onShowEmplacements,onAdd,picking,onPick}){
  const present=[...new Set(items.map(i=>i.size||'?'))].sort((a,b)=>rank(a)-rank(b)||a.localeCompare(b,'fr',{numeric:true}))
  const shown=[...new Set([...present,...sizes])]
  return <header className="st-head"><h1>Stock</h1>
    <input className="st-find" type="search" value={searchQuery} onChange={e=>onSearchChange(e.target.value)} placeholder="Rayon ou taille" aria-label="Chercher un rayon ou une taille"/>
    <div className="st-sizes" role="group" aria-label="Tailles">{shown.map(s=><button key={s} type="button" aria-pressed={sizes.includes(s)} onClick={()=>onSizesChange(sizes.includes(s)?sizes.filter(x=>x!==s):[...sizes,s])}>{s}</button>)}</div>
    <div className="st-acts"><button type="button" className="st-add" onClick={onAdd}>+ Ajouter un article</button>
      <MoreMenu label="Tri, filtres et rayons">
        <button type="button" onClick={onShowEmplacements}>Plan des rayons</button>
        <button type="button" onClick={onPick}>{picking?'Ne plus préparer de lot':'Préparer un lot'}</button><hr/>
        <p>Ranger par</p>
        <button type="button" aria-pressed={!sortByEmplacement} onClick={()=>sortByEmplacement&&onSortToggle()}>Plus récents</button>
        <button type="button" aria-pressed={!!sortByEmplacement} onClick={()=>!sortByEmplacement&&onSortToggle()}>Rayon</button><hr/>
        <p>Lien SHEIN</p>
        {[['','Tous les articles'],['with','Avec un lien'],['without','Sans lien']].map(([v,label])=><button key={v} type="button" aria-pressed={sheinFilter===v} onClick={()=>onSheinFilterChange(v)}>{label}</button>)}
      </MoreMenu></div>
  </header>
}
// Titre d'une liste : son nombre, une phrase, et de quoi effacer les filtres.
export function StockTitle({label,shown,total=shown,note,onReset}){
  return <div className="st-title"><h2>{label} · {total}</h2><p role="status">{shown===total&&!onReset?note:<>{shown} sur {total}{onReset&&<> · <button type="button" className="st-reset" onClick={onReset}>Effacer les filtres</button></>}</>}</p></div>
}

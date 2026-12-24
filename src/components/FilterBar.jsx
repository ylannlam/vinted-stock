// Filtres du stock disponible, sur une seule ligne. Ils repartent à zéro à chaque visite : aucun article ne reste caché.
export default function FilterBar({items,sizes,onSizesChange,searchQuery,onSearchChange,sheinFilter,onSheinFilterChange,sortByEmplacement,onSortToggle,onShowEmplacements,total}){
  const order=['XS','S','M','L','XL','XXL'],rank=s=>order.includes(s)?order.indexOf(s):order.length
  const counts=new Map()
  for(const i of items)counts.set(i.size||'?',(counts.get(i.size||'?')||0)+1)
  const present=[...counts].sort(([a],[b])=>rank(a)-rank(b)||a.localeCompare(b,'fr',{numeric:true}))
  const filtered=sizes.length>0||searchQuery||sheinFilter
  return <div className="st-filters">
    <label className="st-search"><span>Rechercher</span><input type="search" value={searchQuery} onChange={e=>onSearchChange(e.target.value)} placeholder="Rayon (A1, B3…) ou taille"/></label>
    <label><span>Taille</span><select value={sizes[0]||''} onChange={e=>onSizesChange(e.target.value?[e.target.value]:[])}><option value="">Toutes ({items.length})</option>{present.map(([s,n])=><option key={s} value={s}>{s} ({n})</option>)}</select></label>
    <label><span>Lien SHEIN</span><select value={sheinFilter} onChange={e=>onSheinFilterChange(e.target.value)}><option value="">Tous</option><option value="with">Avec lien</option><option value="without">Sans lien</option></select></label>
    <label><span>Trier par</span><select value={sortByEmplacement?'rayon':'recent'} onChange={onSortToggle}><option value="recent">Plus récents</option><option value="rayon">Rayon</option></select></label>
    <button type="button" onClick={onShowEmplacements}>Plan des rayons</button>
    <p role="status">{total} article{total>1?'s':''}{filtered&&<> · <button type="button" className="st-reset" onClick={()=>{onSizesChange([]);onSearchChange('');onSheinFilterChange('')}}>Effacer les filtres</button></>}</p>
  </div>
}

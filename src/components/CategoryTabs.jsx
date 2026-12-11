import {useEffect, useRef} from 'react'
import {
  TAB_HOME, TAB_TOUT, TAB_SALES, TAB_LISTINGS, TAB_PUBLICATION, TAB_COMPTES_VINTED,
  TAB_CATALOG, TAB_BUDGET, TAB_A_RECEVOIR, TAB_A_ENVOYER, TAB_A_ENVOYER_LOT, TAB_ENVOYES, TAB_PARCELS, TAB_ALICIA,
} from '../constants'

const stockTabs = [TAB_TOUT, TAB_A_RECEVOIR, TAB_A_ENVOYER, TAB_A_ENVOYER_LOT, TAB_ENVOYES, TAB_PARCELS]
const sections = [
  [TAB_HOME, 'Accueil'],
  [TAB_TOUT, 'Stock physique'],
  [TAB_SALES, 'Ventes'],
  [TAB_ALICIA, 'Préparation', 'admin|stock'],
  [TAB_LISTINGS, 'Annonces', 'admin'],
  [TAB_PUBLICATION, 'Publication', 'admin'],
  [TAB_COMPTES_VINTED, 'Comptes', 'admin'],
  [TAB_CATALOG, 'Catalogue fournisseur'],
  [TAB_BUDGET, 'Budget', 'admin'],
]

export default function CategoryTabs({ active, onChange, items = [], commandes = [], userRole, sentCount = 0 }) {
  if (userRole === 'employe') return null

  const inStock = stockTabs.includes(active)
  const stockItems = inStock ? items : []
  const sold = stockItems.filter(item => item.status === 'vendu')
  const groups = sold.reduce((totals, item) => {
    if (item.bordereau_url) totals[item.bordereau_url] = (totals[item.bordereau_url] || 0) + 1
    return totals
  }, {})
  const steps = [
    [TAB_TOUT, 'Disponibles', stockItems.filter(item => item.status === 'en_stock').length],
    [TAB_A_RECEVOIR, 'À recevoir', commandes.length],
    [TAB_A_ENVOYER, 'À envoyer', sold.filter(item => !item.bordereau_url || groups[item.bordereau_url] < 2).length],
    [TAB_A_ENVOYER_LOT, 'Lots', Object.values(groups).filter(count => count > 1).length],
    [TAB_ENVOYES, 'Envoyés', sentCount],
    [TAB_PARCELS, 'Colis et retours', null],
  ]

  // Sur téléphone le menu défile sur une ligne : l'onglet ouvert reste visible.
  const row = useRef(null)
  useEffect(() => {
    const current = row.current?.querySelector('[aria-current="page"]')
    if (current && row.current.scrollWidth > row.current.clientWidth) row.current.scrollLeft = current.offsetLeft - (row.current.clientWidth - current.offsetWidth) / 2
  }, [active])
  return <div className="workspace-navigation sticky top-14 z-20">
    <nav ref={row} aria-label="Navigation principale" className="workspace-nav-row">
      {sections.filter(([, , role]) => !role || role.split('|').includes(userRole)).map(([id, label]) => {
        const selected = id === active || (id === TAB_TOUT && inStock)
        return <button key={id} type="button" aria-current={selected ? 'page' : undefined}
          className={`workspace-nav-link text-sm font-medium transition ${selected ? 'is-active' : 'text-slate-500 hover:bg-slate-50'}`}
          onClick={() => onChange(id)}>{label}</button>
      })}
    </nav>
    {inStock && <nav aria-label="Étapes du stock physique" className="max-w-screen-2xl mx-auto flex flex-wrap gap-1 px-3 py-2 border-t bg-slate-50">
      {steps.map(([id, label, count]) => <button key={id} type="button" aria-current={active === id ? 'page' : undefined}
        className={`rounded-lg px-3 py-2 text-xs ${active === id ? 'bg-white shadow-sm text-teal-800 font-semibold' : 'text-slate-500'}`}
        onClick={() => onChange(id)}>{label}{count != null && <span className="ml-1 opacity-70">{count}</span>}</button>)}
    </nav>}
  </div>
}

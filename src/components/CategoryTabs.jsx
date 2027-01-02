import {useEffect,useRef,useState} from 'react'
import Logo from './Logo'
import MenuIcon from './MenuIcon'
import PageSteps from './PageSteps'
import {
  TAB_HOME, TAB_TOUT, TAB_SALES, TAB_LISTINGS, TAB_PUBLICATION, TAB_COMPTES_VINTED, TAB_HISTORY, TAB_TOOLS,
  TAB_CATALOG, TAB_RIVALS, TAB_BUDGET, TAB_A_RECEVOIR, TAB_A_ENVOYER, TAB_A_ENVOYER_LOT, TAB_ENVOYES, TAB_PARCELS, TAB_ALICIA, TAB_ADSPOWER,
} from '../constants'

const stockTabs=[TAB_TOUT,TAB_A_RECEVOIR,TAB_A_ENVOYER,TAB_A_ENVOYER_LOT,TAB_ENVOYES]
const publishTabs=[TAB_ALICIA,TAB_LISTINGS,TAB_PUBLICATION]
// « Messages » n'est plus dans le menu depuis le 31/12/2026 : les réponses aux acheteuses se font dans Scalency. Sa page reste joignable par #messages.
// « Suggestions » n'est plus dans le menu depuis le 02/01/2027 (« onglet suggestion ça sert à rien ») : ses vêtements viennent des
// ventes des concurrents, et la recherche de robes du robot est éteinte. Sa page reste joignable par #suggestions.
// [onglet, nom, dessin, rôles] ; sans rôle : administrateur et stock. Les trois étapes de mise en ligne sont numérotées.
const groups=[
  ['',[[TAB_HOME,'Accueil','home']]],
  ['Expédier',[[TAB_SALES,'Ventes','bag'],[TAB_PARCELS,'Colis et retours','box']]],
  ['Mettre en ligne',[[TAB_ALICIA,'Préparation',1],[TAB_LISTINGS,'Annonces',2,'admin'],[TAB_PUBLICATION,'Publication',3,'admin']]],
  ['Articles',[[TAB_TOUT,'Stock','shelf'],[TAB_CATALOG,'Catalogue','book'],[TAB_ADSPOWER,'Dressing','tag'],[TAB_RIVALS,'Concurrents','find','admin']]],
  ['Gestion',[[TAB_COMPTES_VINTED,'Comptes','user','admin'],[TAB_BUDGET,'Budget','euro','admin'],[TAB_HISTORY,'Historique','history'],[TAB_TOOLS,'Outils','tool','admin']]],
]
const allowed=role=>groups.map(([title,links])=>[title,links.filter(([,,,only])=>!only||only===role)]).filter(([,links])=>links.length)
const isOpen=(id,active)=>id===active||(id===TAB_TOUT&&stockTabs.includes(active))

function Link({link:[id,label,icon],active,onChange,count}){
  return <button type="button" className="menu-link" aria-current={isOpen(id,active)?'page':undefined} onClick={()=>onChange(id)}>
    {typeof icon==='number'?<span className="menu-step" data-step={icon} aria-hidden="true"/>:<MenuIcon name={icon}/>}{label}
    {count?.n>0&&<span className={'menu-count'+(count.hot?' hot':'')} title={count.title}>{count.n}</span>}
  </button>
}
function Search({onSearch,done}){
  return <form className="menu-find" role="search" onSubmit={e=>{e.preventDefault();const field=e.currentTarget.elements.q,q=field.value.trim();if(q){onSearch(q);field.value='';field.blur();done?.()}}}>
    <MenuIcon name="find"/><input name="q" type="search" placeholder="Robe, SKU ou rayon" aria-label="Chercher un article"/></form>
}
// Menu de gauche sur ordinateur ; barre du bas et panneau « Plus » sur téléphone.
export default function CategoryTabs({active,onChange,userRole,counts={},onSearch,profile,onLogout}){
  const [more,setMore]=useState(false),panel=useRef(null),opener=useRef(null)
  useEffect(()=>{setMore(false)},[active])
  useEffect(()=>{
    if(!more)return
    const before=document.body.style.overflow
    document.body.style.overflow='hidden';panel.current?.querySelector('button')?.focus()
    return ()=>{document.body.style.overflow=before;opener.current?.focus()}
  },[more])
  if(userRole==='employe')return null
  const menu=allowed(userRole),go=id=>{setMore(false);onChange(id)}
  const account=onLogout&&<button type="button" className="menu-link" onClick={onLogout}><MenuIcon name="out"/>Déconnexion</button>
  const bottom=[[TAB_HOME,'Accueil','home'],[TAB_SALES,'Ventes','bag'],[TAB_ALICIA,'Publier','send'],[TAB_TOUT,'Stock','shelf']]
  const here=id=>isOpen(id,active)||(id===TAB_ALICIA&&publishTabs.includes(active))
  const elsewhere=!bottom.some(([id])=>here(id))
  return <>
    <aside className="menu-side">
      <div className="menu-brand"><Logo size={28}/>Stock Vinted</div>
      {onSearch&&<Search onSearch={onSearch}/>}
      <nav aria-label="Navigation principale">{menu.map(([title,links])=><div key={title} className="menu-group">{title&&<p>{title}</p>}
        {links.map(link=><Link key={link[0]} link={link} active={active} onChange={onChange} count={counts[link[0]]}/>)}</div>)}</nav>
      <div className="menu-end">{profile?.pseudo&&<p>{profile.pseudo}</p>}{account}</div>
    </aside>
    <nav className="menu-bottom" aria-label="Menu du téléphone">
      {bottom.map(([id,label,icon])=><button key={id} type="button" aria-current={here(id)?'page':undefined} onClick={()=>go(id)}><MenuIcon name={icon}/>{label}
        {counts[id]?.n>0&&<i className={counts[id].hot?'hot':''}>{counts[id].n}</i>}</button>)}
      <button type="button" ref={opener} aria-expanded={more} aria-current={elsewhere?'true':undefined} onClick={()=>setMore(true)}><MenuIcon name="more"/>Plus</button>
    </nav>
    {more&&<div className="menu-more" onClick={e=>{if(e.target===e.currentTarget)setMore(false)}} onKeyDown={e=>{if(e.key==='Escape')setMore(false)}}>
      <section ref={panel} role="dialog" aria-modal="true" aria-label="Tout le menu">
        <header><strong>Tout le menu</strong><button type="button" aria-label="Fermer le menu" onClick={()=>setMore(false)}><MenuIcon name="close"/></button></header>
        {onSearch&&<Search onSearch={onSearch} done={()=>setMore(false)}/>}
        {menu.filter(([title])=>title).map(([title,links])=><div key={title} className="menu-group"><p>{title}</p><div>{links.map(link=><Link key={link[0]} link={link} active={active} onChange={go} count={counts[link[0]]}/>)}</div></div>)}
        <div className="menu-group">{profile?.pseudo&&<p>{profile.pseudo}</p>}<div>{account}</div></div>
      </section></div>}
  </>
}

// Vue d'ensemble du stock physique : une case par étape. « À envoyer » et « Lots » n'apparaissent que s'il y a quelque chose dedans.
export function StockSteps({active,onChange,items=[],commandes=[],now=new Date()}){
  if(!stockTabs.includes(active))return null
  const sold=items.filter(item=>item.status==='vendu'),ready=items.filter(item=>item.status==='en_stock'),sent=items.filter(item=>item.status==='envoye')
  const lots=sold.reduce((totals,item)=>{if(item.bordereau_url)totals[item.bordereau_url]=(totals[item.bordereau_url]||0)+1;return totals},{})
  const loose=ready.filter(item=>!item.emplacement).length,coming=items.filter(item=>item.status==='a_recevoir').length
  const month=sent.filter(item=>{const at=new Date(item.sent_at||NaN);return at.getMonth()===now.getMonth()&&at.getFullYear()===now.getFullYear()}).length
  const steps=[
    [TAB_TOUT,'Disponibles',ready.length,loose?loose+' sans rayon':'toutes rangées'],
    [TAB_A_RECEVOIR,'À recevoir',commandes.length,coming+' article'+(coming>1?'s':'')+' en route'],
    [TAB_A_ENVOYER,'À envoyer',sold.filter(item=>!item.bordereau_url||lots[item.bordereau_url]<2).length,'vendus, pas encore partis',true],
    [TAB_A_ENVOYER_LOT,'Lots',Object.values(lots).filter(count=>count>1).length,'plusieurs articles, un seul colis',true],
    [TAB_ENVOYES,'Envoyés',sent.length,month+' ce mois-ci'],
  ].filter(([id,,count,,quiet])=>!quiet||count||id===active)
  return <nav aria-label="Étapes du stock physique" className="cl-tiles st-tiles">{steps.map(([id,label,count,note])=>
    <button key={id} type="button" aria-current={active===id?'page':undefined} onClick={()=>onChange(id)}><b>{count}</b><span>{label}</span><small>{note}</small></button>)}</nav>
}
// Sur téléphone, « Publier » ouvre la Préparation : les deux étapes suivantes restent à portée.
export function PublishSteps({active,onChange,userRole}){
  if(userRole!=='admin'||!publishTabs.includes(active))return null
  return <PageSteps label="Étapes de mise en ligne" className="phone-only">{groups[2][1].map(([id,label])=>
    <button key={id} type="button" aria-current={active===id?'page':undefined} onClick={()=>onChange(id)}>{label}</button>)}</PageSteps>
}

// Once the first page is displayed, the code of the other pages is fetched quietly, one file at a time:
// the first click on a tab no longer waits for it. Only code is read, never the database.
const screens=[
  [()=>import('../components/SalesTab')],
  [()=>import('../components/ScalencyWorkspace'),'admin'],
  [()=>import('../components/Wardrobe')],
  [()=>import('../components/ScalencyBatchStudio'),'admin'],
  [()=>import('../components/PublicationTracker'),'admin'],
  [()=>import('../components/AliciaSpace')],
  [()=>import('../components/SheinPreparations')],
  [()=>import('../components/CatalogueTab')],
  [()=>import('../components/BudgetTab'),'admin'],
  [()=>import('../components/VintedAccountsTab'),'admin'],
  [()=>import('../components/AccountPhotos'),'admin'],
  [()=>import('../components/ParcelLogistics')],
  [()=>import('../components/HistoryTab')],
  [()=>import('../components/SheinOrders')],
  [()=>import('../components/ReceptionDesk')],
  [()=>import('../components/DailyPurchaseCart')],
]
export function preloadScreens(role,list=screens,idle=globalThis.requestIdleCallback||(work=>setTimeout(work,200))){
  if(!['admin','stock'].includes(role)||navigator.connection?.saveData)return()=>{}
  const waiting=list.filter(([,only])=>!only||only===role).map(([load])=>load)
  let live=true
  // A file that cannot be read now is asked again by the click itself.
  const next=()=>{const load=live&&waiting.shift();if(load)idle(()=>{if(live)load().catch(()=>{}).then(next)},{timeout:4000})}
  const timer=setTimeout(next,1500)
  return()=>{live=false;clearTimeout(timer)}
}

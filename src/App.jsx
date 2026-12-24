import { useState, useEffect, useRef, lazy, Suspense } from 'react'
const AliciaSpace=lazy(()=>import('./components/AliciaSpace'))
const ParcelLogistics=lazy(()=>import('./components/ParcelLogistics'))
import {TAB_PARCELS,TAB_ALICIA} from './constants'
const AccountPhotos=lazy(()=>import('./components/AccountPhotos'))
const VintedAccountsTab=lazy(()=>import('./components/VintedAccountsTab'))
const ScalencyWorkspace=lazy(()=>import('./components/ScalencyWorkspace'))
const BudgetTab=lazy(()=>import('./components/BudgetTab'))
const CatalogueTab=lazy(()=>import('./components/CatalogueTab'))
import { captureDraft } from './lib/catalog'
import { TAB_ADSPOWER, TAB_LISTINGS, TAB_SALES, TAB_BUDGET, TAB_CATALOG, TAB_RESOURCES, TAB_AGENT } from './constants'
import {useNavigation} from './lib/navigation'
import {readAllRows} from './lib/workspace'
import {clearViewCache,setViewCacheScope} from './lib/viewCache'
import {forgetPhotos} from './lib/photoCache'
import {preloadScreens} from './lib/preloadScreens'
import {ErrorNotice,PageBoundary} from './components/WorkspaceUI'
import ServerAlert from './components/ServerAlert'
import {workspaceErrors} from '../server/workspace'
import {TAB_HOME,TAB_HISTORY,TAB_PUBLICATION} from './constants'
const HistoryTab=lazy(()=>import('./components/HistoryTab'))
const PhotoPreparation=lazy(()=>import('./components/PhotoPreparation'))
import { supabase } from './lib/supabase'
import { uploadBordereau, removeBordereauIfUnused } from './lib/bordereaux'
import { TAB_TOUT, TAB_A_RECEVOIR, TAB_A_ENVOYER, TAB_A_ENVOYER_LOT, TAB_ENVOYES, TAB_COMPTES_VINTED, TAB_WORKSPACE } from './constants'
import Login from './Login'
const ScalencyRelations = lazy(() => import('./components/ScalencyRelations'))
import { recordLogin } from './lib/loginLog'
import { usePersistedState } from './lib/usePersistedState'
import Header from './components/Header'
import CategoryTabs, {PublishSteps,StockSteps} from './components/CategoryTabs'
import useSalesCount from './lib/useSalesCount'
const Gallery = lazy(() => import('./components/Gallery'))
import FilterBar from './components/FilterBar'
const AddItemModal = lazy(() => import('./components/AddItemModal'))
const EditItemModal = lazy(() => import('./components/EditItemModal'))
const SoldModal = lazy(() => import('./components/SoldModal'))
const WorkspaceTab=lazy(()=>import('./components/WorkspaceTab'))
const RealArticles=lazy(()=>import('./components/RealArticles'))
const RealQuickAdd=lazy(()=>import('./components/RealQuickAdd'))
const EmplacementsView = lazy(() => import('./components/EmplacementsView'))
const LotPdfModal = lazy(() => import('./components/LotPdfModal'))
import { getCapacities, getOccupied, firstFreeSlot } from './lib/emplacements'
const AddCommandeModal = lazy(() => import('./components/AddCommandeModal'))
import CommandeCard from './components/CommandeCard'
const CommandeDetailView = lazy(() => import('./components/CommandeDetailView'))
const ReceptionModal = lazy(() => import('./components/ReceptionModal'))

export default function App() {
  const [user, setUser] = useState(null)
  const salesCount=useSalesCount()
  const [authLoading, setAuthLoading] = useState(true)
  const [profile, setProfile] = useState(null)
  const profileFetchedForRef = useRef(null) // évite les double-fetches
  const stockLoadedFor=useRef(null)
  const [profileLoading, setProfileLoading] = useState(false)
  const [activeTab,setActiveTab,navigationFilters]=useNavigation(captureDraft)
  const [stockError,setStockError]=useState(''),[commandeError,setCommandeError]=useState(''),[profileError,setProfileError]=useState(''),[stockNotice,setStockNotice]=useState(''),[photoArticle,setPhotoArticle]=useState(null)
  const [items, setItems] = useState([])
  const [itemsLoading, setItemsLoading] = useState(false)
  // Filtres / recherche / tri : persistés entre les rechargements
  const [filterSizes, setFilterSizes] = usePersistedState('filterSizes', [])
  const [filterSearch, setFilterSearch] = usePersistedState('filterSearch', '')
  const [filterShein, setFilterShein] = usePersistedState('filterShein', '') // '' | 'with' | 'without'
  const [sortByEmplacement, setSortByEmplacement] = usePersistedState('sortByEmplacement', false)
  const [commandes, setCommandes] = useState([])
  const [commandeSearch, setCommandeSearch] = usePersistedState('commandeSearch', '')
  // Vue en cours : commande ouverte / vue emplacements, persistées aussi
  const [selectedCommandeId, setSelectedCommandeId] = usePersistedState('selectedCommandeId', null)
  const [showAddCommandeModal, setShowAddCommandeModal] = useState(false)
  const [receptionCommande, setReceptionCommande] = useState(null)
  const [showEmplacements, setShowEmplacements] = usePersistedState('showEmplacements', false)
  const [lotSelected, setLotSelected] = useState(new Set())
  const [showLotPdfModal, setShowLotPdfModal] = useState(false)
  const [showAddModal, setShowAddModal] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const [soldItem, setSoldItem] = useState(null)

  useEffect(() => {
    localStorage.setItem('activeTab', activeTab)
  }, [activeTab])

  useEffect(() => {
    if(profile && profile.role!=='admin' && [TAB_RESOURCES,TAB_BUDGET,TAB_COMPTES_VINTED,TAB_LISTINGS,TAB_AGENT].includes(activeTab))setActiveTab(TAB_HOME)
    if(activeTab===TAB_RESOURCES&&profile?.role==='admin'){
      if(navigationFilters.section==='listings')setActiveTab(TAB_LISTINGS,navigationFilters.profile?{profile:navigationFilters.profile}:{})
      else setActiveTab(TAB_COMPTES_VINTED,{section:'fonds'})
    }
  }, [profile,activeTab])

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null)
      setAuthLoading(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        clearViewCache()
        void forgetPhotos()
        setActiveTab(TAB_HOME)
        setUser(null)
      } else if (session?.user) {
        // Journalise chaque connexion : login explicite (SIGNED_IN) ET ouverture
        // de l'app avec une session active (INITIAL_SESSION). Aucune déduplication
        // par IP/utilisateur : chaque connexion = une nouvelle entrée.
        if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
          // Différé (setTimeout 0) pour ne pas bloquer le verrou interne de
          // supabase-auth pendant ce callback.
          setTimeout(() => recordLogin(session.user.id), 0)
        }
        // Évite un re-render si c'est le même utilisateur (ex: TOKEN_REFRESHED)
        setUser(prev => prev?.id === session.user.id ? prev : session.user)
      }
    })
    return () => subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (user) {
      // Ne fetch le profil qu'une seule fois par utilisateur
      if (profileFetchedForRef.current !== user.id) {
        profileFetchedForRef.current = user.id
        fetchProfile()
      }
    } else {
      profileFetchedForRef.current = null
      setProfile(null)
      setItems([])
      setCommandes([])
      stockLoadedFor.current=null
    }
  }, [user])

  async function fetchProfile() {
    setProfileLoading(true);setProfileError('')
    try {const {data,error}=await supabase.from('profiles').select('*').eq('id',user.id).single();if(error)throw error;setViewCacheScope(user.id+':'+data?.role);setProfile(data??null)}
    catch {setProfileError('Ton profil n’a pas pu être chargé. Vérifie ta connexion puis réessaie.')}
    finally{setProfileLoading(false)}
  }

  useEffect(() => {
    const role = profile?.role
    if(activeTab===TAB_PARCELS||activeTab===TAB_ALICIA)stockLoadedFor.current=null
    if (user?.id && (role === 'stock' || role === 'admin') && [TAB_TOUT,TAB_A_RECEVOIR,TAB_A_ENVOYER,TAB_A_ENVOYER_LOT,TAB_ENVOYES].includes(activeTab) && stockLoadedFor.current!==user.id) {
      stockLoadedFor.current=user?.id
      fetchItems()
      fetchCommandes()
    }
    if (role === 'employe' && activeTab!==TAB_WORKSPACE) {
      setActiveTab(TAB_WORKSPACE)
    }
  }, [profile,activeTab,user?.id])

  useEffect(()=>preloadScreens(profile?.role),[profile?.role])

  async function fetchItems() {
    setItemsLoading(true);setStockError('')
    try{const data=await readAllRows(()=>supabase.from('items').select('*',{count:'exact'}).is('deleted_at',null).order('created_at',{ascending:false}).order('id'));setItems(data)}
    catch{setStockError('Le stock n’a pas pu être actualisé. Les articles déjà chargés sont conservés.')}
    finally{setItemsLoading(false)}
  }
  async function fetchCommandes() {
    setCommandeError('')
    try{setCommandes(await readAllRows(()=>supabase.from('commandes').select('*',{count:'exact'}).is('deleted_at',null).eq('status','en_attente').order('created_at',{ascending:false}).order('id')))}
    catch{setCommandeError('Les commandes n’ont pas pu être actualisées. Réessaie.')}
  }
  async function trash(kind,id){
    const {error}=await supabase.rpc('set_stock_trash',{p_kind:kind,p_id:id,p_restore:false})
    if(error){setStockError('La mise à la corbeille a échoué. Réessaie.');return false}
    setStockNotice(<>Élément placé dans la corbeille. <a className="underline" href="#historique">Voir l’historique</a></>)
    setItems(prev=>prev.filter(i=>kind==='items'?i.id!==id:i.commande_id!==id))
    if(kind==='commandes'){setCommandes(prev=>prev.filter(c=>c.id!==id));setSelectedCommandeId(null)}
    return true
  }

  function handleCreateCommande(commande) {
    setCommandes(prev => [commande, ...prev])
    setShowAddCommandeModal(false)
    setActiveTab(prev => prev === TAB_TOUT ? prev : TAB_A_RECEVOIR)
    setSelectedCommandeId(commande.id)
  }

  function handleArticleAdded(newItem) {
    setItems(prev => [newItem, ...prev])
  }

  function receptionMessage(error) {
    const key = Object.keys(workspaceErrors).find(k => error?.message?.includes(k))
    return key ? workspaceErrors[key] : 'La réception n’a pas été enregistrée. Réessaie.'
  }

  // Throws on failure so the reception window stays open with the message.
  async function handleReceptionnerArticle(commandeId, itemId, emplacement) {
    const { data, error } = await supabase.rpc('receive_stock_item', { p_item: itemId, p_slot: emplacement || null })
    if (error) throw new Error(receptionMessage(error))
    setItems(prev => prev.map(i => i.id === data.item.id ? data.item : i))
    if (data.order_received) {
      setCommandes(prev => prev.filter(c => c.id !== commandeId))
      setSelectedCommandeId(null)
      setActiveTab(TAB_TOUT)
    }
  }

  async function handleDeleteCommandeArticle(itemId) { await trash('items',itemId) }
  async function handleReceptionCommande(commande,emplacements){
    const {data,error}=await supabase.rpc('receive_stock_order',{p_id:commande.id,p_slots:emplacements})
    if(error){const key=Object.keys(workspaceErrors).find(k=>error.message?.includes(k));setStockError(key?workspaceErrors[key]:'La réception n’a pas été enregistrée. Réessaie.');throw new Error(key?workspaceErrors[key]:'La réception n’a pas été enregistrée.')}
    setItems(prev=>prev.map(i=>data.find(u=>u.id===i.id)||i));setCommandes(prev=>prev.filter(c=>c.id!==commande.id));setReceptionCommande(null);setSelectedCommandeId(null);setActiveTab(TAB_TOUT)
  }
  async function handleDeleteCommande(commandeId) {await trash('commandes',commandeId)}

  function handleItemUpdated(updatedItem, newItems = []) {
    setItems(prev => [
      ...newItems,
      ...prev.map(i => i.id === updatedItem.id ? updatedItem : i),
    ])
    setEditItem(null)
  }

  function handleItemAdded(newItems) {
    setItems(prev => [...newItems, ...prev])
    setActiveTab(prev => prev === TAB_TOUT ? prev : (newItems[0].status === 'a_recevoir' ? TAB_A_RECEVOIR : TAB_TOUT))
    setShowAddModal(false)
  }

  function handleItemSold(updatedItem) {
    setItems(prev => prev.map(i => i.id === updatedItem.id ? updatedItem : i))
    setSoldItem(null)
  }

  async function handleMarkSent(item) {
    const { data, error } = await supabase
      .from('items')
      .update({ status: 'envoye', sent_at: new Date().toISOString(), emplacement: null })
      .eq('id', item.id)
      .select()
      .single()
    if (error) { alert('Erreur : ' + error.message); return }
    if (data) {
      setItems(prev => prev.map(i => i.id === data.id ? data : i))
      setActiveTab(prev => prev === TAB_TOUT ? prev : TAB_ENVOYES)
    }
  }

  async function handleDelete(itemId) {await trash('items',itemId)}

  async function handleRemettreEnStock(item) {
    const others = items.filter(i => i.id !== item.id)
    const emplacement = item.emplacement || firstFreeSlot(getCapacities(others), getOccupied(others)) || null
    const { data, error } = await supabase
      .from('items')
      .update({ status: 'en_stock', bordereau_url: null, sold_at: null, emplacement })
      .eq('id', item.id)
      .select()
      .single()
    if (error) { alert('Erreur : ' + error.message); return }
    if (data) setItems(prev => prev.map(i => i.id === data.id ? data : i))
  }

  async function handleRemettreEnVente(item) {
    const nonSent = items.filter(i => i.id !== item.id && i.status !== 'envoye')
    const emplacement = firstFreeSlot(getCapacities(nonSent), getOccupied(nonSent)) || null
    const { data, error } = await supabase
      .from('items')
      .update({ status: 'en_stock', bordereau_url: null, sold_at: null, sent_at: null, emplacement })
      .eq('id', item.id)
      .select()
      .single()
    if (error) { alert('Erreur : ' + error.message); return }
    if (data) {
      setItems(prev => prev.map(i => i.id === data.id ? data : i))
      setActiveTab(prev => prev === TAB_TOUT ? prev : TAB_TOUT)
    }
  }

  async function handleMarkUnsent(item) {
    const { data, error } = await supabase
      .from('items')
      .update({ status: 'vendu', sent_at: null })
      .eq('id', item.id)
      .select()
      .single()
    if(error){setStockError('La modification n’a pas été enregistrée. Réessaie.');return}
    if(data)setItems(prev=>prev.map(i=>i.id===data.id?data:i))
  }

  // Same database path as the order view: the linked order closes with its last piece.
  async function handleMarkReceived(item) {
    const others = items.filter(i => i.id !== item.id)
    const emplacement = item.emplacement || firstFreeSlot(getCapacities(others), getOccupied(others)) || null
    const { data, error } = await supabase.rpc('receive_stock_item', { p_item: item.id, p_slot: emplacement })
    if (error) { alert(receptionMessage(error)); return }
    setItems(prev => prev.map(i => i.id === data.item.id ? data.item : i))
    if (data.order_received) setCommandes(prev => prev.filter(c => c.id !== item.commande_id))
    setActiveTab(prev => prev === TAB_TOUT ? prev : TAB_TOUT)
  }

  // Throws a readable message; the card shows it with a retry button.
  async function handleBordereauDrop(itemId, file) {
    const path = await uploadBordereau(file)
    const { data, error } = await supabase
      .from('items')
      .update({ bordereau_url: path })
      .eq('id', itemId)
      .select()
      .single()
    if (error || !data) {
      await removeBordereauIfUnused(path, error)
      throw new Error('Le bordereau n’a pas été associé à l’article. Réessaie.')
    }
    setItems(prev => prev.map(i => i.id === data.id ? data : i))
  }

  async function handleCreateLot(ids, file) {
    try {
      const path = await uploadBordereau(file)
      const { data, error } = await supabase
        .from('items')
        .update({ status: 'vendu', bordereau_url: path, sold_at: new Date().toISOString() })
        .in('id', ids).select()
      if (error) { await removeBordereauIfUnused(path, error); throw new Error('Le lot n’a pas été enregistré. Réessaie.') }
      if (data) {
        setItems(prev => prev.map(i => data.find(d => d.id === i.id) ?? i))
        setActiveTab(prev => prev === TAB_TOUT ? prev : TAB_A_ENVOYER_LOT)
      }
      return true
    } catch (err) {
      alert('Erreur : ' + err.message)
      return false
    }
  }

  async function handleLotMarkSent(ids) {
    try {
      const { data, error } = await supabase
        .from('items')
        .update({ status: 'envoye', sent_at: new Date().toISOString(), emplacement: null })
        .in('id', ids).select()
      if (error) throw error
      if (data) {
        setItems(prev => prev.map(i => data.find(d => d.id === i.id) ?? i))
        setActiveTab(prev => prev === TAB_TOUT ? prev : TAB_ENVOYES)
      }
    } catch (err) {
      alert('Erreur : ' + err.message)
    }
  }

  // Each piece is matched with its own sale time as shown on the card: works even
  // if the label value was converted since the tab loaded, and never cancels a
  // newer sale of the same pieces made from another tab.
  async function handleDeleteLot(pieces) {
    const ids = pieces.map(p => p.id)
    try {
      const { data, error } = await supabase
        .from('items')
        .update({ status: 'en_stock', bordereau_url: null, sold_at: null })
        .eq('status', 'vendu')
        .or(pieces.map(p => p.sold_at ? `and(id.eq.${p.id},sold_at.eq."${p.sold_at}")` : `and(id.eq.${p.id},sold_at.is.null)`).join(','))
        .select()
      if (error) throw error
      if (data) setItems(prev => prev.map(i => data.find(d => d.id === i.id) ?? i))
      if (!data || data.length !== ids.length) alert('Une partie du lot a changé entre-temps. Actualise la page pour voir son état.')
    } catch (err) {
      alert('Erreur : ' + err.message)
    }
  }

  async function handleToggleReception(itemId, value) {
    const { data, error } = await supabase
      .from('items').update({ reception_needed: value }).eq('id', itemId).select().single()
    if(error){setStockError('La modification n’a pas été enregistrée. Réessaie.');return}
    if(data)setItems(prev=>prev.map(i=>i.id===data.id?data:i))
  }

  async function handlePhotoDrop(itemId, file) {
    try {
      const ext = file.name.split('.').pop().toLowerCase()
      const fileName = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
      const { error: uploadErr } = await supabase.storage.from('photos').upload(fileName, file)
      if (uploadErr) throw uploadErr
      const { data: { publicUrl } } = supabase.storage.from('photos').getPublicUrl(fileName)
      const { data, error: updateErr } = await supabase
        .from('items').update({ photo_url: publicUrl }).eq('id', itemId).select().single()
      if (updateErr) throw updateErr
      setItems(prev => prev.map(i => i.id === data.id ? data : i))
    } catch (err) {
      setStockError('La photo n’a pas pu être enregistrée. Réessaie.')
    }
  }

  async function handleUpdateEmplacement(itemId, newEmplacement) {
    if (newEmplacement) {
      const conflict = items.find(i =>
        i.id !== itemId &&
        i.status !== 'envoye' &&
        i.emplacement &&
        i.emplacement.trim().toLowerCase() === newEmplacement.trim().toLowerCase()
      )
      if (conflict) {
        alert(`L'emplacement "${newEmplacement}" est déjà occupé.`)
        return
      }
    }
    const { data, error } = await supabase
      .from('items')
      .update({ emplacement: newEmplacement || null })
      .eq('id', itemId)
      .select()
      .single()
    if(error){setStockError('La modification n’a pas été enregistrée. Réessaie.');return}
    if(data)setItems(prev=>prev.map(i=>i.id===data.id?data:i))
  }

  async function handleLogout() {
    await supabase.auth.signOut()
    setItems([])
    setProfile(null)
  }

  // --- Loading state ---
  // N'affiche le chargement que si on n'a pas encore de profil (premier chargement uniquement)
  // Si le profil existe déjà, on reste sur l'interface même pendant un re-fetch silencieux
  if (authLoading || (profileLoading && !profile)) {
    return (
      <div className="min-h-screen workspace-shell flex items-center justify-center">
        <div className="flex items-center gap-3 text-gray-400">
          <svg className="w-5 h-5 animate-spin" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
          Chargement...
        </div>
      </div>
    )
  }

  if (!user) return <Login />

  // Profile not found
  if (!profile) {
    return (
      <div className="min-h-screen workspace-shell flex items-center justify-center p-4">
        <div className="text-center max-w-sm">
          <div className="w-16 h-16 bg-red-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>
          <h2 className="text-lg font-bold text-gray-900 mb-2">{profileError?'Connexion à réessayer':'Compte non configuré'}</h2>{profileError&&<ErrorNotice error={profileError} retry={fetchProfile}/>}
          {!profileError&&<p className="text-gray-500 text-sm mb-4">Ton compte n’a pas encore été configuré. Demande à l’administrateur.</p>}
          <button onClick={handleLogout} className="text-sm text-red-500 hover:text-red-700 font-medium">Se déconnecter</button>
        </div>
      </div>
    )
  }

  const userRole = profile?.role ?? null
  const accountSection = ['registre','creation','fonds','articles','ajout'].includes(navigationFilters.section) ? navigationFilters.section : 'scalency'
  const isAdmin = userRole === 'admin'
  const isEmploye = userRole === 'employe'
  const header = <Header profile={profile} onLogout={handleLogout} />


  // Employe: show workspace only
  if (isEmploye) {
    return (
      <div className="min-h-screen workspace-shell">
        {header}
        <div className="px-0 py-0">
          <div className="bg-teal-50 border-b border-teal-100 px-4 py-2.5">
            <span className="text-sm font-semibold text-teal-700">Espace de travail</span>
          </div>
          <Suspense fallback={<p className="p-6">Chargement…</p>}><PageBoundary><WorkspaceTab profile={profile} /></PageBoundary></Suspense>
        </div>
      </div>
    )
  }

  // Stock / Admin: full UI
  const stockTab = [TAB_TOUT, TAB_A_RECEVOIR, TAB_A_ENVOYER, TAB_A_ENVOYER_LOT, TAB_ENVOYES].includes(activeTab)

  const filteredItems = (() => {
    if (!stockTab) return []
    if(activeTab===TAB_TOUT&&navigationFilters.piece)return items.filter(item=>item.id===navigationFilters.piece)
    if (activeTab === TAB_A_RECEVOIR)    return items.filter(i => i.status === 'a_recevoir')
    if (activeTab === TAB_A_ENVOYER || activeTab === TAB_A_ENVOYER_LOT) {
      const vendus = items.filter(i => i.status === 'vendu')
      const counts = vendus.reduce((acc, i) => {
        if (i.bordereau_url) acc[i.bordereau_url] = (acc[i.bordereau_url] || 0) + 1
        return acc
      }, {})
      const lotBordereaux = new Set(Object.keys(counts).filter(url => counts[url] > 1))
      if (activeTab === TAB_A_ENVOYER)
        return vendus.filter(i => !lotBordereaux.has(i.bordereau_url)).sort((a, b) => new Date(b.sold_at ?? b.created_at) - new Date(a.sold_at ?? a.created_at))
      return vendus.filter(i => i.bordereau_url && lotBordereaux.has(i.bordereau_url)).sort((a, b) => new Date(b.sold_at ?? b.created_at) - new Date(a.sold_at ?? a.created_at))
    }
    if (activeTab === TAB_ENVOYES)       return items.filter(i => i.status === 'envoye')
    const base = items.filter(i => i.status === 'en_stock')
    const searched = base
      .filter(i => filterSizes.length === 0 || filterSizes.includes(i.size))
      .filter(i => {
        if (filterShein === 'with') return !!(i.shein_url && i.shein_url.trim())
        if (filterShein === 'without') return !(i.shein_url && i.shein_url.trim())
        return true
      })
      .filter(i => {
        if (!filterSearch) return true
        const q = filterSearch.toLowerCase()
        return (i.emplacement ?? '').toLowerCase().includes(q) ||
               (i.size ?? '').toLowerCase().includes(q)
      })
    if (!sortByEmplacement) return searched
    return [...searched].sort((a, b) => {
      const ea = a.emplacement ?? '￿'
      const eb = b.emplacement ?? '￿'
      return ea.localeCompare(eb, undefined, { numeric: true })
    })
  })()

  const openTab=tab=>setActiveTab(tab,tab===TAB_COMPTES_VINTED?{section:'registre'}:{})
  // Un rayon (« B12 ») se cherche dans le stock physique ; un titre ou un SKU dans les annonces.
  function searchArticle(text){
    if(!/^[a-z] ?\d{1,3}$/i.test(text)){setActiveTab(TAB_ADSPOWER,{q:text});return}
    setFilterSizes([]);setFilterShein('');setFilterSearch(text.replace(' ','').toUpperCase());setActiveTab(TAB_TOUT)
  }

  return (
    <div className="min-h-screen workspace-shell app-shell">
      {header}
      <CategoryTabs active={activeTab} onChange={openTab} userRole={userRole} profile={profile} onLogout={handleLogout} onSearch={searchArticle} counts={{[TAB_SALES]:salesCount}}/>
      <div className="app-page">
      {isAdmin&&<ServerAlert/>}
      <PublishSteps active={activeTab} onChange={openTab} userRole={userRole}/>
      <StockSteps active={activeTab} onChange={openTab} items={items} commandes={commandes}/>

      {(stockError||commandeError)&&<div className="max-w-screen-2xl mx-auto p-4 space-y-3"><ErrorNotice error={stockError} retry={fetchItems} busy={itemsLoading}/><ErrorNotice error={commandeError} retry={fetchCommandes}/></div>}
      {stockNotice&&<div role="status" className="max-w-screen-2xl mx-auto p-3 bg-teal-50 text-sm text-teal-800 flex justify-between gap-3">{stockNotice}<button onClick={()=>setStockNotice('')}>Fermer</button></div>}
      <Suspense fallback={<p role="status" className="p-8 text-center text-gray-500">Chargement de l’écran…</p>}><PageBoundary key={activeTab}>
      {activeTab===TAB_PARCELS && <ParcelLogistics canSync={isAdmin}/>}
      {activeTab===TAB_ALICIA && (isAdmin||userRole==='stock') && <AliciaSpace owner={user.id} params={navigationFilters} logisticsOnly={!isAdmin}/>}
      {activeTab===TAB_COMPTES_VINTED && isAdmin && <>
        <nav aria-label="Gestion des comptes" className="page-steps">
          {[['registre','Fiches des comptes'],['creation','Suivi de création'],['scalency','Comptes Scalency'],['articles','Articles réels'],['fonds','Fonds et prompts']].map(([id,label])=>
            <a key={id} href={'#comptes/'+id} aria-current={accountSection===id||id==='articles'&&accountSection==='ajout'?'page':undefined}>{label}</a>)}
        </nav>
        {accountSection==='ajout' ? <RealQuickAdd/> : accountSection==='articles' ? <RealArticles article={navigationFilters.article||''}/> : accountSection==='fonds' ? <AccountPhotos account={navigationFilters.account||''}/> : accountSection==='scalency'
          ? <ScalencyWorkspace key={JSON.stringify(navigationFilters)} kind="accounts" admin={isAdmin} params={navigationFilters}/>
          : <VintedAccountsTab key={accountSection} initialView={accountSection==='creation'?'isolation':'ready'} onDirections={()=>setActiveTab(TAB_COMPTES_VINTED,{section:'fonds'})}/>}
      </>}
      {({[TAB_HOME]:"home",[TAB_SALES]:"orders",[TAB_LISTINGS]:"drafts",[TAB_PUBLICATION]:"jobs",[TAB_AGENT]:"conversations",[TAB_ADSPOWER]:"items"})[activeTab] && <ScalencyWorkspace key={activeTab+JSON.stringify(navigationFilters)} kind={({[TAB_HOME]:"home",[TAB_SALES]:"orders",[TAB_LISTINGS]:"drafts",[TAB_PUBLICATION]:"jobs",[TAB_AGENT]:"conversations",[TAB_ADSPOWER]:"items"})[activeTab]} admin={isAdmin} params={navigationFilters}/>}
      {activeTab===TAB_HISTORY&&<HistoryTab isAdmin={isAdmin} onRestored={()=>{fetchItems();fetchCommandes()}}/>}
      {activeTab === TAB_BUDGET && isAdmin && <BudgetTab onOpenSale={row=>setActiveTab(TAB_SALES,row.order?{id:row.order,account:row.account}:{id:row.id,filter:'archive'})} />}
      {activeTab === TAB_CATALOG && (userRole==='admin'||userRole==='stock') && <CatalogueTab initialProduct={navigationFilters.product} openGoals={navigationFilters.repartition==='1'} pickFor={navigationFilters.pour} isAdmin={isAdmin} onPreparePhoto={isAdmin?setPhotoArticle:undefined} onCreateListing={isAdmin?sku=>setActiveTab(TAB_LISTINGS,{sku}):undefined} />}
      </PageBoundary></Suspense>


      {stockTab&&<Suspense fallback={<p role="status" className="p-6">Chargement du stock…</p>}><PageBoundary key={activeTab}>
      {activeTab===TAB_TOUT&&navigationFilters.piece&&<section className="sc-work"><a href="#stock">← Tout le stock</a><ScalencyRelations entity="stock" id={navigationFilters.piece}/></section>}
      {activeTab === TAB_TOUT && !navigationFilters.piece && (
        <FilterBar
          sizes={filterSizes}
          onSizesChange={setFilterSizes}
          searchQuery={filterSearch}
          onSearchChange={setFilterSearch}
          sheinFilter={filterShein}
          onSheinFilterChange={setFilterShein}
          sortByEmplacement={sortByEmplacement}
          onSortToggle={() => setSortByEmplacement(v => !v)}
          onShowEmplacements={() => setShowEmplacements(true)}
          total={filteredItems.length}
        />
      )}

      {activeTab === TAB_A_RECEVOIR && (() => {
        const selectedCommande = selectedCommandeId ? commandes.find(c => c.id === selectedCommandeId) : null
        const selectedCommandeItems = selectedCommandeId ? items.filter(i => i.commande_id === selectedCommandeId && i.status === 'a_recevoir') : []

        if (selectedCommande) {
          return (
            <CommandeDetailView
              commande={selectedCommande}
              items={selectedCommandeItems}
              stockItems={items.filter(i => i.status !== 'envoye')}
              onBack={() => setSelectedCommandeId(null)}
              onArticleAdded={handleArticleAdded}
              onDeleteArticle={handleDeleteCommandeArticle}
              onReceiveArticle={handleReceptionnerArticle}
              onReception={(c, i) => setReceptionCommande({ commande: c, items: i })}
              onDelete={handleDeleteCommande}
            />
          )
        }

        const filteredCommandes = commandeSearch
          ? commandes.filter(c => c.tracking_number.toLowerCase().includes(commandeSearch.toLowerCase()))
          : commandes
        return (
          <div>
            <div className="bg-white border-b border-gray-100 px-3 py-2.5">
              <div className="relative">
                <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11A6 6 0 105 11a6 6 0 0012 0z" />
                </svg>
                <input
                  type="text"
                  value={commandeSearch}
                  onChange={e => setCommandeSearch(e.target.value)}
                  placeholder="Rechercher par n° de suivi…"
                  className="w-full pl-7 pr-7 py-1.5 text-xs border border-gray-200 rounded-full focus:outline-none focus:border-purple-400 bg-gray-50"
                />
                {commandeSearch && (
                  <button onClick={() => setCommandeSearch('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                    <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>
            </div>
            {filteredCommandes.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-24 text-center px-4">
                <div className="w-16 h-16 bg-gray-100 rounded-2xl flex items-center justify-center mb-4">
                  <svg className="w-8 h-8 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                  </svg>
                </div>
                <p className="text-gray-500 font-medium">
                  {commandeSearch ? 'Aucune commande trouvée' : 'Aucune commande en attente'}
                </p>
                {!commandeSearch && <p className="text-gray-400 text-sm mt-1">Appuyez sur + pour créer une commande</p>}
              </div>
            ) : (
              <div className="p-3 pb-28 space-y-3">
                {filteredCommandes.map(cmd => (
                  <CommandeCard
                    key={cmd.id}
                    commande={cmd}
                    items={items.filter(i => i.commande_id === cmd.id && i.status === 'a_recevoir')}
                    onSelect={c => setSelectedCommandeId(c.id)}
                    onReception={(c, i) => setReceptionCommande({ commande: c, items: i })}
                    onDelete={handleDeleteCommande}
                  />
                ))}
              </div>
            )}
          </div>
        )
      })()}

      {stockTab && activeTab !== TAB_A_RECEVOIR && (
        <Gallery
          items={filteredItems}
          loading={itemsLoading}
          lotSelected={activeTab === TAB_TOUT ? lotSelected : null}
          onToggleLot={id => setLotSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })}
          onMarkSold={setSoldItem}
          onMarkSent={handleMarkSent}
          onMarkUnsent={handleMarkUnsent}
          onRemettreEnVente={handleRemettreEnVente}
          onRemettreEnStock={handleRemettreEnStock}
          onMarkReceived={handleMarkReceived}
          onDelete={handleDelete}
          onUpdateEmplacement={handleUpdateEmplacement}
          onBordereauDrop={handleBordereauDrop}
          onPhotoDrop={handlePhotoDrop}
          onEdit={setEditItem}
          onPreparePhoto={isAdmin?setPhotoArticle:undefined}
          onToggleReception={handleToggleReception}
          onLotMarkSent={handleLotMarkSent}
          onDeleteLot={handleDeleteLot}
          isLotTab={activeTab === TAB_A_ENVOYER_LOT}
        />
      )}

      {(activeTab === TAB_TOUT || activeTab === TAB_A_RECEVOIR) && (
        <button
          onClick={() => activeTab === TAB_A_RECEVOIR ? setShowAddCommandeModal(true) : setShowAddModal(true)}
          className={`fixed bottom-6 right-5 w-14 h-14 text-white rounded-full shadow-lg flex items-center justify-center transition-all hover:scale-105 z-40 ${
            activeTab === TAB_A_RECEVOIR
              ? 'bg-purple-500 hover:bg-purple-600 active:bg-purple-700'
              : 'bg-teal-500 hover:bg-teal-600 active:bg-teal-700'
          }`}
          aria-label={activeTab === TAB_A_RECEVOIR ? 'Nouvelle commande' : 'Ajouter un article'}
        >
          <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
          </svg>
        </button>
      )}


      {/* Barre flottante sélection lot */}
      {activeTab === TAB_TOUT && lotSelected.size > 0 && (
        <div className="fixed bottom-6 left-4 right-4 z-40">
          <div className="bg-teal-600 rounded-2xl px-4 py-3 flex items-center justify-between shadow-xl">
            <span className="text-white text-sm font-semibold">
              {lotSelected.size} article{lotSelected.size > 1 ? 's' : ''} sélectionné{lotSelected.size > 1 ? 's' : ''}
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setLotSelected(new Set())}
                className="text-white/70 text-sm hover:text-white transition-colors px-2 py-1"
              >
                Annuler
              </button>
              <button
                onClick={() => setShowLotPdfModal(true)}
                className="bg-white text-teal-700 text-sm font-semibold px-3 py-1.5 rounded-xl hover:bg-teal-50 transition-colors"
              >
                Créer le lot →
              </button>
            </div>
          </div>
        </div>
      )}

      {photoArticle&&<Suspense fallback={null}><PhotoPreparation article={photoArticle} onClose={()=>setPhotoArticle(null)} onConfigure={()=>setActiveTab(TAB_COMPTES_VINTED,{section:'fonds'})}/></Suspense>}
      {showEmplacements && (
        <EmplacementsView
          items={items.filter(i => i.status !== 'envoye')}
          onClose={() => setShowEmplacements(false)}
        />
      )}

      {showLotPdfModal && (
        <LotPdfModal
          count={lotSelected.size}
          onClose={() => setShowLotPdfModal(false)}
          onConfirm={async file => {
            // Échec : la sélection et la fenêtre restent, pour réessayer sans tout recocher.
            if (!await handleCreateLot([...lotSelected], file)) return
            setLotSelected(new Set())
            setShowLotPdfModal(false)
          }}
        />
      )}

      {showAddCommandeModal && (
        <AddCommandeModal
          onClose={() => setShowAddCommandeModal(false)}
          onCreated={handleCreateCommande}
        />
      )}

      {receptionCommande && (
        <ReceptionModal
          commande={receptionCommande.commande}
          items={receptionCommande.items}
          stockItems={items.filter(i => i.status !== 'envoye')}
          onClose={() => setReceptionCommande(null)}
          onReceived={handleReceptionCommande}
        />
      )}

      {showAddModal && (
        <AddItemModal
          defaultStatus='en_stock'
          items={items}
          onClose={() => setShowAddModal(false)}
          onAdded={handleItemAdded}
        />
      )}

      {editItem && (
        <EditItemModal
          item={editItem}
          items={items}
          takenEmplacements={new Set(
            items
              .filter(i => i.id !== editItem.id && i.status !== 'envoye' && i.emplacement)
              .map(i => i.emplacement.trim().toLowerCase())
          )}
          onClose={() => setEditItem(null)}
          onUpdated={handleItemUpdated}
        />
      )}

      {soldItem && (
        <SoldModal
          item={soldItem}
          onClose={() => setSoldItem(null)}
          onSold={handleItemSold}
        />
      )}
      </PageBoundary></Suspense>}
      </div>
    </div>
  )
}

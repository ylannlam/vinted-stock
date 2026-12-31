import {useEffect,useState} from 'react'
import {Pagination} from './WorkspaceUI'
import ItemCard from './ItemCard'
import LotCard from './LotCard'
import {sheinProduct,sheinPhotoUrl} from '../lib/catalog'
import {supabase} from '../lib/supabase'
import {query} from '../lib/scalency'

// Photos SHEIN gardées pour les robes absentes du catalogue : une seule lecture par visite, relue après un échec.
let saved=null
const savedPhotos=()=>saved||(saved=query('stock-photos').then(r=>r?.photos||{}).catch(()=>{saved=null;return {}}))

export default function Gallery({ items, loading, lotSelected, onToggleLot, onMarkSold, onMarkSent, onMarkUnsent, onRemettreEnVente, onRemettreEnStock, onMarkReceived, onDelete, onUpdateEmplacement, onBordereauDrop, onPhotoDrop, onEdit, onLotMarkSent, onDeleteLot, isLotTab, empty='Aucun article ici.', onPreparePhoto, picking }) {
  const [page,setPage]=useState(0)
  const itemIds=items.map(item=>item.id).join(',')
  useEffect(()=>setPage(0),[itemIds])
  const pageItems=items.slice(page*48,(page+1)*48)
  const [supplierPhotos,setSupplierPhotos]=useState(new Map())
  const supplierId=item=>item.status==='en_stock'?sheinProduct(item.shein_url)?.supplier_id:null
  const supplierIds=[...new Set(pageItems.map(supplierId).filter(Boolean))].sort().join(',')
  useEffect(()=>{
    if(!supplierIds)return
    let active=true
    async function read(){
      const photos=new Map(),ids=supplierIds.split(',')
      try{
        const {data,error}=await supabase.from('catalog_products')
          .select('supplier_id,photo_url,first_photo:photos->>0').in('supplier_id',ids)
        if(!error)for(const product of data||[]){
          const url=sheinPhotoUrl(product.photo_url)||sheinPhotoUrl(product.first_photo)
          if(url)photos.set(product.supplier_id,url)
        }
      }catch{}
      // La photo du catalogue d'abord ; sinon celle lue sur la fiche SHEIN de la robe.
      try{
        const kept=await savedPhotos()
        for(const id of ids){const url=!photos.has(id)&&sheinPhotoUrl(kept[id]);if(url)photos.set(id,url)}
      }catch{}
      if(active)setSupplierPhotos(photos)
    }
    read().catch(()=>{})
    return ()=>{active=false}
  },[supplierIds])
  if(loading&&!items.length)return <p role="status" className="st-empty">Chargement du stock…</p>
  if(!items.length)return <p className="st-empty">{empty}</p>

  // Onglet "Lots" : grouper par bordereau_url
  if (isLotTab) {
    const grouped = Object.values(
      items.reduce((acc, item) => {
        const key = item.bordereau_url
        if (!acc[key]) acc[key] = []
        acc[key].push(item)
        return acc
      }, {})
    )
    return (
      <div className="st-wrap space-y-2">
        {grouped.map((group, idx) => (
          <LotCard
            key={group[0].bordereau_url}
            items={group}
            lotIndex={idx + 1}
            onMarkSent={onLotMarkSent}
            onDeleteLot={onDeleteLot}
          />
        ))}
      </div>
    )
  }

  // Vue normale
  return (
    <div className="st-wrap"><div className="st-grid">
      {pageItems.map(item => (
        <ItemCard
          key={item.id}
          item={item}
          supplierPhoto={supplierPhotos.get(supplierId(item))}
          picking={picking}
          isLotSelected={lotSelected?.has(item.id) ?? false}
          onToggleLot={onToggleLot}
          onMarkSold={onMarkSold}
          onMarkSent={onMarkSent}
          onMarkUnsent={onMarkUnsent}
          onRemettreEnVente={onRemettreEnVente}
          onRemettreEnStock={onRemettreEnStock}
          onMarkReceived={onMarkReceived}
          onDelete={onDelete}
          onUpdateEmplacement={onUpdateEmplacement}
          onBordereauDrop={onBordereauDrop}
          onPhotoDrop={onPhotoDrop}
          onEdit={onEdit}
          onPreparePhoto={onPreparePhoto}
        />
      ))}
    </div>{items.length>48&&<Pagination page={page} count={items.length} size={48} onChange={setPage}/>}</div>
  )
}

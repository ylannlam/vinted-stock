import {createClient} from '@supabase/supabase-js'
import {sheinPhotoUrl} from '../src/lib/catalog.js'

// One-off repair of two confirmed empty galleries, matched by both SHEIN ID and SKU.
const galleries=[
  {
    "id": "26551071",
    "sku": "sz2309147666776887",
    "photos": [
      "https://img.ltwebstatic.com/images3_pi/2023/11/16/fe/170009664391d69eac17b086f66d09469942829a4a_thumbnail_900x.webp",
      "https://img.ltwebstatic.com/images3_pi/2023/11/16/97/170009663458dd6737b8b01d8b222a8bf2970d6f2e_thumbnail_220x293.webp",
      "https://img.ltwebstatic.com/images3_pi/2023/11/16/8a/17000966317d97e35d82508cbf6ea63a32611d1775_thumbnail_220x293.webp",
      "https://img.ltwebstatic.com/images3_pi/2023/11/16/ac/1700096629a98e9dcd7f99aaffb8e3e31075047ab5_thumbnail_220x293.webp",
      "https://img.ltwebstatic.com/images3_pi/2023/11/16/68/1700096637891cb2e80a22335af5a9c17bd5e74080_thumbnail_220x293.webp",
      "https://img.ltwebstatic.com/images3_pi/2023/11/16/74/170009664028f783a885ffee079d471175f6e038ae_thumbnail_220x293.webp",
      "https://img.ltwebstatic.com/images3_pi/2023/11/16/44/1700096646b96dc990cd6dff028f636f45c7e9df16_thumbnail_220x293.webp"
    ]
  },
  {
    "id": "379156296",
    "sku": "sz251112779117464077",
    "photos": [
      "https://img.ltwebstatic.com/v4/j/pi/2026/01/21/6e/1768984590b0caac0cb42026ab7a153f91d9e15cf4_thumbnail_900x.webp",
      "https://img.ltwebstatic.com/v4/j/pi/2026/01/21/57/1768984592e30e3051e641d1de14c4cb12d9574e3f_thumbnail_220x293.webp",
      "https://img.ltwebstatic.com/v4/j/pi/2026/01/21/bc/1768984594ed8c9eaae4d8d585a165f7e5162a2ca8_thumbnail_220x293.webp",
      "https://img.ltwebstatic.com/v4/j/pi/2026/01/21/6c/176898459662c3c3eb445b14048003c4488a80830b_thumbnail_220x293.webp",
      "https://img.ltwebstatic.com/v4/j/pi/2026/01/21/d8/1768984599f94eb74a49aaa6aff43f358b33042bc5_thumbnail_220x293.webp",
      "https://img.ltwebstatic.com/v4/j/pi/2026/01/21/83/176898460124380e7bd7d264fb783c3d47acfe0795_thumbnail_220x293.webp"
    ]
  }
]
const checked=response=>{if(response.error)throw new Error(response.error.code||'database request failed');return response.data}
export async function restoreReportedGalleries(){
  if(process.env.VERCEL_ENV!=='production')return
  const db=createClient(process.env.VITE_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}})
  for(const item of galleries){
    const row=checked(await db.from('catalog_products').select('id,photo_url,photos').eq('supplier_id',item.id).eq('supplier_sku',item.sku).maybeSingle())
    if(!row){console.log('Photo repair',item.sku,'no matching row');continue}
    const existing=(row.photos||[]).filter(sheinPhotoUrl)
    const patch={}
    if(!existing.length)patch.photos=item.photos
    if(!sheinPhotoUrl(row.photo_url))patch.photo_url=existing[0]||item.photos[0]
    if(Object.keys(patch).length){
      let query=db.from('catalog_products').update(patch).eq('id',row.id).eq('supplier_sku',item.sku)
      query=row.photo_url==null?query.is('photo_url',null):query.eq('photo_url',row.photo_url)
      query=row.photos==null?query.is('photos',null):query.filter('photos','eq',JSON.stringify(row.photos))
      checked(await query)
    }
    const card=checked(await db.from('scalency_product_library').select('photo_url,photos').eq('id',row.id).maybeSingle())
    const count=(card?.photos||[]).filter(sheinPhotoUrl).length
    console.log('Photo repair',item.sku,'catalog card verified:',Boolean(sheinPhotoUrl(card?.photo_url)),'gallery:',count)
  }
}

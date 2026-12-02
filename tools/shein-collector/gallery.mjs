import {readSheinPage} from './extract.mjs'
import {mergeGalleryPhotos} from './photos.mjs'

// Only drive controls inside the verified product gallery. Each read/action
// checks the product and colour again before a photo can enter this collection.
export async function collectGallery(page,product,initialPhotos){
  const identity={gallery:true,sku:product.supplier_sku,url:product.supplier_url,color:product.color,choice:product.color_choice}
  const skip=new Set()
  const read=advance=>page.evaluate(readSheinPage,{...identity,advance,skip:[...skip]})
  const pause=()=>new Promise(resolve=>setTimeout(resolve,80))
  const indexed=new Map(),visited=new Set()
  let photos=initialPhotos,deadline=Date.now()+1500
  let state=await read()
  while(true){
    if(state.error){
      if(state.error!=='price_unreadable')return state
      if(Date.now()>=deadline)break
      await pause()
      state=await read()
      continue
    }
    const merged=mergeGalleryPhotos(photos,state.photos)
    if(merged.length>photos.length)deadline=Date.now()+1500
    photos=merged
    for(const [index,url] of state.indexed)indexed.set(index,url)
    if(state.total>0&&photos.length>=state.total)break
    if(!state.action){
      const waiting=state.pending||state.total>photos.length||!photos.length||(state.hasGallery&&photos.length<=2&&!visited.size)
      if(!waiting||Date.now()>=deadline)break
      await pause()
      state=await read()
      continue
    }
    if(visited.has(state.cursor)){
      skip.add(state.action)
      state=await read()
      continue
    }
    visited.add(state.cursor)
    const before=state
    const actionResult=await read(before.cursor)
    if(actionResult.error)return actionResult
    if(before.action.startsWith('image')&&actionResult.cursor===before.cursor)skip.add(before.action)
    const started=Date.now()
    // Advancing can update the slide's index or scroll offset before mounting
    // its image. Wait for image data before advancing the control again.
    do{
      state=await read()
      if(state.error||state.photos.some(url=>!before.photos.includes(url)))break
      if(state.cursor!==before.cursor&&!state.pending&&Date.now()-started>=1000)break
      await pause()
    }while(Date.now()-started<1500)
    deadline=Date.now()+1500
  }
  const ordered=mergeGalleryPhotos([...indexed].sort(([a],[b])=>a-b).map(([,url])=>url))
  return {photos:ordered.length===photos.length?mergeGalleryPhotos(ordered,photos):photos}
}

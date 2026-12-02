// Keep the full set of references inside a PNG that fits the chat image limit.
export function sheetLayout(count){
  if(!Number.isSafeInteger(count)||count<2)throw Error('Le fond et au moins une photo de la robe sont nécessaires.')
  const columns=Math.ceil(Math.sqrt(count)),rows=Math.ceil(count/columns)
  const tileWidth=Math.min(1100,Math.floor(Math.sqrt(4000000/(columns*rows*1.25))))
  const tileHeight=Math.floor(tileWidth*1.25)
  return {columns,tileWidth,tileHeight,width:columns*tileWidth,height:rows*tileHeight}
}

export async function makeReferenceSheet({background,photos,loadPhoto,signal,onProgress}){
  if(!background)throw Error('Ajoute un fond photo dans les réglages de ce compte.')
  if(!photos.length)throw Error('La galerie de cette robe est vide.')
  const sources=[background,...photos]
  const {columns,tileWidth,tileHeight,width,height}=sheetLayout(sources.length)
  const canvas=document.createElement('canvas')
  canvas.width=width;canvas.height=height
  const gap=Math.max(3,Math.round(tileWidth*.012)),labelHeight=Math.round(tileHeight*.052)
  const ctx=canvas.getContext('2d',{alpha:false})
  if(!ctx)throw Error('La création de la planche est indisponible dans ce navigateur.')
  ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height)
  ctx.imageSmoothingQuality='high'
  let next=0,done=0,failed
  async function draw(){
    while(!failed&&next<sources.length){
      signal.throwIfAborted()
      const i=next++
      const label=i?'Robe · vue '+i:'Fond du compte'
      let bitmap
      try{
        const blob=await loadPhoto(sources[i],i,signal)
        signal.throwIfAborted()
        bitmap=await createImageBitmap(blob)
        signal.throwIfAborted()
        const x=i%columns*tileWidth,y=Math.floor(i/columns)*tileHeight
        const w=tileWidth-2*gap,h=tileHeight-labelHeight-2*gap
        const scale=Math.min(w/bitmap.width,h/bitmap.height)
        ctx.drawImage(bitmap,x+gap+(w-bitmap.width*scale)/2,y+labelHeight+gap+(h-bitmap.height*scale)/2,bitmap.width*scale,bitmap.height*scale)
        ctx.fillStyle='#183f34';ctx.font='600 '+Math.max(12,Math.floor(labelHeight*.62))+'px sans-serif'
        ctx.fillText(label,x+gap,y+labelHeight*.82)
        onProgress?.(++done,sources.length)
      }catch(e){failed??=Error(label+' · '+(e.message||'Image illisible.'))}
      finally{bitmap?.close()}
    }
  }
  try{
    await Promise.allSettled(Array.from({length:Math.min(3,sources.length)},draw))
    signal.throwIfAborted()
    if(failed)throw failed
    return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?.size?resolve(blob):reject(Error('La création du PNG a échoué.')),'image/png'))
  }finally{canvas.width=0;canvas.height=0}
}

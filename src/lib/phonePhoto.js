// Photo de téléphone : réduite avant l'envoi (une photo brute dépasse souvent la limite) et réécrite sans ses
// informations cachées, dont l'endroit où elle a été prise.
const LONG=2200
async function decode(file){
  try{return await createImageBitmap(file,{imageOrientation:'from-image'})}
  catch{
    const url=URL.createObjectURL(file)
    try{const image=new Image();image.src=url;await image.decode();return image}
    catch{throw new Error('Cette photo ne s’ouvre pas. Reprends-la ou choisis-la en JPG.')}
    finally{URL.revokeObjectURL(url)}
  }
}
function draw(image,max){
  const w=image.naturalWidth||image.width,h=image.naturalHeight||image.height,scale=Math.min(1,max/Math.max(w,h))
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale))
  const context=canvas.getContext('2d');context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height)
  context.imageSmoothingQuality='high';context.drawImage(image,0,0,canvas.width,canvas.height)
  return canvas
}
export async function phonePhoto(file){
  const image=await decode(file)
  try{
    const canvas=draw(image,LONG),blob=await new Promise(done=>canvas.toBlob(done,'image/jpeg',.9))
    canvas.width=canvas.height=0
    if(!blob?.size)throw new Error('Cette photo n’a pas pu être préparée. Réessaie.')
    return {file:new File([blob],'photo.jpg',{type:'image/jpeg'}),thumb:draw(image,260).toDataURL('image/jpeg',.7)}
  }finally{image.close?.()}
}

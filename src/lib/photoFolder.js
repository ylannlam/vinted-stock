const types={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'}
export const folderLabel=value=>String(value||'').normalize('NFKC').replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').replace(/\s+/g,' ').trim().slice(0,55).replace(/[. ]+$/g,'')||'article'

export function accountGenerationPrompt(resources={},format='files'){
  const front=String(resources.front||'').trim(),back=String(resources.back||'').trim()
  if(!front&&!back)return ''
  return [
    'Génère les photos demandées ci-dessous avec les images jointes.',
    format==='sheet'
      ? 'La planche jointe regroupe les photos de référence. La case « Fond du compte » donne le décor. Les cases « Robe » montrent le vêtement à reproduire. Utilise ces vues pour générer les photos demandées, sans reproduire la grille ni ses légendes.'
      : 'Le fichier dont le nom contient « -fond » est le fond de référence du compte. Les fichiers « -robe » montrent le vêtement à reproduire.',
    front&&'Consigne du compte — vue de face\n'+front,
    back&&'Consigne du compte — vue de dos\n'+back,
  ].filter(Boolean).join('\n\n')
}

export async function folderPreference(save){
  if(typeof indexedDB==='undefined')return null
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('stock-vinted-photo-folder',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('settings')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('settings',save?'readwrite':'readonly')
      const store=tx.objectStore('settings')
      const req=save?store.put(save,'root'):store.get('root')
      tx.oncomplete=()=>resolve(save||req.result||null)
      tx.onabort=tx.onerror=()=>reject(tx.error||Error('Préférence de dossier indisponible.'))
    })
  }finally{db.close()}
}

export async function photoFile(blob){
  if(!blob?.size)throw Error('Image vide.')
  const type=blob.type.toLowerCase().split(';')[0]
  if(types[type])return {blob,ext:types[type]}
  if(!['image/avif','image/bmp','image/heic','image/heif'].includes(type))throw Error('Format d’image illisible.')
  const bitmap=await createImageBitmap(blob)
  try{
    const canvas=document.createElement('canvas')
    canvas.width=bitmap.width;canvas.height=bitmap.height
    canvas.getContext('2d').drawImage(bitmap,0,0)
    const converted=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Conversion impossible.')),'image/png'))
    return {blob:converted,ext:'png'}
  }finally{bitmap.close()}
}
export async function preparePhotoFolder({root,login,sku,size,background,photos,prompt='',loadPhoto,onProgress=()=>{}}){
  if(!background)throw Error('Ajoute un fond photo à ce compte avant de préparer le dossier.')
  if(!photos.length)throw Error('Le robot doit d’abord récupérer les photos de cette robe.')
  const label=[login,sku,size].map(folderLabel).join(' - ')
  const name=label+' - '+crypto.randomUUID().slice(0,8)
  try{
    await root.getDirectoryHandle(name)
    throw Error('Ce dossier existe déjà. Relance la préparation.')
  }catch(e){if(e.name!=='NotFoundError')throw e}
  const directory=await root.getDirectoryHandle(name,{create:true})
  const sources=[background,...photos]
  let index=0,done=0,failure=null
  async function writeFile(filename,blob){
    const handle=await directory.getFileHandle(filename,{create:true})
    const stream=await handle.createWritable()
    try{await stream.write(blob);await stream.close()}catch(e){await stream.abort().catch(()=>{});throw e}
  }
  const worker=async()=>{
    while(!failure&&index<sources.length){
      const i=index++
      try{
        const {blob,ext}=await photoFile(await loadPhoto(sources[i],i))
        const filename=String(i+1).padStart(Math.max(2,String(sources.length).length),'0')+'-'+(i?'robe':'fond')+'.'+ext
        await writeFile(filename,blob)
        onProgress(++done,sources.length)
      }catch(e){failure??=Error((i?'Photo de la robe '+i:'Fond du compte')+' · '+e.message)}
    }
  }
  await Promise.all(Array.from({length:Math.min(3,sources.length)},worker))
  if(!failure&&prompt){
    try{await writeFile('prompt.txt',new Blob([prompt],{type:'text/plain;charset=utf-8'}))}
    catch(e){failure=Error('Écriture du prompt · '+e.message)}
  }
  if(failure){
    try{await root.removeEntry(name,{recursive:true})}catch{throw Error(failure.message+' Le dossier '+name+' est incomplet.')}
    throw failure
  }
  return {name,count:sources.length}
}

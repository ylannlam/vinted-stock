const types={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'}

export function accountGenerationPrompt(resources={}){
  const front=String(resources.front||'').trim(),back=String(resources.back||'').trim()
  if(!front&&!back)return ''
  return [
    'Génère les photos demandées ci-dessous avec les images jointes.',
    'Le fichier dont le nom contient « -fond » est le fond de référence du compte. Les fichiers « -robe » montrent le vêtement à reproduire.',
    front&&'Consigne du compte — vue de face\n'+front,
    back&&'Consigne du compte — vue de dos\n'+back,
  ].filter(Boolean).join('\n\n')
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

export function requestedPhotoCount(resources={}){
  const words=['','une','deux','trois','quatre','cinq','six','sept','huit','neuf','dix']
  const counts=new Set()
  for(const prompt of [resources.front,resources.back]){
    const text=String(prompt||'').replace(/[*_]/g,'')
    for(const match of text.matchAll(/(?:^|[.!?\n])\s*(?:génère|crée|produis)\s+(?:exactement\s+)?(\d{1,2}|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix)\s+(?:photo(?:graphie)?s?|images?|vues?)\b/gi)){
      const n=Number(match[1])||words.indexOf(match[1].toLowerCase())
      if(n>0&&n<=20)counts.add(n)
    }
  }
  return counts.size===1?[...counts][0]:0
}

const types={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'}

// `checked` : la face et le dos ont été repérés (par Gemini ou choisis à la main). Sans repérage, la deuxième photo de
// SHEIN n'est le dos que « le plus souvent » : l'affirmer faisait inventer un faux dos à ChatGPT quand c'était un profil
// ou un détail. Le texte laisse alors ChatGPT regarder la photo.
export function accountGenerationPrompt(resources={},robes=0,{checked=true}={}){
  const front=String(resources.front||'').trim(),back=String(resources.back||'').trim()
  if(!front&&!back)return ''
  return [
    'Génère les photos demandées ci-dessous avec les images jointes.',
    'Le fichier dont le nom contient « -fond » est le fond de référence du compte. Les fichiers « -robe » montrent le vêtement à reproduire.'+
      (robes===2?(checked?' « 02-robe » est sa vue de face, « 03-robe » sa vue de dos.'
        :' « 02-robe » est sa vue de face. « 03-robe » est une autre photo du même vêtement, dont la vue n’a pas été vérifiée : sers-t’en pour le dos seulement si elle montre vraiment le dos.')
        :robes===1?' « 02-robe » est sa vue de face ; aucune photo de dos n’est disponible.':''),
    front&&'Consigne du compte — vue de face\n'+front,
    back&&'Consigne du compte — vue de dos\n'+back,
  ].filter(Boolean).join('\n\n')
}

// L'enveloppe fixe autour du texte envoyé à ChatGPT. L'extension la reconnaît mot pour mot (chat.js : depositHeader, countLine,
// trackedSKU, depositTail, completionInstruction) : la changer ici sans changer l'extension casserait le suivi et le dépôt.
export function trackedPrompt(body,sku,count=0){
  return body+(count?'\n\nLivre exactement '+count+' image'+(count>1?'s':'')+' finale'+(count>1?'s':'')+', ni plus ni moins.':'')+
    '\n\nRéférence de suivi : '+sku+'. Ne pas inscrire cette référence sur les images.'
}
// Dépôt automatique : le repère de cette génération, juste après la première ligne et à la fin.
export function depositPrompt(prompt,sku,reference){
  const first=prompt.indexOf('\n')
  if(first>=0)prompt=prompt.slice(0,first)+'\nRepère de génération : '+reference+'. Référence de suivi : '+sku+'.'+prompt.slice(first)
  return prompt+'\nJoins chaque vue finale comme une image distincte visible dans ta réponse, dans l’ordre demandé.'+
    '\nRepère de génération : '+reference+'. Ne pas inscrire ce repère sur les images.'+
    '\nAprès la dernière photo, écris sur une ligne à part « FINI '+reference+' » dans la conversation uniquement.'
}

// SHEIN galleries often hold 220×293 thumbnails (« _thumbnail_220x293 »). ChatGPT copies a dress far
// better from the original file (about 1340×1785), served at the same address without the suffix.
export function originalPhoto(url){
  try{
    const u=new URL(url)
    if(!/(^|\.)ltwebstatic\.com$/i.test(u.hostname))return url
    u.pathname=u.pathname.replace(/_thumbnail_[^/.]+(?=\.[a-z0-9]+$)/i,'')
    return u.href
  }catch{return url}
}

// Une miniature (220×293) envoyée à la place de la photo d'origine donnait des robes mal copiées : deux images dépensées
// pour rien. En dessous de 500 px de grand côté, la robe n'est pas envoyée.
export const MIN_SOURCE_SIDE=500
export async function sourceTooSmall(blob,measure=globalThis.createImageBitmap){
  if(typeof measure!=='function')return false
  let picture
  try{picture=await measure(blob)}catch{return false}
  const side=Math.max(picture?.width||0,picture?.height||0)
  picture?.close?.()
  return side>0&&side<MIN_SOURCE_SIDE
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

// Each prompt states its own number of views. The face and back prompts add up.
// A prompt that states two different numbers is ambiguous and stops the automatic deposit.
export function requestedPhotoCount(resources={}){
  const words=['','une','deux','trois','quatre','cinq','six','sept','huit','neuf','dix']
  let total=0
  for(const prompt of [resources.front,resources.back]){
    const text=String(prompt||'').replace(/[*_]/g,'')
    const counts=new Set()
    for(const match of text.matchAll(/(?:^|[.!?\n])\s*(?:génère|crée|produis)\s+(?:exactement\s+)?(\d{1,2}|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix)\s+(?:photo(?:graphie)?s?|images?|vues?)\b/gi)){
      const n=Number(match[1])||words.indexOf(match[1].toLowerCase())
      if(n>0&&n<=20)counts.add(n)
    }
    if(counts.size>1)return 0
    if(counts.size)total+=[...counts][0]
  }
  return total<=20?total:0
}

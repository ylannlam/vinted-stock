// Photos kept on this device by public/sw.js.
export function startPhotoCache(){
  if(!('serviceWorker' in navigator))return
  const start=()=>navigator.serviceWorker.register('/sw.js').catch(()=>{})
  if(document.readyState==='complete')start()
  else window.addEventListener('load',start,{once:true})
}
// On sign-out, nothing private stays on the device.
export async function forgetPhotos(){
  if(typeof caches==='undefined')return
  try{for(const name of await caches.keys())if(name.startsWith('photos-'))await caches.delete(name)}catch{/* cache unavailable */}
}

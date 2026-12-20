// Photos already seen are kept on this device. The storage gives a new signed link at each visit, so the browser
// used to download the same photo again every time. The file behind a path never changes: the path alone is the key.
// Labels (bucket « bordereaux ») can be replaced under the same path: they are never kept.
// Only <img> photos of the storage are handled; pages, scripts, API calls and downloads are never touched.
const CACHE='photos-v1',MOST=900,BIGGEST=1500000
const PHOTO=/^\/storage\/v1\/object\/(?:sign|public)\/(?:creative-assets|photos|fonds|work_images)\/.+\.(?:webp|jpe?g|png|gif)$/i
let added=0

self.addEventListener('install',()=>self.skipWaiting())
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith('photos-')&&name!==CACHE)await caches.delete(name)
  await self.clients.claim()
})()))

async function keep(key,response){
  const body=await response.blob()
  if(!body.type.startsWith('image/')||!body.size||body.size>BIGGEST)return
  const cache=await caches.open(CACHE)
  await cache.put(key,new Response(body,{headers:{'Content-Type':body.type}}))
  if(++added%25)return
  const keys=await cache.keys()
  for(const old of keys.slice(0,Math.max(0,keys.length-MOST)))await cache.delete(old)
}
async function photo(event,key){
  try{
    const known=await (await caches.open(CACHE)).match(key)
    if(known)return known
    const response=await fetch(event.request.url,{mode:'cors',credentials:'omit'})
    if(response.ok)event.waitUntil(keep(key,response.clone()).catch(()=>{}))
    return response
  }catch{return fetch(event.request)}
}
self.addEventListener('fetch',event=>{
  const {request}=event
  if(request.method!=='GET'||request.destination!=='image')return
  const url=new URL(request.url)
  if(url.protocol!=='https:'||!PHOTO.test(url.pathname)||url.searchParams.has('download'))return
  event.respondWith(photo(event,url.origin+url.pathname))
})

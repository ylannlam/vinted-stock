// Keep gallery order and the best observed version of each CDN image.
export function mergeGalleryPhotos(...lists){
  const found=new Map()
  for(const list of lists){
    if(!Array.isArray(list))continue
    for(const src of list){
      if(typeof src!=='string'||src.length>2000)continue
      let u
      try{u=new URL(src)}catch{continue}
      if(u.protocol!=='https:'||u.port||u.username||u.password||!/(^|\.)ltwebstatic\.com$/i.test(u.hostname))continue
      const thumb=u.pathname.match(/_thumbnail_(\d+)x[^/.]*(?=\.)/i)
      const key=u.origin+u.pathname.replace(/_thumbnail_[^/.]+(?=\.)/i,'')
      const width=thumb?Number(thumb[1]):Infinity
      if(!found.has(key)||found.get(key).width<width)found.set(key,{url:u.href,width})
    }
  }
  return [...found.values()].slice(0,15).map(image=>image.url)
}

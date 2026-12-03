// The caller passes only assistant turns following the uniquely tagged product prompt.
(() => {
  const sizeLimit=8000000
  const ignored='form,nav,aside,[role="dialog"],[hidden],[aria-hidden="true"],[data-message-author-role="user"],[data-turn="user"]'
  const imageName=/\.(?:png|webp|jpe?g|avif|gif)(?:[?#\s)\]]|$)/i
  function urlOf(value){
    try{
      const u=new URL(value,location.href)
      if(u.protocol==='blob:'&&u.origin===location.origin||/^data:image\/(?:png|jpeg|webp);base64,/i.test(value))return u.href
      if(u.protocol!=='https:'||u.username||u.password)return ''
      if(u.hostname==='chatgpt.com'&&/^\/(?:backend-api\/(?:estuary\/content|files\/)|mnt\/data\/)/.test(u.pathname)||
        /(^|\.)oaiusercontent\.com$/.test(u.hostname))return u.href
    }catch{}
    return ''
  }
  function key(url){
    if(!/^https:/.test(url))return url
    const u=new URL(url)
    const id=u.searchParams.get('id')||u.searchParams.get('file_id')
    return id?u.origin+u.pathname+'#'+id:u.href
  }
  function collect(roots,source){
    const assets=new Map(),inputs=new Set()
    for(const node of source?.querySelectorAll('img,a[href]')||[]){
      const url=urlOf(node.currentSrc||node.src||node.getAttribute('href')||'')
      if(url)inputs.add(key(url))
    }
    for(const root of roots){
      for(const node of root.querySelectorAll('img,a[href]')){
        if(node.closest(ignored)||!node.getClientRects().length)continue
        const img=node.tagName==='IMG'?node:node.querySelector('img')
        const link=node.tagName==='A'?node:node.closest('a[href]')
        const href=link?.getAttribute('href')||''
        const fileLink=link&&(imageName.test([href,link.download,link.textContent].join(' '))||
          !!img||/^\/backend-api\/estuary\/content\?/.test(href)&&!!link.download)
        const imageSrc=img?.currentSrc||img?.src||''
        if(img&&/avatar|profile picture|photo de profil/i.test(img.alt+' '+imageSrc))continue
        const marked=img&&(/generated image|image générée|image créée|image generated/i.test(img.alt)||img.closest('[data-testid*="imagegen"],[data-testid*="generated-image"]'))
        const displayed=img&&(marked||Math.min(img.naturalWidth,img.naturalHeight)>=128&&!imageSrc.startsWith('data:')&&urlOf(imageSrc))
        if(!displayed&&!fileLink)continue
        const url=fileLink&&(urlOf(href)||urlOf(link.dataset.downloadUrl||'')||urlOf(link.dataset.fileUrl||''))||displayed&&urlOf(imageSrc)
        if(!url&&!displayed&&!/^sandbox:\/mnt\/data\//i.test(href))continue
        const k=key(url||href||imageSrc)
        if(inputs.has(k)||(imageSrc&&inputs.has(key(imageSrc))))continue
        if(!assets.has(k)||img)assets.set(k,{key:k,url,img:displayed?img:null})
      }
    }
    return [...assets.values()]
  }
  function asBase64(blob){
    return new Promise((resolve,reject)=>{
      const r=new FileReader()
      r.onerror=()=>reject(Error('Lecture de l’image impossible.'))
      r.onload=()=>resolve(r.result.split(',')[1])
      r.readAsDataURL(blob)
    })
  }
  async function encodeCanvas(image){
    const w=image.naturalWidth||image.width,h=image.naturalHeight||image.height
    if(!w||!h||w*h>64000000)throw Error('Dimensions de l’image illisibles.')
    const ratio=Math.min(1,4096/Math.max(w,h))
    const canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.round(w*ratio));canvas.height=Math.max(1,Math.round(h*ratio))
    try{
      canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
      for(const quality of [.94,.82,.65]){
        const blob=await new Promise(r=>canvas.toBlob(r,'image/webp',quality))
        if(blob?.size&&blob.size<=sizeLimit)return blob
      }
      throw Error('Image trop volumineuse pour le dépôt.')
    }finally{canvas.width=0;canvas.height=0}
  }
  async function load(asset,remote){
    let blob
    try{
      if(!asset.url)throw Error('ChatGPT ne fournit pas encore de fichier image téléchargeable.')
      const u=new URL(asset.url)
      if(u.protocol==='https:'&&u.origin!==location.origin){
        const {base64,mime}=await remote(u.href)
        const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0))
        blob=new Blob([bytes],{type:mime})
      }else{
        const res=await fetch(asset.url,{credentials:'same-origin',signal:AbortSignal.timeout(30000)})
        if(!res.ok)throw Error('Lecture impossible.')
        if((res.headers.get('content-type')||'').includes('application/json')){
          const info=await res.json(),link=urlOf(info.download_url||info.downloadUrl||'')
          if(!link||link===asset.url)throw Error('Le fichier image n’est pas encore prêt.')
          if(new URL(link).origin===location.origin){
            const image=await fetch(link,{credentials:'same-origin',signal:AbortSignal.timeout(30000)})
            if(!image.ok)throw Error('Fichier indisponible.')
            blob=await image.blob()
          }else{
            const result=await remote(link)
            blob=new Blob([Uint8Array.from(atob(result.base64),c=>c.charCodeAt(0))],{type:result.mime})
          }
        }else blob=await res.blob()
      }
      if(!blob.size||blob.size>32000000)throw Error('Taille de fichier incorrecte.')
      const sig=new Uint8Array(await blob.slice(0,12).arrayBuffer())
      const mime=sig[0]===137&&sig[1]===80&&sig[2]===78&&sig[3]===71?'image/png':
        sig[0]===255&&sig[1]===216&&sig[2]===255?'image/jpeg':
        String.fromCharCode(...sig.slice(0,4))==='RIFF'&&String.fromCharCode(...sig.slice(8,12))==='WEBP'?'image/webp':''
      if(mime&&blob.size<=sizeLimit)blob=blob.slice(0,blob.size,mime)
      else{
        const bitmap=await createImageBitmap(blob)
        try{blob=await encodeCanvas(bitmap)}finally{bitmap.close()}
      }
    }catch(error){
      if(!asset.img?.complete||!asset.img.naturalWidth)throw error
      blob=await encodeCanvas(asset.img)
    }
    const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
    return {digest:[...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join(''),mime:blob.type,base64:await asBase64(blob)}
  }
  globalThis.stockGeneratedPhotos={collect,load}
})()

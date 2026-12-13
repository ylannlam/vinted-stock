// The caller passes only assistant turns following the uniquely tagged product prompt.
(() => {
  const sizeLimit=8000000
  const ignored='[data-testid="composer"],[data-type="unified-composer"],[contenteditable="true"],nav,[role="dialog"],[hidden],[aria-hidden="true"],[data-message-author-role="user"],[data-turn="user"]'
  const imageName=/\.(?:png|webp|jpe?g|avif|gif)(?:[?#\s)\]]|$)/i
  function urlOf(value){
    try{
      const u=new URL(value,location.href)
      if(u.protocol==='blob:'&&u.origin===location.origin||/^data:image\/(?:png|jpeg|webp);base64,/i.test(value))return u.href
      if(u.protocol!=='https:'||u.username||u.password)return ''
      if(u.origin===location.origin){
        const id=u.searchParams.get('file_id')
        if(/^\/library\/?$/.test(u.pathname)&&/^libfile[-_][\w-]+$/.test(id||'')){
          return u.origin+'/api/library/files/'+id+'/download'
        }
        if(/^\/api\/library\/files\/libfile[-_][\w-]+\/download\/?$/.test(u.pathname))return u.href
      }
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
  // Accessibility-hidden images can still be the painted contents of a labelled button.
  const excludedMedia=ignored.replace(',[aria-hidden="true"]','').replace(',nav','')
  const mediaSelector='img,canvas,svg image,[role="img"],[class~="bg-cover"],[style*="background"],[style*="url("]'
  const optionSelector='button,[role="button"],[role="tab"],[role="radio"]'
  function rendered(el){
    const rect=el.getBoundingClientRect()
    return rect.width>0 && rect.height>0 && !el.closest(excludedMedia) &&
      (el.checkVisibility?el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}):getComputedStyle(el).visibility!=='hidden')
  }
  // A canvas has no src. Sample its painted pixels to notice a slide change,
  // then encode the full-size canvas only when transferring the selected view.
  const sampleCanvas=document.createElement('canvas')
  sampleCanvas.width=sampleCanvas.height=12
  const sampler=sampleCanvas.getContext('2d',{willReadFrequently:true})
  function canvasKey(canvas){
    if(!canvas.width||!canvas.height)return ''
    try{
      sampler.clearRect(0,0,12,12)
      sampler.drawImage(canvas,0,0,12,12)
      const pixels=new Uint32Array(sampler.getImageData(0,0,12,12).data.buffer)
      if(!pixels.some(pixel=>pixel!==pixels[0]))return ''
      return 'canvas/'+Array.from(pixels,p=>p.toString(36)).join('.')
    }catch{sampleCanvas.width=12;return ''}
  }
  function picture(node,thumbnail=false){
    const elements=[node,...node.querySelectorAll(mediaSelector)]
    for(const element of elements){
      if(!rendered(element))continue
      if(element.matches('img') && (element.currentSrc||element.getAttribute('src'))){
        const src=element.currentSrc||element.src
        if(!/^data:image\/svg/i.test(src))return {element,src,img:element}
      }
      if(element.matches('canvas')){
        const src=canvasKey(element)
        if(src)return {element,src,img:null,canvas:element}
      }
      if(element.matches('svg image') && element.href?.baseVal){
        return {element,src:new URL(element.href.baseVal,location.href).href,img:null}
      }
      const match=getComputedStyle(element).backgroundImage.match(/url\(["']?(.*?)["']?\)/)
      if(match)return {element,src:match[1],img:null}
    }
    if(thumbnail){
      const box=node.getBoundingClientRect()
      if(box.width>=16&&box.width<=180&&box.height>=16&&box.height<=180){
        for(const element of [node,...node.querySelectorAll('button,[role="button"],span,div')]){
          if(!rendered(element))continue
          for(const pseudo of ['::before','::after']){
            const css=getComputedStyle(element,pseudo).backgroundImage
            const url=css.match(/url\(\s*["']?([^"')]+)["']?\s*\)/i)?.[1]
            if(url)return {element,src:new URL(url,element.baseURI).href,img:null}
          }
        }
      }
    }
    return null
  }
  function galleries(root,inputs){
    const found=[],seen=new Set()
    const samples=root.querySelectorAll(mediaSelector+','+optionSelector)
    for(const sample of samples){
      if(!rendered(sample))continue
      for(let node=sample;node?.parentElement && node!==root;node=node.parentElement){
        const strip=node.parentElement
        if(seen.has(strip)||strip.children.length<2)continue
        seen.add(strip)
        const options=[],previews=[]
        for(const option of strip.children){
          if(!rendered(option))continue
          const preview=picture(option,true)
          if(!preview?.src)continue
          const rect=preview.element.getBoundingClientRect()
          if(rect.width<20||rect.height<20||rect.width>160||rect.height>160)continue
          options.push(option);previews.push(preview)
        }
        if(options.length<2||options.length>20||previews.some(p=>inputs.has(key(p.src)))||
            new Set(previews.map(p=>key(p.src))).size!==options.length)continue
        for(let box=strip.parentElement;box&&root.contains(box);box=box.parentElement){
          const main=()=>{
            for(const el of box.querySelectorAll(mediaSelector)){
              if(strip.contains(el)||!rendered(el))continue
              const r=el.getBoundingClientRect()
              if(r.width<160||r.height<160)continue
              const p=picture(el)
              if(p?.src && !inputs.has(key(p.src)))return p
            }
          }
          if(main()){
            found.push({box,strip,options,previews,main})
            break
          }
          if(box===root)break
        }
      }
    }
    return found
  }
  // The native gallery labels the large picture and each view selector with its number.
  function numberedGallery(roots,inputs,job){
    if(!job?.minimum||job.minimum<2)return null
    const show=/^(?:afficher l[’']image générée|show (?:the )?generated image)\s+(\d+)$/iu
    const image=/^(?:image générée|generated image)\s+(\d+)$/iu
    const groups=[]
    for(const root of roots){
      const options=new Map()
      for(const button of root.querySelectorAll('button[aria-label],[role="button"][aria-label],[role="tab"][aria-label]')){
        const index=Number((button.ariaLabel||'').trim().match(show)?.[1])
        if(!index||!rendered(button))continue
        if(options.has(index))return null
        options.set(index,button)
      }
      if(!options.size)continue
      if(options.size<job.minimum)return []
      if(options.size>20)return null
      const ordered=Array.from({length:options.size},(_,i)=>options.get(i+1))
      if(ordered.some(button=>!button))return []
      const main=()=>{
        let current=null
        for(const img of root.querySelectorAll('img')){
          if(!rendered(img)||ordered.some(button=>button.contains(img)))continue
          const label=(img.alt||'').trim().match(image)||img.closest('[aria-label]')?.ariaLabel?.trim().match(image)
          if(!label)continue
          const src=img.currentSrc||img.src
          if(!src||inputs.has(key(src))||current)return null
          current={element:img,img,src,ordinal:Number(label[1])}
        }
        return current
      }
      if(!main())return null
      groups.push({box:root,strip:root,options:ordered,previews:ordered.map((_,i)=>({src:'view/'+i})),main,editor:true})
    }
    if(groups.length!==1)return groups.length?[]:null
    return groups[0].options.map((_,index)=>({key:'numbered/'+job.reference+'/'+index,group:groups[0],index}))
  }
  // ChatGPT page of 12/12/2026: under the large picture, a row of buttons « Afficher l’image générée N » holds each
  // view as a full-size image (same file as the large picture). The row is lazily loaded: in a background tab the
  // small pictures may never paint, so their file address is read directly, without waiting for them to load.
  function viewButtons(scopes){
    const show=/^(?:afficher l[’']image générée|show (?:the )?generated image)\s+(\d+)$/iu
    const found=new Map()
    for(const scope of scopes){
      for(const button of scope.querySelectorAll?.('button[aria-label],[role="button"][aria-label],[role="tab"][aria-label]')||[]){
        const index=Number((button.ariaLabel||button.getAttribute('aria-label')||'').trim().match(show)?.[1])
        if(!index||button.closest(ignored+',aside')||!button.getClientRects().length)continue
        const list=found.get(index)||new Set()
        list.add(button);found.set(index,list)
      }
    }
    return found
  }
  // short: also return a row with fewer views than requested (Work mode sometimes draws 2 of 3).
  // Result.js imports such a series only once ChatGPT has finished; Stock Vinted keeps it aside for sorting.
  function thumbnailSeries(scopes,inputs,job,short=false){
    if(!job?.minimum||job.minimum<2)return null
    const found=viewButtons(scopes)
    if(found.size<(short?1:job.minimum)||found.size>20)return null
    const files=[],keys=new Set()
    let row=null
    for(let index=1;index<=found.size;index++){
      const buttons=found.get(index)
      // Two rows of views (two replies) would mix two series.
      if(!buttons||buttons.size!==1)return null
      const button=[...buttons][0]
      // All views must sit in the same row « Images générées ».
      const parent=button.closest('[role="group"]')||button.parentElement
      if(row&&parent!==row)return null
      row=parent
      const img=button.querySelector('img')
      const src=img&&(img.currentSrc||img.getAttribute('src')||'')
      const url=src&&urlOf(new URL(src,location.href).href)
      if(!url||inputs.has(key(url))||keys.has(key(url)))return null
      // A loaded picture smaller than a listing photo is a real thumbnail, not the generated file.
      if(img.complete&&img.naturalWidth&&Math.min(img.naturalWidth,img.naturalHeight)<256)return null
      keys.add(key(url))
      // minSide: the file is checked once read, since a lazy picture gives no size before it loads.
      files.push({key:'view/'+job.reference+'/'+index+'/'+key(url),url,img:null,minSide:256})
    }
    return files
  }
  function selected(option){
    return option.matches('[aria-selected="true"],[aria-pressed="true"],[aria-checked="true"],[aria-current="true"],[data-state="active"]')||
      !!option.querySelector('[aria-selected="true"],[aria-pressed="true"],[aria-checked="true"],[aria-current="true"],[data-state="active"]')
  }
  // The image editor sometimes paints the thumbnail buttons in a separate
  // wrapper or mask. Their position beside the large edited image identifies
  // the rail even when none of the buttons exposes a readable thumbnail URL.
  function sideGallery(regions,inputs,job){
    if(!job?.minimum || job.minimum<2)return null
    const found=new Map()
    const editSelector='button,[role="button"],[aria-label],[title],span,div:not(:has(> *))'
    for(const root of regions){
      for(const edit of root.querySelectorAll(editSelector)){
        const label=[edit.ariaLabel,edit.title,edit.childElementCount<=1?edit.textContent:'']
        if(!label.some(v=>/^(?:modifier(?: l[’']image)?|edit(?: image)?)$/iu.test((v||'').trim()))||!edit.getClientRects().length)continue
        for(let box=edit.parentElement;box&&root.contains(box);box=box.parentElement){
          const hero=()=>{
            const button=edit.getBoundingClientRect(),x=button.left+button.width/2,y=button.top+button.height/2
            for(const el of box.querySelectorAll(mediaSelector)){
              const rect=el.getBoundingClientRect()
              if(rect.width<160||rect.height<160||x<rect.left||x>rect.right||y<rect.top||y>rect.bottom)continue
              const media=picture(el)
              if(!media||inputs.has(key(media.src)))continue
              const painted=media.element.getBoundingClientRect()
              if(painted.width>=160&&painted.height>=160&&x>=painted.left&&x<=painted.right&&y>=painted.top&&y<=painted.bottom)return media
            }
          }
          const main=hero()
          if(!main)continue
          const r=main.element.getBoundingClientRect()
          const slots=[]
          for(const el of box.querySelectorAll('button,[role="button"],[role="tab"],[role="radio"],[tabindex],img,canvas,[class],[style]')){
            if(!rendered(el)||el.closest('form,aside,[data-turn="user"],[data-message-author-role="user"]'))continue
            const rect=el.getBoundingClientRect(),cy=rect.top+rect.height/2
            if(rect.width<24||rect.width>140||rect.height<24||rect.height>140||Math.abs(rect.width-rect.height)>rect.width*.4||
              rect.left<r.right-2||rect.left>r.right+Math.max(2*rect.width,r.width/2)||cy<r.top||cy>r.bottom)continue
            const cx=rect.left+rect.width/2
            const slot=slots.find(item=>Math.abs(item.x-cx)<6&&Math.abs(item.y-cy)<6)
            // Nested decorations have the same centre as their clickable tile.
            if(!slot)slots.push({x:cx,y:cy,el})
            else if(el.matches(optionSelector)&&!slot.el.matches(optionSelector))slot.el=el
          }
          slots.sort((a,b)=>a.y-b.y)
          if(slots.length!==job.minimum||slots.some(s=>Math.abs(s.x-slots[0].x)>8))continue
          const options=slots.map(({el,x,y})=>{
            if(el.matches(optionSelector))return el
            const hit=el.ownerDocument.elementFromPoint(x,y)
            return hit&&el.contains(hit)?hit:el
          })
          found.set(options[0],{box,strip:box,anchor:edit,options,previews:options.map((_,i)=>({src:'slot/'+i})),main:hero,editor:true})
          break
        }
      }
    }
    return found.size===1?[...found.values()][0]:null
  }
  async function galleryPhoto(asset,stillAssigned){
    let {group,index}=asset
    const refresh=()=>{
      const current=stillAssigned()
      if(!current)throw Error('La conversation a changé.')
      if(!group.strip.isConnected || (group.anchor&&!group.anchor.isConnected) || group.options.some(o=>!o.isConnected)){
        const fresh=current.files?.find(a=>a.key===asset.key)?.group
        if(!fresh || fresh.previews.length!==group.previews.length ||
            fresh.previews.some((p,i)=>key(p.src)!==key(group.previews[i].src)))throw Error('La galerie a changé.')
        group=fresh
      }
    }
    refresh()
    const option=group.options[index]
    const link=option.matches('a[href]')?option:option.querySelector('a[href]')
    const original=link && urlOf(link.href)
    if(original && stillAssigned() && (link.hasAttribute('download')||imageName.test(original)))return {url:original,img:null}
    const click=option=>(option.matches('button,[role="button"],[role="tab"],[role="radio"]')?option:
      option.querySelector('button,[role="button"],[role="tab"],[role="radio"]')||option).click()
    const waitFor=(index,before)=>new Promise((resolve,reject)=>{
      const doc=group.box.ownerDocument
      const finish=(value,error)=>{
        observer.disconnect();doc.removeEventListener('load',check,true)
        clearInterval(canvasPoll);clearTimeout(deadline)
        if(error)reject(error);else resolve(value)
      }
      function check(){
        try{
          refresh()
          const main=group.main()
          if(main?.src&&(!main.img||main.img.complete&&main.img.naturalWidth)&&
             (main.ordinal===undefined||main.ordinal===index+1)&&
             (key(main.src)===key(group.previews[index].src)||before&&main.src!==before))finish(main)
        }catch(error){finish(null,error)}
      }
      const observer=new MutationObserver(check)
      observer.observe(group.box.parentElement||group.box,{subtree:true,attributes:true,childList:true})
      doc.addEventListener('load',check,true)
      const canvasPoll=setInterval(check,250),deadline=setTimeout(()=>finish(null),6500)
      check()
    })
    if(!stillAssigned())throw Error('La conversation a changé.')
    const before=group.main()
    const trustedBefore=before&&(before.ordinal!==undefined?before.ordinal===index+1:
      selected(group.options[index])||key(before.src)===key(group.previews[index].src))
    let full
    if(trustedBefore&&(!before.img||before.img.complete&&before.img.naturalWidth))full=before
    else{
      // Image galleries normally show the first slide. Clicking an unmarked
      // active first slide cannot produce a load event. Prove its identity by
      // switching away and back instead of exhausting the first timeout.
      if(index===0&&before&&before.ordinal===undefined&&!group.options.some(selected)){
        click(group.options[1])
        const other=await waitFor(1,before.src)
        refresh();click(group.options[0])
        full=await waitFor(0,other?.src||before.src)
      }else{
        click(group.options[index])
        full=await waitFor(index,before?.src)
      }
      // Some galleries use only a border for the active thumbnail, with different
      // URLs for preview and original. A round trip identifies that first slide.
      if(!full){
        const other=index===0?1:0
        refresh();click(group.options[other])
        const switched=await waitFor(other,before?.src)
        if(switched){refresh();click(group.options[index]);full=await waitFor(index,switched.src)}
      }
    }
    if(!full||!stillAssigned())throw Error('La vue '+(index+1)+' de la galerie n’est pas encore lisible en grand.')
    return {url:urlOf(full.src),img:full.img,canvas:full.canvas}
  }
  // ChatGPT can render the image editor alongside the labelled assistant text.
  // Search only after the verified user message for a single rendered editor gallery.
  function editorGallery(source,inputs){
    const area=source.closest('main,[role="main"]')||document.body
    if(!area)return null
    const editors=new Map()
    const captions=area.querySelectorAll('button,[role="button"],[aria-label],[title],span,div:not(:has(> *))')
    for(const caption of captions){
      if(source.contains(caption)||!(source.compareDocumentPosition(caption)&Node.DOCUMENT_POSITION_FOLLOWING)||
          caption.closest(ignored+',aside')||!caption.getClientRects().length)continue
      const names=[caption.ariaLabel,caption.title,caption.childElementCount<=1?caption.textContent:'']
      if(!names.some(n=>/^(?:modifier|modifier l[’']image|edit|edit image)$/iu.test((n||'').trim())))continue
      let box=caption.parentElement
      while(box&&box!==area&&!box.contains(source)&&!box.closest(ignored+',aside')){
        if(box.querySelector('[data-turn="user"],[data-message-author-role="user"],[contenteditable="true"]'))break
        if(box.querySelector(mediaSelector)){
          const groups=galleries(box,inputs)
          if(groups.length>1)return null
          if(groups.length===1){editors.set(groups[0].strip,groups[0]);break}
        }
        box=box.parentElement
      }
    }
    return editors.size===1?[...editors.values()][0]:null
  }
  // Search rendered results only after the verified prompt. Keep normal page
  // navigation, other user messages and editors outside the transfer.
  function responseRegions(source){
    const area=source.closest('main,[role="main"]')||document.body
    const blocked='nav,aside,form,header,footer,[role="dialog"],[contenteditable="true"],[data-turn="user"],[data-message-author-role="user"],[data-testid="composer"]'
    const regions=[]
    const userTurn=source.closest('[data-turn="user"]')||source.closest('[data-message-author-role="user"],[data-author="user"],[data-testid="user-message"]')||source
    for(let node=userTurn;node&&node!==area;node=node.parentElement){
      for(let sibling=node.nextElementSibling;sibling;sibling=sibling.nextElementSibling){
        if(sibling.matches('[data-turn="user"],[data-message-author-role="user"]')||sibling.querySelector('[data-turn="user"],[data-message-author-role="user"]'))return []
        if(!sibling.matches(blocked)&&!sibling.closest(blocked))regions.push(sibling)
      }
    }
    return regions
  }
  function namedDownloads(regions,job){
    if(!job.minimum||!job.reference)return []
    const name=new RegExp('(?:^|[^a-z0-9-])'+job.reference+'-(\\d{2})\\.(?:png|webp|jpe?g)(?=$|[^a-z0-9])','i')
    const files=new Map()
    for(const root of regions){
      const links=root.matches?.('a[href]')?[root]:root.querySelectorAll('a[href]')
      for(const link of links){
        if(link.closest(ignored+',aside')||!link.getClientRects().length)continue
        const href=link.getAttribute('href')
        const match=[href,link.download,link.title,link.dataset.filename,link.textContent,link.ariaLabel].join(' ').match(name)
        const url=urlOf(href)
        if(!match||(!url&&!/^sandbox:\/mnt\/data\//i.test(href)))continue
        const index=Number(match[1]),id='file/'+job.reference+'/'+index
        if(index<1||index>job.minimum)return []
        const previous=files.get(index)
        if(previous && (previous.url||previous.downloadLink.href)!==(url||link.href))return []
        files.set(index,{key:id,url,downloadLink:url?null:link,named:true})
      }
    }
    return files.size===job.minimum?Array.from({length:job.minimum},(_,i)=>files.get(i+1)):[]
  }
  function embeddedResults(regions){
    const result=[]
    const visit=root=>{
      const scan=element=>{
        if(element.matches('iframe')){
          const doc=element.contentDocument
          if(doc?.body && !doc.querySelector('[data-message-author-role="user"],[data-turn="user"],[contenteditable="true"]')){
            result.push(doc.body)
            visit(doc.body)
          }
        }
        if(element.shadowRoot){result.push(element.shadowRoot);visit(element.shadowRoot)}
      }
      if(root.nodeType===1)scan(root)
      for(const element of root.querySelectorAll('*'))scan(element)
    }
    for(const region of regions)visit(region)
    return result
  }
  function collect(roots,source,job){
    const assets=new Map(),inputs=new Set()
    for(const node of source?.querySelectorAll('img,a[href]')||[]){
      const url=urlOf(node.currentSrc||node.src||node.getAttribute('href')||'')
      if(url)inputs.add(key(url))
    }
    const regions=source?responseRegions(source):[]
    const embedded=embeddedResults(roots.filter(root=>!root.querySelector('[contenteditable="true"],form')))
    const named=job?namedDownloads([...new Set([...roots,...regions,...embedded])],job):[]
    if(named.length)return named
    const views=thumbnailSeries([...new Set([...roots,...regions])],inputs,job)
    if(views)return views
    const numbered=numberedGallery(roots,inputs,job)
    if(numbered!==null){
      // A row with fewer views than requested (Work mode): read its full-size views as a short series.
      if(job?.minimum&&numbered.length<job.minimum){
        const partial=thumbnailSeries([...new Set([...roots,...regions])],inputs,job,true)
        if(partial&&partial.length>numbered.length)return partial
      }
      return numbered
    }
    roots=[...new Set([...roots,...embedded.filter(root=>
      root.querySelector('[data-testid*="imagegen"],[data-turn="assistant"],[data-message-author-role="assistant"]')||
      [...root.querySelectorAll('button,[role="button"]')].some(b=>/^(?:modifier|edit)(?: image)?$/i.test((b.ariaLabel||b.textContent||'').trim()))
    )])]
    const groupsByRoot=new Map(roots.map(root=>[root,galleries(root,inputs)]))
    for(const root of embedded){for(const group of groupsByRoot.get(root)||[])group.editor=true}
    let mountedGallery=source?editorGallery(source,inputs):null
    if(!mountedGallery && job?.minimum>=2 && source?.closest('[data-turn="user"],[data-message-author-role="user"],[data-author="user"],[data-testid="user-message"]') && ![...groupsByRoot.values()].some(groups=>groups.length)){
      const matches=[]
      for(const region of regions){
        if(!region.matches('section,article,div') || region.querySelector('form,[contenteditable="true"],nav a[href],aside'))continue
        for(const group of galleries(region,inputs)){
          if(group.options.length===job.minimum)matches.push(group)
        }
      }
      if(matches.length===1)mountedGallery=matches[0]
    }
    if(mountedGallery?.options.length!==job?.minimum && ![...groupsByRoot.values()].some(groups=>groups.some(g=>g.options.length===job?.minimum))){
      const side=sideGallery([...new Set([...roots,...regions])],inputs,job)
      if(side)return side.options.map((_,index)=>({key:'side/'+job.reference+'/'+index,group:side,index}))
    }
    if(mountedGallery){
      const known=[...groupsByRoot.values()].flat().find(g=>g.strip===mountedGallery.strip)
      if(known)known.editor=true
      else{
        mountedGallery.editor=true
        groupsByRoot.set(mountedGallery.box,[mountedGallery])
      }
    }
    for(const [root,groups] of groupsByRoot){
      groups.forEach((group,n)=>group.previews.forEach((preview,index)=>{
        const id='gallery/'+n+'/'+index+'/'+key(preview.src)
        assets.set(id,{key:id,group,index})
      }))
      const mainImages=groups.map(g=>g.main()?.element).filter(Boolean)
      for(const node of root.querySelectorAll('img,a[href]')){
        if(mountedGallery && mountedGallery.box.contains(node) && !groups.includes(mountedGallery) && !groups.some(g=>g.strip===mountedGallery.strip))continue
        if(node.closest(ignored)||!node.getClientRects().length||groups.some(g=>g.strip.contains(node))||mainImages.some(img=>node.contains(img)))continue
        const img=node.tagName==='IMG'?node:node.querySelector('img')
        const link=node.tagName==='A'?node:node.closest('a[href]')
        const href=link?.getAttribute('href')||''
        const caption=link&&[href,link.download,link.textContent,link.title,link.ariaLabel,link.dataset.filename].join(' ')
        const stamped=caption&&caption.match(/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})-\d{2}\.(?:png|webp|jpe?g)\b/i)
        if(stamped&&job?.reference&&stamped[1].toLowerCase()!==job.reference.toLowerCase())continue
        const linkedFile=link&&urlOf(href)
        const libraryImage=linkedFile?.startsWith(location.origin+'/api/library/files/') &&
          /\b(?:photo|image|vue|face|dos|détail)\b/iu.test(caption)
        const fileLink=link&&(imageName.test(caption)||libraryImage||!!img||(link.hasAttribute('download')&&!!linkedFile))
        const imageSrc=img?.currentSrc||img?.src||''
        if(img&&/avatar|profile picture|photo de profil/i.test(img.alt+' '+imageSrc))continue
        const marked=img&&(/generated image|image générée|image créée|image generated/i.test(img.alt)||img.closest('[data-testid*="imagegen"],[data-testid*="generated-image"]'))
        const renderedOriginal=img&&Math.min(img.naturalWidth,img.naturalHeight)>=256&&
          Math.min(img.getBoundingClientRect().width,img.getBoundingClientRect().height)>=160
        const displayed=img&&(marked||renderedOriginal||Math.min(img.naturalWidth,img.naturalHeight)>=128&&!imageSrc.startsWith('data:')&&urlOf(imageSrc))
        if(!displayed&&!fileLink)continue
        const url=fileLink&&(urlOf(href)||urlOf(link.dataset.downloadUrl||'')||urlOf(link.dataset.fileUrl||''))||displayed&&urlOf(imageSrc)
        if(!url&&!displayed&&!/^sandbox:\/mnt\/data\//i.test(href))continue
        const k=key(url||href||imageSrc)
        if(inputs.has(k)||(imageSrc&&inputs.has(key(imageSrc))))continue
        if(!assets.has(k)||img)assets.set(k,{key:k,url,img:displayed?img:null,
          downloadLink:!url&&/^sandbox:\/mnt\/data\//i.test(href)?link:null})
      }
    }
    // Separate image cards can be siblings of the assistant text. Accept only
    // explicitly generated images after the verified prompt, with a complete series.
    if(job?.minimum && assets.size<job.minimum){
      const generated=new Map()
      for(const region of regions){
        const images=region.matches('img')?[region]:region.querySelectorAll('img')
        for(const img of images){
          if(!rendered(img)||img.closest(ignored+',aside,header,footer'))continue
          if(!/generated image|image generated|image générée|image créée/i.test(img.alt||'') &&
              !img.closest('[data-testid*="imagegen"],[data-testid*="generated-image"]'))continue
          const url=urlOf(img.currentSrc||img.src),id=key(url)
          if(url && !inputs.has(id) && img.complete && Math.min(img.naturalWidth,img.naturalHeight)>=256)
            generated.set(id,{key:id,url,img,generated:true})
        }
      }
      if(generated.size===job.minimum && [...assets.keys()].every(id=>generated.has(id)))return [...generated.values()]
    }
    const files=[...assets.values()]
    // A Work gallery with fewer views than requested: its row of full-size views is the whole series.
    if(job?.minimum&&files.length<job.minimum){
      const partial=thumbnailSeries([...new Set([...roots,...regions])],inputs,job,true)
      if(partial&&partial.length>files.length)return partial
    }
    const galleriesFound=new Set(files.map(file=>file.group).filter(Boolean))
    if(galleriesFound.size===1 && job?.minimum && [...galleriesFound][0].options.length===job.minimum){
      return files.filter(file=>file.group)
    }
    return files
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
  const nextDownloadTry=new WeakMap()
  async function resolveDownload(link,stillAssigned){
    const target=link.getAttribute('href')||''
    const name=decodeURIComponent(target.split('/').pop()).split(/[?#]/)[0]
    const direct=()=>urlOf(link.dataset.downloadUrl||link.dataset.fileUrl||link.href)
    if(direct())return {url:direct()}
    if(!imageName.test(name)||!link.isConnected||!stillAssigned())throw Error('Le lien du fichier a changé.')
    if(Date.now()<(nextDownloadTry.get(link)||0))throw Error('Le fichier '+name+' ne fournit pas encore de lien image dans cette réponse.')
    nextDownloadTry.set(link,Date.now()+120000)
    return new Promise((resolve,reject)=>{
      let finished=false
      const end=(value,error)=>{
        if(finished)return
        finished=true;clearTimeout(timer);observer.disconnect()
        document.removeEventListener('click',capture,true);window.removeEventListener('click',avoidNavigation)
        if(error)reject(error)
        else{nextDownloadTry.delete(link);resolve(value)}
      }
      const inspect=a=>{
        if(finished||!stillAssigned()||!a)return false
        const url=a===link?direct():a.download===name&&urlOf(a.href)
        if(!url)return false
        // The page can revoke a generated blob URL immediately after its download click.
        end(url.startsWith('blob:')?{bytes:fetch(url).then(r=>r.blob())}:{url})
        return true
      }
      const capture=e=>{
        const anchor=e.target.closest?.('a[download]')
        if(anchor&&anchor!==link&&inspect(anchor))e.preventDefault()
      }
      const avoidNavigation=e=>{if(e.target.closest?.('a')===link&&link.getAttribute('href')===target)e.preventDefault()}
      const observer=new MutationObserver(records=>{
        if(inspect(link))return
        for(const record of records)for(const el of record.addedNodes){
          if(el.nodeType!==1)continue
          if(el.matches('a[download]')&&inspect(el))return
          for(const a of el.querySelectorAll('a[download]'))if(inspect(a))return
        }
      })
      const timer=setTimeout(()=>end(null,Error('ChatGPT n’a pas fourni le fichier '+name+' pour le dépôt.')),12000)
      observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['href','data-file-url','data-download-url']})
      document.addEventListener('click',capture,true);window.addEventListener('click',avoidNavigation)
      link.click()
    })
  }
  async function load(asset,remote,stillAssigned){
    if(asset.group)asset=await galleryPhoto(asset,stillAssigned)
    if(asset.downloadLink){
      const resolved=await resolveDownload(asset.downloadLink,stillAssigned)
      if(!resolved.bytes)return load({...asset,downloadLink:null,url:resolved.url},remote,stillAssigned)
      const url=URL.createObjectURL(await resolved.bytes)
      try{return await load({...asset,downloadLink:null,url},remote,stillAssigned)}finally{URL.revokeObjectURL(url)}
    }
    let blob
    try{
      if(asset.canvas){
        if(!stillAssigned())throw Error('La conversation a changé.')
        blob=await encodeCanvas(asset.canvas)
      }else{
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
      }
      if(!blob.size||blob.size>32000000)throw Error('Taille de fichier incorrecte.')
      if(asset.minSide){
        const bitmap=await createImageBitmap(blob)
        const small=Math.min(bitmap.width,bitmap.height)<asset.minSide
        bitmap.close()
        if(small)throw Error('Cette vue n’est qu’un aperçu. Ouvre-la en grand dans ChatGPT.')
      }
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
      if(!asset.img?.complete||!asset.img.naturalWidth||(asset.url && urlOf(asset.img.currentSrc||asset.img.src)!==asset.url))throw error
      blob=await encodeCanvas(asset.img)
    }
    const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
    return {digest:[...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join(''),mime:blob.type,base64:await asBase64(blob)}
  }
  function visibleResultElements(source){
    const counts={imageNodes:0,canvasNodes:0,frameNodes:0,viewButtons:0}
    counts.viewButtons=Math.min(20,viewButtons(responseRegions(source)).size)
    for(const region of responseRegions(source)){
      const selector='img,svg image,canvas,iframe'
      const nodes=region.matches(selector)?[region]:region.querySelectorAll(selector)
      for(const node of nodes){
        if(!rendered(node)||node.closest('form,aside,nav,header,footer'))continue
        const field=node.matches('iframe')?'frameNodes':node.matches('canvas')?'canvasNodes':'imageNodes'
        counts[field]=Math.min(200,counts[field]+1)
      }
    }
    return counts
  }
  globalThis.stockGeneratedPhotos={collect,load,namedDownloads,visibleResultElements}
})()

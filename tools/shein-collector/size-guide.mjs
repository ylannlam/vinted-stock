// Runs only against displayed tables. A local caption/panel takes precedence over a global active tab.
export function readGuideTables(previousBodyTables = []) {
  const clean=s=>String(s||'').replace(/\s+/g,' ').trim()
  const visible=e=>e?.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&!e.closest('[hidden],[aria-hidden="true"]')
  const txt=e=>clean(e?.innerText)
  const garment=/(?:mesures?|mensurations?|dimensions?|taille) (?:du |des |de l['’]|de la |de )?(?:produit|vêtement|article|pièce)s?|(?:product|garment|item) (?:measurements?|dimensions?|size chart)/i
  const body=/corps|corporell?e?s?|body measurements?|body size|mannequin|model measurements?|model size/i
  const active='[aria-selected="true"],[aria-pressed="true"],.unit-active,.active,.is-active,[class*="tab"][class*="active"],[class*="unit"][class*="active"]'
  // Some guides identify the active tab and unit only by an underline or a filled pill.
  function activeLabel(root, matches, kind) {
    if(!root)return ''
    const labels=new Set()
    for(const node of root.querySelectorAll('button,span,div,label,a,li,[role="tab"]')){
      const label=txt(node)
      if(!visible(node)||label.length>65||!matches(label))continue
      const style=getComputedStyle(node)
      const marked=node.matches(active)||node.matches('[data-state="active"],[data-selected="true"]')||
        /(?:^|[-_\s])(?:selected|checked|active|current)(?:$|[-_\s])/i.test(String(node.className))
      const underline=kind==='tab'&&(style.textDecorationLine.includes('underline')||
        (parseFloat(style.borderBottomWidth)>=2&&style.borderBottomStyle!=='none'&&style.borderBottomColor!=='transparent'&&!/^rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(style.borderBottomColor)))
      const paint=style.backgroundColor.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/)
      const filled=kind==='unit'&&paint&&Math.max(...paint.slice(1).map(Number))<140
      if(marked||underline||filled)labels.add(label.toLowerCase())
    }
    return labels.size===1?[...labels][0]:''
  }
  const unitOf=s=>clean(s).match(/(?:^|[\d\s(/:])(?:centim[eè]tres?|centimeters?|cm)(?:$|[\s)/])/i)?'cm':/(?:^|[\d\s(/:])(?:in(?:ch(?:es)?)?|pouces?)(?:$|[\s)/])/i.test(clean(s))?'in':''
  const attrs=e=>clean(e?.getAttribute('aria-label')||txt(document.getElementById(e?.getAttribute('aria-labelledby'))))
  const result=[]
  const people='[class*="review" i],[class*="comment" i],[class*="model-info" i],[class*="model-size" i],[class*="buyer" i],[aria-label*="mannequin" i],[aria-label*="avis client" i]'
  const tableSelector='table,[role="table"],[role="grid"],.size-table,[class*="size-table__table"],[class*="size-table-container"],[class*="size-chart-table"]'
  const semantic='table,[role="table"],[role="grid"]'
  const rowSelector='tr,[role="row"],[class*="table-row"],[class*="table__row"],[class$="table-header"],[class$="table-tr"]'
  const headSize=/^(?:tailles?|sizes?|brand size|label size|tag size|taille (?:de la marque|sur l['’]étiquette|indiquée|SHEIN))(?:\s*\((?:FR|EU|SHEIN)\))?$/i
  for(const table of document.querySelectorAll(tableSelector)){
    if(!visible(table)||table.closest(people+', [class*="recommendation"]'))continue
    if(table.closest('[aria-busy="true"]')||(Array.isArray(previousBodyTables)&&previousBodyTables.includes(txt(table))))continue
    // A wrapper can contain the product, body and model charts side by side.
    // Read each physical table with its own heading and column order.
    if(!table.matches(semantic)&&[...table.querySelectorAll(tableSelector)].some(child=>
      child.matches(semantic)||(!child.matches(rowSelector)&&child.querySelector(rowSelector))))continue
    const panel=table.closest('[role="tabpanel"]')
    // The SizeTools and SizeTable sections are siblings in SHEIN's drawer.
    // Use their shared guide for the unit, and the table's own tabs for context.
    const sheinGuide=table.closest('.bsc-size-guide__dialog,.bsc-size-guide__content')
    let guide=sheinGuide||table.closest('[role="dialog"],dialog,[aria-modal="true"]')||table.closest('[role="group"],[class*="size-guide"],[class*="sizeGuide"],[class*="size-chart"],[class*="sizeChart"]')||panel?.parentElement
    if(!sheinGuide&&(!guide||!/(?:guide des tailles|size guide)\b/i.test(txt(guide)))){
      for(let box=table.parentElement;box&&box!==document.body;box=box.parentElement){
        if(/guide des tailles|size guide/i.test(txt(box))&&garment.test(txt(box))){guide=box;break}
      }
    }
    let nearby=''
    for(let n=table;n&&n!==guide&&!nearby;n=n.parentElement){
      for(let prev=n.previousElementSibling;prev;prev=prev.previousElementSibling){
        if(!visible(prev)||prev.matches('[role="tab"],[role="tablist"]')||prev.querySelector('[role="tab"]'))continue
        if(prev.matches(tableSelector)||prev.querySelector(tableSelector))break
        const title=txt(prev)
        if(title.length<110&&(body.test(title)!==garment.test(title))){nearby=title;break}
      }
    }
    const selected=[...(guide?.querySelectorAll(active)||[])].filter(visible).map(txt)
    const caption=txt(table.caption)||attrs(table)
    const tab=activeLabel(table.closest('.bsc-common-size-table')||guide,s=>/^(?:mesures?|mensurations?|dimensions?|taille|garment|product|item|body)\b/i.test(s)&&(garment.test(s)!==body.test(s)),'tab')
    const sectionLabels=[]
    for(let n=table.parentElement;n&&n!==guide;n=n.parentElement)if(attrs(n))sectionLabels.push(attrs(n))
    const labels=[caption,...sectionLabels,nearby,tab,...selected,attrs(guide)]
    // A selected garment tab must not label a second, unrelated table in the same container.
    const scope=table.closest('.bsc-common-size-table,[role="tabpanel"]')||guide
    if(!garment.test(caption)&&!garment.test(nearby)&&scope&&[...scope.querySelectorAll(semantic)].filter(visible).length>1){
      const section=table.parentElement.closest('[aria-label],[aria-labelledby]')
      if(!garment.test(attrs(section))||[...section.querySelectorAll(semantic)].filter(visible).length!==1)continue
    }
    const context=labels.find(s=>garment.test(s)||body.test(s))||''
    const isBody=body.test(context)||body.test(attrs(panel))
    if(previousBodyTables==='body'){
      if(isBody)result.push(txt(table))
      continue
    }
    if(!garment.test(context)||isBody)continue
    const sourceRows=[...table.querySelectorAll(rowSelector)].filter(row=>visible(row)&&
      (!table.matches(semantic)||row.closest(semantic)===table))
    let rows=sourceRows.map(row=>{
      const cells=row.querySelectorAll('th,td,[role="columnheader"],[role="rowheader"],[role="cell"],[role="gridcell"]')
      return [...(cells.length?cells:row.children)].filter(cell=>visible(cell)&&
        (!cells.length||cell.closest('tr,[role="row"]')===row||!cell.closest('tr,[role="row"]'))).map(txt)
    })
    const axis=rows.findIndex(r=>r.length>=3&&/^(?:taille|size|mesures?|mensurations?|measurements?|dimensions?)?(?:\s*\((?:cm|in)\))?$/i.test(r[0])&&r.slice(1).every(v=>/^(?:\d{1,2}|\d?X{1,4}[SL]|[SML])$/i.test(v)))
    if(axis>=0&&rows[axis+1]?.length===rows[axis].length&&rows[axis+1][0]&&!/^\d|^(?:\d?X{1,4}[SL]|[SML])$/i.test(rows[axis+1][0])){
      const matrix=rows.slice(axis)
      if(matrix.every(r=>r.length===matrix[0].length)){
        const header=['Taille',...matrix.slice(1).map(r=>r[0])]
        const suffix=unitOf(matrix[0][0])
        if(suffix)for(let i=1;i<header.length;i++)header[i]+=' ('+suffix+')'
        rows=[header,...matrix[0].slice(1).map((label,i)=>[label,...matrix.slice(1).map(r=>r[i+1])])]
      }
    }
    const index=rows.findIndex(row=>row.some(v=>headSize.test(v)))
    if(index<0)continue
    const header=rows[index]
    if(header.some(h=>/^(?:poids|weight|stature|taille du mannequin|model height|height of model)\b/i.test(h)))continue
    const generic=header.findIndex(v=>headSize.test(v)&&!/\((?:FR|EU)\)$/i.test(v))
    const si=generic>=0?generic:header.findIndex(v=>headSize.test(v))
    const fr=header.findIndex(v=>/^(?:FR|EU|(?:taille|size)\s*\((?:FR|EU)\))$/i.test(v))
    const guideUnits=selected.filter(s=>s.length<=50).map(unitOf).filter(Boolean)
    const labeledUnit=txt(guide?.querySelector('[aria-label="Unit"],[aria-label="Unité"],.size-unit-label'))||((txt(guide).match(/(?:unité|unit)\s*[:：]\s*(cm|inch(?:es)?|pouces?)\b(?!\s*[/|])/i)||[])[1]||'')
    const unit=unitOf(caption)||unitOf(nearby)||unitOf(activeLabel(guide,s=>/^(?:cm|in|inches|pouces)$/i.test(s),'unit'))||(new Set(guideUnits).size===1?guideUnits[0]:'')||(!/\b(?:in|pouces?)\b/i.test(labeledUnit)?unitOf(labeledUnit):'')
    const piece=selected.find(s=>/^(?:hauts?|bas|chemises?|pantalons?|vestes?|jupes?|tops?|shirts?|pants|trousers|bottoms?|skirts?)$/i.test(s))||(/^(?:hauts?|bas|chemises?|pantalons?|vestes?|jupes?|tops?|shirts?|pants|trousers|bottoms?|skirts?)$/i.test(caption)?caption:'')
    const valuesBySize=new Map(),mixedSizes=new Set()
    for(const row of rows.slice(index+1,index+51)){
      if(row.some(v=>headSize.test(v)))break
      if(!row[si]||row.length!==header.length)continue
      const measures=[]
      header.forEach((name,i)=>{
        if(i===si||!name||/^(?:fr|eu|uk|us|it|de|es|taille|size)\b/i.test(name)&&!/tour de taille/i.test(name))return
        const raw=row[i],u=unitOf(raw)||unitOf(name)||unit
        const val=raw.replace(/\s*(?:cm|in(?:ch(?:es)?)?|pouces?)$/i,'').trim()
        if(!u||!(/^\d{1,3}(?:[.,]\d{1,2})?(?:\s*[-–à~]\s*\d{1,3}(?:[.,]\d{1,2})?)?$/.test(val)))return
        const key=name.replace(/\s*\((?:cm|in|inch|inches|pouces?)\)\s*$/i,'').trim()
        measures.push({name:(piece?piece+' · ':'')+key,value:val+' '+u})
      })
      if(!measures.length)continue
      const entry={size:row[si],fr:fr>=0?row[fr]:null,measures}
      const key=JSON.stringify([entry.size,entry.fr])
      const previous=valuesBySize.get(key)
      if(previous&&JSON.stringify(previous.measures)!==JSON.stringify(measures))mixedSizes.add(key)
      else valuesBySize.set(key,entry)
    }
    for(const [key,entry] of valuesBySize)if(!mixedSizes.has(key))result.push(entry)
  }
  return result
}

// Some pages show a short panel for the currently selected size instead of a full chart.
export function readInlineMeasurements({size,onlyBound=false}={}){
  const titles=/^(?:(?:mesures?|mensurations?|dimensions?) (?:du |des |de |de l['’])?(?:produit|vêtement|article)s?|(?:product|garment|item) measurements?)(?:\s*(?:\((?:cm|in)\)|en cm|in cm))?\s*[:：]?$/i
  const rows=new Map()
  const norm=s=>String(s??'').trim().toUpperCase()
  for(const node of document.querySelectorAll('h2,h3,h4,b,strong,dt,span,div,[role="heading"]')){
    const title=node.textContent?.trim()||''
    if(title.length>70||!titles.test(title)||!node.getClientRects().length||node.closest('dialog,[role="dialog"],[hidden],[aria-hidden="true"],[class*="size-guide"],[class*="size-chart"],[class*="recommendation"],[class*="model-info" i],[class*="review" i],[class*="comment" i],[class*="buyer" i]'))continue
    for(let box=node.parentElement,depth=0;box&&depth<3;box=box.parentElement,depth++){
      const text=(box.innerText||'').trim()
      if(text.length>1800||box.querySelector('table,[role="table"],[role="grid"],.size-table,[class*="size-table-container"],[role="tablist"],[role="radiogroup"]')||/\bcorps\b|corporel|\bbody measurements|\bmannequin\b|\bmodel measurements|guide des tailles|size guide/i.test(text))break
      const label=box.closest('[data-size]')?.getAttribute('data-size')||text.match(/(?:^|\n)(?:taille|size)\s*[:：]\s*([^\n;|]+)/i)?.[1]
      if(size&&label&&norm(label)!==norm(size))break
      if(onlyBound&&!label)continue
      const unit=title.match(/\b(cm|in)\b/i)?.[1]?.toLowerCase()
      const fields=text.slice(text.indexOf(title)+title.length).matchAll(/(?:^|[\n,;|])\s*([\p{L}][\p{L} '(’)-]{1,60}?)\s*(?:[:：]|\n)\s*(\d{1,3}(?:[.,]\d{1,2})?(?:\s*[-–à~]\s*\d{1,3}(?:[.,]\d{1,2})?)?)\s*(cm|inch(?:es)?|in|pouces?)?(?=\s*[,;\n|]|\s*$)/gimu)
      let found=false
      for(const m of fields){
        const u=m[3]?.toLowerCase()||unit
        if(!u)continue
        const name=m[1].trim(),value=m[2]+' '+(u==='cm'?'cm':'in')
        rows.set(name+'\n'+value,{name,value})
        found=true
      }
      if(found)break
    }
  }
  return [...rows.values()]
}

// Join size labels across the selector and the guide. Never use a partial XL match.
export function measuresForOption(option,rows) {
  const clean=s=>String(s??'').normalize('NFKC').trim().toUpperCase()
  const value=clean(option)
  if(!value)return []
  const number=/^\d{1,3}(?:\/\d{1,3})?$/
  // SHEIN sometimes shows both labels, e.g. "L (FR 40)". A fit suffix
  // or another country's scale cannot be inferred from a French size row.
  const parts=value.replace(/[()]/g,' ').split(/\s+/).filter(Boolean)
  const alpha=/^(?:\d{1,2}X[SL]|X{1,8}[SL]|[SML])$/
  let matches=rows.filter(row=>clean(row.size)===value)
  if(!matches.length){
    if(parts.some(p=>!['FR','EU'].includes(p)&&!number.test(p)&&!alpha.test(p)))return []
    const letters=parts.filter(p=>alpha.test(p)),numbers=parts.filter(p=>number.test(p))
    if(letters.length>1||numbers.length>1||(!letters.length&&!numbers.length))return []
    const candidates=letters.length?rows.filter(row=>clean(row.size)===letters[0]):rows
    const hasRegion=candidates.some(row=>clean(row.fr))
    matches=numbers.length&&(!letters.length||hasRegion)?candidates.filter(row=>clean(row.fr)===numbers[0]):candidates
  }
  if(new Set(matches.map(row=>clean(row.size))).size>1||
      new Set(matches.map(row=>clean(row.fr)).filter(Boolean)).size>1)return []
  return [...new Map(matches.flatMap(r=>r.measures).map(m=>[m.name+'\n'+m.value,m])).values()].slice(0,32)
}
export function chartOptions(sizes,rows){
  return sizes?.length?sizes:[...new Set(rows.map(r=>r.size).filter(v=>v&&v.length<=80))].map(size=>({size,availability:'unknown'}))
}

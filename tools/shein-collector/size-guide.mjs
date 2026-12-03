// Runs only against displayed tables. A local caption/panel takes precedence over a global active tab.
export function readGuideTables(previousBodyTables = []) {
  const clean=s=>String(s||'').replace(/\s+/g,' ').trim()
  const visible=e=>e?.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&!e.closest('[hidden],[aria-hidden="true"]')
  const txt=e=>clean(e?.innerText)
  const garment=/(?:mesures?|mensurations?|dimensions?|taille) (?:du |des |de l['’]|de la |de )?(?:produit|vêtement|article|pièce)s?|(?:product|garment|item) (?:measurements?|dimensions?|size chart)/i
  const body=/corps|corporell?e?s?|body measurements?|body size/i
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
  const tableSelector='table,[role="table"],[role="grid"],.size-table,[class*="size-table__table"],[class*="size-table-container"],[class*="size-chart-table"]'
  const headSize=/^(?:tailles?|sizes?|brand size|label size|tag size|taille (?:de la marque|sur l['’]étiquette|indiquée|SHEIN))(?:\s*\((?:FR|EU|SHEIN)\))?$/i
  for(const table of document.querySelectorAll(tableSelector)){
    if(!visible(table)||table.closest('[class*="recommendation"],[class*="customer-review"],[class*="model-info"]'))continue
    if(table.closest('[aria-busy="true"]')||previousBodyTables.includes(txt(table)))continue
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
        const title=txt(prev)
        if(title.length<110&&(body.test(title)!==garment.test(title))){nearby=title;break}
        if(prev.matches('table,[role="table"]')||prev.querySelector('table,[role="table"]'))break
      }
    }
    const selected=[...(guide?.querySelectorAll(active)||[])].filter(visible).map(txt)
    const caption=txt(table.caption)||attrs(table)
    const tab=activeLabel(table.closest('.bsc-common-size-table')||guide,s=>/^(?:mesures?|mensurations?|dimensions?|taille|garment|product|item|body)\b/i.test(s)&&(garment.test(s)!==body.test(s)),'tab')
    const labels=[caption,attrs(panel),nearby,tab,...selected,attrs(guide)]
    const context=labels.find(s=>garment.test(s)||body.test(s))||''
    if(!garment.test(context)||body.test(context)||body.test(attrs(panel)))continue
    const sourceRows=table.querySelectorAll('tr,[role="row"],[class*="table-row"],[class*="table__row"],[class$="table-header"],[class$="table-tr"]')
    let rows=[...sourceRows].filter(visible).map(row=>{
      const cells=row.querySelectorAll('th,td,[role="columnheader"],[role="rowheader"],[role="cell"],[role="gridcell"]')
      return [...(cells.length?cells:row.children)].filter(visible).map(txt)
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
    const header=rows[index],si=header.findIndex(v=>headSize.test(v)),fr=header.findIndex(v=>/^(FR|EU)$/i.test(v))
    const guideUnits=selected.filter(s=>s.length<=50).map(unitOf).filter(Boolean)
    const labeledUnit=txt(guide?.querySelector('[aria-label="Unit"],[aria-label="Unité"],.size-unit-label'))||((txt(guide).match(/(?:unité|unit)\s*[:：]\s*(cm|inch(?:es)?|pouces?)\b(?!\s*[/|])/i)||[])[1]||'')
    const unit=unitOf(caption)||unitOf(nearby)||unitOf(activeLabel(guide,s=>/^(?:cm|in|inches|pouces)$/i.test(s),'unit'))||(new Set(guideUnits).size===1?guideUnits[0]:'')||(!/\b(?:in|pouces?)\b/i.test(labeledUnit)?unitOf(labeledUnit):'')
    const piece=selected.find(s=>/^(?:hauts?|bas|chemises?|pantalons?|vestes?|jupes?|tops?|shirts?|pants|trousers|bottoms?|skirts?)$/i.test(s))||(/^(?:hauts?|bas|chemises?|pantalons?|vestes?|jupes?|tops?|shirts?|pants|trousers|bottoms?|skirts?)$/i.test(caption)?caption:'')
    for(const row of rows.slice(index+1,index+51)){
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
      if(measures.length)result.push({size:row[si],fr:fr>=0?row[fr]:null,measures})
    }
  }
  return result
}

// Some pages show a short panel for the currently selected size instead of a full chart.
export function readInlineMeasurements(){
  const titles=/^(?:(?:mesures?|mensurations?|dimensions?) (?:du |des |de |de l['’])?(?:produit|vêtement|article)s?|(?:product|garment|item) measurements?)(?:\s*(?:\((?:cm|in)\)|en cm|in cm))?\s*[:：]?$/i
  const rows=new Map()
  for(const node of document.querySelectorAll('h2,h3,h4,b,strong,dt,span,div,[role="heading"]')){
    const title=node.textContent?.trim()||''
    if(title.length>70||!titles.test(title)||!node.getClientRects().length||node.closest('dialog,[role="dialog"],[hidden],[aria-hidden="true"]'))continue
    for(let box=node.parentElement,depth=0;box&&depth<3;box=box.parentElement,depth++){
      const text=(box.innerText||'').trim()
      if(text.length>1800||box.querySelector('table,[role="table"],[role="tablist"],[role="radiogroup"]')||/mesures (?:du )?corps|body measurements|mensurations du mannequin|guide des tailles|size guide/i.test(text))break
      const unit=title.match(/\b(cm|in)\b/i)?.[1]?.toLowerCase()
      const fields=text.slice(text.indexOf(title)+title.length).matchAll(/(?:^|[\n,;|])\s*([\p{L}][\p{L} '(’)-]{1,60}?)\s*(?:[:：]|\n)\s*(\d{1,3}(?:[.,]\d{1,2})?(?:\s*[-–à~]\s*\d{1,3}(?:[.,]\d{1,2})?)?)\s*(cm|inch(?:es)?|in|pouces?)?(?=\s*[,;\n|]|\s*$)/gimu)
      for(const m of fields){
        const u=m[3]?.toLowerCase()||unit
        if(u)rows.set(m[1].trim(),m[2]+' '+(u==='cm'?'cm':'in'))
      }
      if(rows.size)break
    }
  }
  return [...rows].map(([name,value])=>({name,value}))
}

// Join size labels across the selector and the guide. Never use a partial XL match.
export function measuresForOption(option,rows) {
  const clean=s=>String(s||'').trim().toUpperCase()
  const tokens=s=>clean(s).split(/[\s()]+/).filter(v=>/^(?:\d{1,2}X[SL]|X{1,4}[SL]|[SML])$/.test(v))
  const value=clean(option)
  let matches=rows.filter(row=>clean(row.size)===value)
  if(!matches.length){
    const labels=tokens(value)
    matches=rows.filter(row=>labels.some(k=>tokens(row.size).includes(k))||(/^\d{1,3}(?:\/\d{1,3})?$/.test(value)&&clean(row.fr)===value))
    if(new Set(matches.map(row=>clean(row.size))).size>1)return []
  }
  return [...new Map(matches.flatMap(r=>r.measures).map(m=>[m.name+'\n'+m.value,m])).values()].slice(0,32)
}
export function chartOptions(sizes,rows){
  return sizes?.length?sizes:[...new Set(rows.map(r=>r.size).filter(v=>v&&v.length<=80))].map(size=>({size,availability:'unknown'}))
}

import {noteLines} from './labelNote.js'

// Bordereaux en série : un bordereau par commande (un lot = un seul colis), puis un seul PDF à imprimer.
export function labelTargets(lines){
  const seen=new Set(),out=[]
  for(const l of lines){const key=l.order_id||l.order?.id||l.id;if(seen.has(key))continue;seen.add(key);out.push(l)}
  return out
}
// notes[i] : lignes écrites sous le bordereau i (taille, article, SKU) pour ne pas mélanger les colis.
// Le bordereau est à peine réduit pour laisser la place. Une page inhabituelle (tournée, rognée) est copiée telle quelle.
export async function mergeLabels(pdfs,original=false,notes=null){
  const {PDFDocument,PrintScaling,StandardFonts,rgb}=await import('pdf-lib')
  const out=await PDFDocument.create(),font=notes&&await out.embedFont(StandardFonts.HelveticaBold)
  for(const [n,base64] of pdfs.entries()){
    const source=await PDFDocument.load(typeof base64==='string'?Uint8Array.from(atob(base64),c=>c.charCodeAt(0)):base64)
    for(const [index,page] of source.getPages().entries()){
      const box=page.getCropBox(),{width,height}=box,size=width/283.5*8.5,note=notes?.[n]
      const lines=note&&page.getRotation().angle===0&&box.x===0&&box.y===0?note.flatMap(text=>noteLines(text,font,size,width-size*2,1)):[]
      const embedded=lines.length?await out.embedPage(page).catch(()=>null):null
      if(!embedded){const [copy]=await out.copyPages(source,[index]);out.addPage(copy);continue}
      const step=size*1.2,band=lines.length*step+size*.7,scale=(height-band)/height,sheet=out.addPage([width,height])
      sheet.drawPage(embedded,{x:width*(1-scale)/2,y:band,xScale:scale,yScale:scale})
      sheet.drawLine({start:{x:size,y:band},end:{x:width-size,y:band},thickness:.5,color:rgb(0,0,0)})
      lines.forEach((text,i)=>sheet.drawText(text,{x:size,y:band-step*(i+1)+size*.15,size,font,color:rgb(0,0,0)}))
    }
  }
  out.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None)
  out.setTitle(`${pdfs.length} bordereaux${original?'':' 100 x 150 mm'}`)
  return out.save()
}

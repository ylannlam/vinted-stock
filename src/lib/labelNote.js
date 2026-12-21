// Titre des articles écrit sous l'étiquette (comme l'option « Titres des articles » de Dotb).
const WINANSI=/[^\x20-\x7E\u00A0-\u00FF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u2013\u2014\u2018\u2019\u201C\u201D\u2026\u20AC]/g
export function noteLines(text,font,size,width,max=3){
  const words=String(text||'').replace(/[\u2019]/g,"'").replace(WINANSI,'').replace(/\s+/g,' ').trim().split(' ').filter(Boolean)
  const lines=[];let line=''
  for(const word of words){
    const next=line?`${line} ${word}`:word
    if(font.widthOfTextAtSize(next,size)<=width){line=next;continue}
    if(line)lines.push(line)
    line=word;while(font.widthOfTextAtSize(line,size)>width)line=line.slice(0,-1)
    if(lines.length===max)break
  }
  if(line&&lines.length<max)lines.push(line)
  if(lines.length===max&&words.join(' ').length>lines.join(' ').length){let last=lines[max-1];while(last&&font.widthOfTextAtSize(last+'…',size)>width)last=last.slice(0,-1);lines[max-1]=last+'…'}
  return lines
}

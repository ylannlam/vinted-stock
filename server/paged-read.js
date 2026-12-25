// Every request to the base crosses a tunnel (~0.1 s). A long list read page after page adds up to seconds, so once
// the first page is full the next ones leave together. Pages keep the size every installation answers in full:
// a larger one could be cut short by the server's own limit and silently lose the end of the list.
const waves=[1,3,6]
// Taille vue la dernière fois, par lecture (le serveur reste chaud entre deux demandes) : la fois suivante, les pages
// attendues partent toutes d'un coup — un seul aller-retour, et plus de pages demandées dans le vide après la fin.
// Ce n'est qu'un pari sur le nombre de pages : chaque page reste vérifiée dans l'ordre.
const sizes=new Map(),most=8
const nameOf=builder=>{try{return builder?.url?.href||''}catch{return ''}}
export const forgetPageSizes=()=>sizes.clear()
export async function readAll(query,size=250){
  const rows=[],head=query(),name=nameOf(head)&&nameOf(head)+'#'+size
  const done=()=>{if(name){if(sizes.size>300)sizes.clear();sizes.set(name,rows.length)}return rows}
  // Une page de plus que les pages pleines connues : la dernière, partielle ou vide, confirme la fin.
  const guess=name&&sizes.has(name)?Math.min(most,Math.floor(sizes.get(name)/size)+1):0
  for(let offset=0,wave=0;;wave++){
    const starts=Array.from({length:!wave&&guess?guess:waves[Math.min(wave,waves.length-1)]},(_,i)=>offset+i*size)
    const pages=await Promise.all(starts.map(start=>(start?query():head).range(start,start+size-1)))
    for(const [i,page] of pages.entries()){
      if(starts[i]&&page.error?.code==='PGRST103')return done()
      if(page.error)throw page.error
      rows.push(...page.data)
      if(page.data.length<size)return done()
    }
    offset+=starts.length*size
  }
}
// The library view computes every fiche it returns (~12 ms each): small parts answered side by side are far quicker.
export const libraryPart=25
// Long id lists are cut to fit the address of the request; the parts leave together and come back in order.
export function readParts(ids,read,size=75){
  const parts=[]
  for(let i=0;i<ids.length;i+=size)parts.push(ids.slice(i,i+size))
  return Promise.all(parts.map(read))
}

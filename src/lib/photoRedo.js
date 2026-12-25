// « Refaire les photos » demandé ailleurs (téléphone, autre PC) : le serveur le note sur la robe (redo_at).
// L’extension photo de ce navigateur peut encore la tenir pour « Images générées » : elle l’oublie une seule fois
// par demande, puis la robe repart comme une robe neuve.
const key='stock-vinted:photo-redo',limit=300
const store=()=>{try{return globalThis.localStorage||null}catch{return null}}
function read(memory){
  try{const v=JSON.parse(memory?.getItem(key)||'{}');return v&&typeof v==='object'&&!Array.isArray(v)?v:{}}catch{return {}}
}
// La robe attend encore que ce navigateur traite la demande. Jamais pour une robe qui a déjà ses photos.
export const redoPending=(row,memory=store())=>!!row&&typeof row.redo_at==='string'&&!row.submitted_at&&!row.images_generated&&row.problem!=='staged'&&
  read(memory)[row.id]!==row.redo_at
export function redoHandled(rows,memory=store()){
  if(!memory||!rows.length)return
  const all=read(memory)
  for(const r of rows){delete all[r.id];all[r.id]=r.redo_at}
  try{memory.setItem(key,JSON.stringify(Object.fromEntries(Object.entries(all).slice(-limit))))}catch{}
}
// Que faire des robes dont la demande attend, selon ce que l’extension en sait :
// reset = elle tient l’ancienne série, à oublier ; done = elle ne tient rien, la demande est réglée ici.
// Un envoi en cours ou « à vérifier » n’est jamais touché : c’est à l’utilisateur de regarder le chat.
export function redoPlan(rows,status,memory=store()){
  const reset=[],done=[]
  for(const row of rows||[]){
    if(!redoPending(row,memory))continue
    const s=status?.[row.id]
    if(!s)continue
    if(s.state==='generated'&&!s.pendingDeposit)reset.push(row)
    else if(!s.state||s.state==='ready')done.push(row)
  }
  return {reset,done}
}

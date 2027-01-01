// Ventes et envois de pièces du stock. Chaque geste part de l'état affiché : une page restée ouverte n'écrase jamais
// une pièce vendue, envoyée, remise en stock ou supprimée depuis un autre appareil. Les fonctions rendent les pièces
// réellement changées ; `moved` dit que l'écran n'était plus à jour.
const run=async query=>{const {data,error}=await query;if(error)throw error;return data||[]}

// Une vente (une pièce ou un lot) : toutes les pièces sont encore en stock, sinon rien n'est vendu.
// Le bordereau vient d'être déposé : son chemin n'appartient qu'à cette vente, il sert à la défaire.
export async function sellPieces(db,ids,path,now=new Date()){
  const rows=await run(db.from('items').update({status:'vendu',bordereau_url:path,sold_at:now.toISOString()}).in('id',ids).eq('status','en_stock').is('deleted_at',null).select())
  if(rows.length===ids.length)return {rows,moved:false}
  if(rows.length)await run(db.from('items').update({status:'en_stock',bordereau_url:null,sold_at:null}).eq('bordereau_url',path).eq('status','vendu').select())
  return {rows:[],moved:true}
}
// Un lot parti : seules les pièces encore à envoyer passent en « envoyé ».
export async function sendPieces(db,ids,now=new Date()){
  const rows=await run(db.from('items').update({status:'envoye',sent_at:now.toISOString(),emplacement:null}).in('id',ids).eq('status','vendu').is('deleted_at',null).select())
  return {rows,moved:rows.length!==ids.length}
}
// Un bordereau ajouté ou changé sur une pièce vendue ou envoyée, jamais sur une pièce remise en stock entre-temps.
export async function labelPiece(db,id,path){
  const rows=await run(db.from('items').update({bordereau_url:path}).eq('id',id).in('status',['vendu','envoye']).is('deleted_at',null).select())
  return {rows,moved:!rows.length}
}
export const movedText='Une pièce a changé entre-temps (vendue, envoyée ou remise en stock ailleurs). La liste vient d’être relue : vérifie, puis recommence.'
// Ajout de pièces, d'une commande ou d'un compte. `ids` appartient à la fenêtre ouverte et garde les mêmes numéros d'un essai
// à l'autre : si la connexion coupe après l'enregistrement, réessayer retrouve les lignes déjà créées au lieu de les doubler.
export async function addRows(db,table,rows,ids,columns='*'){
  const list=rows.map((row,i)=>({...row,id:ids[i]??=crypto.randomUUID()})),mine=list.map(r=>r.id)
  const failed=()=>new Error('Ajout non enregistré. Vérifie ta connexion puis réessaie : rien ne sera créé en double.')
  let made=await db.from(table).insert(list).select(columns)
  if(made.error?.code==='23505'){
    const known=await db.from(table).select(columns).in('id',mine)
    if(known.error)throw failed()
    const missing=list.filter(r=>!known.data.some(k=>k.id===r.id))
    if(missing.length===list.length)throw failed()
    made=missing.length?await db.from(table).insert(missing).select(columns):{data:[],error:null}
    if(!made.error)made={data:[...known.data,...made.data],error:null}
  }
  if(made.error)throw failed()
  return mine.map(id=>made.data.find(r=>r.id===id)).filter(Boolean)
}

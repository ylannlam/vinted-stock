import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {labelPiece,sellPieces,sendPieces} from './stockMoves.js'

// Fausse base : applique vraiment les filtres, comme la table des pièces.
function base(rows){
  const db={from:table=>{
    assert.equal(table,'items')
    const filters=[];let values=null
    const q={update:v=>{values=v;return q},in:(c,list)=>{filters.push(r=>list.includes(r[c]));return q},eq:(c,v)=>{filters.push(r=>r[c]===v);return q},is:(c,v)=>{filters.push(r=>(r[c]??null)===v);return q},select:()=>q,
      then:(ok,ko)=>{const hit=rows.filter(r=>filters.every(f=>f(r)));hit.forEach(r=>Object.assign(r,values));return Promise.resolve({data:structuredClone(hit),error:null}).then(ok,ko)}}
    return q
  }}
  return db
}
const now=new Date('2027-01-01T09:00:00Z')

test('lot créé depuis une page ancienne : une pièce déjà envoyée ailleurs reste envoyée, et rien n’est vendu à moitié',async()=>{
  const rows=[{id:'a',status:'en_stock'},{id:'b',status:'envoye',sent_at:'2026-12-31T10:00:00Z',bordereau_url:'vrai.pdf'}],db=base(rows)
  assert.deepEqual(await sellPieces(db,['a','b'],'lot.pdf',now),{rows:[],moved:true})
  assert.deepEqual(rows,[{id:'a',status:'en_stock',bordereau_url:null,sold_at:null},{id:'b',status:'envoye',sent_at:'2026-12-31T10:00:00Z',bordereau_url:'vrai.pdf'}])
})
test('lot normal : toutes les pièces en stock sont vendues avec le même bordereau ; une pièce supprimée bloque le lot',async()=>{
  const rows=[{id:'a',status:'en_stock'},{id:'b',status:'en_stock'},{id:'c',status:'en_stock',deleted_at:'2026-12-30T10:00:00Z'}],db=base(rows)
  const sold=await sellPieces(db,['a','b'],'lot.pdf',now)
  assert.deepEqual([sold.moved,sold.rows.map(r=>[r.id,r.status,r.bordereau_url,r.sold_at])],[false,[['a','vendu','lot.pdf',now.toISOString()],['b','vendu','lot.pdf',now.toISOString()]]])
  assert.equal((await sellPieces(db,['c'],'x.pdf',now)).moved,true);assert.equal(rows[2].status,'en_stock')
})
test('lot envoyé : une pièce remise en stock ailleurs n’est pas envoyée et garde son rayon',async()=>{
  const rows=[{id:'a',status:'vendu',emplacement:'A1'},{id:'b',status:'en_stock',emplacement:'A2'}],sent=await sendPieces(base(rows),['a','b'],now)
  assert.deepEqual([sent.moved,sent.rows.map(r=>r.id)],[true,['a']])
  assert.deepEqual(rows.map(r=>[r.status,r.emplacement]),[['envoye',null],['en_stock','A2']])
})
test('bordereau : ajouté sur une pièce vendue ou envoyée, refusé sur une pièce remise en stock',async()=>{
  const rows=[{id:'a',status:'vendu'},{id:'b',status:'en_stock'}],db=base(rows)
  assert.equal((await labelPiece(db,'a','n.pdf')).moved,false);assert.equal((await labelPiece(db,'b','n.pdf')).moved,true)
  assert.deepEqual(rows.map(r=>r.bordereau_url),['n.pdf',undefined])
})
test('l’écran du stock passe par ces gestes protégés, sans écriture directe d’une vente ou d’un envoi de lot',()=>{
  const app=readFileSync(new URL('../App.jsx',import.meta.url),'utf8'),modal=readFileSync(new URL('../components/SoldModal.jsx',import.meta.url),'utf8')
  for(const code of [app,modal])assert.doesNotMatch(code,/update\(\{\s*status:\s*'(?:vendu|envoye)'/)
  assert.match(app,/sellPieces\(/);assert.match(app,/sendPieces\(/);assert.match(app,/labelPiece\(/);assert.match(modal,/sellPieces\(/)
})

export const euro = n => new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'}).format(n)
export const isRefund=row=>row.type==='in'&&row.source!=='vinted'&&/rembours/i.test(row.cat+' '+row.label)
// Chez qui l'argent est parti. Une dépense tapée à la main suit sa catégorie.
export const suppliers=['SHEIN','Temu','Autres']
export const supplierOf=row=>row.source==='shein'||/shein/i.test(row.cat||'')?'SHEIN':row.source==='temu'||/temu/i.test(row.cat||'')?'Temu':'Autres'
export function supplierTotals(rows){
  const cents=new Map(suppliers.map(name=>[name,0]))
  for(const row of rows)if(row.type==='out'||isRefund(row))cents.set(supplierOf(row),cents.get(supplierOf(row))+Math.round(row.amount*100)*(row.type==='out'?1:-1))
  return suppliers.map(name=>({name,amount:cents.get(name)/100}))
}
export function budgetTotals(rows) {
  const totals = {in:0,out:0}
  const categories = new Map()
  for (const row of rows) {
    const cents = Math.round(row.amount*100)
    // Un remboursement d'achat n'est pas un revenu : il diminue les dépenses.
    if(isRefund(row)){totals.out -= cents;continue}
    totals[row.type] += cents
    if(row.type==='out') categories.set(row.cat,(categories.get(row.cat)||0)+cents)
  }
  return {income:totals.in/100,expenses:totals.out/100,balance:(totals.in-totals.out)/100,
    categories:[...categories].sort((a,b)=>b[1]-a[1]).map(([name,cents])=>({name,amount:cents/100}))}
}
export function mergeExpenses(existing, incoming) {
  const merged = new Map(existing.map(row=>[row.id,row]))
  for(const row of incoming) {
    const old=merged.get(row.id)
    if(old && ['date','type','cat','label','amount'].some(key=>old[key]!==row[key])) throw new Error('Une opération importée existe déjà avec des valeurs différentes.')
    merged.set(row.id,row)
  }
  return [...merged.values()]
}
// Automatic rows remain outside the editable payload and keep a stable identity.
// refunds : remboursements SHEIN et Temu lus par le robot. Déjà saisi à la main avec le numéro de commande : seule la saisie compte.
// Un achat Temu tapé à la main avant que le robot ne les lise n'a souvent pas de numéro : même montant, à trois jours près, c'est
// le même achat. Une saisie ne remplace qu'une commande.
const near=(a,b)=>Math.abs(Date.parse(a)-Date.parse(b))<=3*86400000
const orderNumbers=text=>String(text||'').toUpperCase().match(/\bG[A-Z0-9]{7,39}\b|\bPO-\d{3}-\d{10,25}\b/g)||[]
export function combinedBudgetRows(manual=[],automatic=[],income=[],refunds=[]) {
  const unique=rows=>[...new Map(rows.map(r=>[r.id??r.order_ref,r])).values()]
  const back=unique(refunds).filter(r=>!manual.some(m=>m.type==='in'&&(m.label||'').toUpperCase().includes(r.order_ref)))
  const spent=manual.filter(r=>r.type==='out'),refs=new Set(spent.flatMap(r=>orderNumbers(r.label)))
  const expenses=[...new Map(automatic.map(r=>[r.order_ref,r])).values()],free=spent.filter(r=>!orderNumbers(r.label).length&&/temu/i.test(r.cat+' '+r.label))
  const typed=row=>{
    if(refs.has(row.order_ref))return true
    const at=row.source==='temu'?free.findIndex(m=>Math.round(m.amount*100)===Math.round(row.amount*100)&&near(m.date,row.date)):-1
    return at>=0&&!!free.splice(at,1)
  }
  const duplicates=expenses.filter(typed),twice=new Set(duplicates.map(r=>r.order_ref))
  const sales=[...new Map(income.map(r=>[r.line_id,r])).values()]
  const incomeDuplicates=sales.filter(r=>manual.some(m=>m.type===r.type&&(r.line_ids?.length?r.line_ids:[r.line_id]).some(id=>(m.label||'').includes(id))))
  const duplicateIds=new Set(incomeDuplicates.map(r=>r.id))
  return {rows:[...manual,...expenses.filter(r=>!twice.has(r.order_ref)),...sales.filter(r=>!duplicateIds.has(r.id)),...back],duplicates,incomeDuplicates}
}
export const budgetPeriodRows=(rows,month='')=>rows.filter(row=>!month||row.date.startsWith(month))

// Petits calculs de la page Budget.
// Un montant tapé : « 12,50 », « 12.5 » ou « 1 200 ». Autre chose : NaN, rien n'est enregistré.
export const readAmount=text=>{
  const clean=String(text??'').replace(/[\s\u00a0\u202f€]/g,'').replace(',','.')
  return /^\d+(\.\d+)?$/.test(clean)?Math.round(Number(clean)*100)/100:NaN
}
export function shiftMonth(month,by){
  const [y,m]=month.split('-').map(Number),d=new Date(Date.UTC(y,m-1+by,1))
  return d.toISOString().slice(0,7)
}
export const monthName=month=>new Date(month+'-15T12:00:00Z').toLocaleDateString('fr-FR',{timeZone:'UTC',month:'long',year:'numeric'})
const plain=text=>String(text||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
// Les mots dans n'importe quel ordre, sans accents, et le montant tel qu'il est écrit ; la plus récente en premier.
export function findOperations(rows,{kind='all',search=''}={}){
  const words=plain(search).replace(/,/g,'.').split(/\s+/).filter(Boolean)
  return rows.filter(r=>(kind==='all'||r.type===kind)&&words.every(w=>(plain([r.cat,r.label,r.account].join(' '))+' '+Number(r.amount).toFixed(2)).includes(w))).sort((a,b)=>b.date.localeCompare(a.date))
}

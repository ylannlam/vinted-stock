// Page Publication : combien d'annonces chaque compte a postées un jour donné, et combien il en reste à venir.
// accounts, rows : la réponse de « publication-planning » avec toutes les lignes du jour. blocks : Map(compte → blocage).

// Une annonce que Scalency doit encore poster. Une annonce annulée ou refusée n'est ni postée ni à venir.
const coming=['queued','pending','waiting','scheduled','planned','running','sent','retry']
export const isComing=row=>row.job_status?coming.includes(row.job_status):['pending','queued'].includes(row.local_status)
// Ces deux-là ne sont pas des blocages : un compte Articles et un compte neuf publient normalement.
// « unknown » : l'état n'a pas pu être lu, le compte reste à sa place.
const open=['articles','starter','unknown']
export const blockOf=block=>block&&!open.includes(block.kind)?block:null

// past : un jour déjà passé, où plus rien n'est à venir.
export function publicationDay({accounts,rows,blocks,past=false,now=Date.now()}){
  const byAccount=new Map()
  for(const row of rows||[])byAccount.set(row.account,[...(byAccount.get(row.account)||[]),row])
  const cards=(accounts||[]).filter(a=>blocks.has(a.account)).map(a=>{
    const mine=byAccount.get(a.account)||[],left=mine.filter(isComing),times=left.map(r=>Date.parse(r.due||'')).filter(Number.isFinite).sort((x,y)=>x-y)
    const block=blockOf(blocks.get(a.account)),posted=a.posted||0
    // Une annonce mise en file sans heure n'a pas de ligne : sa place est réservée, elle compte quand même.
    const coming=past?0:block?left.length:Math.max(left.length,a.capacity?.reserved||0)
    return {id:a.account,login:a.login||a.account,posted,limit:a.capacity?.day_limit||0,ready:a.ready||0,block,rows:mine,
      coming,next:past?null:times.find(t=>t>now)??null,failed:mine.filter(r=>r.job_status==='failed').length,
      untimed:Math.max(0,posted-mine.filter(r=>r.job_status==='done').length)+Math.max(0,coming-left.length)}
  })
  const sum=of=>cards.reduce((n,card)=>n+of(card),0),order=(a,b)=>b.posted-a.posted||b.coming-a.coming||a.login.localeCompare(b.login,'fr')
  return {posted:sum(c=>c.posted),coming:sum(c=>c.coming),
    cards:cards.filter(c=>!c.block).sort(order),
    // Un compte bloqué n'est montré que s'il s'est passé quelque chose ce jour-là : les autres tiennent en une ligne.
    blocked:cards.filter(c=>c.block&&(c.posted||c.coming)).sort(order),
    asleep:cards.filter(c=>c.block&&!c.posted&&!c.coming).length}
}

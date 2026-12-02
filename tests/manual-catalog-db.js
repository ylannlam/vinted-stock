// Minimal, in-memory PostgREST query model for catalog membership tests.
export function catalogFixture(tables) {
  return {from(name){
    const table=tables[name]||[]
    let rows=table
    const order=[]
    return {
      select(){return this},
      like(key,value){rows=rows.filter(r=>r[key].startsWith(value.slice(0,-1)));return this},
      in(key,values){rows=rows.filter(r=>values.includes(r[key]));return this},
      or(filters){
        const terms=filters.split(',').map(str=>{
          const [key,operand]=str.split('.ilike.')
          return [key,JSON.parse(operand).replace(/\\(.)/g,'$1').toLowerCase()]
        })
        rows=rows.filter(r=>terms.some(([key,value])=>String(r[key]||'').toLowerCase()===value))
        return this
      },
      order(key){order.push(key);return this},
      range(a,b){
        const sorted=[...rows].sort((a,b)=>{for(const k of order){if(a[k]<b[k])return -1;if(a[k]>b[k])return 1}return 0})
        return {data:sorted.slice(a,b+1),count:rows.length}
      },
      then(resolve){resolve(this.range(0,rows.length))},
      upsert(input){for(const row of input)if(!table.some(x=>x.id===row.id))table.push(row);return {data:null}},
    }
  }}
}

// Le même article vendu plusieurs fois, souvent par des comptes différents. Chaque vendeur écrit son titre, mais les mots
// importants restent : deux ventes vont ensemble quand elles en partagent au moins deux, et la plupart de ceux du titre le plus court.
const skip=new Set('de du des le la les un une et en au aux pour avec sans sur par lot set style deco decoration decoratif decorative neuf neuve taille tres bon etat design moderne vintage retro femme homme petit petite grand grande piece pieces'.split(' '))
export const titleWords=title=>[...new Set(String(title||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(/[^a-z]+/)
  .filter(word=>!skip.has(word)).map(word=>word.replace(/[esx]+$/,'')).filter(word=>word.length>2))]
const shared=(a,b)=>a.filter(word=>b.includes(word)).length
export const sameArticle=(a,b)=>{const n=shared(a,b);return n>=2&&n>=Math.min(a.length,b.length)*.6}

// Vêtements : trop de robes se ressemblent par deux mots. La même pièce, c'est le même produit SHEIN trouvé, quel que soit le
// titre ; sinon quatre mots en commun et les trois quarts du titre le plus court. Deux produits SHEIN différents ne vont jamais ensemble.
const productOf=item=>item?.temu?.state==='found'&&item.temu.goods?(item.temu.shop||'')+':'+item.temu.goods:''
const sameClothes=(a,b)=>{const n=shared(a,b);return n>=4&&n>=Math.min(a.length,b.length)*.75}

// Les articles les plus vendus d'abord ; à égalité, celui que le plus de comptes différents ont vendu, puis le plus récent.
export function groupSales(sales,{clothes=false}={}){
  const groups=[]
  for(const item of [...sales].sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:0)){
    const words=titleWords(item.title),product=clothes?productOf(item):''
    let best=null,most=0
    for(const group of groups){
      const n=!clothes?sameArticle(words,group.words)?shared(words,group.words):0
        :product&&group.products.has(product)?99:(!product||!group.products.size)&&sameClothes(words,group.words)?shared(words,group.words):0
      if(n>most){best=group;most=n}
    }
    if(best)best.items.push(item);else groups.push(best={words,items:[item],products:new Set()})
    if(product)best.products.add(product)
  }
  return groups.map(({items})=>{
    const prices=items.map(i=>i.price).filter(Boolean),hours=items.map(i=>i.hours).filter(Boolean)
    return {key:items[0].login+':'+items[0].id,items,accounts:[...new Set(items.map(i=>i.login))],image:items.find(i=>i.image)?.image||'',
      min:prices.length?Math.min(...prices):null,max:prices.length?Math.max(...prices):null,fastest:hours.length?Math.min(...hours):null}
  }).sort((a,b)=>b.items.length-a.items.length||b.accounts.length-a.accounts.length)
}

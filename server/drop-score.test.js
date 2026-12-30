import test from 'node:test'
import assert from 'node:assert/strict'
import {dropScore,readReviews,readyMade,titleKey} from './drop-score.js'

// Un dressing de drop typique : objets sans taille, titres longs, prix en ,99, une « marque » différente par annonce.
const lamp=(k,more={})=>({title:'Lampe champignon chromée rechargeable design rétro n°'+k,brand:'Lumio Home '+k,size:'',price:34.99,likes:12,...more})
const closet=(n,more)=>Array.from({length:n},(_,k)=>lamp(k+1,typeof more==='function'?more(k):more))
const recent=['il y a 2 jours','il y a 1 semaine','il y a 3 semaines','il y a 5 jours','il y a 6 jours']

test('évaluations : une date par vente, celles de moins de trente jours comptent, les ventes annulées à part',()=>{
  assert.deepEqual(readReviews([...recent,'il y a 1 mois','il y a un mois','il y a 2 mois','il y a 4 jours','la vente n’a pas abouti','il y a une heure','Super vendeuse','il y a 1 an']),{sales:6,done:10,failed:1,pace:6})
  assert.deepEqual(readReviews(null),{sales:0,done:0,failed:0,pace:0})
  // 31/12/2026, « fie-toi aux commentaires » : la page ne montre qu'une vingtaine d'évaluations. Toutes de moins d'un mois :
  // le rythme par mois s'en déduit. Vingt ventes en six jours : cent par mois ; en « 1 semaine » (jusqu'à 13 jours) : 46.
  const pace=lines=>readReviews(lines).pace
  assert.deepEqual([pace(Array(20).fill('il y a 6 jours')),pace([...Array(19).fill('il y a 2 heures'),'il y a 1 semaine']),pace(Array(20).fill('il y a 3 heures'))],[100,46,600])
  // Une évaluation plus vieille qu'un mois dans la page : le compte est exact, rien à estimer. Moins de cinq ventes : pareil.
  assert.deepEqual([pace([...Array(12).fill('il y a 2 jours'),'il y a 2 mois']),pace(Array(4).fill('il y a 1 jour')),pace(Array(20).fill('il y a 4 semaines'))],[12,4,20])
})

test('compte drop : objets à 25 € ou plus, titres longs, marques inventées ; les raisons sont dites en clair',()=>{
  const r=dropScore({items:closet(12),reviews:recent})
  assert.deepEqual([r.verdict,r.note,r.sales,r.likes,r.objects,r.dear,r.count],['drop',9,5,12,1,1,12])
  assert.deepEqual(r.why,['100 % des articles à 25 € ou plus','titres longs et détaillés','prix en ,99','marques inventées (12 différentes)'])
  // Les mêmes articles que des comptes drop déjà suivis, et une description toute faite : la note monte.
  const more=dropScore({items:closet(12),reviews:recent,ready:true},[titleKey('Lampe champignon chromée rechargeable design rétro')])
  assert.equal(more.note,13)
  assert.deepEqual(more.why.filter(w=>/description|aussi chez/.test(w)),['description toute faite','12 articles aussi chez des comptes drop suivis'])
})

test('écartés : petits prix, compte mélangé, objets anciens, compte qui ne vend pas et ne plaît pas, vide-dressing',()=>{
  assert.equal(dropScore({items:closet(12,{price:12.99}),reviews:recent}).verdict,'cheap')
  // 29 % sous 25 € passe encore, pas 75 %.
  assert.equal(dropScore({items:closet(12,k=>k<9?{price:9}:{}),reviews:recent}).verdict,'cheap')
  // Un tiers seulement à 25 € ou plus : pas éliminé d'office, mais la note baisse.
  const few=dropScore({items:closet(12,k=>k<8?{price:19.99}:{}),reviews:recent})
  assert.deepEqual([few.verdict,few.note,few.dear],['no',3,.33])
  assert.equal(dropScore({items:closet(12,k=>k<3?{brand:'Zara'}:{}),reviews:recent}).verdict,'mixed','un quart de vraies marques')
  assert.equal(dropScore({items:closet(12,k=>k<2?{brand:'Zara'}:{}),reviews:recent}).verdict,'drop','deux vraies marques sur douze')
  assert.equal(dropScore({items:closet(12,k=>k<1?{title:'Assiette en porcelaine de Limoges décor floral doré'}:{}),reviews:recent}).verdict,'mixed','porcelaine')
  assert.equal(dropScore({items:closet(12,{likes:1}),reviews:['il y a 2 mois']}).verdict,'dead')
  assert.equal(dropScore({items:closet(12,{likes:1}),reviews:recent}).verdict,'drop','il vend')
  assert.equal(dropScore({items:closet(12,{likes:6}),reviews:[]}).verdict,'drop','ses annonces plaisent')
  const wardrobe=Array.from({length:12},(_,k)=>({title:'Robe noire '+k,brand:'Lyva',size:'M',price:30,likes:9}))
  assert.deepEqual([dropScore({items:wardrobe,reviews:recent}).verdict,dropScore({items:wardrobe,reviews:recent}).objects],['no',0])
  assert.equal(dropScore({items:[],reviews:[]}).verdict,'cheap')
})

test('description toute faite : hashtags, émojis ou tournures de fiche produit',()=>{
  assert.equal(readyMade('Jolie lampe ✨ parfaite ✅ pour le salon ❤'),true)
  assert.equal(readyMade('Envoi rapide et soigné. Idée cadeau.'),true)
  assert.equal(readyMade('#lampe #deco #champignon'),true)
  assert.equal(readyMade('Portée une fois, je la vends car trop petite.'),false)
})

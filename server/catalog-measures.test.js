import test from 'node:test'
import assert from 'node:assert/strict'
import {listingFacts,measurementAssessment,reconcileCatalogMeasures,withMeasures} from '../src/lib/library.js'
import {hasSizeMeasures} from '../src/lib/sizeMeasures.js'
import {preserveSizeReadings} from './collector.js'
import {collectionReceipt} from '../src/lib/collectionReceipt.js'

const m=(name,cm)=>({name,value:cm+' cm'})
const chest='Tour de poitrine'
const hips='Hanches'
const safe=[m('Carrure',37),m('Tour de taille',84),m('Longueur',139.5)]
const row={size:'40/42 (L)',availability:'available',price:14.07,currency:'EUR',
  measures:[safe[0],m(chest,100),...safe.slice(1),m('Poitrine',104),m('Poitrine',89),m(hips,99),m('Poitrine',97),m(hips,100)]}
const product={sizes:[row],details:[],color:'vert olive',supplier_sku:'example'}
test('le nettoyage conserve les mesures certaines et les données de la variante ; il est idempotent',()=>{
  const clean=reconcileCatalogMeasures(product)
  assert.deepEqual(clean.sizes[0].measures,safe)
  assert.equal(clean.sizes[0].price,14.07)
  assert.equal(clean.sizes[0].unconfirmed_measures.length,2)
  assert.equal(collectionReceipt(clean).conflicts.length,2)
  assert.deepEqual(measurementAssessment(clean,'L'),{measures:safe,conflicts:[]})
  assert.deepEqual(listingFacts(clean,'L').measures,safe)
  assert.equal(reconcileCatalogMeasures(clean),clean)
  assert.equal(product.sizes[0].measures.length,9)
})
test('un passage sans guide ne recopie pas les conflits, même depuis une ancienne fiche',()=>{
  const incoming={...product,sizes:[{size:row.size}]}
  for(const previous of [product,reconcileCatalogMeasures(product)]){
    const saved=reconcileCatalogMeasures(preserveSizeReadings(incoming,previous))
    assert.deepEqual(listingFacts(saved,'L').measures,safe)
    assert.equal(saved.sizes[0].unconfirmed_measures.length,2)
  }
})
test('un nouveau guide lisible remplace une mesure écartée, sans relancer la préparation',()=>{
  const clean=reconcileCatalogMeasures(product)
  const details=[{name:'Mesures du vêtement',value:'cm'},{name:'Taille · Tour de poitrine · Hanches',value:'L · 101 · 102'}]
  const incoming={...product,details,sizes:[{size:row.size}]}
  const saved=reconcileCatalogMeasures(preserveSizeReadings(incoming,clean))
  assert.deepEqual(listingFacts(saved,'L').measures,[...safe,m(chest,101),m(hips,102)])
  assert.equal(saved.sizes[0].unconfirmed_measures,undefined)
  const mixed={...product,details}
  const isolated=reconcileCatalogMeasures(mixed)
  assert.deepEqual(listingFacts(isolated,'L').measures,safe)
  assert.equal(measurementAssessment(isolated,'L').conflicts.length,0)
})
// Fiche réelle lue le 06/11/2026 (sz25060935163319771), hors Catalogue, donc jamais relue : son annonce restait « À compléter ».
const older=(names,rows,unit='CM')=>({sizes:['34 (XS)','36 (S)','40/42 (L)'].map(size=>({size})),
  details:[{name:'Tour de taille',value:'Taille haute'},{name:'Unité des mesures',value:unit},...rows.map(value=>({name:names,value}))]})
test('ancienne fiche sans « vêtement » ni « corps » : son tableau compte s’il a une colonne « Longueur »',()=>{
  const dress=older('FR · Taille · Tour de poitrine · Tour de taille · Longueur',['34 · XS · 88 · 70 · 121','36 · S · 92 · 74 · 122','40/42 · L · 102 · 84 · 124'])
  assert.deepEqual(listingFacts(dress,'S').measures,[m(chest,92),m('Tour de taille',74),m('Longueur',122)])
  assert.deepEqual(listingFacts(dress,'L').measures,[m(chest,102),m('Tour de taille',84),m('Longueur',124)])
  assert.deepEqual(listingFacts(dress,'M').measures,[],'jamais les chiffres d’une autre taille')
  const bio=withMeasures('Robe de soirée.\n\nTaille : S | État : Neuf \n\n#robe #midi #jacquard #dosnu #tailleS',listingFacts(dress,'S'))
  assert.equal(hasSizeMeasures(bio,'S'),true);assert.match(bio,/Mesures \(taille S\) :\n– Tour de poitrine : 92 cm\n– Tour de taille : 74 cm\n– Longueur : 122 cm/)
})
test('ancienne fiche : un tableau qui peut être celui du corps reste refusé',()=>{
  const none=(p,why)=>assert.deepEqual(measurementAssessment(p,'S').measures,[],why)
  none(older('FR · Taille · Tour de poitrine · Tour de taille · Hanches',['36 · S · 84 · 66 · 92']),'pas de longueur')
  none(older('FR · Taille · Tour de poitrine · Longueur de jambe',['36 · S · 84 · 76']),'une longueur de jambe se prend sur le corps')
  none(older('FR · Taille · Tour de poitrine · Longueur',['36 · S · 92 · 122'],'tailles'),'unité inconnue')
  const body=older('FR · Taille · Tour de poitrine · Longueur',['36 · S · 92 · 122'])
  body.details.splice(2,0,{name:'Mesures du corps',value:'cm'});none(body,'annoncé comme mesures du corps')
  // Les deux tableaux dans la même fiche : seul celui du vêtement compte.
  const both=older('FR · Taille · Tour de poitrine · Longueur',['36 · S · 92 · 122'])
  both.details.push({name:'FR · Taille · Tour de poitrine · Hanches',value:'36 · S · 84 · 92'})
  assert.deepEqual(measurementAssessment(both,'S').measures,[m(chest,92),m('Longueur',122)])
})

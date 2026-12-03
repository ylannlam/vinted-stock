import test from 'node:test'
import assert from 'node:assert/strict'
import {listingFacts,measurementAssessment,reconcileCatalogMeasures} from '../src/lib/library.js'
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

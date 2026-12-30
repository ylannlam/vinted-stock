import test from 'node:test'
import assert from 'node:assert/strict'
import {copiedPhrase,copiedTitle,inventedMeasure,soldFacts,withFacts} from './soldText.js'

test('titre recopié : pareil, mélangé ou allongé, il est reconnu ; un vrai nouveau titre passe',()=>{
  for(const [mine,sold] of [['Statue Chat Endormi Métal','Statue chat endormi metal'],['Chat endormi, statue en métal','Statue Chat Endormi Métal'],['Lampe champignon tactile chromée','Lampe champignon chromée'],
    ['Tapis de salon soleil et arches 80 × 150 tout doux neuf épais','Tapis de salon soleil et arches 80 × 150']])assert.ok(copiedTitle(mine,sold),mine)
  for(const [mine,sold] of [['Chat endormi en métal, déco de jardin 30 cm','Statue Chat Endormi Métal'],['Tableau cubiste sans cadre 60 x 120 cm','toile cubiste couple'],['','Lampe'],['Lampe','']])assert.ok(!copiedTitle(mine,sold),mine)
})
test('mesures de l’annonce vendue : reprises sans décor, sans promesse d’envoi ni case vide',()=>{
  assert.deepEqual(soldFacts('Envoi soigné sous 24h 📦\n📏 Mesures\n- Hauteur : [29.75] cm\n- Largeur : [15.7] Cm\n- Profondeur : [X] cm\n#deco'),['Hauteur : 29.75 cm','Largeur : 15.7 cm'])
  assert.deepEqual(soldFacts('Jolie déco. Longueur 150 cm · Hauteur 0,8 cm. Très bon état.'),['Longueur 150 cm','Hauteur 0,8 cm'])
  assert.deepEqual(soldFacts('📏 Dimensions : 60 x 120 cm\n📐 Dimensions : 80 x 160 cm'),['Dimensions : 60 x 120 cm'],'la première seulement')
  assert.deepEqual(soldFacts('','M'),['Taille : M']);assert.deepEqual(soldFacts('Colis de 60 cm','Autre'),[])
})
test('notre description : une mesure déjà écrite n’est pas répétée, une mesure oubliée est ajoutée',()=>{
  const facts=['Taille : M','Dimensions : 33 x 22 cm','Anse 30 cm']
  assert.equal(withFacts('Sac souple. Il mesure 33 cm sur 22 cm.',facts),'Sac souple. Il mesure 33 cm sur 22 cm.\n\nTaille : M\nAnse 30 cm')
  assert.equal(withFacts('Sac souple.',[]),'Sac souple.')
  assert.ok(inventedMeasure('Il mesure 40 cm','Longueur 38 cm'));assert.ok(!inventedMeasure('13,5 cm','13.5cm'));assert.ok(!inventedMeasure('Lot de 3','rien'))
  const said='un deux trois quatre cinq six sept huit neuf dix onze douze';assert.ok(copiedPhrase('Bonjour '+said,said));assert.ok(!copiedPhrase('un deux trois',said))
})

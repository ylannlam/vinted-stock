import test from 'node:test'
import assert from 'node:assert/strict'
import {composeVintedSeo,updateSeoDetails} from '../src/lib/vintedSeo.js'
import {garmentCategory,generateListingText} from './listing-studio-core.js'
import {mergeListingCatalogs} from './scalency-catalogs.js'
import {catalogChoices} from '../src/lib/listingStudio.js'
import {quickIssues} from '../src/lib/scalencyQuick.js'
import {listingFacts} from '../src/lib/library.js'

const parts={title:'Robe bordeaux',sentences:['Robe longue bordeaux au bustier drapé.','Sa jupe ample convient pour une cérémonie.'],hashtags:['robelongue','bordeaux','robe','bustier','drapé','soirée','robehabillée','jupeample','tenuedesoiree','invitéemariage','mariage','gala','cérémonie','coupeévasée','décolleté']}
test('la rédaction omet les mesures et la bio locale conserve la taille, les valeurs et les unités',async()=>{
 const product={title:'Robe du catalogue',color:'Bordeaux',sizes:[
   {size:'36 (S)',measures:[{name:'Buste',value:'81 cm'},{name:'Longueur',value:'130 cm'}]},
   {size:'40/42 (L)',measures:[{name:'Buste',value:'94,5–97 cm'},{name:'Longueur',value:'—'}]}],
   details:[{name:'Tour du mannequin',value:'78 cm'}]}
 for(const [size,expected] of [['S',['Buste : 81 cm','Longueur : 130 cm']],['L',['Buste : 94,5–97 cm']],['XL',[]]]){
     const {description}=generateListingText({fields:{size_text:size}},[],[],[],{quick:true,shein:listingFacts(product,size)})
     for(const value of expected)assert.ok(description.includes(value.replace(' : ',' ')))
     assert.doesNotMatch(description,/78 cm|sur demande|—/)
     if(!expected.length)assert.doesNotMatch(description,/Mesures|\d+\s*cm/)
     const edited=updateSeoDetails({description},{size:'XL',measures:[]}).description
     assert.ok(edited.includes('Taille : XL'))
     assert.doesNotMatch(edited,/Mesures|\d+\s*cm/)
 }
})
test('Titre, deux paragraphes, mentions et exactement seize hashtags',()=>{
 const {title,description}=composeVintedSeo(parts)
 assert.equal(title,'Robe bordeaux taille M')
 const lines=description.split('\n\n')
 assert.deepEqual(lines.slice(0,3),[parts.sentences.join(' '),'Achat en lot possible, je fais un prix.','Taille : M | État : Neuf | Mesures : sur demande'])
 assert.equal(new Set(lines[3].split(' ')).size,16)
 assert.ok(lines[3].endsWith('#tailleM'))
})
test('Le titre conserve la taille exacte dans la limite des 100 caractères',()=>{
 const result=composeVintedSeo({...parts,title:'Robe bordeaux '+('avec dentelle '.repeat(10))},{size:'xxl',condition:'Bon état',measures:[{name:'Longueur',value:'90 cm'}]})
 assert.ok(result.title.length<=100)
 assert.ok(result.title.endsWith(' taille XXL'))
 assert.ok(result.description.includes('Taille : XXL | État : Bon état | Mesures : Longueur 90 cm'))
 const edited=updateSeoDetails(result,{size:'s'})
 assert.ok(edited.title.endsWith(' taille S'))
 assert.ok(edited.description.endsWith('#tailleS'))
 assert.ok(edited.description.includes('Mesures : sur demande'))
 assert.ok(updateSeoDetails(edited,{condition:'Satisfaisant'}).description.includes('État : Satisfaisant'))
})
test('Les répétitions et les phrases manquantes ne passent pas la validation',()=>{
 assert.throws(()=>composeVintedSeo({...parts,hashtags:[...parts.hashtags.slice(0,-1),'#ROBE']}))
 assert.throws(()=>composeVintedSeo({...parts,sentences:['Une seule phrase.']}))
 assert.throws(()=>composeVintedSeo({...parts,sentences:['Une phrase. Une autre.','Encore une.']}))
})
test('la rédaction locale récupère la couleur et classe les robes selon la coupe indiquée',()=>{
 for(const [title,expected] of [['Robe de bal',1777],['Robe longue',1778]]){
   const result=generateListingText({fields:{size_text:'XS',seo_condition:'Neuf'}},[],[],[{id:23,title:'Bordeaux'}],
     {quick:true,shein:{title,color:'Bordeaux',size:'XS',measures:[]}})
   assert.equal(result.catalog_id,expected);assert.deepEqual(result.color_ids,[23])
   assert.match(result.title,/taille XS$/);assert.match(result.description,/État : Neuf/)
 }
})
test('le titre précise la pièce et le volume visible prime sur la seule longueur ou la taille',()=>{
 for(const [title,visual,expected] of [
   ['Bodies en dentelle', {isDress:true},1835],['Bodysuit noir',{},1835],
   ['Robe bodycon en dentelle taille XL',{isDress:false,catalogId:1835},1778],
   ['Robe de bal longue noire tulle bustier',{},1777],
   ['Robe longue bleu marine col halter froncée jupe volants fluide soirée',{},1778],
   ['Robe longue de soirée taille XS',{isDress:true,ball:true},1777],
   ['Jupe bouffante style robe de bal',{catalogId:198},198],
   ['Robe longue de soirée élégante pour jeune fille',{isDress:true},1778],
   ['Robe de princesse jeune fille 8 ans',{isDress:true},null],['Robe fille à volants',{isDress:true},null]
 ])assert.equal(garmentCategory(title,visual),expected)
})

test('La bio des articles neufs porte le même état avec ou sans étiquette',()=>{
 for(const condition of [undefined,'Neuf avec étiquette','Neuf sans étiquette']){
   const result=composeVintedSeo(parts,{condition})
   assert.ok(result.description.includes('État : Neuf |'))
   assert.ok(updateSeoDetails(result,{condition:'Neuf avec étiquette'}).description.includes('État : Neuf |'))
 }
})

test('Une robe pour une invitée ne reçoit pas le hashtag robe de mariée',()=>{
 const generation={...parts,sentences:['Robe longue bleu marine.','Idéale pour assister à un mariage.'],hashtags:['robedemariée',...parts.hashtags]}
 const guest=composeVintedSeo(generation)
 assert.doesNotMatch(guest.description,/#robedemariée/i)
 assert.match(guest.description,/#inviteemariage/)
 assert.equal(guest.description.match(/#/g).length,16)
 assert.match(composeVintedSeo({...generation,title:'Robe de mariée en dentelle'}).description,/#robedemariée/)
})

test('un index Scalency incomplet est enrichi pour les bodies et les autres vêtements',async()=>{
 const rows=mergeListingCatalogs([
   {id:1904,title:'Femmes',parent_id:null},{id:4,title:'Vêtements',parent_id:1904},
   {id:12,title:'Hauts et t-shirts',parent_id:4},{id:29,title:'Lingerie et pyjamas',parent_id:4},
   {id:13,title:'Test parent vestes',parent_id:4}
 ],[{id:98765,title:'Test veste courte',parent_id:13}])
 const choices=catalogChoices(rows)
 assert.ok(choices.some(c=>c.id===1835&&c.label==='Femmes › Vêtements › Hauts et t-shirts › Bodies'))
 assert.ok(choices.some(c=>c.id===1079&&c.label.endsWith('Vestes en jean')))
 assert.ok(choices.some(c=>c.id===222&&c.label.endsWith('Chemises')))
 assert.ok(!choices.some(c=>c.id===13))
 for(const [title,proposed,expected] of [
   ['Body lingerie rouge métallisé',29,1835],['Body effet cuir rouge',null,1835],
   ['Veste courte rouge',98765,1874],['Body bébé rouge',null,null]
 ]){
   const result=generateListingText({fields:{title}},[],rows,[],{quick:true})
   assert.equal(result.catalog_id,expected)
 }
 const issues=quickIssues({catalog_id:29},{catalog:{id:29},conditions:[],package_sizes:[]})
 assert.ok(issues.includes('Choisis une catégorie Vinted plus précise'))
 assert.ok(!issues.includes('État'))
})

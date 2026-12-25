import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {photoLoaded,photoPlaced} from './smallPhoto.js'

const css=readFileSync(new URL('../motion.css',import.meta.url),'utf8').replace(/\/\*[\s\S]*?\*\//g,'')
// Le bloc « no-preference », retrouvé en comptant les accolades.
function calmBlock(){
  const open=css.indexOf('{',css.indexOf('@media (prefers-reduced-motion: no-preference)'));let depth=1,at=open+1
  for(;depth&&at<css.length;at++)depth+=css[at]==='{'?1:css[at]==='}'?-1:0
  return {inside:css.slice(open+1,at-1),outside:css.slice(0,css.indexOf('@media'))+css.slice(at)}
}
test('25/12/2026 : hors du bloc « mouvement accepté », rien ne bouge',()=>{
  const {inside,outside}=calmBlock()
  assert.ok(inside.includes('@keyframes sv-rise'))
  assert.doesNotMatch(outside,/animation|transition|translate|scale|@keyframes/,'une personne qui demande moins de mouvement n’en voit aucun')
})
test('les animations s’ajoutent à la position d’un élément et ne laissent rien derrière elles',()=>{
  const frames=[...css.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map(m=>m[1]).join(' ')
  assert.ok(frames.length>50)
  assert.doesNotMatch(frames,/transform\s*:/,'transform remplacerait le placement d’une fenêtre ou d’une barre')
  assert.doesNotMatch(css,/\b(forwards|both)\b/,'un écran qui garde un déplacement devient le repère de ses éléments fixes')
})
test('les durées restent dans le barème : rien au-dessus d’une demi-seconde, sauf l’attente qui respire',()=>{
  const tokens=Object.fromEntries([...css.matchAll(/(--t-[a-z]+):\s*(\d+)ms/g)].map(m=>[m[1],Number(m[2])]))
  assert.deepEqual(Object.values(tokens).filter(v=>v>300),[])
  const lines=css.split('\n').filter(line=>/animation\s*:/.test(line)&&!line.includes('sv-breathe'))
  for(const line of lines)for(const [,n,unit] of line.matchAll(/(?<![\w-])(\d*\.?\d+)(ms|s)\b/g))assert.ok(Number(n)*(unit==='s'?1000:1)<=500,line.trim())
})
test('le fichier est bien chargé avec le site, après les autres styles',()=>{
  const entry=readFileSync(new URL('../main.jsx',import.meta.url),'utf8')
  assert.ok(entry.indexOf("import './motion.css'")>entry.indexOf("import './menu.css'"))
})
test('fondu des photos : seule une photo qui finit de charger est marquée, jamais deux fois',()=>{
  const here={complete:true,naturalWidth:300,dataset:{}};photoPlaced(here);photoLoaded(here)
  assert.equal(here.dataset.ok,'deja','déjà là à l’affichage : pas de fondu')
  const late={complete:false,naturalWidth:0,dataset:{}};photoPlaced(late);assert.equal(late.dataset.ok,undefined)
  photoLoaded(late);assert.equal(late.dataset.ok,'')
  photoPlaced(null);photoLoaded(null)
})

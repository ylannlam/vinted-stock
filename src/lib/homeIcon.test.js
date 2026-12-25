import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseHTML} from 'linkedom'
import {ownHomeIcon} from './homeIcon.js'

const file=name=>readFileSync(new URL('../../'+name,import.meta.url))
const links=(doc,rel)=>[...doc.querySelectorAll('link[rel="'+rel+'"]')].map(l=>l.getAttribute('href'))
// Largeur et hauteur lues dans l'en-tête du PNG.
const size=name=>{const png=file('public'+name);assert.equal(png.toString('latin1',1,4),'PNG');return [png.readUInt32BE(16),png.readUInt32BE(20)]}

test('le site s’installe sur l’écran d’accueil du téléphone sous son nom, avec son icône',()=>{
  const {document}=parseHTML(file('index.html').toString())
  assert.deepEqual(links(document,'manifest'),['/app.webmanifest'])
  assert.deepEqual(links(document,'apple-touch-icon'),['/app-192.png'],'l’iPhone ne sait pas lire une icône SVG')
  const app=JSON.parse(file('public/app.webmanifest')),quick=JSON.parse(file('public/ajout.webmanifest'))
  assert.equal(app.name,'Stock Vinted');assert.equal(app.display,'standalone');assert.equal(app.start_url,'/');assert.equal(app.scope,'/')
  assert.notEqual(app.id,quick.id,'deux applis distinctes : le site et l’ajout rapide')
  for(const icon of app.icons){
    const [w,h]=size(icon.src)
    assert.equal(w+'x'+h,icon.sizes)
  }
  assert.deepEqual(size('/app-badge.png'),[96,96])
})

test('la page d’ajout rapide garde sa propre installation, puis rend celle du site',()=>{
  const {document}=parseHTML(file('index.html').toString())
  const before=document.head.innerHTML.replace(/\s+/g,'')
  const restore=ownHomeIcon(document,[['link',{rel:'manifest',href:'/ajout.webmanifest'}],['link',{rel:'apple-touch-icon',href:'/ajout-192.png'}],['meta',{name:'apple-mobile-web-app-title',content:'Ajout article'}]])
  assert.deepEqual(links(document,'manifest'),['/ajout.webmanifest'],'une seule fiche à la fois, sinon le téléphone prend la première')
  assert.deepEqual(links(document,'apple-touch-icon'),['/ajout-192.png'])
  assert.equal(document.querySelector('meta[name="apple-mobile-web-app-title"]').getAttribute('content'),'Ajout article')
  restore()
  assert.deepEqual(links(document,'manifest'),['/app.webmanifest'])
  assert.deepEqual(links(document,'apple-touch-icon'),['/app-192.png'])
  assert.equal(document.querySelector('meta[name="apple-mobile-web-app-title"]'),null)
  assert.equal([...document.head.querySelectorAll('link,meta,title')].length,[...parseHTML(file('index.html').toString()).document.head.querySelectorAll('link,meta,title')].length)
  assert.ok(before.includes('app.webmanifest'))
  // Ouverte deux fois de suite, rien ne se perd ni ne se double.
  ownHomeIcon(document,[['link',{rel:'manifest',href:'/ajout.webmanifest'}]])()
  assert.deepEqual(links(document,'manifest'),['/app.webmanifest'])
})

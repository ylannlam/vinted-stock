import test from 'node:test'
import assert from 'node:assert/strict'
import {requestedPhotoCount} from '../src/lib/photoRobot.js'

test('le nombre de photos attendu additionne face et dos et refuse un prompt ambigu',()=>{
  assert.equal(requestedPhotoCount({front:'Génère 3 photos de la robe.'}),3)
  assert.equal(requestedPhotoCount({front:'Génère une photo de face.',back:'Génère une photo de dos.'}),2)
  assert.equal(requestedPhotoCount({front:'Génère trois photos',back:'Vue de dos'}),3)
  assert.equal(requestedPhotoCount({front:'Génère 3 photos. Génère 2 photos.'}),0)
  assert.equal(requestedPhotoCount({front:'Vue de face'}),0)
})

test('13/12/2026 : ChatGPT reçoit la photo SHEIN originale, pas la miniature 220×293', async () => {
  const {originalPhoto}=await import('../src/lib/photoRobot.js')
  const base='https://img.ltwebstatic.com/v4/j/spmp/2026/05/27/17823852561ea264cbe1d1fd4b79dafdd4fdf05768'
  assert.equal(originalPhoto(base+'_thumbnail_220x293.webp'),base+'.webp')
  assert.equal(originalPhoto(base+'_thumbnail_900x.webp'),base+'.webp')
  assert.equal(originalPhoto(base+'.webp'),base+'.webp')
  assert.equal(originalPhoto('https://exemple.com/a_thumbnail_220x293.webp'),'https://exemple.com/a_thumbnail_220x293.webp')
  assert.equal(originalPhoto('pas une adresse'),'pas une adresse')
})

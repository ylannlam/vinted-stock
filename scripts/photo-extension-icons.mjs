import {createCanvas} from '@napi-rs/canvas'
import {writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
// Draws the Chrome Web Store and toolbar icons of the photo extension.
const out=fileURLToPath(new URL('../extensions/chat-photo/icons',import.meta.url))
for(const size of [16,32,48,128]){
  const c=createCanvas(size,size),g=c.getContext('2d'),r=size*0.22
  g.fillStyle='#0f766e';g.beginPath();g.roundRect(0,0,size,size,r);g.fill()
  // Camera body and lens
  const w=size*0.64,h=size*0.44,x=(size-w)/2,y=size*0.34
  g.fillStyle='#ffffff';g.beginPath();g.roundRect(x,y,w,h,size*0.08);g.fill()
  g.beginPath();g.roundRect(size*0.36,size*0.24,size*0.28,size*0.14,size*0.04);g.fill()
  g.fillStyle='#0f766e';g.beginPath();g.arc(size/2,y+h/2,size*0.14,0,Math.PI*2);g.fill()
  g.fillStyle='#ffffff';g.beginPath();g.arc(size/2,y+h/2,size*0.07,0,Math.PI*2);g.fill()
  writeFileSync(out+'/icon-'+size+'.png',c.toBuffer('image/png'))
}

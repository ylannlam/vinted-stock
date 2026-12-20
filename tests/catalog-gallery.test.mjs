import test from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'

test('catalogue cards show the first two photos and product details render the full gallery',async()=>{
  const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'})
  try{
    const {LibraryCard}=await server.ssrLoadModule('/src/components/LibraryParts.jsx')
    const {ProductDetails}=await server.ssrLoadModule('/src/components/CatalogueLibrary.jsx')
    const urls=Array.from({length:24},(_,i)=>'https://img.ltwebstatic.com/dress-'+(i+1)+'.webp')
    const images=(component,product)=>[...renderToStaticMarkup(createElement(component,{product,items:[]})).matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map(m=>m[1])
    const product={title:'Robe',photo_url:urls[0],photos:['javascript:invalid',...urls,urls[1]]}
    // Small cards ask SHEIN for its medium size, never the full file.
    const medium=urls.map(url=>url.replace('.webp','_thumbnail_405x552.webp'))
    assert.deepEqual(images(LibraryCard,product),medium.slice(0,2))
    assert.deepEqual(images(ProductDetails,product),medium)
    for(const component of [LibraryCard,ProductDetails]){
      assert.deepEqual(images(component,{photo_url:urls[0]}),medium.slice(0,1))
      assert.deepEqual(images(component,{}),[])
    }
  }finally{await server.close()}
})

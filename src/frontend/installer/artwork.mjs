// Run from the frontend directory. Render the actual app fonts and mark on every host.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
import woff from 'wawoff2'

import { edition } from '../desktop-variant.mjs'
const info = edition(process.env.LUMEN_EDITION)
const out = 'src-tauri/' + info.artwork
mkdirSync(out, {recursive:true})
const fontFiles = []
for (const name of ['news','inter']) {
  const file = out + '/' + name + '.ttf'
  writeFileSync(file, await woff.decompress(readFileSync('public/lumen/' + name + '.woff2')))
  fontFiles.push(file)
}
const mark = info.icon(readFileSync('src-tauri/lumen.svg','utf8'))
  .replace(/<svg [^>]*>/, '<g fill="none">').replace('</svg>', '</g>')
const logo = (x,y,s) => `<g transform="translate(${x} ${y}) scale(${s/56}) translate(-16 -24)">${mark}</g>`
const title = (x,y,size,fill='#faf9ff') =>
  `<text x="${x}" y="${y}" text-anchor="middle" font-family="Newsreader 16pt" font-size="${info.lab ? size*.72 : size}" letter-spacing="-1.2" fill="${fill}">${info.productName}</text>`
function backdrop(w,h) {
  const lines = Array.from({length:30},(_,i) => {
    const t=i/29
    return `<path d="M-10 ${h*(.78+t*.25)} C${w*.31} ${h*(.73+t*.53)} ${w*.53} ${h*(1.33-t*.64)} ${w+12} ${h*(.68+t*.39)}" stroke="url(#spectrum)" stroke-opacity="${.22+t*.44}" stroke-width=".8" fill="none"/>`
  }).join('')
  return `<defs>
    <radialGradient id="glow" cx="50%" cy="80%" r="79%">
      <stop stop-color="#372861"/><stop offset=".62" stop-color="#1d1932"/><stop offset="1" stop-color="#111119"/>
    </radialGradient>
    <linearGradient id="spectrum"><stop stop-color="#32d8ca"/><stop offset=".36" stop-color="#538bfc"/><stop offset=".73" stop-color="#c3a1ff"/><stop offset="1" stop-color="#975bff"/></linearGradient>
  </defs><rect width="100%" height="100%" fill="url(#glow)"/>${lines}`
}
function render(w,h,body,zoom=1) {
  if (info.lab) body = body.replace('#372861','#10464c').replace('#1d1932','#112b34')
    .replace('#538bfc','#0fc2d3').replace('#c3a1ff','#83ffe1').replace('#975bff','#00a5c8').replace('#c3b4ff','#65e4db')
  return new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`,
    {font:{fontFiles,loadSystemFonts:false},fitTo:{mode:'zoom',value:zoom}}).render()
}
// NSIS requires uncompressed bottom-up BGR bitmaps with four-byte row alignment.
function bitmap(name,image) {
  const {width:w,height:h,pixels} = image
  const stride = (3*w+3)&~3
  const bmp = Buffer.alloc(54+stride*h)
  bmp.write('BM')
  for (const [offset,value] of [[2,bmp.length],[10,54],[14,40],[18,w],[22,h],[34,stride*h]])
    bmp.writeUInt32LE(value,offset)
  bmp.writeUInt16LE(1,26)
  bmp.writeUInt16LE(24,28)
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const src=4*(y*w+x), dst=54+(h-1-y)*stride+3*x
    bmp[dst]=pixels[src+2]
    bmp[dst+1]=pixels[src+1]
    bmp[dst+2]=pixels[src]
  }
  writeFileSync(out+'/'+name+'.bmp',bmp)
}

const dmg = backdrop(660,420) + title(330,83,48) + `
  <text x="330" y="119" text-anchor="middle" font-family="Inter" font-size="16" fill="#d6d3e8">Drag ${info.productName} to Applications to install.</text>
  <path d="M290 215h80m-14 -14 14 14-14 14" stroke="#c3b4ff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
for(const zoom of [1,2])
  writeFileSync(out+'/install'+(zoom===2?'@2x':'')+'.png',render(660,420,dmg,zoom).asPng())
bitmap('welcome',render(164,314,backdrop(164,314)+logo(82,93,64)+title(82,166,36)))
bitmap('header',render(150,57,'<rect width="150" height="57" fill="white"/>'+logo(30,28,36)+title(96,39,30,'#191625')))

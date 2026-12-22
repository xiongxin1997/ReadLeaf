// Run with Node and sharp to regenerate all four raster sizes.
const sharp = require('sharp');
const fs = require('node:fs');
const dir = __dirname + '/../extension/icons';
fs.mkdirSync(dir, {recursive: true});
const mark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="512" height="512">
  <defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#198368"/><stop offset="1" stop-color="#074b40"/></linearGradient></defs>
  <rect x="2" y="2" width="124" height="124" rx="31" fill="url(#bg)"/>
  <path fill="#fcfff8" d="M21 36C40 36 53 44 59 53V101C49 93 36 88 21 88Z"/>
  <path fill="#ceeb9d" d="M68 61C68 40 84 25 108 23C108 51 93 65 68 69Z"/>
  <path fill="#fcfff8" d="M68 79C85 76 98 70 107 62V88Q86 89 68 101Z"/>
</svg>`;
Promise.all([16,32,48,128].map(size => sharp(Buffer.from(mark)).resize(size).png().toFile(dir+'/'+size+'.png'))).catch(e=>{console.error(e);process.exitCode=1});

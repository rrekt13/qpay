import {createHash} from 'node:crypto';
import {readFile,writeFile,rename} from 'node:fs/promises';
import sharp from 'sharp';

const services = JSON.parse(await readFile('assets/source/services.json','utf8'));
const licenses = JSON.parse(await readFile('assets/LICENSES.json','utf8'));
const xml = value => value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));

function artwork(name) {
  return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">' +
    '<rect width="800" height="500" fill="#f2f3f5"/><path d="M26 29h684l64 64v377H26z" fill="#fff" stroke="#d9dce1" stroke-width="2"/>' +
    '<path d="M26 29h96v441H26z" fill="#ff5a1f"/><path d="M710 29v64h64" fill="#f2f3f5" stroke="#d9dce1" stroke-width="2"/>' +
    '<path d="M170 358h548" stroke="#d9dce1" stroke-width="2"/><path d="M170 358h80" stroke="#ff5a1f" stroke-width="5"/>' +
    '<rect x="170" y="125" width="58" height="39" rx="6" fill="none" stroke="#23262d" stroke-width="3"/>' +
    '<path d="M171 137h56m-47 15h14" stroke="#23262d" stroke-width="3"/>' +
    '<text x="170" y="287" fill="#23262d" font-family="DejaVu Sans, Arial, sans-serif" font-size="' + (name.length > 13 ? '47' : '58') +
    '" font-weight="700">' + xml(name) + '</text></svg>');
}
const manifest = {};
for (const [id,name] of Object.entries(services)) {
  const license = licenses[id];
  if (!license?.author || !license?.source || !license?.checked || license.canModify !== true) throw new Error('Missing license for ' + id);
  const original = artwork(name);
  const files = {};
  for (const width of [400,800]) {
    for (const format of ['webp','avif']) {
      const output = await sharp(original).resize(width).toFormat(format,{quality:format === 'webp' ? 84 : 70}).toBuffer();
      if (output.length > 60000) throw new Error('Image exceeds 60 KB: ' + id);
      const hash = createHash('sha256').update(output).digest('hex').slice(0,12);
      const filename = 'digital-' + id + '-' + width + '-' + hash + '.' + format;
      await writeFile('public/assets/' + filename,output);
      files[format+width] = '/assets/' + filename;
    }
  }
  const preview = await sharp(original).resize(24).webp({quality:50}).toBuffer();
  manifest[id] = {name,...files,placeholder:'data:image/webp;base64,' + preview.toString('base64')};
}
await writeFile('src/digital-assets.tmp',JSON.stringify(manifest,null,2) + '\n');
await rename('src/digital-assets.tmp','src/digital-assets.json');

const heroLicense = licenses['hero-cards'];
if (!heroLicense?.author || heroLicense.canModify !== true) throw new Error('Missing license for hero poster');
const cards = [];
for (const [index,id] of ['xbox','playstation','steam'].entries()) {
  const image = await sharp(artwork(services[id])).resize(266).rotate((index-1)*6,{background:'#00000000'}).png().toBuffer();
  cards.push({input:image,left:135+index*134,top:index===1 ? 205 : 235});
}
for (const format of ['webp','avif']) {
  const poster = await sharp({create:{width:800,height:620,channels:4,background:'#00000000'}}).composite(cards).toFormat(format,{quality:78}).toBuffer();
  if (poster.length > 60000) throw new Error('Hero poster exceeds 60 KB');
  await writeFile('public/assets/hero-cards.'+format,poster);
}

import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { donutPrices } from './public/catalog.mjs';

const publicFile = name => new URL('./public/' + name, import.meta.url);
const xml = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);
const money = cents => 'R$ ' + (cents / 100).toFixed(2).replace('.', ',');
const donutImages = ['chocolate', 'rosa', 'ouro-branco', 'oreo', 'charge', 'fini', 'pacoca', 'mms',
  'ovomaltine', 'kiwi', 'morango-moreno', 'blend', 'donut-do-amor', 'banoffe', 'maracuja'];
const xisImages = ['x-salada', 'x-da-casa', 'x-frango', 'x-bacon'];

function wrap(value, max) {
  const lines = [];
  for (const word of value.split(/\s+/)) {
    const last = lines.at(-1);
    if (last && last.length + word.length < max) lines[lines.length - 1] += ' ' + word;
    else lines.push(word);
  }
  return lines;
}

async function photo(product, sheet, size, getPhoto) {
  if (product.image?.startsWith('upload-')) {
    const bytes = getPhoto?.(product.image);
    return bytes ? sharp(bytes).resize(size, size).jpeg().toBuffer() : null;
  }
  if (product.image === 'xis-tudo') {
    return sharp(await readFile(publicFile('xis-tudo.png'))).resize(size, size).jpeg().toBuffer();
  }
  const donut = donutImages.indexOf(product.image);
  const xis = xisImages.indexOf(product.image);
  if (donut < 0 && xis < 0) return null;
  const { width, height } = await sharp(sheet).metadata();
  const rect = donut >= 0
    ? { left: [.083, .38, .69][donut % 3], top: [.078, .237, .401, .557, .707][Math.floor(donut / 3)], width: .21, height: .083 }
    : { left: xis / 4, top: .13, width: .25, height: .29 };
  return sharp(sheet).extract({
    left: Math.floor(width * rect.left), top: Math.floor(height * rect.top),
    width: Math.floor(width * rect.width), height: Math.floor(height * rect.height)
  }).resize(size, size).jpeg().toBuffer();
}

export async function renderWhatsAppMenu(category, products, getPhoto) {
  const donuts = category === 'donuts';
  const title = donuts ? 'Donuts' : 'Xis';
  const items = products.filter(product => product.category === category && product.id !== 'nutella');
  const footer = donuts
    ? [
        items.some(product => product.cents === donutPrices[1]) &&
          'Combos de sabores de R$ 16,99  ·  2 por R$ 29,99  ·  3 por R$ 44,99  ·  4 por R$ 59,99',
        products.some(product => product.id === 'nutella') && 'Troque o recheio por Nutella  + R$ 4,00'
      ].filter(Boolean)
    : [];
  const sheet = await readFile(publicFile(donuts ? 'donut-menu.jpg' : 'sandwiches.jpg'));
  const width = 1080;
  const columns = donuts ? 2 : 1;
  const cardWidth = donuts ? 482 : 976;
  const row = 181;
  const size = 124;
  const height = 250 + Math.max(1, Math.ceil(items.length / columns)) * row + 72 + footer.length * 40;
  const svgText = (x, y, value, fontSize, fill = '#411a28', weight = 400) =>
    `<text x="${x}" y="${y}" font-family="Arial, sans-serif" font-size="${fontSize}" font-weight="${weight}" fill="${fill}">${xml(value)}</text>`;
  const overlays = [];
  const logo = await sharp(await readFile(publicFile('fof-logo.png'))).trim().resize({ width: 150 }).png().toBuffer();
  overlays.push({ input: logo, left: 52, top: 30 });
  const cards = await Promise.all(items.map(async (product, i) => {
    const x = 52 + i % columns * (cardWidth + 12);
    const y = 240 + Math.floor(i / columns) * row;
    const image = await photo(product, sheet, size, getPhoto);
    const start = x + (image ? 158 : 22);
    if (image) overlays.push({ input: image, left: x + 18, top: y + 20 });
    const description = wrap(product.description, donuts ? 34 : 94);
    const preview = description.slice(0, 3);
    if (description.length > preview.length) preview[2] += '…';
    return `<rect x="${x}" y="${y}" width="${cardWidth}" height="164" rx="20" fill="#fffdf9" stroke="#edc9ca"/>
      ${wrap(product.name, donuts ? 22 : 55).slice(0, 2).map((line, index) => svgText(start, y + 42 + index * 25, line, 25, '#411a28', 700)).join('')}
      ${preview.map((line, index) => svgText(start, y + 84 + index * 18, line, 16, '#63505a')).join('')}
      ${svgText(start, y + 144, money(product.cents), 24, '#a60057', 700)}`;
  }));
  const background = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#fff5e9"/>
    <rect width="100%" height="10" fill="#00b3dd"/>
    <rect x="52" y="211" width="976" height="4" rx="2" fill="#f3a8ca"/>
    ${svgText(52, 186, title, 68, '#411a28', 700)}
    ${svgText(770, 175, 'CARDÁPIO', 25, '#a60057', 700)}
    ${cards.join('')}
    ${items.length ? '' : svgText(52, 310, 'Sem itens disponíveis no momento.', 30)}
    ${footer.map((line, i) => svgText(52, height - 42 - (footer.length - 1 - i) * 40, line, 23, '#411a28', 700)).join('')}
  </svg>`);
  return sharp(background).composite(overlays).png().toBuffer();
}

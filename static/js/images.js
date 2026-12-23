// Image helpers: reading, scaling and showing pictures attached to notes.

import { h } from './dom.js';

export const IMAGE_MAX_DIM = 2560; // larger pictures are scaled down before upload
const JPEG_QUALITY = 0.85;

// File signatures of the types the server accepts.
const SIGNATURES = [
  ['image/png', [0x89, 0x50, 0x4e, 0x47]],
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/gif', [0x47, 0x49, 0x46, 0x38]],
];

// sniffType reads the type from the first bytes. The type a browser reports
// can be empty or wrong, for example for files from some Android pickers.
export async function sniffType(blob) {
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  for (const [type, sig] of SIGNATURES) {
    if (sig.every((v, i) => b[i] === v)) return type;
  }
  const ascii = String.fromCharCode(...b);
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return 'image/webp';
  return '';
}

// isAnimatedWebP reads the animation flag in the header of an extended
// ("VP8X") WebP file. The simple WebP formats cannot hold an animation.
async function isAnimatedWebP(blob) {
  const b = new Uint8Array(await blob.slice(12, 21).arrayBuffer());
  return String.fromCharCode(...b.slice(0, 4)) === 'VP8X' && (b[8] & 0x02) !== 0;
}

export const imageURL = (img) => `/api/images/${img.id}`;

export function imgEl(img) {
  // Width and height let the browser reserve the space before the file
  // loads, so the masonry columns stay balanced.
  return h('img', {
    src: imageURL(img), alt: '', loading: 'lazy', decoding: 'async', draggable: 'false',
    width: img.width || null, height: img.height || null,
  });
}

// imageGrid shows one picture at its own shape, and several as square tiles.
// Past limit, the last tile shows how many more there are.
export function imageGrid(images, limit, extra = []) {
  const shown = images.slice(0, limit);
  const tiles = shown.map((img, i) => {
    const tile = h('div', { class: 'img' }, imgEl(img));
    if (i === shown.length - 1 && images.length > limit) tile.append(h('span', { class: 'img-more' }, `+${images.length - limit}`));
    return tile;
  });
  tiles.push(...extra);
  return h('div', { class: 'imgs', 'data-n': Math.min(tiles.length, 3) }, tiles);
}

// prepareImage makes a file ready for upload. Phone photos are often 4000 px
// or more and several MB, so they are scaled down. A canvas keeps only one frame,
// so GIFs and animated WebP files go as they are.
export async function prepareImage(file) {
  const type = await sniffType(file);
  const keep = type === 'image/gif' || (type === 'image/webp' && await isAnimatedWebP(file));
  let bmp;
  try {
    // Phone cameras store the rotation separately; apply it to the pixels.
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`this browser cannot read ${file.name || 'the image'}`);
  }
  try {
    let w = bmp.width;
    let ht = bmp.height;
    const big = Math.max(w, ht) > IMAGE_MAX_DIM;
    if (type && (!big || keep)) return { blob: file, type, width: w, height: ht };
    const scale = Math.min(1, IMAGE_MAX_DIM / Math.max(w, ht));
    w = Math.round(w * scale);
    ht = Math.round(ht * scale);
    const canvas = h('canvas', { width: w, height: ht });
    canvas.getContext('2d').drawImage(bmp, 0, 0, w, ht);
    // Keep PNG and WebP for screenshots and transparency; the rest becomes JPEG.
    const out = type === 'image/png' || type === 'image/webp' ? type : 'image/jpeg';
    const blob = await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not resize the image'))), out, JPEG_QUALITY));
    return { blob, type: out, width: w, height: ht };
  } finally {
    bmp.close();
  }
}

// imageFiles keeps the files that may be images. Files with no type are kept
// too; prepareImage finds out what they are.
export const imageFiles = (files) => [...(files ?? [])].filter((f) => f.type.startsWith('image/') || f.type === '');

// pastedImages returns the images to add for a paste, or none when the paste
// is text. Spreadsheets and word processors put a picture of the copied
// cells next to the text and HTML; then the text is what the user wants.
// Screenshots, "Copy image" in a browser and files copied in a file manager
// have no such pair.
export function pastedImages(clipboardData) {
  if (!clipboardData) return [];
  const text = clipboardData.getData('text/plain').trim();
  const html = clipboardData.getData('text/html').trim();
  if (text && html) return [];
  return imageFiles(clipboardData.files);
}

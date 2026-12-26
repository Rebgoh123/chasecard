const MAX_SIDE = 1400;
/** Width / height of a trading card. */
export const CARD_RATIO = 63 / 88;

const toBlob = (canvas, type) => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('This photo could not be prepared. Try another one.')), type, 0.86));
function draw(source, x, y, width, height, side = MAX_SIDE) {
  const scale = Math.min(1, side / Math.max(width, height)), canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, x, y, width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}
/** Redrawing shrinks the picture and leaves out hidden details such as where it was taken. */
export async function resizePhoto(file, type = 'image/jpeg', side = MAX_SIDE) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('This file could not be opened as a photo. Choose a JPG or PNG.'); }
  try { return await toBlob(draw(bitmap, 0, 0, bitmap.width, bitmap.height, side), type); } finally { bitmap.close(); }
}
/** Take the card-shaped middle of the camera picture, matching what the preview shows. */
export function capturePhoto(video) {
  const { videoWidth, videoHeight } = video;
  const width = Math.min(videoWidth, videoHeight * CARD_RATIO), height = width / CARD_RATIO;
  return toBlob(draw(video, (videoWidth - width) / 2, (videoHeight - height) / 2, width, height), 'image/jpeg');
}

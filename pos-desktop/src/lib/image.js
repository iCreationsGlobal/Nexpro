/** Shrinks a picture to at most 600px and turns it into a JPEG for saving with the product. */
export async function pictureForSaving(file, maxSize = 600) {
  if (!/^image\//.test(file?.type || '')) throw new Error('That file is not a picture.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  return { mime: 'image/jpeg', base64: dataUrl.split(',')[1], dataUrl };
}

/** A logo for receipts: PNG kept for transparency, at most 300px wide. */
export async function logoForSaving(file) {
  if (!/^image\//.test(file?.type || '')) throw new Error('That file is not a picture.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 300 / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL('image/png');
}

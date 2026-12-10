async function loadCorsImage(url) {
  if (!url) return null;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

export async function buildStrip({
  layout = 'solo',
  rows = [],
  prompt = '',
  poses = [],
  fallbackLeft = null,
  fallbackRight = null,
}) {
  const isPair = layout === 'pair';
  const pad = 12;
  const gap = 12;
  const footerH = 112;
  const rowW = isPair ? 720 : 360;
  const rowH = 480;
  const count = Math.max(4, rows.length);

  const W = rowW + pad * 2;
  const H = pad + count * rowH + (count - 1) * gap + footerH;

  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');

  ctx.fillStyle = '#17181C';
  ctx.fillRect(0, 0, W, H);

  for (let n = 0; n < count; n++) {
    const y = pad + n * (rowH + gap);
    const entry = rows[n] || {};

    if (isPair) {
      const leftImg = await loadCorsImage(entry.left);
      const rightImg = await loadCorsImage(entry.right);

      if (leftImg) {
        ctx.drawImage(leftImg, pad, y, rowW / 2, rowH);
      } else if (fallbackLeft) {
        ctx.drawImage(fallbackLeft, pad, y, rowW / 2, rowH);
      } else {
        ctx.fillStyle = '#27292D';
        ctx.fillRect(pad, y, rowW / 2, rowH);
      }

      if (rightImg) {
        ctx.drawImage(rightImg, pad + rowW / 2, y, rowW / 2, rowH);
      } else if (fallbackRight) {
        ctx.drawImage(fallbackRight, pad + rowW / 2, y, rowW / 2, rowH);
      } else {
        ctx.fillStyle = '#27292D';
        ctx.fillRect(pad + rowW / 2, y, rowW / 2, rowH);
      }
    } else {
      const img = await loadCorsImage(entry.url || entry.left || entry.right);
      if (img) {
        ctx.drawImage(img, pad, y, rowW, rowH);
      } else {
        ctx.fillStyle = '#27292D';
        ctx.fillRect(pad, y, rowW, rowH);
      }
    }

    if (poses[n]) {
      ctx.fillStyle = 'rgba(23, 24, 28, 0.65)';
      ctx.fillRect(pad, y + rowH - 30, rowW, 30);
      ctx.fillStyle = '#F4F5F7';
      ctx.font = '500 13px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(poses[n], pad + rowW / 2, y + rowH - 10, rowW - 16);
    }
  }

  // Footer
  const fy = H - footerH;
  ctx.fillStyle = '#F4F5F7';
  ctx.font = '600 20px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
  ctx.textAlign = 'left';
  const title = prompt ? prompt.slice(0, 48) : 'PoBoo Studio';
  ctx.fillText(title, pad + 4, fy + 44, W - pad * 2 - 8);

  ctx.fillStyle = '#A2A6AE';
  ctx.font = '13px ui-monospace, SFMono-Regular, Menlo, monospace';
  const dateStr = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  ctx.fillText(`${dateStr}  ·  POBOO · SAME SECOND`, pad + 4, fy + 76, W - pad * 2 - 8);

  return new Promise((resolve) => cv.toBlob(resolve, 'image/jpeg', 0.9));
}

export async function shareOrDownloadStrip(blob, filename = 'poboo-strip.jpg') {
  if (!blob) return;
  const file = new File([blob], filename, { type: 'image/jpeg' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'PoBoo Photo Strip' });
      return;
    } catch (e) {
      if (e?.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

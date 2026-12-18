// Utilidades para enlaces de Google Drive (las usan el blog y su panel).

export function driveId(url) {
  return url?.match(/\/d\/([a-zA-Z0-9_-]+)/)?.[1] || url?.match(/[?&]id=([a-zA-Z0-9_-]+)/)?.[1];
}

export function toEmbedUrl(url) {
  const id = driveId(url);
  return id ? `https://drive.google.com/file/d/${id}/preview` : url || '';
}

export function toDownloadUrl(url) {
  const id = driveId(url);
  return id ? `https://drive.google.com/uc?export=download&id=${id}` : url || '';
}

// Miniatura que genera Drive: sirve para imágenes y también para la primera página de un PDF.
export function toThumbnailUrl(url, width = 1000) {
  const id = url?.includes('drive.google.com') ? driveId(url) : null;
  return id ? `https://drive.google.com/thumbnail?id=${id}&sz=w${width}` : '';
}

// Imagen de portada: miniatura si es de Drive; cualquier otra URL se usa tal cual.
export function toImageUrl(url) {
  if (!url) return '';
  return toThumbnailUrl(url) || url;
}

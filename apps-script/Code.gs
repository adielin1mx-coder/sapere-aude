/**
 * Backend del blog de Sapere Aude (Google Apps Script, implementado como app web).
 *
 * Recibe los artículos del panel (#/admin), guarda los archivos en Drive, los
 * comparte como "Cualquier persona con el enlace puede ver" y agrega la fila a la hoja.
 *
 * Cuerpo del POST (JSON enviado como text/plain):
 *   { id, title, category, excerpt, createdAt,
 *     pdfFile?:   { name, mimeType, data },   // data en base64, sin el prefijo "data:"
 *     coverFile?: { name, mimeType, data },
 *     pdfUrl?, coverUrl? }                     // alternativa: enlaces de Drive ya existentes
 *
 * Respuesta: { success: true, pdfUrl, coverUrl } o { success: false, error }.
 */

const SHEET_ID = '1OfKeab2MG0vx0uLYpGYwPNMn1eQj-H3tU6LWnu1jaXU';
const SHEET_NAME = ''; // vacío = la primera pestaña
const FOLDER_NAME = 'Blog Sapere Aude';
const HEADERS = ['id', 'title', 'category', 'excerpt', 'pdfUrl', 'coverUrl', 'createdAt'];

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    if (!body.title) throw new Error('Falta el título.');

    const folder = getFolder_();
    const pdfUrl = body.pdfFile ? saveFile_(folder, body.pdfFile, body.title) : makePublic_(body.pdfUrl);
    if (!pdfUrl) throw new Error('Falta el PDF.');
    const coverUrl = body.coverFile ? saveFile_(folder, body.coverFile, body.title + ' (portada)') : makePublic_(body.coverUrl);

    appendRow_({
      id: body.id || String(Date.now()),
      title: body.title,
      category: body.category || '',
      excerpt: body.excerpt || '',
      pdfUrl: pdfUrl,
      coverUrl: coverUrl || '',
      createdAt: body.createdAt || new Date().toISOString(),
    });

    return json_({ success: true, pdfUrl: pdfUrl, coverUrl: coverUrl || '' });
  } catch (err) {
    return json_({ success: false, error: String(err && err.message ? err.message : err) });
  }
}

function doGet() {
  return json_({ ok: true });
}

// Guarda el archivo en la carpeta del blog y lo deja público (solo lectura).
function saveFile_(folder, file, baseName) {
  const bytes = Utilities.base64Decode(file.data);
  const ext = (file.name && file.name.indexOf('.') > -1) ? file.name.slice(file.name.lastIndexOf('.')) : '';
  const blob = Utilities.newBlob(bytes, file.mimeType || 'application/octet-stream', baseName + ext);
  const created = folder.createFile(blob);
  created.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return 'https://drive.google.com/file/d/' + created.getId() + '/view';
}

// Si el enlace es de un archivo de Drive al que esta cuenta tiene acceso, lo hace público.
// Cualquier otra URL se devuelve sin cambios.
function makePublic_(url) {
  if (!url) return '';
  const m = url.match(/\/d\/([a-zA-Z0-9_-]+)/) || url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (m && url.indexOf('drive.google.com') > -1) {
    try {
      DriveApp.getFileById(m[1]).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (err) {
      // Sin permiso para cambiarlo (archivo de otra cuenta): se guarda el enlace tal cual.
    }
  }
  return url;
}

function getFolder_() {
  const found = DriveApp.getFoldersByName(FOLDER_NAME);
  return found.hasNext() ? found.next() : DriveApp.createFolder(FOLDER_NAME);
}

// Escribe por nombre de columna, así no importa el orden de la hoja.
function appendRow_(record) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sheet = SHEET_NAME ? ss.getSheetByName(SHEET_NAME) : ss.getSheets()[0];
  let headers = sheet.getLastRow() > 0
    ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String)
    : [];
  if (!headers.some(Boolean)) {
    headers = HEADERS;
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
  }
  sheet.appendRow(headers.map(function (h) { return h in record ? record[h] : ''; }));
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Ejecútala una vez desde el editor para autorizar Drive y Sheets.
function autorizar() {
  getFolder_();
  SpreadsheetApp.openById(SHEET_ID).getName();
}

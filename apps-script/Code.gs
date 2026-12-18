/**
 * Backend del blog de Sapere Aude (Google Apps Script, implementado como app web).
 *
 * Recibe los artículos del panel (#/admin), guarda los archivos en Drive, los
 * comparte como "Cualquier persona con el enlace puede ver" y agrega la fila a la hoja.
 *
 * Contraseña del panel: no está en el código. Se guarda solo su huella (SHA-256 con sal)
 * en las propiedades del script. Para ponerla o cambiarla: en la hoja, menú
 * "Blog" → "Cambiar contraseña del panel".
 *
 * Login (POST): { action: 'login', password } → { success: true, token } (válido 8 horas).
 *
 * Publicar (POST, JSON enviado como text/plain):
 *   { token, id, title, category, excerpt, createdAt,
 *     pdfFile?:   { name, mimeType, data },   // data en base64, sin el prefijo "data:"
 *     coverFile?: { name, mimeType, data },
 *     pdfUrl?, coverUrl? }                     // alternativa: enlaces de Drive ya existentes
 *
 * Respuesta: { success: true, pdfUrl, coverUrl, protegido } o { success: false, error }.
 *
 * Los PDF quedan con "los lectores no pueden descargar, imprimir ni copiar".
 * Requiere el servicio avanzado de Drive: en el editor, Servicios (+) → Drive API → Añadir.
 * Para los PDF que ya estaban en la hoja: ejecutar protegerPdfsExistentes una vez.
 */

const SHEET_ID = '1OfKeab2MG0vx0uLYpGYwPNMn1eQj-H3tU6LWnu1jaXU';
const SHEET_NAME = ''; // vacío = la primera pestaña
const FOLDER_NAME = 'Blog Sapere Aude';
const HEADERS = ['id', 'title', 'category', 'excerpt', 'pdfUrl', 'coverUrl', 'createdAt'];

const TOKEN_HOURS = 8;
const MAX_FAILS = 10;      // intentos fallidos permitidos...
const LOCK_MINUTES = 15;   // ...antes de bloquear el login este tiempo

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    if (body.action === 'login') return json_(login_(body.password));
    if (!checkToken_(body.token)) return json_({ success: false, auth: false, error: 'La sesión expiró. Vuelve a entrar.' });
    if (!body.title) throw new Error('Falta el título.');

    const folder = getFolder_();
    const pdfUrl = body.pdfFile ? saveFile_(folder, body.pdfFile, body.title) : makePublic_(body.pdfUrl);
    if (!pdfUrl) throw new Error('Falta el PDF.');
    const protegido = blockDownload_(pdfUrl);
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

    return json_({ success: true, pdfUrl: pdfUrl, coverUrl: coverUrl || '', protegido: protegido });
  } catch (err) {
    return json_({ success: false, error: String(err && err.message ? err.message : err) });
  }
}

function doGet() {
  return json_({ ok: true });
}

// ─── Contraseña y sesión ──────────────────────────────────────────────────────

function hash_(salt, password) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + String(password), Utilities.Charset.UTF_8);
  return Utilities.base64Encode(bytes);
}

function login_(password) {
  const props = PropertiesService.getScriptProperties();
  const salt = props.getProperty('ADMIN_SALT');
  const stored = props.getProperty('ADMIN_HASH');
  if (!salt || !stored) {
    return { success: false, error: 'Aún no hay contraseña. En la hoja: menú Blog → Cambiar contraseña del panel.' };
  }

  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('login_fails') || 0);
  if (fails >= MAX_FAILS) {
    return { success: false, error: 'Demasiados intentos. Espera ' + LOCK_MINUTES + ' minutos.' };
  }

  if (!password || hash_(salt, password) !== stored) {
    cache.put('login_fails', String(fails + 1), LOCK_MINUTES * 60);
    return { success: false, error: 'Contraseña incorrecta.' };
  }

  cache.remove('login_fails');
  const token = Utilities.getUuid();
  // El pase guarda la huella vigente: si cambias la contraseña, los pases anteriores dejan de valer.
  cache.put('tok_' + token, stored, TOKEN_HOURS * 3600);
  return { success: true, token: token };
}

function checkToken_(token) {
  if (!token) return false;
  const value = CacheService.getScriptCache().get('tok_' + token);
  return !!value && value === PropertiesService.getScriptProperties().getProperty('ADMIN_HASH');
}

function setPassword_(password) {
  const salt = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperties({
    ADMIN_SALT: salt,
    ADMIN_HASH: hash_(salt, password),
  });
}

// Menú en la hoja para cambiar la contraseña sin tocar código.
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Blog')
    .addItem('Cambiar contraseña del panel', 'cambiarContrasena')
    .addToUi();
}

function cambiarContrasena() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Contraseña del panel del blog', 'Escribe la nueva contraseña (mínimo 8 caracteres):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const pw = r.getResponseText();
  if (pw.length < 8) { ui.alert('Debe tener al menos 8 caracteres. No se cambió.'); return; }
  setPassword_(pw);
  ui.alert('Listo. La nueva contraseña ya funciona en #/admin (las sesiones abiertas se cerraron).');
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

// Quita a los lectores la opción de descargar, imprimir y copiar el archivo.
// Devuelve false si no se pudo (servicio de Drive sin activar o archivo de otra cuenta).
function blockDownload_(url) {
  const id = driveId_(url);
  if (!id) return false;
  try {
    Drive.Files.update({ copyRequiresWriterPermission: true }, id);
    return true;
  } catch (err) {
    console.warn('No se pudo bloquear la descarga de ' + id + ': ' + err);
    return false;
  }
}

function driveId_(url) {
  if (!url || url.indexOf('drive.google.com') === -1) return '';
  const m = url.match(/\/d\/([a-zA-Z0-9_-]+)/) || url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return m ? m[1] : '';
}

// Ejecútala una vez desde el editor para proteger los PDF que ya están en la hoja.
function protegerPdfsExistentes() {
  if (typeof Drive === 'undefined') throw new Error('Activa primero el servicio Drive API: Servicios (+) → Drive API → Añadir.');
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sheet = SHEET_NAME ? ss.getSheetByName(SHEET_NAME) : ss.getSheets()[0];
  const values = sheet.getDataRange().getValues();
  const col = values[0].map(String).indexOf('pdfUrl');
  if (col === -1) throw new Error('No encontré la columna pdfUrl.');
  let ok = 0, fallos = 0;
  values.slice(1).forEach(function (row) {
    const url = String(row[col] || '');
    if (!url) return;
    if (blockDownload_(url)) ok++; else { fallos++; Logger.log('No se pudo proteger: ' + url); }
  });
  Logger.log('PDF protegidos: ' + ok + (fallos ? ' · sin proteger: ' + fallos : ''));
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

// Alternativa al menú (si no aparece en la hoja): escribe la contraseña entre las comillas,
// ejecuta esta función desde el editor y después vuelve a dejar las comillas vacías y guarda.
function ponerContrasena() {
  const NUEVA = '';
  if (NUEVA.length < 8) throw new Error('Escribe la contraseña (mínimo 8 caracteres) entre las comillas de NUEVA.');
  setPassword_(NUEVA);
  Logger.log('Contraseña guardada. Ahora borra el texto de NUEVA y guarda el proyecto.');
}

// Ejecútala una vez desde el editor para autorizar Drive y Sheets.
function autorizar() {
  getFolder_();
  SpreadsheetApp.openById(SHEET_ID).getName();
}

import { useEffect, useMemo, useRef, useState } from 'react';
import Card from '../components/Card';
import FadeIn from '../components/FadeIn';
import Btn from '../components/Btn';
import { toImageUrl } from '../blog/drive';

const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwdxwhw6ek1HCTs8_KAREX3gLYao98xGQknbhu5vszt8Fd7elYo2JddaYgNty6sKglAlg/exec';

// La contraseña no vive aquí: la comprueba el Apps Script, que devuelve un pase temporal.
const TOKEN_KEY = 'blog_admin_token';
const getToken = () => sessionStorage.getItem(TOKEN_KEY);

// ⚠️ Sin Content-Type header: así Apps Script acepta la petición sin preflight CORS.
async function callScript(payload) {
  const res = await fetch(APPS_SCRIPT_URL, { method: 'POST', body: JSON.stringify(payload) });
  return res.json();
}

// ─── Login ────────────────────────────────────────────────────────────────────
function LoginGate({ onAuth }) {
  const [pw, setPw] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!pw) return;
    setChecking(true);
    try {
      const data = await callScript({ action: 'login', password: pw });
      if (data.success && data.token) {
        sessionStorage.setItem(TOKEN_KEY, data.token);
        onAuth();
      } else {
        setError(data.error || 'Contraseña incorrecta.');
        setPw('');
      }
    } catch {
      setError('No se pudo conectar con el servidor. Inténtalo de nuevo.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <section className="section admin-gate">
      <FadeIn>
        <Card pad="xl" className="admin-login">
          <div style={{ textAlign: 'center', marginBottom: 24 }}>
            <div style={{ fontSize: 40, marginBottom: 8 }}>🔐</div>
            <h2 style={{ color: 'var(--white)', fontWeight: 700, fontSize: 22 }}>Panel de Administración</h2>
            <p className="text-body" style={{ marginTop: 8 }}>Ingresa la contraseña para continuar.</p>
          </div>
          <form onSubmit={handleSubmit} className="admin-login-form">
            <input
              type="password"
              value={pw}
              onChange={(e) => { setPw(e.target.value); setError(''); }}
              placeholder="Contraseña"
              className={`field__input${error ? ' field__input--error' : ''}`}
              autoFocus
            />
            {error && <p className="admin-error">{error}</p>}
            <Btn type="submit" variant="primary" block disabled={checking}>
              {checking ? 'Comprobando…' : 'Entrar'}
            </Btn>
          </form>
        </Card>
      </FadeIn>
    </section>
  );
}

// ─── Formulario ───────────────────────────────────────────────────────────────
const MAX_PDF_MB   = 25; // Apps Script acepta ~50 MB por petición y el base64 suma un 33 %
const MAX_COVER_MB = 5;

function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function toPayloadFile(file) {
  return { name: file.name, mimeType: file.type, data: await readAsBase64(file) };
}

function formatSize(bytes) {
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

/** Selector de archivo con arrastrar y soltar; si linkMode, muestra un campo de URL en su lugar. */
function FilePicker({ label, accept, hint, file, onFile, url, onUrl, linkMode, onToggleLink, required }) {
  const inputRef = useRef(null);
  const [over, setOver] = useState(false);

  const pick = (f) => { if (f) onFile(f); };

  return (
    <div className="field">
      <div className="file-pick__label-row">
        <label className="field__label">{label}{required && ' *'}</label>
        <button type="button" className="file-pick__switch" onClick={onToggleLink}>
          {linkMode ? 'Subir archivo' : 'Pegar enlace de Drive'}
        </button>
      </div>

      {linkMode ? (
        <input
          type="url"
          value={url}
          onChange={(e) => onUrl(e.target.value)}
          placeholder="https://drive.google.com/file/d/..."
          className="field__input"
        />
      ) : (
        <div
          className={`file-pick${over ? ' file-pick--over' : ''}${file ? ' file-pick--filled' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputRef.current?.click(); } }}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]); }}
        >
          <input
            ref={inputRef}
            type="file"
            accept={accept}
            hidden
            onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }}
          />
          {file ? (
            <span className="file-pick__name">
              {file.name} <span className="file-pick__size">· {formatSize(file.size)}</span>
              <button
                type="button"
                className="file-pick__remove"
                onClick={(e) => { e.stopPropagation(); onFile(null); }}
                aria-label="Quitar archivo"
              >✕</button>
            </span>
          ) : (
            <span className="file-pick__hint">Arrastra aquí o <u>elige un archivo</u> · {hint}</span>
          )}
        </div>
      )}
    </div>
  );
}

function UploadForm({ onExpired }) {
  const [title, setTitle]       = useState('');
  const [category, setCategory] = useState('');
  const [excerpt, setExcerpt]   = useState('');
  const [pdfFile, setPdfFile]       = useState(null);
  const [pdfUrl, setPdfUrl]         = useState('');
  const [pdfLink, setPdfLink]       = useState(false);
  const [coverFile, setCoverFile]   = useState(null);
  const [coverUrl, setCoverUrl]     = useState('');
  const [coverLink, setCoverLink]   = useState(false);
  const [coverBroken, setCoverBroken] = useState(false);
  const [error, setError]       = useState('');
  const [status, setStatus]     = useState('idle'); // idle | loading | success | error
  const [published, setPublished] = useState(null);

  // Vista previa de la portada: el archivo local, o la miniatura del enlace pegado.
  const localPreview = useMemo(() => (coverFile ? URL.createObjectURL(coverFile) : ''), [coverFile]);
  useEffect(() => () => { if (localPreview) URL.revokeObjectURL(localPreview); }, [localPreview]);
  const previewSrc = coverLink ? toImageUrl(coverUrl.trim()) : localPreview;
  useEffect(() => setCoverBroken(false), [previewSrc]);

  const choosePdf = (f) => {
    if (f && f.type !== 'application/pdf') { setError('El archivo debe ser un PDF.'); return; }
    if (f && f.size > MAX_PDF_MB * 1024 * 1024) { setError(`El PDF pesa más de ${MAX_PDF_MB} MB.`); return; }
    setError(''); setPdfFile(f);
  };
  const chooseCover = (f) => {
    if (f && !f.type.startsWith('image/')) { setError('La portada debe ser una imagen.'); return; }
    if (f && f.size > MAX_COVER_MB * 1024 * 1024) { setError(`La imagen pesa más de ${MAX_COVER_MB} MB.`); return; }
    setError(''); setCoverFile(f);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const hasPdf = pdfLink ? pdfUrl.trim() : pdfFile;
    if (!title.trim()) { setError('El título es obligatorio.'); return; }
    if (!hasPdf)       { setError(pdfLink ? 'Pega el enlace del PDF.' : 'Elige el PDF del artículo.'); return; }
    setError('');
    setStatus('loading');

    try {
      const payload = {
        token:     getToken(),
        id:        Date.now().toString(),
        title:     title.trim(),
        category:  category.trim(),
        excerpt:   excerpt.trim(),
        createdAt: new Date().toISOString(),
      };
      if (pdfLink) payload.pdfUrl = pdfUrl.trim();
      else payload.pdfFile = await toPayloadFile(pdfFile);
      if (coverLink) payload.coverUrl = coverUrl.trim();
      else if (coverFile) payload.coverFile = await toPayloadFile(coverFile);

      const data = await callScript(payload);

      if (data.auth === false) { onExpired(); return; }
      if (data.success) {
        setStatus('success');
        setPublished({ title: payload.title, pdfUrl: data.pdfUrl, unprotected: data.protegido === false });
        setTitle(''); setCategory(''); setExcerpt('');
        setPdfFile(null); setPdfUrl(''); setCoverFile(null); setCoverUrl('');
      } else {
        setStatus('error');
        setError(data.error || 'Error al guardar en Sheets.');
      }
    } catch (err) {
      setStatus('error');
      setError('No se pudo conectar con Google Sheets. Verifica el Apps Script.');
    }
  };

  return (
    <Card pad="lg" glow={false} className="admin-card">
      <h3 className="upload-form__heading"><span>📤</span> Nuevo artículo</h3>
      <p className="text-body" style={{ fontSize: 13, marginBottom: 20, opacity: 0.7 }}>
        Elige el PDF y, si quieres, una imagen de portada. Se suben a Google Drive y quedan públicos con el enlace automáticamente.
      </p>

      {status === 'success' && published && (
        <div className="form-success" role="status">
          ✅ “{published.title}” publicado.{' '}
          {published.pdfUrl && <a href={published.pdfUrl} target="_blank" rel="noopener noreferrer">Ver PDF en Drive</a>}
          {published.unprotected && (
            <p className="admin-error" style={{ marginTop: 8 }}>
              ⚠️ No se pudo bloquear la descarga de este PDF. Revisa que el servicio Drive API esté activado en el Apps Script.
            </p>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} className="upload-form">
        <div className="field">
          <label className="field__label">Título *</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ej. Guía de finanzas para PyMEs 2025"
            className="field__input"
          />
        </div>
        <div className="field">
          <label className="field__label">Categoría</label>
          <input
            type="text"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="Ej. Finanzas, Operaciones…"
            className="field__input"
          />
        </div>
        <div className="field">
          <label className="field__label">Descripción breve</label>
          <textarea
            value={excerpt}
            onChange={(e) => setExcerpt(e.target.value)}
            placeholder="Un resumen de qué trata el artículo…"
            className="field__input field__input--area"
            rows={3}
          />
        </div>

        <FilePicker
          label="PDF del artículo"
          required
          accept="application/pdf"
          hint={`PDF, hasta ${MAX_PDF_MB} MB`}
          file={pdfFile}
          onFile={choosePdf}
          url={pdfUrl}
          onUrl={setPdfUrl}
          linkMode={pdfLink}
          onToggleLink={() => setPdfLink((v) => !v)}
        />

        <FilePicker
          label="Imagen de portada"
          accept="image/*"
          hint={`JPG o PNG, hasta ${MAX_COVER_MB} MB`}
          file={coverFile}
          onFile={chooseCover}
          url={coverUrl}
          onUrl={setCoverUrl}
          linkMode={coverLink}
          onToggleLink={() => setCoverLink((v) => !v)}
        />

        <div className="cover-preview">
          {previewSrc && !coverBroken ? (
            <img src={previewSrc} alt="Vista previa de la portada" referrerPolicy="no-referrer" onError={() => setCoverBroken(true)} />
          ) : (
            <span className="cover-preview__empty">
              {coverBroken
                ? 'No se pudo cargar la imagen. Si es de Drive, se hará pública al publicar.'
                : 'Sin portada: el blog mostrará la primera página del PDF.'}
            </span>
          )}
        </div>

        {error && <p className="admin-error">{error}</p>}

        <Btn
          type="submit"
          variant="primary"
          block
          disabled={status === 'loading'}
        >
          {status === 'loading' ? '⏳ Subiendo y guardando...' : '✓ Publicar artículo'}
        </Btn>
      </form>
    </Card>
  );
}

// ─── Panel principal ──────────────────────────────────────────────────────────
export default function BlogAdmin() {
  const [authed, setAuthed] = useState(() => !!getToken());
  const [tab, setTab] = useState('new');

  useEffect(() => localStorage.removeItem('blog_admin_auth'), []); // limpia el acceso del sistema anterior

  const handleLogout = () => {
    sessionStorage.removeItem(TOKEN_KEY);
    setAuthed(false);
  };

  if (!authed) return <LoginGate onAuth={() => setAuthed(true)} />;

  return (
    <>
      <section className="section section--compact">
        <div className="container section-header">
          <FadeIn>
            <p className="eyebrow">Administración</p>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <h1 className="page-title" style={{ marginBottom: 0 }}>Panel del Blog</h1>
              <Btn variant="ghost" small onClick={handleLogout}>Cerrar sesión</Btn>
            </div>
          </FadeIn>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 0 }}>
        <div className="container" style={{ maxWidth: 760 }}>
          <div className="admin-tabs">
            <button
              className={`admin-tab ${tab === 'new' ? 'admin-tab--active' : ''}`}
              onClick={() => setTab('new')}
            >
              + Nuevo artículo
            </button>
            <button
              className={`admin-tab ${tab === 'sheet' ? 'admin-tab--active' : ''}`}
              onClick={() => setTab('sheet')}
            >
              Ver Google Sheet
            </button>
          </div>

          <FadeIn key={tab}>
            {tab === 'new' && <UploadForm onExpired={handleLogout} />}
            {tab === 'sheet' && (
              <Card pad="lg" className="admin-card">
                <h3 style={{ color: 'var(--white)', fontWeight: 700, fontSize: 18, marginBottom: 16 }}>
                  Tu Google Sheet
                </h3>
                <p className="text-body" style={{ marginBottom: 20 }}>
                  Abre tu hoja para agregar, editar o eliminar artículos.
                </p>
                <Btn
                  variant="primary"
                  onClick={() => window.open('https://docs.google.com/spreadsheets/d/1OfKeab2MG0vx0uLYpGYwPNMn1eQj-H3tU6LWnu1jaXU/edit', '_blank')}
                >
                  Abrir Google Sheet →
                </Btn>
              </Card>
            )}
          </FadeIn>
        </div>
      </section>
    </>
  );
}
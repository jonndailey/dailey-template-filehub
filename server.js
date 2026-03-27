const express = require('express');
const mysql = require('mysql2/promise');
const multer = require('multer');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { migrate } = require('./migrate');
const crypto = require('crypto');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const APP_NAME = process.env.APP_NAME || 'File Hub';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme';

// S3/R2 config (injected by Dailey OS)
const s3 = new S3Client({
  region: process.env.S3_REGION || 'auto',
  endpoint: process.env.S3_ENDPOINT,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
  },
  forcePathStyle: true,
});
const BUCKET = process.env.S3_BUCKET_NAME || 'files';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

let pool;
async function getPool() {
  if (!pool) pool = mysql.createPool(process.env.DATABASE_URL);
  return pool;
}

function formatSize(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function getFileIcon(mime) {
  if (!mime) return '\u{1F4C4}';
  if (mime.startsWith('image/')) return '\u{1F5BC}';
  if (mime.startsWith('video/')) return '\u{1F3AC}';
  if (mime.startsWith('audio/')) return '\u{1F3B5}';
  if (mime.includes('pdf')) return '\u{1F4D5}';
  if (mime.includes('zip') || mime.includes('tar') || mime.includes('gz')) return '\u{1F4E6}';
  if (mime.includes('json') || mime.includes('javascript') || mime.includes('typescript')) return '\u{1F4BB}';
  if (mime.includes('text')) return '\u{1F4DD}';
  return '\u{1F4C4}';
}

function layout(title, content) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} - ${APP_NAME}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f6f8; color: #1e293b; }
    .header { background: #0f172a; color: #fff; padding: 16px 0; }
    .header .inner { max-width: 1100px; margin: 0 auto; padding: 0 24px; display: flex; align-items: center; justify-content: space-between; }
    .header h1 { font-size: 20px; font-weight: 700; display: flex; align-items: center; gap: 10px; }
    .header h1 span { font-size: 22px; }
    .header nav a { color: #94a3b8; font-size: 14px; margin-left: 24px; text-decoration: none; }
    .header nav a:hover { color: #fff; }
    .container { max-width: 1100px; margin: 0 auto; padding: 24px; }
    .toolbar { display: flex; gap: 12px; margin-bottom: 24px; align-items: center; flex-wrap: wrap; }
    .btn { display: inline-flex; align-items: center; gap: 6px; padding: 10px 20px; background: #6366f1; color: #fff; border: none; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer; text-decoration: none; transition: background 0.15s; }
    .btn:hover { background: #4f46e5; }
    .btn-outline { background: #fff; color: #475569; border: 1px solid #d1d5db; }
    .btn-outline:hover { background: #f1f5f9; }
    .btn-danger { background: #ef4444; }
    .btn-danger:hover { background: #dc2626; }
    .btn-sm { padding: 6px 14px; font-size: 13px; }
    .breadcrumb { font-size: 14px; color: #64748b; margin-bottom: 16px; }
    .breadcrumb a { color: #6366f1; text-decoration: none; }
    .breadcrumb a:hover { text-decoration: underline; }
    .card { background: #fff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden; }
    .file-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 16px; }
    .file-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; text-align: center; transition: all 0.15s; cursor: default; }
    .file-card:hover { border-color: #6366f1; box-shadow: 0 4px 12px rgba(99,102,241,0.1); }
    .file-card .icon { font-size: 40px; margin-bottom: 12px; }
    .file-card .name { font-size: 14px; font-weight: 600; color: #1e293b; word-break: break-all; margin-bottom: 4px; }
    .file-card .meta { font-size: 12px; color: #94a3b8; }
    .file-card .actions { margin-top: 12px; display: flex; gap: 6px; justify-content: center; }
    .folder-card { cursor: pointer; }
    .folder-card:hover { background: #f8fafc; }
    .folder-card .icon { font-size: 40px; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; padding: 12px 16px; font-size: 12px; font-weight: 600; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
    td { padding: 12px 16px; border-bottom: 1px solid #f1f5f9; font-size: 14px; }
    tr:hover td { background: #fafafe; }
    .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-bottom: 24px; }
    .stat { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; }
    .stat .value { font-size: 28px; font-weight: 700; color: #1e293b; }
    .stat .label { font-size: 13px; color: #94a3b8; margin-top: 4px; }
    .upload-zone { border: 2px dashed #d1d5db; border-radius: 12px; padding: 48px; text-align: center; background: #fafafe; margin-bottom: 24px; transition: all 0.2s; }
    .upload-zone:hover, .upload-zone.dragover { border-color: #6366f1; background: #eef2ff; }
    .upload-zone p { color: #64748b; font-size: 15px; margin-bottom: 16px; }
    .empty { text-align: center; padding: 60px 20px; color: #94a3b8; }
    .empty .icon { font-size: 48px; margin-bottom: 16px; opacity: 0.5; }
    .tag { display: inline-block; padding: 2px 10px; border-radius: 12px; font-size: 12px; font-weight: 600; }
    .tag-public { background: #dcfce7; color: #16a34a; }
    .tag-private { background: #f1f5f9; color: #64748b; }
    .modal-overlay { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.5); z-index: 1000; align-items: center; justify-content: center; }
    .modal-overlay.active { display: flex; }
    .modal { background: #fff; border-radius: 16px; padding: 32px; max-width: 480px; width: 90%; }
    .modal h2 { font-size: 20px; margin-bottom: 16px; }
    .form-group { margin-bottom: 16px; }
    .form-group label { display: block; font-size: 13px; font-weight: 600; color: #475569; margin-bottom: 6px; }
    .form-group input, .form-group select { width: 100%; padding: 10px 14px; border: 1px solid #d1d5db; border-radius: 8px; font-size: 14px; }
    .form-group input:focus, .form-group select:focus { outline: none; border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,0.1); }
    @media (max-width: 640px) { .stats { grid-template-columns: repeat(2, 1fr); } .file-grid { grid-template-columns: repeat(2, 1fr); } }
  </style>
</head>
<body>
  <div class="header">
    <div class="inner">
      <h1><span>\u{1F4C1}</span> ${APP_NAME}</h1>
      <nav>
        <a href="/">Files</a>
        <a href="/stats">Stats</a>
      </nav>
    </div>
  </div>
  <div class="container">${content}</div>
</body>
</html>`;
}

// --- AUTH ---
app.use(express.urlencoded({ extended: true }));

function requireAuth(req, res, next) {
  if (req.path === '/login' || req.path === '/health') return next();
  if (req.cookies && req.cookies.filehub_auth === '1') return next();
  // Check cookie manually (no cookie-parser dependency)
  const cookie = req.headers.cookie || '';
  if (cookie.includes('filehub_auth=1')) return next();
  res.redirect('/login');
}

app.get('/login', (req, res) => {
  const error = req.query.error ? '<div style="background:#fef2f2;color:#dc2626;padding:10px 14px;border-radius:8px;margin-bottom:16px;font-size:14px;">Invalid password.</div>' : '';
  res.send(layout('Login', `
    <div style="max-width:380px;margin:80px auto;">
      <div style="background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:40px;">
        <div style="text-align:center;margin-bottom:24px;">
          <div style="font-size:40px;margin-bottom:8px;">\u{1F4C1}</div>
          <h1 style="font-size:22px;font-weight:700;color:#1e293b;">File Hub</h1>
          <p style="font-size:14px;color:#94a3b8;margin-top:4px;">Enter your password to continue</p>
        </div>
        ${error}
        <form method="POST" action="/login">
          <input type="password" name="password" placeholder="Password" required autofocus
            style="width:100%;padding:12px 14px;border:1px solid #d1d5db;border-radius:8px;font-size:15px;margin-bottom:16px;box-sizing:border-box;" />
          <button type="submit" style="width:100%;padding:12px;background:#6366f1;color:#fff;border:none;border-radius:8px;font-size:15px;font-weight:600;cursor:pointer;">
            Sign In
          </button>
        </form>
        <p style="text-align:center;margin-top:16px;font-size:12px;color:#94a3b8;">
          Find your password in the Dailey OS dashboard under App Credentials.
        </p>
      </div>
    </div>`));
});

app.post('/login', (req, res) => {
  if (req.body.password === ADMIN_PASSWORD) {
    res.setHeader('Set-Cookie', 'filehub_auth=1; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800');
    return res.redirect('/');
  }
  res.redirect('/login?error=1');
});

app.get('/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'filehub_auth=; Path=/; HttpOnly; Max-Age=0');
  res.redirect('/login');
});

app.use(requireAuth);

// --- ROUTES ---

// Home / file listing
app.get('/', async (req, res) => {
  try {
    const db = await getPool();
    const folder = req.query.folder || '/';
    const [files] = await db.execute('SELECT * FROM files WHERE folder = ? ORDER BY created_at DESC', [folder]);
    const [folders] = await db.execute('SELECT * FROM folders WHERE parent_path = ? ORDER BY name', [folder]);
    const [countResult] = await db.execute('SELECT COUNT(*) as total, COALESCE(SUM(size_bytes),0) as total_size FROM files');
    const totalFiles = countResult[0].total;
    const totalSize = formatSize(Number(countResult[0].total_size));

    const breadcrumbs = folder === '/' ? '' : `
      <div class="breadcrumb">
        <a href="/">Home</a> / ${folder.split('/').filter(Boolean).map((p, i, arr) => {
          const href = '/' + arr.slice(0, i + 1).join('/');
          return i === arr.length - 1 ? `<strong>${p}</strong>` : `<a href="/?folder=${href}">${p}</a>`;
        }).join(' / ')}
      </div>`;

    const folderCards = folders.map(f => `
      <a href="/?folder=${f.path}" class="file-card folder-card" style="text-decoration:none;color:inherit;">
        <div class="icon">\u{1F4C1}</div>
        <div class="name">${f.name}</div>
        <div class="meta">Folder</div>
      </a>`).join('');

    const fileCards = files.map(f => `
      <div class="file-card">
        <div class="icon">${getFileIcon(f.mime_type)}</div>
        <div class="name">${f.original_name}</div>
        <div class="meta">${formatSize(Number(f.size_bytes))} &middot; ${new Date(f.created_at).toLocaleDateString()}</div>
        <div class="meta" style="margin-top:4px;">${f.is_public ? '<span class="tag tag-public">Public</span>' : '<span class="tag tag-private">Private</span>'}</div>
        <div class="actions">
          <a href="/download/${f.id}" class="btn btn-sm btn-outline">Download</a>
          <form method="POST" action="/delete/${f.id}" style="display:inline;" onsubmit="return confirm('Delete this file?')">
            <button class="btn btn-sm btn-danger">Delete</button>
          </form>
        </div>
      </div>`).join('');

    const content = files.length === 0 && folders.length === 0 && folder === '/'
      ? `<div class="upload-zone" id="dropzone">
           <p>Drag files here or click to upload</p>
           <form method="POST" action="/upload" enctype="multipart/form-data" id="uploadForm">
             <input type="hidden" name="folder" value="${folder}">
             <input type="file" name="file" id="fileInput" style="display:none;" onchange="this.form.submit()">
             <button type="button" class="btn" onclick="document.getElementById('fileInput').click()">Choose File</button>
           </form>
         </div>
         <div class="stats">
           <div class="stat"><div class="value">${totalFiles}</div><div class="label">Total Files</div></div>
           <div class="stat"><div class="value">${totalSize}</div><div class="label">Storage Used</div></div>
           <div class="stat"><div class="value">${folders.length}</div><div class="label">Folders</div></div>
           <div class="stat"><div class="value">${BUCKET}</div><div class="label">S3 Bucket</div></div>
         </div>
         <div class="empty"><div class="icon">\u{1F4C2}</div><p>No files yet. Upload your first file to get started.</p></div>`
      : `<div class="toolbar">
           <form method="POST" action="/upload" enctype="multipart/form-data" style="display:flex;gap:8px;align-items:center;">
             <input type="hidden" name="folder" value="${folder}">
             <input type="file" name="file" id="fileInput" style="display:none;" onchange="this.form.submit()">
             <button type="button" class="btn" onclick="document.getElementById('fileInput').click()">\u2191 Upload</button>
           </form>
           <form method="POST" action="/folders" style="display:flex;gap:8px;align-items:center;">
             <input type="hidden" name="parent_path" value="${folder}">
             <input type="text" name="name" placeholder="New folder name" style="padding:9px 14px;border:1px solid #d1d5db;border-radius:8px;font-size:14px;" required>
             <button class="btn btn-outline">\u{1F4C1} Create Folder</button>
           </form>
           <div style="flex:1;"></div>
           <span style="font-size:13px;color:#94a3b8;">${totalFiles} files &middot; ${totalSize}</span>
         </div>
         ${breadcrumbs}
         <div class="file-grid">${folderCards}${fileCards}</div>`;

    res.send(layout('Files', content));
  } catch (err) {
    console.error(err);
    res.status(500).send(layout('Error', `<p>Something went wrong: ${err.message}</p>`));
  }
});

// Stats page
app.get('/stats', async (req, res) => {
  try {
    const db = await getPool();
    const [countResult] = await db.execute('SELECT COUNT(*) as total, COALESCE(SUM(size_bytes),0) as total_size, COALESCE(SUM(download_count),0) as total_downloads FROM files');
    const [folderCount] = await db.execute('SELECT COUNT(*) as total FROM folders');
    const [recentFiles] = await db.execute('SELECT * FROM files ORDER BY created_at DESC LIMIT 10');
    const [topDownloads] = await db.execute('SELECT * FROM files WHERE download_count > 0 ORDER BY download_count DESC LIMIT 5');
    const [byType] = await db.execute('SELECT SUBSTRING_INDEX(mime_type, "/", 1) as type, COUNT(*) as count, SUM(size_bytes) as size FROM files GROUP BY type ORDER BY count DESC');

    const stats = countResult[0];
    const content = `
      <h1 style="font-size:24px;margin-bottom:24px;">\u{1F4CA} Storage Stats</h1>
      <div class="stats">
        <div class="stat"><div class="value">${stats.total}</div><div class="label">Total Files</div></div>
        <div class="stat"><div class="value">${formatSize(Number(stats.total_size))}</div><div class="label">Storage Used</div></div>
        <div class="stat"><div class="value">${stats.total_downloads}</div><div class="label">Total Downloads</div></div>
        <div class="stat"><div class="value">${folderCount[0].total}</div><div class="label">Folders</div></div>
      </div>

      ${byType.length > 0 ? `
      <div class="card" style="margin-bottom:24px;">
        <table>
          <thead><tr><th>File Type</th><th>Count</th><th>Size</th></tr></thead>
          <tbody>${byType.map(t => `<tr><td>${t.type || 'unknown'}</td><td>${t.count}</td><td>${formatSize(Number(t.size || 0))}</td></tr>`).join('')}</tbody>
        </table>
      </div>` : ''}

      <div class="card" style="margin-bottom:24px;">
        <table>
          <thead><tr><th>Recent Files</th><th>Size</th><th>Folder</th><th>Uploaded</th></tr></thead>
          <tbody>${recentFiles.length > 0 ? recentFiles.map(f => `<tr>
            <td>${getFileIcon(f.mime_type)} ${f.original_name}</td>
            <td>${formatSize(Number(f.size_bytes))}</td>
            <td>${f.folder}</td>
            <td>${new Date(f.created_at).toLocaleDateString()}</td>
          </tr>`).join('') : '<tr><td colspan="4" style="text-align:center;padding:32px;color:#94a3b8;">No files uploaded yet</td></tr>'}</tbody>
        </table>
      </div>

      <div style="text-align:center;padding:20px;color:#94a3b8;font-size:13px;">
        Bucket: <strong>${BUCKET}</strong> &middot; Region: ${process.env.S3_REGION || 'auto'} &middot; Endpoint: ${process.env.S3_ENDPOINT ? 'Connected' : 'Not configured'}
      </div>`;
    res.send(layout('Stats', content));
  } catch (err) {
    console.error(err);
    res.status(500).send(layout('Error', `<p>${err.message}</p>`));
  }
});

// Upload file
app.post('/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.redirect(req.body.folder ? `/?folder=${req.body.folder}` : '/');

    const db = await getPool();
    const folder = req.body.folder || '/';
    const ext = path.extname(req.file.originalname);
    const filename = `${crypto.randomUUID()}${ext}`;
    const s3Key = `${folder === '/' ? '' : folder.slice(1) + '/'}${filename}`;

    // Upload to S3
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: s3Key,
      Body: req.file.buffer,
      ContentType: req.file.mimetype,
    }));

    // Record in database
    await db.execute(
      'INSERT INTO files (filename, original_name, s3_key, mime_type, size_bytes, folder) VALUES (?, ?, ?, ?, ?, ?)',
      [filename, req.file.originalname, s3Key, req.file.mimetype, req.file.size, folder]
    );

    res.redirect(folder === '/' ? '/' : `/?folder=${folder}`);
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).send(layout('Error', `<p>Upload failed: ${err.message}</p>`));
  }
});

// Download file (presigned URL)
app.get('/download/:id', async (req, res) => {
  try {
    const db = await getPool();
    const [files] = await db.execute('SELECT * FROM files WHERE id = ?', [req.params.id]);
    if (files.length === 0) return res.status(404).send(layout('Not Found', '<p>File not found.</p>'));

    const file = files[0];
    await db.execute('UPDATE files SET download_count = download_count + 1 WHERE id = ?', [file.id]);

    const url = await getSignedUrl(s3, new GetObjectCommand({
      Bucket: BUCKET,
      Key: file.s3_key,
      ResponseContentDisposition: `attachment; filename="${file.original_name}"`,
    }), { expiresIn: 3600 });

    res.redirect(url);
  } catch (err) {
    console.error('Download error:', err);
    res.status(500).send(layout('Error', `<p>Download failed: ${err.message}</p>`));
  }
});

// Delete file
app.post('/delete/:id', async (req, res) => {
  try {
    const db = await getPool();
    const [files] = await db.execute('SELECT * FROM files WHERE id = ?', [req.params.id]);
    if (files.length === 0) return res.redirect('/');

    const file = files[0];
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: file.s3_key }));
    await db.execute('DELETE FROM files WHERE id = ?', [file.id]);

    res.redirect(file.folder === '/' ? '/' : `/?folder=${file.folder}`);
  } catch (err) {
    console.error('Delete error:', err);
    res.redirect('/');
  }
});

// Create folder
app.post('/folders', express.urlencoded({ extended: true }), async (req, res) => {
  try {
    const db = await getPool();
    const { name, parent_path } = req.body;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const folderPath = parent_path === '/' ? `/${slug}` : `${parent_path}/${slug}`;
    await db.execute('INSERT INTO folders (name, path, parent_path) VALUES (?, ?, ?)', [name, folderPath, parent_path || '/']);
    res.redirect(parent_path === '/' ? '/' : `/?folder=${parent_path}`);
  } catch (err) {
    console.error(err);
    res.redirect('/');
  }
});

// Health
app.get('/health', (req, res) => res.json({ status: 'ok', storage: !!process.env.S3_ENDPOINT }));

async function start() {
  try { await migrate(); } catch (err) { console.error('[startup] Migration failed:', err.message); }
  app.listen(PORT, () => console.log(`${APP_NAME} running on port ${PORT}`));
}

start();

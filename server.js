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

function layout(title, content, isLogin) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} - ${APP_NAME}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f8fafc; color: #1e293b; min-height: 100vh; }

    /* Header */
    .header { background: #0f172a; color: #fff; padding: 0; border-bottom: 1px solid #1e293b; position: sticky; top: 0; z-index: 100; }
    .header .inner { max-width: 1200px; margin: 0 auto; padding: 0 32px; display: flex; align-items: center; height: 60px; gap: 32px; }
    .header .brand { display: flex; align-items: center; gap: 10px; text-decoration: none; color: #fff; }
    .header .brand-icon { width: 32px; height: 32px; background: linear-gradient(135deg, #6366f1, #818cf8); border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 16px; }
    .header .brand-name { font-size: 17px; font-weight: 700; letter-spacing: -0.3px; }
    .header nav { display: flex; align-items: center; gap: 4px; flex: 1; }
    .header nav a { color: #94a3b8; font-size: 14px; font-weight: 500; text-decoration: none; padding: 8px 16px; border-radius: 8px; transition: all 0.15s; }
    .header nav a:hover { color: #e2e8f0; background: rgba(255,255,255,0.06); }
    .header nav a.active { color: #fff; background: rgba(255,255,255,0.1); }
    .header .header-right { display: flex; align-items: center; gap: 12px; margin-left: auto; }
    .header .logout-btn { color: #64748b; font-size: 13px; font-weight: 500; text-decoration: none; padding: 7px 14px; border-radius: 7px; border: 1px solid #334155; transition: all 0.15s; }
    .header .logout-btn:hover { color: #f1f5f9; border-color: #475569; background: rgba(255,255,255,0.05); }

    /* Container */
    .container { max-width: 1200px; margin: 0 auto; padding: 32px; }

    /* Toolbar */
    .toolbar { display: flex; gap: 12px; margin-bottom: 28px; align-items: center; flex-wrap: wrap; background: #fff; padding: 16px 20px; border-radius: 14px; border: 1px solid #e2e8f0; box-shadow: 0 1px 3px rgba(0,0,0,0.04); }

    /* Buttons */
    .btn { display: inline-flex; align-items: center; gap: 7px; padding: 10px 20px; background: #6366f1; color: #fff; border: none; border-radius: 9px; font-size: 14px; font-weight: 600; cursor: pointer; text-decoration: none; transition: all 0.2s; font-family: inherit; letter-spacing: -0.1px; }
    .btn:hover { background: #4f46e5; transform: translateY(-1px); box-shadow: 0 4px 12px rgba(99,102,241,0.3); }
    .btn:active { transform: translateY(0); }
    .btn-outline { background: #fff; color: #475569; border: 1px solid #d1d5db; }
    .btn-outline:hover { background: #f8fafc; border-color: #6366f1; color: #6366f1; box-shadow: 0 2px 8px rgba(99,102,241,0.1); }
    .btn-danger { background: #fee2e2; color: #dc2626; border: 1px solid #fecaca; }
    .btn-danger:hover { background: #ef4444; color: #fff; border-color: #ef4444; box-shadow: 0 4px 12px rgba(239,68,68,0.3); }
    .btn-sm { padding: 7px 14px; font-size: 13px; border-radius: 7px; }
    .btn-download { background: #ecfdf5; color: #059669; border: 1px solid #a7f3d0; }
    .btn-download:hover { background: #059669; color: #fff; border-color: #059669; box-shadow: 0 4px 12px rgba(5,150,105,0.3); }

    /* Breadcrumb */
    .breadcrumb { font-size: 14px; color: #64748b; margin-bottom: 20px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .breadcrumb a { color: #6366f1; text-decoration: none; font-weight: 500; transition: color 0.15s; }
    .breadcrumb a:hover { color: #4f46e5; text-decoration: underline; }
    .breadcrumb .sep { color: #cbd5e1; font-size: 12px; }
    .breadcrumb strong { color: #1e293b; font-weight: 600; }

    /* Cards */
    .card { background: #fff; border-radius: 14px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.04); }

    /* File grid */
    .file-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 18px; }
    @media (max-width: 640px) { .file-grid { grid-template-columns: repeat(2, 1fr); gap: 12px; } }

    /* File cards */
    .file-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 24px 20px 20px; text-align: center; transition: all 0.25s cubic-bezier(0.4,0,0.2,1); cursor: default; position: relative; }
    .file-card:hover { border-color: #c7d2fe; box-shadow: 0 8px 24px rgba(99,102,241,0.1); transform: translateY(-3px); }
    .file-card .icon { font-size: 44px; margin-bottom: 14px; display: block; filter: drop-shadow(0 2px 4px rgba(0,0,0,0.06)); }
    .file-card .name { font-size: 13px; font-weight: 600; color: #1e293b; word-break: break-all; margin-bottom: 6px; line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .file-card .meta { font-size: 12px; color: #94a3b8; line-height: 1.5; }
    .file-card .actions { margin-top: 14px; display: flex; gap: 6px; justify-content: center; }

    /* Folder cards */
    .folder-card { cursor: pointer; background: #fefce8; border-color: #fef08a; }
    .folder-card:hover { background: #fef9c3; border-color: #facc15; box-shadow: 0 8px 24px rgba(250,204,21,0.15); transform: translateY(-3px); }
    .folder-card .icon { font-size: 44px; }

    /* Tables */
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; padding: 14px 20px; font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.8px; background: #f8fafc; border-bottom: 2px solid #e2e8f0; }
    td { padding: 14px 20px; border-bottom: 1px solid #f1f5f9; font-size: 14px; color: #334155; }
    tr:hover td { background: #f8fafc; }
    tr:last-child td { border-bottom: none; }

    /* Stats */
    .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 18px; margin-bottom: 28px; }
    .stat { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 24px; position: relative; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.04); }
    .stat::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 3px; }
    .stat:nth-child(1)::before { background: linear-gradient(90deg, #6366f1, #818cf8); }
    .stat:nth-child(2)::before { background: linear-gradient(90deg, #06b6d4, #67e8f9); }
    .stat:nth-child(3)::before { background: linear-gradient(90deg, #f59e0b, #fbbf24); }
    .stat:nth-child(4)::before { background: linear-gradient(90deg, #10b981, #34d399); }
    .stat .stat-icon { font-size: 24px; margin-bottom: 8px; }
    .stat .value { font-size: 30px; font-weight: 800; color: #0f172a; letter-spacing: -0.5px; }
    .stat .label { font-size: 13px; color: #94a3b8; margin-top: 4px; font-weight: 500; }
    @media (max-width: 640px) { .stats { grid-template-columns: repeat(2, 1fr); } }

    /* Upload zone */
    .upload-zone { border: 2px dashed #cbd5e1; border-radius: 16px; padding: 56px 32px; text-align: center; background: #fff; margin-bottom: 28px; transition: all 0.3s cubic-bezier(0.4,0,0.2,1); position: relative; }
    .upload-zone:hover, .upload-zone.dragover { border-color: #6366f1; background: linear-gradient(135deg, #eef2ff, #faf5ff); box-shadow: 0 0 0 4px rgba(99,102,241,0.08); }
    .upload-zone .upload-icon { font-size: 52px; margin-bottom: 16px; display: block; }
    .upload-zone h3 { font-size: 18px; font-weight: 700; color: #1e293b; margin-bottom: 8px; }
    .upload-zone p { color: #64748b; font-size: 14px; margin-bottom: 20px; }

    /* Empty state */
    .empty { text-align: center; padding: 80px 20px; color: #94a3b8; }
    .empty .empty-icon { font-size: 64px; margin-bottom: 20px; opacity: 0.4; display: block; }
    .empty h3 { font-size: 18px; font-weight: 600; color: #64748b; margin-bottom: 8px; }
    .empty p { font-size: 14px; color: #94a3b8; }

    /* Tags */
    .tag { display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: 20px; font-size: 11px; font-weight: 600; letter-spacing: 0.2px; text-transform: uppercase; }
    .tag-public { background: #dcfce7; color: #15803d; }
    .tag-private { background: #f1f5f9; color: #64748b; }

    /* Modal */
    .modal-overlay { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.5); backdrop-filter: blur(4px); z-index: 1000; align-items: center; justify-content: center; }
    .modal-overlay.active { display: flex; }
    .modal { background: #fff; border-radius: 20px; padding: 36px; max-width: 480px; width: 90%; box-shadow: 0 24px 48px rgba(0,0,0,0.15); }
    .modal h2 { font-size: 20px; margin-bottom: 16px; }

    /* Form */
    .form-group { margin-bottom: 16px; }
    .form-group label { display: block; font-size: 13px; font-weight: 600; color: #475569; margin-bottom: 6px; }
    .form-group input, .form-group select { width: 100%; padding: 10px 14px; border: 1px solid #d1d5db; border-radius: 9px; font-size: 14px; font-family: inherit; transition: all 0.15s; }
    .form-group input:focus, .form-group select:focus { outline: none; border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,0.12); }

    /* Section headings */
    .section-title { font-size: 13px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.8px; margin-bottom: 16px; }

    /* Page heading */
    .page-heading { display: flex; align-items: center; gap: 12px; margin-bottom: 28px; }
    .page-heading h1 { font-size: 26px; font-weight: 800; color: #0f172a; letter-spacing: -0.5px; }
    .page-heading .icon { font-size: 28px; }

    /* Footer info */
    .footer-info { text-align: center; padding: 28px 20px; color: #94a3b8; font-size: 12px; border-top: 1px solid #e2e8f0; margin-top: 32px; }
    .footer-info strong { color: #64748b; font-weight: 600; }
  </style>
</head>
<body>
  ${isLogin ? '' : `<div class="header">
    <div class="inner">
      <a href="/" class="brand">
        <div class="brand-icon">\u{1F4C1}</div>
        <span class="brand-name">${APP_NAME}</span>
      </a>
      <nav>
        <a href="/">Files</a>
        <a href="/stats">Stats</a>
      </nav>
      <div class="header-right">
        <a href="/logout" class="logout-btn">Sign Out</a>
      </div>
    </div>
  </div>`}
  <div class="container">${content}</div>
  <script>
    // Drag-and-drop support
    document.addEventListener('DOMContentLoaded', function() {
      var dz = document.getElementById('dropzone');
      if (!dz) return;
      ['dragenter','dragover'].forEach(function(e) {
        dz.addEventListener(e, function(ev) { ev.preventDefault(); dz.classList.add('dragover'); });
      });
      ['dragleave','drop'].forEach(function(e) {
        dz.addEventListener(e, function(ev) { ev.preventDefault(); dz.classList.remove('dragover'); });
      });
      dz.addEventListener('drop', function(ev) {
        var fi = document.getElementById('fileInput');
        if (ev.dataTransfer.files.length > 0 && fi) {
          fi.files = ev.dataTransfer.files;
          fi.form.submit();
        }
      });
      // Mark active nav link
      var links = document.querySelectorAll('.header nav a');
      links.forEach(function(a) {
        if (a.getAttribute('href') === window.location.pathname) a.classList.add('active');
      });
    });
  </script>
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
  const error = req.query.error ? '<div style="background:#fef2f2;color:#dc2626;padding:12px 16px;border-radius:10px;margin-bottom:20px;font-size:14px;font-weight:500;border:1px solid #fecaca;">Invalid password. Please try again.</div>' : '';
  res.send(layout('Login', `
    <div style="max-width:400px;margin:0 auto;padding-top:12vh;">
      <div style="background:#fff;border:1px solid #e2e8f0;border-radius:20px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.08);">
        <div style="height:4px;background:linear-gradient(90deg,#6366f1,#a78bfa,#6366f1);"></div>
        <div style="padding:44px 40px 40px;">
          <div style="text-align:center;margin-bottom:32px;">
            <div style="width:56px;height:56px;background:linear-gradient(135deg,#6366f1,#818cf8);border-radius:16px;display:inline-flex;align-items:center;justify-content:center;font-size:26px;margin-bottom:16px;box-shadow:0 4px 12px rgba(99,102,241,0.25);">\u{1F4C1}</div>
            <h1 style="font-size:24px;font-weight:800;color:#0f172a;letter-spacing:-0.5px;">${APP_NAME}</h1>
            <p style="font-size:14px;color:#94a3b8;margin-top:6px;">Enter your password to continue</p>
          </div>
          ${error}
          <form method="POST" action="/login">
            <div style="margin-bottom:20px;">
              <label style="display:block;font-size:13px;font-weight:600;color:#475569;margin-bottom:7px;">Password</label>
              <input type="password" name="password" placeholder="Enter your password" required autofocus
                style="width:100%;padding:12px 16px;border:1.5px solid #d1d5db;border-radius:10px;font-size:15px;font-family:inherit;box-sizing:border-box;transition:all 0.15s;outline:none;"
                onfocus="this.style.borderColor='#6366f1';this.style.boxShadow='0 0 0 3px rgba(99,102,241,0.12)'"
                onblur="this.style.borderColor='#d1d5db';this.style.boxShadow='none'" />
            </div>
            <button type="submit" style="width:100%;padding:13px;background:linear-gradient(135deg,#6366f1,#4f46e5);color:#fff;border:none;border-radius:10px;font-size:15px;font-weight:600;cursor:pointer;font-family:inherit;transition:all 0.2s;box-shadow:0 2px 8px rgba(99,102,241,0.3);"
              onmouseover="this.style.transform='translateY(-1px)';this.style.boxShadow='0 4px 16px rgba(99,102,241,0.4)'"
              onmouseout="this.style.transform='translateY(0)';this.style.boxShadow='0 2px 8px rgba(99,102,241,0.3)'">
              Sign In
            </button>
          </form>
          <p style="text-align:center;margin-top:20px;font-size:12px;color:#94a3b8;line-height:1.5;">
            Find your password in the Dailey OS dashboard<br>under App Credentials.
          </p>
        </div>
      </div>
    </div>`, true));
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
        <a href="/">Home</a> <span class="sep">/</span> ${folder.split('/').filter(Boolean).map((p, i, arr) => {
          const href = '/' + arr.slice(0, i + 1).join('/');
          return i === arr.length - 1 ? `<strong>${p}</strong>` : `<a href="/?folder=${href}">${p}</a> <span class="sep">/</span>`;
        }).join(' ')}
      </div>`;

    const folderCards = folders.map(f => `
      <a href="/?folder=${f.path}" class="file-card folder-card" style="text-decoration:none;color:inherit;">
        <span class="icon">\u{1F4C1}</span>
        <div class="name">${f.name}</div>
        <div class="meta">Folder</div>
      </a>`).join('');

    const fileCards = files.map(f => `
      <div class="file-card">
        <span class="icon">${getFileIcon(f.mime_type)}</span>
        <div class="name" title="${f.original_name}">${f.original_name}</div>
        <div class="meta">${formatSize(Number(f.size_bytes))} &middot; ${new Date(f.created_at).toLocaleDateString()}</div>
        <div style="margin-top:8px;">${f.is_public ? '<span class="tag tag-public">Public</span>' : '<span class="tag tag-private">Private</span>'}</div>
        <div class="actions">
          <a href="/download/${f.id}" class="btn btn-sm btn-download">\u2B07 Download</a>
          <form method="POST" action="/delete/${f.id}" style="display:inline;" onsubmit="return confirm('Delete this file?')">
            <button class="btn btn-sm btn-danger">\u2715 Delete</button>
          </form>
        </div>
      </div>`).join('');

    const content = files.length === 0 && folders.length === 0 && folder === '/'
      ? `<div class="upload-zone" id="dropzone">
           <span class="upload-icon">\u2601\uFE0F</span>
           <h3>Drop files here to upload</h3>
           <p>or click the button below to browse your files</p>
           <form method="POST" action="/upload" enctype="multipart/form-data" id="uploadForm">
             <input type="hidden" name="folder" value="${folder}">
             <input type="file" name="file" id="fileInput" style="display:none;" onchange="this.form.submit()">
             <button type="button" class="btn" onclick="document.getElementById('fileInput').click()">\u2191 Choose File</button>
           </form>
           <p style="margin-top:12px;font-size:12px;color:#94a3b8;">Maximum file size: 50 MB</p>
         </div>
         <div class="stats">
           <div class="stat"><div class="stat-icon">\u{1F4C4}</div><div class="value">${totalFiles}</div><div class="label">Total Files</div></div>
           <div class="stat"><div class="stat-icon">\u{1F4BE}</div><div class="value">${totalSize}</div><div class="label">Storage Used</div></div>
           <div class="stat"><div class="stat-icon">\u{1F4C1}</div><div class="value">${folders.length}</div><div class="label">Folders</div></div>
           <div class="stat"><div class="stat-icon">\u2601\uFE0F</div><div class="value" style="font-size:16px;word-break:break-all;">${BUCKET}</div><div class="label">S3 Bucket</div></div>
         </div>
         <div class="empty"><span class="empty-icon">\u{1F4C2}</span><h3>No files yet</h3><p>Upload your first file to get started.</p></div>`
      : `<div class="toolbar">
           <form method="POST" action="/upload" enctype="multipart/form-data" id="uploadForm" style="display:flex;gap:8px;align-items:center;">
             <input type="hidden" name="folder" value="${folder}">
             <input type="file" name="file" id="fileInput" style="display:none;" onchange="this.form.submit()">
             <button type="button" class="btn" onclick="document.getElementById('fileInput').click()">\u2191 Upload File</button>
           </form>
           <div style="width:1px;height:28px;background:#e2e8f0;"></div>
           <form method="POST" action="/folders" style="display:flex;gap:8px;align-items:center;">
             <input type="hidden" name="parent_path" value="${folder}">
             <input type="text" name="name" placeholder="New folder name" style="padding:9px 14px;border:1.5px solid #d1d5db;border-radius:9px;font-size:14px;font-family:inherit;transition:all 0.15s;outline:none;" onfocus="this.style.borderColor='#6366f1'" onblur="this.style.borderColor='#d1d5db'" required>
             <button class="btn btn-outline">\u{1F4C1} New Folder</button>
           </form>
           <div style="flex:1;"></div>
           <span style="font-size:13px;color:#94a3b8;font-weight:500;">${totalFiles} files &middot; ${totalSize}</span>
         </div>
         ${breadcrumbs}
         ${files.length === 0 && folders.length === 0 ? '<div class="empty"><span class="empty-icon">\u{1F4C2}</span><h3>This folder is empty</h3><p>Upload a file or create a subfolder to get started.</p></div>' : '<div class="file-grid">' + folderCards + fileCards + '</div>'}`;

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
      <div class="page-heading">
        <span class="icon">\u{1F4CA}</span>
        <h1>Storage Stats</h1>
      </div>
      <div class="stats">
        <div class="stat"><div class="stat-icon">\u{1F4C4}</div><div class="value">${stats.total}</div><div class="label">Total Files</div></div>
        <div class="stat"><div class="stat-icon">\u{1F4BE}</div><div class="value">${formatSize(Number(stats.total_size))}</div><div class="label">Storage Used</div></div>
        <div class="stat"><div class="stat-icon">\u2B07\uFE0F</div><div class="value">${stats.total_downloads}</div><div class="label">Total Downloads</div></div>
        <div class="stat"><div class="stat-icon">\u{1F4C1}</div><div class="value">${folderCount[0].total}</div><div class="label">Folders</div></div>
      </div>

      ${byType.length > 0 ? `
      <div class="section-title">File Type Breakdown</div>
      <div class="card" style="margin-bottom:28px;">
        <table>
          <thead><tr><th>File Type</th><th>Count</th><th>Size</th></tr></thead>
          <tbody>${byType.map(t => `<tr><td style="text-transform:capitalize;font-weight:500;">${t.type || 'unknown'}</td><td>${t.count}</td><td>${formatSize(Number(t.size || 0))}</td></tr>`).join('')}</tbody>
        </table>
      </div>` : ''}

      <div class="section-title">Recent Files</div>
      <div class="card" style="margin-bottom:28px;">
        <table>
          <thead><tr><th>File</th><th>Size</th><th>Folder</th><th>Uploaded</th></tr></thead>
          <tbody>${recentFiles.length > 0 ? recentFiles.map(f => `<tr>
            <td><span style="margin-right:8px;">${getFileIcon(f.mime_type)}</span> <span style="font-weight:500;">${f.original_name}</span></td>
            <td>${formatSize(Number(f.size_bytes))}</td>
            <td><span style="color:#6366f1;font-weight:500;">${f.folder}</span></td>
            <td>${new Date(f.created_at).toLocaleDateString()}</td>
          </tr>`).join('') : '<tr><td colspan="4" style="text-align:center;padding:48px;color:#94a3b8;"><span style="font-size:32px;display:block;margin-bottom:12px;opacity:0.4;">\u{1F4C4}</span>No files uploaded yet</td></tr>'}</tbody>
        </table>
      </div>

      <div class="footer-info">
        Bucket: <strong>${BUCKET}</strong> &middot; Region: <strong>${process.env.S3_REGION || 'auto'}</strong> &middot; Endpoint: <strong>${process.env.S3_ENDPOINT ? 'Connected' : 'Not configured'}</strong>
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

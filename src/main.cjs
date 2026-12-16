const { app, BrowserWindow, dialog, ipcMain, protocol, session } = require('electron');
const { access, mkdir, mkdtemp, readdir, rename, rm, stat } = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { download, exportClip, videoUrl } = require('./media.cjs');

protocol.registerSchemesAsPrivileged([
  { scheme: 'videoget', privileges: { standard: true, secure: true, stream: true, corsEnabled: true } }
]);

const html = join(__dirname, 'index.html');
const page = pathToFileURL(html).href;
let window;
let job;
let clip;
let exporting = false;
let workRoot;

async function tool(name) {
  const file = name + (process.platform === 'win32' ? '.exe' : '');
  if (app.isPackaged) return join(process.resourcesPath, 'bin', file);
  const devFile = join(__dirname, '..', 'resources', 'win-x64', file);
  if (process.platform === 'win32') {
    try { await access(devFile); return devFile; } catch { /* Allow PATH in development. */ }
  }
  return file;
}

function trusted(channel, handler) {
  ipcMain.handle(channel, async (event, input) => {
    if (event.sender !== window?.webContents || event.senderFrame?.url !== page || event.senderFrame.parent) return { ok: false };
    try {
      return { ok: true, value: await handler(input) };
    } catch (error) {
      return { ok: false, message: error.message, detail: error.detail };
    }
  });
}

function safeName(title) {
  const name = String(title).replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim().slice(0, 90).replace(/[. ]+$/, '');
  return (name || 'Clip') + '-clip.mp4';
}

async function removeWork(dir) {
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 }).catch(() => {});
}

async function previewResponse(request) {
  if (!clip || request.url !== clip.url || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 });
  const path = clip.preview;
  const length = (await stat(path)).size;
  const headers = {
    'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*'
  };
  const range = request.headers.get('range');
  let start = 0;
  let end = length - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + length } });
    start = match[1] ? Number(match[1]) : Math.max(0, length - Number(match[2]));
    if (match[1] && match[2]) end = Math.min(end, Number(match[2]));
    if (start >= length || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + length } });
    headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + length;
  }
  headers['Content-Length'] = String(end - start + 1);
  const stream = request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(path, { start, end }));
  return new Response(stream, { status: range ? 206 : 200, headers });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });

  app.whenReady().then(async () => {
    workRoot = join(app.getPath('userData'), 'work');
    await mkdir(workRoot, { recursive: true });
    for (const name of await readdir(workRoot)) {
      if (name.startsWith('clip-')) await removeWork(join(workRoot, name));
    }
    protocol.handle('videoget', previewResponse);
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    window = new BrowserWindow({
      width: 1140, height: 820, minWidth: 770, minHeight: 690, backgroundColor: '#101118', autoHideMenuBar: true,
      webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false }
    });
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-attach-webview', (event) => event.preventDefault());
    window.on('close', (event) => {
      if (exporting) event.preventDefault();
      else job?.abort();
    });

    trusted('clip:download', async (input) => {
      if (job || exporting) throw new Error('Ya hay una operación en curso.');
      const url = videoUrl(input);
      const controller = new AbortController();
      job = controller;
      let dir;
      try {
        dir = await mkdtemp(join(workRoot, 'clip-'));
        const tools = {
          ytdlp: await tool('yt-dlp'), ffmpeg: await tool('ffmpeg'), ffprobe: await tool('ffprobe'),
          deno: app.isPackaged || process.platform === 'win32' ? await tool('deno') : process.env.VIDEOGET_DENO
        };
        const result = await download(tools, url, dir, {
          signal: controller.signal,
          progress: (state) => {
            if (!window?.isDestroyed()) window?.webContents.send('clip:progress', state);
          }
        });
        const previous = clip;
        clip = { ...result, dir, url: 'videoget://media/' + randomUUID() };
        void removeWork(previous?.dir);
        return { url: clip.url, title: clip.title, duration: clip.duration };
      } catch (error) {
        await removeWork(dir);
        throw error;
      } finally {
        job = null;
      }
    });
    trusted('clip:cancel', () => job?.abort());
    trusted('clip:export', async ({ start, audio } = {}) => {
      if (!clip || job || exporting || !Number.isFinite(start)) throw new Error('Elegí un video y un punto de inicio válidos.');
      exporting = true;
      let partial;
      try {
        const choice = await dialog.showSaveDialog(window, {
          title: 'Guardar clip', defaultPath: join(app.getPath('videos'), safeName(clip.title)),
          filters: [{ name: 'Video MP4', extensions: ['mp4'] }]
        });
        if (choice.canceled || !choice.filePath) return null;
        const output = /\.mp4$/i.test(choice.filePath) ? choice.filePath : choice.filePath + '.mp4';
        partial = output + '.' + randomUUID() + '.part';
        await exportClip(await tool('ffmpeg'), clip.preview, partial, clip.duration, start, audio);
        await rename(partial, output);
        return output;
      } finally {
        if (partial) await rm(partial, { force: true }).catch(() => {});
        exporting = false;
      }
    });
    await window.loadFile(html);
  }).catch((error) => {
    dialog.showErrorBox('VideoGet', error.message);
    app.quit();
  });
}

app.on('window-all-closed', () => app.quit());

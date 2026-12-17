const { spawn } = require('node:child_process');
const { readdir, rename, rm } = require('node:fs/promises');
const { join } = require('node:path');

const CLIP_SECONDS = 5;
const platforms = ['youtube.com', 'youtu.be', 'instagram.com', 'tiktok.com', 'twitter.com', 'x.com'];

function videoUrl(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error('Pegá un enlace de video válido.');
  }
  const supported = platforms.some((host) => url.hostname === host || url.hostname.endsWith('.' + host));
  if (url.protocol !== 'https:' || !supported || url.username || url.password || url.port) {
    throw new Error('Usá un enlace HTTPS de TikTok, Instagram, YouTube, X o Twitter.');
  }
  url.hash = '';
  return url.href;
}

function run(binary, args, { signal, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true, shell: false, signal, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let partial = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      if (!onLine) {
        stdout = (stdout + chunk).slice(-131072);
        return;
      }
      const lines = (partial + chunk).split(/\r?\n/);
      partial = lines.pop();
      for (const line of lines) onLine(line);
    });
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-12000);
    });
    let spawnError;
    child.once('error', (error) => { spawnError = error; });
    child.once('close', (code) => {
      if (signal?.aborted) return reject(new Error('Descarga cancelada.'));
      if (spawnError) {
        const message = spawnError.code === 'ENOENT' ? 'Falta una herramienta de video en esta instalación.' : 'No se pudo iniciar la herramienta de video.';
        return reject(Object.assign(new Error(message), { detail: spawnError.message }));
      }
      if (code !== 0) return reject(Object.assign(new Error('La herramienta de video devolvió un error.'), { detail: stderr.trim() }));
      if (partial) onLine?.(partial);
      return resolve(stdout);
    });
  });
}

async function probe(ffprobe, file, signal) {
  const output = await run(ffprobe, [
    '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,duration,pix_fmt:format=duration,format_name',
    '-of', 'json', file
  ], { signal });
  const metadata = JSON.parse(output);
  const video = metadata.streams?.find((stream) => stream.codec_type === 'video');
  const audio = metadata.streams?.find((stream) => stream.codec_type === 'audio');
  const duration = Number(video?.duration ?? metadata.format?.duration);
  if (!video || !audio || !Number.isFinite(duration) || duration <= 0) {
    throw new Error('El enlace tiene que contener un video con sonido y una duración válida.');
  }
  return { duration, video, audio, format: metadata.format.format_name };
}

const encode = [
  '-map', '0:v:0', '-map', '0:a:0', '-sn', '-dn',
  '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
  '-preset', 'fast', '-crf', '20', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart'
];

async function download(tools, url, work, { signal, progress }) {
  let title = 'Clip';
  const args = [
    '--ignore-config', '--no-playlist', '--progress', '--newline', '--no-mtime',
    '--ffmpeg-location', tools.ffmpeg,
    '--progress-template', 'download:p:%(progress._percent_str)s',
    '--print', 'after_move:t:%(title)j',
    '-f', 'bv[height<=720][ext=mp4][vcodec^=avc1]+ba[ext=m4a]/b[height<=720][ext=mp4][vcodec^=avc1]/bv[height<=720]+ba/b[height<=720]/bv+ba/b',
    '--merge-output-format', 'mp4/mkv', '-o', join(work, 'source.%(ext)s')
  ];
  if (tools.deno) args.push('--js-runtimes', 'deno:' + tools.deno);
  try {
    await run(tools.ytdlp, [...args, '--', videoUrl(url)], {
      signal,
      onLine(line) {
        if (line.startsWith('p:')) {
          const percent = Number.parseFloat(line.slice(2));
          if (Number.isFinite(percent)) progress({ percent });
        }
        if (line.startsWith('t:')) {
          try { title = JSON.parse(line.slice(2)); } catch { /* Keep the fallback title. */ }
        }
      }
    });
  } catch (error) {
    if (error.detail && !signal.aborted && !error.detail.includes('ENOENT')) {
      error.message = 'No se pudo descargar este video. Verificá que sea público y esté disponible.';
    }
    throw error;
  }
  const source = (await readdir(work)).find((name) => /^source\.[a-z0-9]+$/i.test(name));
  if (!source) throw new Error('La descarga terminó sin generar un archivo de video.');
  const input = join(work, source);
  const preview = join(work, 'preview.mp4');
  progress({ preparing: true });
  const info = await probe(tools.ffprobe, input, signal);
  if (info.format.split(',').includes('mp4') && info.video.codec_name === 'h264' && info.video.pix_fmt === 'yuv420p' && info.audio.codec_name === 'aac') {
    await rename(input, preview);
  } else {
    await run(tools.ffmpeg, ['-nostdin', '-loglevel', 'error', '-i', input, ...encode, preview], { signal });
    await rm(input);
  }
  const { duration } = await probe(tools.ffprobe, preview, signal);
  return { preview, duration, title };
}

function selection(duration, requestedStart) {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(requestedStart)) {
    throw new Error('Elegí un punto de inicio válido.');
  }
  const length = Math.min(CLIP_SECONDS, duration);
  const start = Math.max(0, Math.min(requestedStart, duration - length));
  return { start, length };
}

function exportClip(ffmpeg, input, output, duration, requestedStart, audio = { volume: 100, saturate: false }) {
  const { start, length } = selection(duration, requestedStart);
  if (!Number.isInteger(audio?.volume) || audio.volume < 0 || audio.volume > 4000 || typeof audio.saturate !== 'boolean') {
    throw new Error('Elegí un volumen entre 0 % y 4000 %.');
  }
  const filters = [`volume=${audio.volume / 100}`];
  if (audio.saturate) filters.push('asoftclip=type=tanh');
  return run(ffmpeg, [
    '-nostdin', '-loglevel', 'error', '-y', '-ss', start.toFixed(6), '-i', input,
    '-t', length.toFixed(6), ...encode, '-af', filters.join(','), '-r', '30', '-f', 'mp4', output
  ]);
}

module.exports = { CLIP_SECONDS, download, exportClip, probe, selection, videoUrl };

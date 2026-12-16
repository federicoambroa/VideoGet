import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const destination = fileURLToPath(new URL('../resources/win-x64/', import.meta.url));
const dependencies = [
  { repo: 'yt-dlp/yt-dlp', release: 'latest', asset: 'yt-dlp.exe', files: ['yt-dlp.exe'] },
  { repo: 'yt-dlp/FFmpeg-Builds', release: 'tags/latest', asset: 'ffmpeg-master-latest-win64-gpl.zip', files: ['ffmpeg.exe', 'ffprobe.exe'] },
  { repo: 'denoland/deno', release: 'latest', asset: 'deno-x86_64-pc-windows-msvc.zip', files: ['deno.exe'] }
];
const temp = await mkdtemp(join(tmpdir(), 'videoget-build-'));

async function get(url, accept) {
  const response = await fetch(url, { headers: { Accept: accept, 'User-Agent': 'videoget-build' } });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' al descargar ' + url);
  return response;
}

async function find(dir, filename) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === filename.toLowerCase()) return path;
    if (entry.isDirectory()) {
      const found = await find(path, filename);
      if (found) return found;
    }
  }
}

async function download(dep) {
  const api = 'https://api.github.com/repos/' + dep.repo + '/releases/';
  const release = await (await get(api + dep.release, 'application/vnd.github+json')).json();
  const asset = release.assets.find((item) => item.name === dep.asset);
  const expectedHash = asset?.digest?.match(/^sha256:([a-f0-9]{64})$/i)?.[1];
  if (!expectedHash) throw new Error('GitHub no publicó el SHA-256 de ' + dep.asset);
  const source = join(temp, dep.asset);
  const response = await get(asset.url, 'application/octet-stream');
  await pipeline(Readable.fromWeb(response.body), createWriteStream(source));
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(source)) hash.update(chunk);
  if (hash.digest('hex') !== expectedHash) throw new Error('El SHA-256 no coincide para ' + dep.asset);
  console.log(dep.asset + ' verificado.');
  if (dep.asset.endsWith('.zip')) {
    const dir = join(temp, dep.asset + '-files');
    await mkdir(dir);
    const windows = process.platform === 'win32';
    const cmd = windows ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'unzip';
    const args = windows ? ['-xf', source, '-C', dir] : ['-q', source, '-d', dir];
    const result = spawnSync(cmd, args, { stdio: 'inherit' });
    if (result.status !== 0) throw new Error('No se pudo descomprimir ' + dep.asset);
    for (const name of dep.files) {
      const path = await find(dir, name);
      if (!path) throw new Error('No se encontró ' + name);
      await copyFile(path, join(destination, name));
    }
    const license = await find(dir, 'LICENSE.txt') || await find(dir, 'LICENSE') || await find(dir, 'COPYING.GPLv3');
    if (license) await copyFile(license, join(destination, dep.repo.split('/')[1] + '-LICENSE.txt'));
  } else {
    await copyFile(source, join(destination, dep.asset));
  }
  return dep.repo + ' ' + release.tag_name + '\n' + release.html_url + '\nCódigo fuente: ' + release.tarball_url + '\nSHA-256: ' + expectedHash;
}

try {
  await mkdir(destination, { recursive: true });
  const record = join(destination, 'third-party.txt');
  let complete = false;
  if (!process.argv.includes('--refresh')) {
    try {
      await readFile(record, 'utf8');
      for (const name of dependencies.flatMap((dep) => dep.files)) await access(join(destination, name));
      complete = true;
    } catch { /* Download the complete set if any component is absent. */ }
  }
  if (!complete) {
    await rm(record, { force: true });
    const results = await Promise.allSettled(dependencies.map(download));
    const failure = results.find((item) => item.status === 'rejected');
    if (failure) throw failure.reason;
    const notices = [
      'yt-dlp y componentes incluidos: https://github.com/yt-dlp/yt-dlp/blob/master/THIRD_PARTY_LICENSES.txt',
      'FFmpeg (build GPL) y fuente de los builds: https://github.com/yt-dlp/FFmpeg-Builds',
      'Deno (MIT) y componentes incluidos: https://github.com/denoland/deno/blob/main/LICENSE.md'
    ];
    await writeFile(record, [...notices, ...results.map((item) => item.value)].join('\n\n') + '\n');
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}

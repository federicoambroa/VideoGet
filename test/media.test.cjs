const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { exportClip, selection, videoUrl } = require('../src/media.cjs');

test('acepta los enlaces de las cinco plataformas y rechaza orígenes ajenos', () => {
  const urls = [
    'https://vm.tiktok.com/example/',
    'https://www.instagram.com/reel/example/',
    'https://youtu.be/example',
    'https://www.youtube.com/shorts/example',
    'https://x.com/user/status/123',
    'https://twitter.com/user/status/123'
  ];
  for (const url of urls) assert.equal(videoUrl(url), url);
  for (const url of ['file:///tmp/media', 'http://youtu.be/example', 'https://x.com.evil.example/video', 'https://x.com@evil.example/video']) {
    assert.throws(() => videoUrl(url));
  }
});

test('selecciona cinco segundos y limita el recorte al final del video', () => {
  assert.deepEqual(selection(12, 3.4), { start: 3.4, length: 5 });
  assert.deepEqual(selection(12, 11), { start: 7, length: 5 });
  assert.deepEqual(selection(2.5, 1), { start: 0, length: 2.5 });
  assert.throws(() => selection(12, NaN));
});

test('rechaza volúmenes fuera del rango de 0 % a 4000 %', () => {
  for (const volume of [-1, 4001, 100.5, NaN, Infinity, '4000']) {
    assert.throws(
      () => exportClip('ffmpeg', 'source.mp4', 'clip.mp4', 8, 0, { volume, saturate: false }),
      /Elegí un volumen entre 0 % y 4000 %/
    );
  }
});

const binaryDir = process.env.VIDEOGET_TEST_BIN_DIR;
const ext = process.platform === 'win32' ? '.exe' : '';
const ffmpeg = binaryDir ? join(binaryDir, 'ffmpeg' + ext) : 'ffmpeg';
const ffprobe = binaryDir ? join(binaryDir, 'ffprobe' + ext) : 'ffprobe';
let mediaAvailable = true;
try {
  for (const tool of [ffmpeg, ffprobe]) execFileSync(tool, ['-version'], { stdio: 'ignore' });
} catch {
  mediaAvailable = false;
}

function rms(file) {
  const pcm = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-ss', '0.2', '-t', '0.5', '-vn', '-f', 'f32le', '-']);
  let sumOfSquares = 0;
  for (let offset = 0; offset < pcm.length; offset += 4) sumOfSquares += pcm.readFloatLE(offset) ** 2;
  return Math.sqrt(sumOfSquares / (pcm.length / 4));
}

test('exporta cinco segundos desde el punto elegido con video H.264 y audio AAC', {
  skip: !mediaAvailable && 'Requiere ffmpeg y ffprobe'
}, async () => {
  const work = await mkdtemp(join(tmpdir(), 'videoget-test-'));
  try {
    const source = join(work, 'source.mp4');
    const output = join(work, 'clip.mp4');
    execFileSync(ffmpeg, [
      '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=160x100:r=30:d=8',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=8',
      '-vf', 'drawbox=color=blue:t=fill:enable=gte(t\\,2)', '-c:v', 'libx264', '-c:a', 'aac', source
    ]);
    await exportClip(ffmpeg, source, output, 8, 3);
    const data = JSON.parse(execFileSync(ffprobe, [
      '-v', 'error', '-show_entries', 'stream=codec_name,codec_type,duration:format=duration',
      '-of', 'json', output
    ]));
    assert.equal(Number(data.format.duration), 5);
    assert.equal(data.streams.find((stream) => stream.codec_type === 'video').codec_name, 'h264');
    assert.equal(data.streams.find((stream) => stream.codec_type === 'audio').codec_name, 'aac');
    const pixel = execFileSync(ffmpeg, ['-v', 'error', '-i', output, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    assert.ok(pixel[2] > 200 && pixel[0] < 30, 'El primer frame proviene del segmento azul');

    const amplified = join(work, 'clip-amplified.mp4');
    const saturated = join(work, 'clip-saturated.mp4');
    await exportClip(ffmpeg, source, amplified, 8, 3, { volume: 400, saturate: false });
    await exportClip(ffmpeg, source, saturated, 8, 3, { volume: 400, saturate: true });
    const originalLevel = rms(output);
    const amplifiedLevel = rms(amplified);
    const saturatedLevel = rms(saturated);
    assert.ok(amplifiedLevel > originalLevel * 3.5, 'El control de volumen amplifica el audio');
    assert.ok(saturatedLevel < amplifiedLevel * 0.98 && saturatedLevel > originalLevel * 3, `La saturación comprime la señal amplificada (${saturatedLevel} frente a ${amplifiedLevel})`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('exporta con volumen de 4000 % con y sin saturación', {
  skip: !mediaAvailable && 'Requiere ffmpeg y ffprobe'
}, async () => {
  const work = await mkdtemp(join(tmpdir(), 'videoget-volume-test-'));
  try {
    const source = join(work, 'quiet-source.mp4');
    const original = join(work, 'clip-original.mp4');
    execFileSync(ffmpeg, [
      '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=160x100:r=30:d=6',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6,volume=0.01',
      '-c:v', 'libx264', '-c:a', 'aac', source
    ]);
    await exportClip(ffmpeg, source, original, 6, 0);
    const originalLevel = rms(original);
    assert.ok(originalLevel > 0, 'El video de prueba tiene audio');
    for (const saturate of [false, true]) {
      const output = join(work, 'clip-4000-' + saturate + '.mp4');
      await exportClip(ffmpeg, source, output, 6, 0, { volume: 4000, saturate });
      const amplification = rms(output) / originalLevel;
      assert.ok(amplification > 38 && amplification < 42, `4000 % amplifica el audio 40 veces (saturación: ${saturate}, ganancia: ${amplification})`);
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

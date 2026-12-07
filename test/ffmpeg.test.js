const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { buildCutArgs, resolveOnPath } = require('../lib/cut');

const ffmpeg = resolveOnPath('ffmpeg');
const ffprobe = resolveOnPath('ffprobe');
const canRun = Boolean(ffmpeg && ffprobe);

function run(binary, args) {
  const result = spawnSync(binary, args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${path.basename(binary)} falhou: ${result.stderr}`);
  }
  return result.stdout;
}

test('cuts a real video with the generated ffmpeg args', { skip: !canRun, timeout: 60000 }, async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'video-cutter-'));
  const input = path.join(folder, 'source.mp4');
  const output = path.join(folder, 'cut.mp4');

  run(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
    '-t', '3',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest',
    input
  ]);

  const args = buildCutArgs({ input, output, start: 0.5, end: 2 });
  run(ffmpeg, args);

  const probe = JSON.parse(
    run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', output])
  );
  const duration = Number(probe.format.duration);
  assert.ok(Math.abs(duration - 1.5) < 0.15, `duração inesperada: ${duration}`);
  assert.ok((await fs.stat(output)).size > 0);

  await fs.rm(folder, { recursive: true, force: true });
});

test('fast copy produces a playable cut', { skip: !canRun, timeout: 60000 }, async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'video-cutter-'));
  const input = path.join(folder, 'source.mp4');
  const output = path.join(folder, 'copy.mkv');

  run(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24',
    '-t', '3',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    input
  ]);

  run(ffmpeg, buildCutArgs({ input, output, start: 0.5, end: 2, fastCopy: true }));

  const probe = JSON.parse(
    run(ffprobe, ['-v', 'error', '-show_entries', 'format=format_name,duration', '-of', 'json', output])
  );
  assert.equal(probe.format.format_name.split(',')[0], 'matroska');
  assert.ok(Number(probe.format.duration) > 0);

  await fs.rm(folder, { recursive: true, force: true });
});

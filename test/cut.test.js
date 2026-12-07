const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  isVideoFile,
  sanitizeBaseName,
  formatClock,
  parseClock,
  formatStamp,
  buildCutArgs,
  uniqueOutputPath
} = require('../lib/cut');

test('parseClock understands seconds, mm:ss and h:mm:ss', () => {
  assert.equal(parseClock('90'), 90);
  assert.equal(parseClock('0:05.250'), 5.25);
  assert.equal(parseClock('1:02:03.5'), 3723.5);
  assert.equal(parseClock('01:02,750'), 62.75);
  assert.equal(parseClock('  12.5  '), 12.5);
});

test('parseClock rejects invalid input', () => {
  assert.equal(parseClock(''), null);
  assert.equal(parseClock('abc'), null);
  assert.equal(parseClock('1:2:3:4'), null);
  assert.equal(parseClock('1::2'), null);
  assert.equal(parseClock('-5'), null);
});

test('formatClock pads msec and adds hours when needed', () => {
  assert.equal(formatClock(0), '0:00.000');
  assert.equal(formatClock(65.25), '1:05.250');
  assert.equal(formatClock(3723.5), '1:02:03.500');
  assert.equal(formatClock(12.3456), '0:12.346');
});

test('formatClock and parseClock round-trip', () => {
  for (const value of [0, 1.234, 59.999, 60, 3599.5, 3600.25, 7322.125]) {
    const parsed = parseClock(formatClock(value));
    assert.ok(Math.abs(parsed - value) < 0.001, `${value} -> ${parsed}`);
  }
});

test('formatStamp builds filename-safe timestamps', () => {
  assert.equal(formatStamp(12.345), '0m12s345');
  assert.equal(formatStamp(3723.5), '1h02m03s500');
});

test('sanitizeBaseName strips unsafe characters and extensions', () => {
  assert.equal(sanitizeBaseName('  a/b:c*? "d"  '), 'a b c d');
  assert.equal(sanitizeBaseName('clip.mp4'), 'clip');
  assert.equal(sanitizeBaseName('....hidden'), 'hidden');
  assert.equal(sanitizeBaseName(''), 'clip');
  assert.equal(sanitizeBaseName('a'.repeat(300)).length, 120);
});

test('isVideoFile matches video extensions case-insensitively', () => {
  assert.equal(isVideoFile('/tmp/a.MOV'), true);
  assert.equal(isVideoFile('/tmp/a.mkv'), true);
  assert.equal(isVideoFile('/tmp/a.txt'), false);
  assert.equal(isVideoFile('/tmp/a'), false);
});

test('buildCutArgs re-encodes with accurate seek by default', () => {
  const args = buildCutArgs({
    input: '/tmp/in.mov',
    output: '/tmp/out.mp4',
    start: 1.5,
    end: 4.75
  });

  assert.deepEqual(args.slice(0, 10), [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-ss', '1.5', '-i', '/tmp/in.mov', '-t'
  ]);
  assert.equal(args[10], '3.25');
  assert.ok(args.includes('libx264'));
  assert.ok(args.includes('aac'));
  assert.ok(args.includes('+faststart'));
  assert.equal(args[args.length - 1], '/tmp/out.mp4');
  assert.equal(args[args.length - 4], '-progress');
  assert.equal(args[args.length - 3], 'pipe:1');
  assert.equal(args[args.length - 2], '-nostats');
});

test('buildCutArgs with fastCopy copies streams and skips mp4 flags for mkv', () => {
  const args = buildCutArgs({
    input: '/tmp/in.mp4',
    output: '/tmp/out.mkv',
    start: 0,
    end: 2,
    fastCopy: true
  });

  assert.ok(args.includes('copy'));
  assert.ok(args.includes('make_zero'));
  assert.ok(!args.includes('libx264'));
  assert.ok(!args.includes('+faststart'));
});

test('uniqueOutputPath avoids overwriting existing files', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'video-cutter-'));
  const first = path.join(folder, 'Corte.mp4');
  await fs.writeFile(first, 'x');

  assert.equal(await uniqueOutputPath(folder, 'Corte', '.mp4'), path.join(folder, 'Corte (2).mp4'));
  await fs.writeFile(path.join(folder, 'Corte (2).mp4'), 'x');
  assert.equal(await uniqueOutputPath(folder, 'Corte', '.mp4'), path.join(folder, 'Corte (3).mp4'));

  await fs.rm(folder, { recursive: true, force: true });
});

// La cola que se guarda al cerrar la app y vuelve al abrirla: `npm test`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeQueue, encodeQueue, needsNewWindow, SAVED_BEFORE, SAVED_MAX } from '../src/player/savedQueue.ts';

const song = (i, extra = {}) => ({ id: `s${i}`, title: `Canción ${i}`, artist: 'Artista', seq: i, ...extra });
const queue = (n) => Array.from({ length: n }, (_, i) => song(i));
const roundTrip = (file, pos, source = 'nav:luis') => decodeQueue(JSON.parse(JSON.stringify(file)), JSON.parse(JSON.stringify(pos)), source);

test('guarda y recupera la cola, la canción y el segundo', () => {
  const q = [song(0, { album: 'Disco', coverArt: 'al-1', duration: 200, albumId: 'a1', artistId: 'r1' }), song(1, { streamUrl: 'https://x/ep.mp3' })];
  const back = roundTrip(encodeQueue('nav:luis', q, 1), { source: 'nav:luis', index: 1, positionMs: 61000, shuffle: true });
  assert.deepEqual(back.songs, q);
  assert.equal(back.index, 1);
  assert.equal(back.positionMs, 61000);
  assert.equal(back.shuffle, true);
});

test('compacta: sin nombres de campo por canción', () => {
  const text = JSON.stringify(encodeQueue('k', queue(3), 0));
  assert.ok(!text.includes('"title"'));
});

test('de otra fuente (otra cuenta o el modo local) no se recupera', () => {
  assert.equal(roundTrip(encodeQueue('nav:luis', queue(2), 0), { source: 'nav:luis', index: 0, positionMs: 0 }, 'local'), null);
});

test('una cola enorme guarda solo el tramo alrededor de la que suena', () => {
  const big = queue(2000);
  const file = encodeQueue('k', big, 1500);
  assert.equal(file.rows.length, SAVED_MAX);
  assert.equal(file.start, 1500 - SAVED_BEFORE);
  const back = roundTrip(file, { source: 'k', index: 1500, positionMs: 5 }, 'k');
  assert.equal(back.songs[back.index].id, 's1500');
  assert.equal(needsNewWindow(2000, file.start, 1500), false);
  assert.equal(needsNewWindow(2000, file.start, file.start + SAVED_MAX - 5), true);
});

test('archivo dañado o posición perdida', () => {
  assert.equal(decodeQueue(null, null, 'k'), null);
  assert.equal(decodeQueue({ v: 1, source: 'k', start: 0, rows: [[1, 2]] }, null, 'k'), null);
  const back = decodeQueue(encodeQueue('k', queue(3), 0), 'basura', 'k');
  assert.equal(back.index, 0);
  assert.equal(back.positionMs, 0);
});

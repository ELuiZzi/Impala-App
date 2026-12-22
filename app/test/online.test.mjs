// Canciones guardadas sin descargar y su mezcla con las de la fuente: `npm test`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyState, merge, removeAt, searchOnline, split, swapId, tidy } from '../src/online/state.ts';

const list = (base, slots) => merge(base, slots, (id) => id);
const song = (id, extra = {}) => ({ id, title: `Canción ${id}`, ...extra });

test('separar y volver a mezclar deja la misma lista', () => {
  for (const ids of [[], ['a'], ['yt:1'], ['yt:1', 'a', 'yt:2', 'yt:3', 'b'], ['a', 'b', 'yt:1'], ['yt:1', 'yt:1', 'a']]) {
    const { base, slots } = split(ids);
    assert.deepEqual(list(base, slots), ids);
  }
});

test('si la fuente cambió por su cuenta, no se pierde ninguna', () => {
  const { slots } = split(['a', 'b', 'yt:1', 'c', 'yt:2']);
  assert.deepEqual(list(['a'], slots), ['a', 'yt:1', 'yt:2']);
  assert.deepEqual(list(['a', 'b', 'c', 'd'], slots), ['a', 'b', 'yt:1', 'c', 'yt:2', 'd']);
  assert.deepEqual(merge(['a'], slots, () => null), ['a'], 'sin datos no se muestra');
});

test('quitar por posición: cada una de su sitio', () => {
  const ids = ['yt:1', 'a', 'yt:2', 'b', 'a'];
  const { base, slots } = split(ids);
  for (const drop of [[0], [1], [4], [0, 1, 2], [1, 3, 4], [0, 1, 2, 3, 4], []]) {
    const left = removeAt(base.length, slots, drop);
    const baseLeft = base.filter((_, i) => !left.baseIndexes.includes(i));
    assert.deepEqual(list(baseLeft, left.slots), ids.filter((_, i) => !drop.includes(i)), JSON.stringify(drop));
  }
});

test('la descargada ocupa el sitio de la guardada, sin duplicarse', () => {
  assert.deepEqual(swapId(['a', 'yt:1', 'b'], 'yt:1', 'n'), ['a', 'n', 'b']);
  assert.deepEqual(swapId(['yt:1', 'a', 'yt:1'], 'yt:1', 'n'), ['n', 'a', 'n']);
  assert.deepEqual(swapId(['n', 'yt:1', 'yt:2'], 'yt:1', 'n'), ['n', 'yt:2']);
  assert.deepEqual(swapId(['a'], 'yt:1', 'n'), ['a']);
});

test('se olvidan los datos de lo que ya no está en ningún sitio', () => {
  const known = { 'yt:3': song('yt:3') };
  const state = tidy(
    {
      songs: { 'yt:1': song('yt:1'), 'yt:2': song('yt:2') },
      library: {},
      favorites: { 'yt:1': '2026-01-01', 'yt:9': '2026-01-01' },
      playlists: { p: [{ id: 'yt:3', at: 0 }], q: [{ id: 'yt:9', at: 0 }], r: [] },
    },
    (id) => known[id],
  );
  assert.deepEqual(Object.keys(state.songs).sort(), ['yt:1', 'yt:3']);
  assert.deepEqual(state.favorites, { 'yt:1': '2026-01-01' });
  assert.deepEqual(state.playlists, { p: [{ id: 'yt:3', at: 0 }] });
});

test('buscar: sin texto solo la biblioteca; con texto, todas y sin acentos', () => {
  const state = { ...emptyState(), songs: { 'yt:1': song('yt:1', { title: 'Corazón', artist: 'Ana' }), 'yt:2': song('yt:2', { title: 'Otra' }) }, library: { 'yt:2': 'x' } };
  assert.deepEqual(searchOnline(state, ' ').map((s) => s.id), ['yt:2']);
  assert.deepEqual(searchOnline(state, 'corazon ana').map((s) => s.id), ['yt:1']);
  assert.deepEqual(searchOnline(state, 'nada'), []);
});

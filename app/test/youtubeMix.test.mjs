// La cola que sigue a una canción de YouTube elegida en el buscador: `npm test`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMix, mainArtist, MIX_MAX } from '../src/player/youtubeMix.ts';

const song = (id, title, artist) => ({ kind: 'song', id, title, artist, album: null, explicit: false, channel: null, durationSec: 200, views: null, thumbnail: '' });
const seed = song('seed', 'Let It Happen', 'Tame Impala');

test('primero 3 del artista y luego 2 de la radio por cada una del artista', () => {
  const artist = ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => song(id, `Canción ${id}`, 'Tame Impala'));
  const radio = ['r1', 'r2', 'r3', 'r4', 'r5'].map((id) => song(id, `Canción ${id}`, 'MGMT'));
  assert.deepEqual(
    buildMix(seed, artist, radio).map((r) => r.id),
    ['a1', 'a2', 'a3', 'r1', 'r2', 'a4', 'r3', 'r4', 'a5', 'r5'],
  );
});

test('las del artista que trae la radio cuentan como del artista; sin repetir la semilla ni otra versión', () => {
  const artist = [song('a1', 'The Less I Know The Better', 'Tame Impala'), song('dup', 'Let It Happen (Live)', 'Tame Impala')];
  const radio = [song('seed', 'Let It Happen', 'Tame Impala'), song('r1', 'Electric Feel', 'MGMT'), song('ra', 'Borderline', 'Tame Impala'), song('a1', 'The Less I Know The Better', 'Tame Impala')];
  assert.deepEqual(buildMix(seed, artist, radio).map((r) => r.id), ['a1', 'ra', 'r1']);
});

test('invitados: el artista principal es el primero', () => {
  assert.equal(mainArtist('Daft Punk, Pharrell Williams'), 'daft punk');
  assert.equal(mainArtist('Calvin Harris feat. Rihanna'), 'calvin harris');
  const mix = buildMix(song('s', 'Get Lucky', 'Daft Punk, Pharrell Williams'), [], [song('x', 'One More Time', 'Daft Punk'), song('y', 'Happy', 'Pharrell Williams')]);
  assert.deepEqual(mix.map((r) => r.id), ['x', 'y']);
});

test('sin artista ni radio no se rompe; nunca más de MIX_MAX', () => {
  assert.deepEqual(buildMix(seed, [], []), []);
  const many = Array.from({ length: 100 }, (_, i) => song(`r${i}`, `Canción ${i}`, `Otro ${i}`));
  assert.equal(buildMix(seed, [], many).length, MIX_MAX);
});

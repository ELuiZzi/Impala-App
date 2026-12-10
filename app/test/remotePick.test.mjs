// Qué suena con "pon <texto>" (órdenes externas, p. ej. el asistente de voz): `npm test`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalize, pickByArtist, pickRemote, remoteKind, splitByArtist } from '../src/player/remotePick.ts';

const song = (id, title, artist = 'Tame Impala', album = 'Currents') => ({ id, title, artist, album });
const found = {
  playlists: [{ id: 'p1', name: 'Para correr', songCount: 3, duration: 600 }],
  artists: [{ id: 'a1', name: 'Tame Impala' }],
  albums: [
    { id: 'al1', name: 'Currents', artist: 'Tame Impala' },
    { id: 'al2', name: 'The Slow Rush', artist: 'Tame Impala' },
  ],
  songs: [song('s1', 'Let It Happen'), song('s2', 'The Less I Know the Better'), song('s3', 'Borderline', 'Tame Impala', 'The Slow Rush')],
};

test('normaliza acentos, signos y mayúsculas', () => {
  assert.equal(normalize('  Beyoncé — Crazy in Love! '), 'beyonce crazy in love');
  assert.equal(remoteKind('Álbum'), 'album');
  assert.equal(remoteKind('canción'), 'cancion');
  assert.equal(remoteKind('lo que sea'), undefined);
});

test('nombre exacto: artista, álbum, canción y playlist', () => {
  assert.equal(pickRemote('tame impala', found)?.kind, 'artista');
  assert.equal(pickRemote('currents', found)?.item.id, 'al1');
  assert.equal(pickRemote('the less i know the better', found)?.item.id, 's2');
  assert.equal(pickRemote('para correr', found)?.kind, 'playlist');
});

test('parecido por palabras completas', () => {
  assert.equal(pickRemote('slow rush', found)?.item.id, 'al2');
  assert.equal(pickRemote('borderline de tame impala', found)?.kind, 'artista');
});

test('"X de Y": canción o álbum de un artista', () => {
  assert.deepEqual(splitByArtist('Hijo de la Luna de Mecano'), [
    ['hijo de la luna', 'mecano'],
    ['hijo', 'la luna de mecano'],
  ]);
  assert.deepEqual(splitByArtist('de nada'), []);
  assert.equal(pickByArtist('borderline', 'tame impala', found)?.item.id, 's3');
  assert.equal(pickByArtist('currents', 'tame impala', found)?.kind, 'album');
  assert.equal(pickByArtist('borderline', 'otro artista', found), null);
});

test('el tipo forzado manda', () => {
  assert.equal(pickRemote('tame impala', found, 'cancion')?.kind, 'cancion');
  assert.equal(pickRemote('tame impala', found, 'album')?.item.id, 'al1');
});

test('sin coincidencias de nombre: lo que trajo la búsqueda', () => {
  const pick = pickRemote('happen', { playlists: [], artists: [], albums: [], songs: [song('s1', 'Let It Happen')] });
  assert.equal(pick?.kind, 'cancion');
  assert.equal(pickRemote('nada', { playlists: [], artists: [], albums: [], songs: [] }), null);
  assert.equal(pickRemote('   ', found), null);
});

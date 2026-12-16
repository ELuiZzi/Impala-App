// ¿Es la misma canción que ya está en la biblioteca? (palomita, no descargarla dos veces): `npm test`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { artistsOf, matchSong } from '../src/api/youtubeMatch.ts';

const lib = (id, title, artist, duration) => ({ id, title, artist, duration });
const yt = (title, artist, durationSec) => ({ title, artist, durationSec });

test('la versión con otro artista no es la original (mismo título y casi la misma duración)', () => {
  const original = [lib('1', 'expectations', 'Olivia Rodrigo', 222)];
  assert.equal(matchSong(original, yt('expectations', 'Olivia Rodrigo y Chappell Roan', 224)), null);
  const both = [lib('1', 'expectations', 'Olivia Rodrigo', 222), lib('2', 'expectations', 'Olivia Rodrigo y Chappell Roan', 224)];
  assert.equal(matchSong(both, yt('expectations', 'Olivia Rodrigo y Chappell Roan', 224))?.id, '2');
  assert.equal(matchSong(both, yt('expectations', 'Olivia Rodrigo', 222))?.id, '1');
});

test('los invitados del título cuentan como artistas', () => {
  assert.deepEqual(artistsOf('Daft Punk', 'Get Lucky (feat. Pharrell Williams)'), ['daft punk', 'pharrell williams']);
  assert.equal(matchSong([lib('1', 'Get Lucky', 'Daft Punk', 248)], yt('Get Lucky (feat. Pharrell Williams)', 'Daft Punk', 248)), null);
  assert.equal(matchSong([lib('1', 'Get Lucky (feat. Pharrell Williams)', 'Daft Punk', 248)], yt('Get Lucky', 'Daft Punk, Pharrell Williams', 248))?.id, '1');
});

test('remix, en vivo o sped up no son la original; remasterizada sí', () => {
  const original = [lib('1', 'Let It Happen', 'Tame Impala', 467)];
  assert.equal(matchSong(original, yt('Let It Happen (Soulwax Remix)', 'Tame Impala', 467)), null);
  assert.equal(matchSong(original, yt('Let It Happen - Live', 'Tame Impala', 467)), null);
  assert.equal(matchSong([lib('1', 'Phoenix', 'Daft Punk', 297)], yt('Phoenix (Remastered 2021)', 'Daft Punk', 298))?.id, '1');
});

test('lo que ya se reconocía se sigue reconociendo', () => {
  assert.equal(matchSong([lib('1', 'Revolution 909 - Roger Sanchez Edit', 'Daft Punk', 300)], yt('Revolution 909', 'Daft Punk', 300)), null);
  assert.equal(matchSong([lib('1', 'Mr. Blue Sky', 'ELO', 303)], yt('Mr. Blue Sky - Remastered 2006', 'ELO', 303))?.id, '1');
  assert.equal(matchSong([lib('1', 'A - B', 'X', 200)], yt('A - B', 'X', 200))?.id, '1');
  assert.equal(matchSong([lib('1', 'Halo', 'Beyoncé', 261)], yt('Halo', 'Beyonce', 262))?.id, '1');
  assert.equal(matchSong([lib('1', 'Re-Hash', 'Gorillaz, Miho Hatori', 221)], yt('Re-Hash', 'Gorillaz & Miho Hatori', 221))?.id, '1');
  assert.equal(matchSong([lib('1', 'Halo', undefined, 261)], yt('Halo', 'Beyoncé', 261))?.id, '1'); // sin artista en la biblioteca
  assert.equal(matchSong([lib('1', 'Halo', 'Beyoncé', 300)], yt('Halo', 'Beyoncé', 261)), null); // otra duración
});

// Clasificación de los fallos de una descarga (pausar, reintentar o pasar a la siguiente): `npm test`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { troubleOf } from '../src/api/downloadTrouble.ts';

test('los frenos de YouTube pausan la cola', () => {
  for (const msg of [
    'YouTube respondió HTTP 403',
    'YouTube respondió HTTP 429',
    "Sign in to confirm you're not a bot",
    'YouTube no permite reproducir este video (LOGIN_REQUIRED)',
  ]) {
    assert.equal(troubleOf(new Error(msg)), 'youtube', msg);
  }
});

test('los fallos de conexión se reintentan', () => {
  for (const msg of [
    'Network request failed',
    'Aborted',
    'timeout',
    'Unable to resolve host "rr1---sn.googlevideo.com"',
    'La descarga se quedó sin progreso (conexión colgada)',
    'No se pudo conectar con el servidor',
    'java.net.SocketTimeoutException: Read timed out',
  ]) {
    assert.equal(troubleOf(new Error(msg)), 'network', msg);
  }
});

test('los errores de la canción pasan a la siguiente', () => {
  for (const msg of ['Video unavailable', 'YouTube no ofreció audio m4a para este video', 'This video is private']) {
    assert.equal(troubleOf(new Error(msg)), null, msg);
  }
});

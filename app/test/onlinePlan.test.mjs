import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toRequest, toSkip } from '../src/player/onlinePlan.ts';

// Mayúscula: sin descargar y sin audio todavía.
const needs = (s) => s === s.toUpperCase();
const q = (text) => [...text];

test('pide el audio de la que suena y de las 3 siguientes que lo necesiten', () => {
  assert.deepEqual(toRequest(q('ABcDEf'), 0, needs), [0, 1, 3]);
  assert.deepEqual(toRequest(q('aBcD'), 2, needs), [3]);
  assert.deepEqual(toRequest(q('abcdE'), 0, needs), []);
  assert.deepEqual(toRequest([], -1, needs), []);
});

test('salta solo la que falló, aunque la siguiente tampoco tenga audio aún', () => {
  assert.deepEqual(toSkip(q('aBCd'), 1, needs, false), { from: 1, count: 1 });
});

test('sin red o con YouTube frenado, salta de golpe todas las seguidas', () => {
  assert.deepEqual(toSkip(q('aBCDe'), 1, needs, true), { from: 1, count: 3 });
  assert.deepEqual(toSkip(q('aBcDe'), 1, needs, true), { from: 1, count: 1 });
});

test('si detrás no queda nada que suene, no vacía la cola', () => {
  assert.equal(toSkip(q('aB'), 1, needs, false), 'keep');
  assert.equal(toSkip(q('ABC'), 0, needs, true), 'keep');
});

test('una que falló teniendo audio se salta igual', () => {
  assert.deepEqual(toSkip(q('ab'), 0, needs, false), { from: 0, count: 1 });
});

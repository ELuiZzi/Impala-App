import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyName } from '../src/library/copyName.ts';

test('la copia lleva un nombre que aún no existe', () => {
  assert.equal(copyName('Gym', ['Gym']), 'Gym (copia)');
  assert.equal(copyName('Gym', ['Gym', 'Gym (copia)']), 'Gym (copia 2)');
  assert.equal(copyName('Gym (copia)', ['Gym', 'Gym (copia)', 'Gym (copia 2)']), 'Gym (copia 3)');
  assert.equal(copyName('Mi (copia) rara', []), 'Mi (copia) rara (copia)');
});

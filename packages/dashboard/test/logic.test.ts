import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessEcho, formatAge, pendingAge, shortId, waitingText } from '../src/logic.ts';

test('timeout distinto da una possibile apertura', () => {
  assert.equal(assessEcho(0).kind, 'timeout');
  assert.deepEqual(assessEcho(930), { kind: 'normal', label: 'Nella norma', indicativeCm: 16 });
  assert.equal(assessEcho(3121).kind, 'possible_opening');
  assert.equal(assessEcho(8200).kind, 'possible_opening');
  assert.equal(assessEcho(2000).kind, 'normal', 'la soglia è esclusa');
});

test('attese: solo eventi non terminali, con motivo leggibile', () => {
  const now = Date.parse('2026-12-04T10:00:45Z');
  assert.equal(pendingAge('WAITING_DEPENDENCY', '2026-12-04T10:00:00Z', now), 45_000);
  assert.equal(pendingAge('FINALIZED', '2026-12-04T10:00:00Z', now), null);
  assert.equal(pendingAge('REJECTED', '2026-12-04T10:00:00Z', now), null);
  assert.equal(pendingAge('RECEIVED', null, now), null);
  assert.equal(waitingText({ reason: 'MISSING_SEQUENCE', first_missing_sequence: 2 }), 'manca una lettura precedente (n. 2)');
  assert.equal(waitingText({ reason: 'ALTRO' }), 'ALTRO');
  assert.equal(waitingText(null), null);
});

test('formattazione di età e identificativi', () => {
  assert.equal(formatAge(4_999), '4 s');
  assert.equal(formatAge(-800), '0 s');
  assert.equal(formatAge(125_000), '2 min 5 s');
  assert.equal(formatAge(3_720_000), '1 h 2 min');
  assert.equal(shortId('ab'.repeat(32)), 'abababab…abab');
});

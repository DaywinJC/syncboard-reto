import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOperation, emptyBoard } from '../src/board.js';

const id = '00000000-0000-4000-8000-000000000001';
const metadata = { actor: 'Ana', at: '2026-12-04T12:00:00.000Z' };
const add = { kind: 'add', id, x: 40, y: 50, color: 'yellow', text: '  Probar el flujo  ' };

test('crear, mover y eliminar produce estados nuevos e historial ordenado', () => {
  const original = emptyBoard();
  Object.freeze(original.notes);
  Object.freeze(original.history);
  Object.freeze(original);
  const created = applyOperation(original, add, metadata);
  Object.freeze(created.board.notes[id]);
  const moved = applyOperation(created.board, { kind: 'move', id, x: 100, y: 80 }, metadata);
  const deleted = applyOperation(moved.board, { kind: 'delete', id }, metadata);
  assert.deepEqual(original, emptyBoard());
  assert.equal(created.board.notes[id].text, 'Probar el flujo');
  assert.equal(created.board.notes[id].x, 40);
  assert.equal(moved.board.notes[id].x, 100);
  assert.equal(deleted.board.notes[id], undefined);
  assert.deepEqual(deleted.board.history.map(entry => entry.version), [1, 2, 3]);
  assert.equal(deleted.change.entry.actor, 'Ana');
  assert.equal(deleted.change.entry.at, metadata.at);
});

test('la última posición aceptada prevalece y un borrado impide mover la nota', () => {
  let { board } = applyOperation(emptyBoard(), add, metadata);
  ({ board } = applyOperation(board, { kind: 'move', id, x: 120, y: 42 }, metadata));
  ({ board } = applyOperation(board, { kind: 'move', id, x: 240, y: 100 }, { ...metadata, actor: 'Luis' }));
  assert.equal(board.notes[id].x, 240);
  assert.equal(board.history.at(-1).actor, 'Luis');
  ({ board } = applyOperation(board, { kind: 'delete', id }, metadata));
  assert.match(applyOperation(board, { kind: 'move', id, x: 0, y: 0 }, metadata).error, /ya no/);
  assert.equal(board.version, 4);
});

test('rechaza datos inválidos, duplicados y posiciones fuera del lienzo', () => {
  const original = emptyBoard();
  for (const invalid of [null, { ...add, id: '__proto__' }, { ...add, text: ' ' },
    { ...add, x: 821 }, { ...add, y: Infinity }, { ...add, color: 'white' }]) {
    assert.ok(applyOperation(original, invalid, metadata).error);
  }
  const { board } = applyOperation(original, add, metadata);
  assert.ok(applyOperation(board, add, metadata).error);
  assert.equal(board.version, 1);
});

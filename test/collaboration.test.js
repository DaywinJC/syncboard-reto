import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createSyncBoard } from '../src/server.js';

test('salas aisladas, cursores, conflicto y reconexión', { timeout: 30000 }, async t => {
  let app;
  let http = process.env.SYNCBOARD_TEST_URL;
  if (!http) {
    app = createSyncBoard();
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    http = 'http://127.0.0.1:' + app.server.address().port;
  }
  const url = new URL('/ws', http);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const clients = [];
  t.after(async () => {
    for (const socket of clients) socket.terminate();
    if (app) await app.close();
  });

  assert.match(await (await fetch(http)).text(), /SyncBoard/);
  async function connect() {
    const socket = new WebSocket(url);
    clients.push(socket);
    const messages = [];
    socket.on('message', raw => messages.push(JSON.parse(raw)));
    socket.on('error', () => {});
    await once(socket, 'open');
    return {
      socket,
      messages,
      send: message => socket.send(JSON.stringify(message)),
      async take(predicate) {
        const until = Date.now() + 5000;
        while (Date.now() < until) {
          const index = messages.findIndex(predicate);
          if (index >= 0) return messages.splice(index, 1)[0];
          await wait(10);
        }
        assert.fail('No llegó el mensaje esperado por WebSocket.');
      }
    };
  }

  const ana = await connect();
  const luis = await connect();
  const eva = await connect();
  ana.send({ type: 'create', name: 'Ana' });
  const { code, user } = await ana.take(message => message.type === 'snapshot');
  luis.send({ type: 'join', name: 'Luis', code });
  eva.send({ type: 'create', name: 'Eva' });
  assert.notEqual((await eva.take(message => message.type === 'snapshot')).code, code);
  assert.equal((await luis.take(message => message.type === 'snapshot')).board.version, 0);
  await ana.take(message => message.type === 'presence' && message.users.length === 2);

  ana.send({ type: 'cursor', x: -1, y: 50 });
  ana.send({ type: 'cursor', x: 40, y: 55 });
  assert.equal((await luis.take(message => message.type === 'cursor')).id, user.id);

  const id = randomUUID();
  ana.send({ type: 'edit', request: 'create', op: { kind: 'add', id, x: 20, y: 20, color: 'pink', text: 'Boceto' } });
  await luis.take(message => message.request === 'create');
  ana.send({ type: 'edit', request: 'move-ana', op: { kind: 'move', id, x: 90, y: 90 } });
  luis.send({ type: 'edit', request: 'move-luis', op: { kind: 'move', id, x: 510, y: 210 } });

  const isMove = message => message.type === 'change' && message.entry.kind === 'move';
  const seenByAna = [await ana.take(isMove), await ana.take(isMove)];
  const seenByLuis = [await luis.take(isMove), await luis.take(isMove)];
  assert.deepEqual(seenByAna, seenByLuis);
  assert.deepEqual(seenByAna.map(message => message.entry.version), [2, 3]);

  const closed = once(luis.socket, 'close');
  luis.socket.close();
  await closed;
  await ana.take(message => message.type === 'presence' && message.users.length === 1);
  ana.send({ type: 'edit', request: 'while-offline', op: {
    kind: 'add', id: randomUUID(), x: 50, y: 100, color: 'green', text: 'Durante la desconexión'
  } });
  await ana.take(message => message.request === 'while-offline');
  const again = await connect();
  again.send({ type: 'join', name: 'Luis', code });
  const { board } = await again.take(message => message.type === 'snapshot');
  assert.equal(board.version, 4);
  assert.deepEqual(board.notes[id], seenByAna[1].note);
  assert.ok(Object.values(board.notes).some(note => note.text === 'Durante la desconexión'));

  ana.send({ type: 'edit', request: 'delete', op: { kind: 'delete', id } });
  assert.equal((await again.take(message => message.request === 'delete')).note, null);
  again.send({ type: 'edit', request: 'late', op: { kind: 'move', id, x: 0, y: 0 } });
  assert.equal((await again.take(message => message.request === 'late')).type, 'error');
  assert.ok(!eva.messages.some(message => ['change', 'cursor'].includes(message.type)));
  if (app) assert.deepEqual(app.metrics(), { accepted: 5, rejected: 1 });
});

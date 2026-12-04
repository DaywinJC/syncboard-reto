import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Subject, filter, map, scan, share, throttleTime } from 'rxjs';
import { WebSocketServer, WebSocket } from 'ws';
import { applyOperation, emptyBoard, validPoint } from './board.js';

const assets = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css']
};
const byType = type => filter(event => event.type === type);
const palette = ['#dd6038', '#007667', '#7756b6', '#206bb4', '#b73c6b'];

async function serve(req, res) {
  const asset = Object.hasOwn(assets, req.url) && assets[req.url];
  if (!asset || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const [file, mime] = asset;
    const body = await readFile(new URL('../public/' + file, import.meta.url));
    res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(500).end();
  }
}

export function createSyncBoard() {
  const server = createServer(serve);
  const sockets = new WebSocketServer({ server, path: '/ws', maxPayload: 8192 });
  const rooms = new Map();
  const input = new Subject();
  const edits = input.pipe(byType('edit'), map(event => ({
    ...event,
    result: applyOperation(event.room.board, event.message.op, {
      actor: event.user.name, at: new Date().toISOString()
    })
  })), share());

  const send = (socket, message) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 512_000) {
      socket.terminate();
      return;
    }
    socket.send(JSON.stringify(message));
  };
  const broadcast = (room, message, except) => {
    for (const socket of room.users.keys()) {
      if (socket !== except) send(socket, message);
    }
  };
  const presence = room => broadcast(room, { type: 'presence', users: [...room.users.values()] });
  const sync = edits.subscribe(({ socket, message, room, result }) => {
    if (result.error) {
      send(socket, { type: 'error', request: message.request, error: result.error });
      return;
    }
    room.board = result.board;
    broadcast(room, { type: 'change', ...result.change, request: message.request });
  });
  let metrics = { accepted: 0, rejected: 0 };
  const counter = edits.pipe(scan((totals, { result }) => ({
    accepted: totals.accepted + Number(!result.error),
    rejected: totals.rejected + Number(Boolean(result.error))
  }), metrics)).subscribe(totals => { metrics = totals; });

  sockets.on('connection', socket => {
    let room;
    let user;
    let alive = true;
    const cursor = new Subject();
    const movement = cursor.pipe(filter(validPoint), map(({ x, y }) => ({ x, y })),
      throttleTime(40)).subscribe(point => broadcast(room, { type: 'cursor', id: user.id, ...point }, socket));

    const heartbeat = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      socket.ping();
    }, 15000);
    socket.on('pong', () => { alive = true; });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      clearInterval(heartbeat);
      movement.unsubscribe();
      cursor.complete();
      if (room) {
        room.users.delete(socket);
        presence(room);
      }
    });
    socket.on('message', (raw, binary) => {
      const reject = error => send(socket, { type: 'error', error });
      let message;
      try { message = JSON.parse(raw.toString()); } catch { return reject('JSON inválido.'); }
      if (binary || !message || typeof message !== 'object') return reject('Mensaje inválido.');

      if (!room && ['create', 'join'].includes(message.type)) {
        const name = typeof message.name === 'string' ? message.name.trim() : '';
        if (!name || name.length > 28 || /[\u0000-\u001f\u007f]/.test(name)) return reject('Revisa tu nombre.');
        let code = message.code;
        if (message.type === 'create') {
          if (rooms.size >= 200) return reject('Se alcanzó el límite de salas.');
          do { code = randomBytes(3).toString('hex').toUpperCase(); } while (rooms.has(code));
          rooms.set(code, { board: emptyBoard(), users: new Map() });
        }
        if (typeof code !== 'string' || !/^[0-9A-F]{6}$/.test(code) || !rooms.has(code)) {
          return reject('No encontramos esa sala.');
        }
        const target = rooms.get(code);
        if (target.users.size >= 24) return reject('La sala está llena.');
        room = target;
        user = { id: randomUUID(), name, color: palette[room.users.size % palette.length] };
        room.users.set(socket, user);
        send(socket, { type: 'snapshot', code, user, board: room.board });
        presence(room);
        return;
      }

      if (!room) return reject('Primero ingresa a una sala.');
      if (message.type === 'cursor') return cursor.next(message);
      if (message.type === 'edit' && typeof message.request === 'string' && message.request.length <= 40) {
        return input.next({ type: 'edit', socket, room, user, message });
      }
      reject('Mensaje no reconocido.');
    });
  });

  sockets.on('close', () => {
    sync.unsubscribe();
    counter.unsubscribe();
    input.complete();
  });

  return {
    server,
    metrics: () => ({ ...metrics }),
    close: () => new Promise(resolve => {
      for (const client of sockets.clients) client.terminate();
      sockets.close(() => server.close(resolve));
    })
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 3000);
  const app = createSyncBoard();
  app.server.listen(port, '127.0.0.1', () => console.log('SyncBoard en http://localhost:' + port));
}

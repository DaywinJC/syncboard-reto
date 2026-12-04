const $ = id => document.getElementById(id);
const canvas = $('canvas');
const notesLayer = $('notes');
const pending = new Map();
const pointers = new Map();
const noteNodes = new Map();
const positions = new Map();
const labels = { add: 'creó', move: 'movió', delete: 'eliminó' };
let socket;
let session;
let self;
let board;
let users = [];
let selected;
let drag;
let ready = false;
let reconnectDelay = 500;
let lastCursor = 0;

function connectionStatus(text) {
  $('status').textContent = text;
  for (const control of document.querySelectorAll('#note-form input, #note-form select, #note-form button, #entry button')) {
    control.disabled = !ready || (control.id === 'remove' && !selected);
  }
}

function connect() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  socket = new WebSocket(protocol + '//' + location.host + '/ws');
  socket.addEventListener('open', () => {
    if (session?.code) {
      socket.send(JSON.stringify({ type: 'join', name: session.name, code: session.code }));
    } else {
      ready = true;
      reconnectDelay = 500;
      connectionStatus('Conexión activa');
    }
  });
  socket.addEventListener('message', event => receive(JSON.parse(event.data)));
  socket.addEventListener('error', () => socket.close());
  socket.addEventListener('close', () => {
    ready = false;
    drag = null;
    clearCursors();
    for (const task of [...pending.values()]) task.finish(new Error('Se perdió la conexión.'));
    if (board) renderNotes();
    connectionStatus('Reconectando…');
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 5000);
  });
}

function receive(message) {
  if (message.type === 'snapshot') {
    board = message.board;
    self = message.user;
    session.code = message.code;
    $('room-code').textContent = 'Copiar código · ' + message.code;
    $('lobby').hidden = true;
    $('workspace').hidden = false;
    $('entry-error').textContent = '';
    ready = true;
    reconnectDelay = 500;
    connectionStatus('Conexión activa');
    renderBoard();
    return;
  }
  if (message.type === 'change') {
    board.version = message.entry.version;
    const id = message.entry.id;
    if (message.note) board.notes[id] = message.note;
    else delete board.notes[id];
    board.history = [...board.history.slice(-199), message.entry];
    renderBoard();
    pending.get(message.request)?.finish();
    return;
  }
  if (message.type === 'presence') {
    users = message.users;
    renderUsers();
    return;
  }
  if (message.type === 'cursor') {
    showCursor(message);
    return;
  }
  if (message.type === 'error') {
    const task = pending.get(message.request);
    if (task) {
      task.finish(new Error(message.error));
      return;
    }
    if (!ready || !board) {
      session = null;
      ready = true;
      $('workspace').hidden = true;
      $('lobby').hidden = false;
      $('entry-error').textContent = message.error;
      connectionStatus('Conexión activa');
    } else {
      feedback(message.error);
    }
  }
}

function sendEdit(op) {
  if (!ready) return Promise.reject(new Error('Espera a que vuelva la conexión.'));
  const request = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timer);
      pending.delete(request);
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => {
      finish(new Error('Se agotó el tiempo de confirmación. Comprueba el tablero al reconectar.'));
      socket.close();
    }, 5000);
    pending.set(request, { finish });
    try { socket.send(JSON.stringify({ type: 'edit', request, op })); }
    catch (error) { finish(error); }
  });
}

function feedback(text) { $('feedback').textContent = text; }

function place(node, { x, y }) {
  node.style.left = x / 10 + '%';
  node.style.top = y / 6.5 + '%';
}

function renderNotes() {
  if (!board.notes[selected]) selected = undefined;
  for (const [id, node] of noteNodes) {
    if (board.notes[id]) continue;
    node.remove();
    noteNodes.delete(id);
  }
  for (const note of Object.values(board.notes)) {
    let node = noteNodes.get(note.id);
    if (!node) {
      node = document.createElement('button');
      node.type = 'button';
      node.dataset.id = note.id;
      notesLayer.append(node);
      noteNodes.set(note.id, node);
    }
    node.className = 'note ' + note.color;
    node.textContent = note.text;
    node.title = note.text;
    node.setAttribute('aria-pressed', String(note.id === selected));
    place(node, drag?.id === note.id ? drag : note);
  }
  $('empty').hidden = noteNodes.size > 0;
  $('remove').disabled = !ready || !selected;
}

function renderBoard() {
  renderNotes();
  $('version').textContent = 'Versión ' + board.version;
  const entries = board.history.slice().reverse().map(entry => {
    const row = document.createElement('li');
    row.textContent = entry.actor + ' ' + labels[entry.kind] + ' «' + entry.text + '»';
    const time = document.createElement('time');
    time.dateTime = entry.at;
    time.textContent = '#' + entry.version + ' · ' + new Date(entry.at).toLocaleString('es-EC');
    row.append(time);
    return row;
  });
  if (!entries.length) {
    const row = document.createElement('li');
    row.textContent = 'Todavía no hay cambios.';
    entries.push(row);
  }
  $('history').replaceChildren(...entries);
}

function renderUsers() {
  const active = new Set(users.map(user => user.id));
  for (const [id, node] of pointers) {
    if (active.has(id)) continue;
    node.remove();
    pointers.delete(id);
    positions.delete(id);
  }
  $('users').replaceChildren(...users.map(user => {
    const row = document.createElement('li');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.backgroundColor = user.color;
    row.append(dot, user.name + (self.id === user.id ? ' (tú)' : ''));
    return row;
  }));
}

function clearCursors() {
  for (const node of pointers.values()) node.remove();
  pointers.clear();
  positions.clear();
}

function showCursor(point) {
  const user = users.find(item => item.id === point.id);
  if (!user) return;
  let node = pointers.get(point.id);
  if (!node) {
    node = document.createElement('div');
    node.className = 'cursor';
    node.style.backgroundColor = user.color;
    node.textContent = user.name;
    $('cursors').append(node);
    pointers.set(point.id, node);
  }
  const previous = positions.get(point.id);
  if (previous) clearTimeout(previous);
  const timer = setTimeout(() => {
    if (positions.get(point.id) !== timer) return;
    node.remove();
    pointers.delete(point.id);
    positions.delete(point.id);
  }, 2800);
  positions.set(point.id, timer);
  place(node, { x: Math.min(point.x, 850), y: Math.min(point.y, 615) });
}

const clamp = (value, max) => Math.min(max, Math.max(0, value));
function boardPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: clamp(1000 * (event.clientX - rect.left) / rect.width, 1000),
    y: clamp(650 * (event.clientY - rect.top) / rect.height, 650)
  };
}

canvas.addEventListener('pointerdown', event => {
  const node = event.target.closest('.note');
  if (!node || !ready || event.button !== 0 || drag) return;
  const note = board.notes[node.dataset.id];
  const start = boardPoint(event);
  selected = note.id;
  drag = { id: note.id, x: note.x, y: note.y, start, original: note, pointer: event.pointerId, moved: false };
  canvas.setPointerCapture(event.pointerId);
  renderNotes();
});

canvas.addEventListener('pointermove', event => {
  if (!ready) return;
  const point = boardPoint(event);
  const now = performance.now();
  if (now - lastCursor >= 35) {
    lastCursor = now;
    socket.send(JSON.stringify({ type: 'cursor', ...point }));
  }
  if (event.pointerId !== drag?.pointer || !board.notes[drag.id]) return;
  drag.x = Math.round(clamp(drag.original.x + point.x - drag.start.x, 820));
  drag.y = Math.round(clamp(drag.original.y + point.y - drag.start.y, 550));
  drag.moved = drag.x !== drag.original.x || drag.y !== drag.original.y;
  place(noteNodes.get(drag.id), drag);
});

function endDrag(event) {
  if (event.pointerId !== drag?.pointer) return;
  const { id, x, y, moved } = drag;
  drag = null;
  renderNotes();
  if (event.type === 'pointerup' && moved) {
    sendEdit({ kind: 'move', id, x, y }).then(() => feedback('Posición guardada.'))
      .catch(error => feedback(error.message));
  }
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, endDrag);

notesLayer.addEventListener('click', event => {
  const node = event.target.closest('.note');
  if (node && ready) {
    selected = node.dataset.id;
    renderNotes();
  }
});

notesLayer.addEventListener('keydown', event => {
  const note = board.notes[event.target.dataset.id];
  const delta = { ArrowLeft: [-15, 0], ArrowRight: [15, 0], ArrowUp: [0, -15], ArrowDown: [0, 15] }[event.key];
  if (!note || !delta || !ready) return;
  event.preventDefault();
  const x = clamp(note.x + delta[0], 820);
  const y = clamp(note.y + delta[1], 550);
  if (x !== note.x || y !== note.y) {
    sendEdit({ kind: 'move', id: note.id, x, y }).catch(error => feedback(error.message));
  }
});

$('entry').addEventListener('submit', event => {
  event.preventDefault();
  if (!ready) return;
  const name = $('name').value.trim();
  const code = $('code').value.trim().toUpperCase();
  const type = event.submitter?.id === 'create' ? 'create' : 'join';
  if (!name || (type === 'join' && !/^[0-9A-F]{6}$/.test(code))) {
    $('entry-error').textContent = 'Escribe tu nombre y, para entrar, un código válido de seis caracteres.';
    return;
  }
  $('entry-error').textContent = '';
  session = { name, code: type === 'join' ? code : null };
  ready = false;
  connectionStatus('Abriendo sala…');
  socket.send(JSON.stringify({ type, name, code }));
});

$('note-form').addEventListener('submit', async event => {
  event.preventDefault();
  const field = $('note-text');
  const text = field.value.trim();
  if (!text) return;
  const slot = Object.keys(board.notes).length % 24;
  const op = { kind: 'add', id: crypto.randomUUID(), text, color: $('note-color').value,
    x: 24 + (slot % 5) * 192, y: 24 + Math.floor(slot / 5) * 119 };
  const original = field.value;
  field.value = '';
  try {
    await sendEdit(op);
    feedback('Nota añadida.');
  } catch (error) {
    if (!field.value) field.value = original;
    feedback(error.message);
  }
});

$('remove').addEventListener('click', () => {
  if (selected) sendEdit({ kind: 'delete', id: selected }).then(() => feedback('Nota eliminada.'))
    .catch(error => feedback(error.message));
});

$('room-code').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(session.code);
    feedback('Código copiado.');
  } catch {
    feedback('Código de sala: ' + session.code);
  }
});

connect();

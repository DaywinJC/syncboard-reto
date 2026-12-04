export const colors = ['yellow', 'green', 'blue', 'pink'];
export const emptyBoard = () => ({ version: 0, notes: {}, history: [] });

const validId = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
export const validPoint = ({ x, y }) =>
  Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 1000 && y >= 0 && y <= 650;
const validPosition = op => validPoint(op) && op.x <= 820 && op.y <= 550;
const fail = error => ({ error });

export function applyOperation(board, op, { actor, at }) {
  if (!op || !validId(op.id) || !['add', 'move', 'delete'].includes(op.kind)) {
    return fail('Operación inválida.');
  }

  const previous = board.notes[op.id];
  const notes = { ...board.notes };
  if (op.kind === 'add') {
    const caption = typeof op.text === 'string' ? op.text.trim() : '';
    if (previous || Object.keys(notes).length >= 200 || !caption || caption.length > 120 ||
        !colors.includes(op.color) || !validPosition(op)) {
      return fail('No se pudo crear la nota. Revisa el texto y el espacio disponible.');
    }
    notes[op.id] = { id: op.id, text: caption, color: op.color, x: op.x, y: op.y };
  } else {
    if (!previous) return fail('La nota ya no está en el tablero.');
    if (op.kind === 'delete') {
      delete notes[op.id];
    } else {
      if (!validPosition(op)) return fail('La posición queda fuera del tablero.');
      notes[op.id] = { ...previous, x: op.x, y: op.y };
    }
  }

  const version = board.version + 1;
  const entry = { version, actor, at, kind: op.kind, id: op.id, text: (notes[op.id] ?? previous).text };
  return {
    board: { version, notes, history: [...board.history.slice(-199), entry] },
    change: { entry, note: notes[op.id] ?? null }
  };
}

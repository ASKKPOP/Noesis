// Local x/z metres about the room centre. Use whole cells to keep even thin
// partitions solid between samples. Large floors coarsen at 512 cells per axis.
function roomFloor(size, items) {
  const { length, width } = size || {};
  if (![length, width].every(n => Number.isFinite(n) && n > 0)) {
    return { start: null, nearest: () => null, route: () => null };
  }
  const cols = Math.min(512, Math.ceil(length / 0.3)), rows = Math.min(512, Math.ceil(width / 0.3));
  const dx = length / cols, dz = width / rows;
  const blocked = new Uint8Array(cols * rows);
  const xAt = col => (col + 0.5) * dx - length / 2;
  const zAt = row => (row + 0.5) * dz - width / 2;
  const point = i => ({ x: xAt(i % cols), z: zAt(Math.floor(i / cols)) });
  let entry;
  for (const item of Array.isArray(items) ? items : []) {
    const { kind, pos, size: box, rotY = 0 } = item || {};
    if (!Array.isArray(pos) || !Array.isArray(box) || typeof kind !== 'string') continue;
    const [x, y, z] = pos, [sx, sy, sz] = box;
    if (![x, y, z, sx, sy, sz, rotY].every(Number.isFinite) || sx <= 0 || sy <= 0 || sz <= 0) continue;
    if (kind === 'door') {
      if (!entry && Math.abs(x) <= length / 2 && Math.abs(z) <= width / 2) entry = { x, z };
      continue;
    }
    if (/^(?:entry_gate|floor_marking|display_sheet|marker|light|ceiling)(?:_|$)/.test(kind) ||
        y - sy / 2 >= 2 || y + sy / 2 <= 0) continue;

    // Rectangle separating axes. Check the floor axes first, then the two
    // local axes of the fixture (inverse of Three.js rotation about Y).
    const c = Math.cos(rotY), s = Math.sin(rotY), ac = Math.abs(c), as = Math.abs(s);
    const rx = (sx * ac + sz * as) / 2, rz = (sx * as + sz * ac) / 2;
    const u = (sx + dx * ac + dz * as) / 2, v = (sz + dx * as + dz * ac) / 2;
    const left = Math.max(0, Math.floor((x - rx + length / 2) / dx));
    const right = Math.min(cols, Math.ceil((x + rx + length / 2) / dx));
    const top = Math.max(0, Math.floor((z - rz + width / 2) / dz));
    const bottom = Math.min(rows, Math.ceil((z + rz + width / 2) / dz));
    for (let row = top; row < bottom; row++) {
      const b = zAt(row) - z;
      for (let col = left; col < right; col++) {
        const a = xAt(col) - x;
        if (Math.abs(a) < rx + dx / 2 - 1e-10 && Math.abs(b) < rz + dz / 2 - 1e-10 &&
            Math.abs(c * a - s * b) < u - 1e-10 && Math.abs(s * a + c * b) < v - 1e-10) {
          blocked[row * cols + col] = 1;
        }
      }
    }
  }

  function snap(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return -1;
    const col = Math.max(0, Math.min(cols - 1, Math.floor((x + length / 2) / dx)));
    const row = Math.max(0, Math.min(rows - 1, Math.floor((z + width / 2) / dz)));
    if (!blocked[row * cols + col]) return row * cols + col;
    let best = -1, distance = Infinity;
    for (let i = 0; i < blocked.length; i++) {
      if (blocked[i]) continue;
      const d = (xAt(i % cols) - x) ** 2 + (zAt(Math.floor(i / cols)) - z) ** 2;
      if (d < distance) { best = i; distance = d; }
    }
    return best;
  }
  function nearest(x, z) {
    const i = snap(x, z);
    return i < 0 ? null : point(i);
  }

  // A* with a Manhattan lower bound in metres. Only cardinal neighbours
  // share a full edge, so no step can squeeze through a blocked corner.
  function route(start, target) {
    const first = snap(start?.x, start?.z), last = snap(target?.x, target?.z);
    if (first < 0 || last < 0) return null;
    const cost = new Float64Array(blocked.length).fill(Infinity);
    const previous = new Int32Array(blocked.length);
    const heap = [];
    const before = (a, b) => a.score < b.score || (a.score === b.score && a.cost > b.cost);
    // Count steps before converting to metres so equivalent paths have the
    // same score regardless of the order of their horizontal and vertical steps.
    function visit(i, from, nx, nz) {
      const metres = nx * dx + nz * dz;
      if (blocked[i] || metres >= cost[i]) return;
      previous[i] = from;
      cost[i] = metres;
      const score = (nx + Math.abs(i % cols - last % cols)) * dx +
        (nz + Math.abs(Math.floor(i / cols) - Math.floor(last / cols))) * dz;
      const node = { i, nx, nz, cost: metres, score };
      let k = heap.length;
      while (k > 0) {
        const parent = (k - 1) >> 1;
        if (!before(node, heap[parent])) break;
        heap[k] = heap[parent];
        k = parent;
      }
      heap[k] = node;
    }
    function pop() {
      const next = heap[0], tail = heap.pop();
      if (heap.length) {
        let k = 0;
        while (2 * k + 1 < heap.length) {
          let child = 2 * k + 1;
          if (child + 1 < heap.length && before(heap[child + 1], heap[child])) child++;
          if (!before(heap[child], tail)) break;
          heap[k] = heap[child];
          k = child;
        }
        heap[k] = tail;
      }
      return next;
    }
    visit(first, -1, 0, 0);
    while (heap.length) {
      const { i, nx, nz, cost: metres } = pop();
      if (metres !== cost[i]) continue;
      if (i === last) {
        const points = [];
        for (let j = i; j !== -1; j = previous[j]) points.push(point(j));
        return { points: points.reverse(), metres };
      }
      if (i % cols > 0) visit(i - 1, i, nx + 1, nz);
      if (i % cols < cols - 1) visit(i + 1, i, nx + 1, nz);
      if (i >= cols) visit(i - cols, i, nx, nz + 1);
      if (i + cols < blocked.length) visit(i + cols, i, nx, nz + 1);
    }
    return null;
  }
  // Stand one open step inside the entry, without snapping across a partition.
  let start = nearest(entry?.x ?? 0, entry?.z ?? 0);
  if (entry && start) {
    const side = length / 2 - Math.abs(entry.x) < width / 2 - Math.abs(entry.z);
    const x = start.x - (side ? Math.sign(entry.x) * dx : 0);
    const z = start.z - (side ? 0 : Math.sign(entry.z) * dz);
    const inside = nearest(x, z);
    if (inside && Math.hypot(inside.x - x, inside.z - z) < 1e-9) start = inside;
  }
  return { start, nearest, route };
}

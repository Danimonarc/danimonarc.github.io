// Pagos en árbol, como PaymentTree.kt en la app: para que nadie reciba muchos pagos. Cuando una persona paga
// una comida de 30, los 29 Bizums a ella agotan su límite de operaciones. En árbol, cada uno hace un solo pago a
// quien tiene encima, y le pasa también lo que le han pagado los que tiene debajo (como mucho FAN_IN). Así nadie
// recibe más de FAN_IN pagos y quien pagó solo recibe FAN_IN, aunque más altos.
//
// Con un máximo por pago (el de Bizum por operación, por ejemplo), si alguna rama pasaría de ese importe, el
// árbol se ensancha: cada uno recibe de 3, de 4… hasta que todos los pagos caben.
//
// Al apuntar cada pago el árbol no se reordena. La forma (también lo ancho que es) sale de los gastos sin contar
// los reembolsos: la raíz es quien más ha adelantado y debajo va el resto, por orden del grupo. Lo que se paga
// por cada rama sí sale de los saldos de ahora. Así, cuando alguien de abajo paga, su pago desaparece y el de
// encima sigue pagando lo mismo, al mismo sitio.
//
// Los ids son texto (enteros de 64 bits, como en el resto de la web). Sin dependencias: lo usan app.js y los tests.

export const FAN_IN = 2;

// Lo que ha pagado cada uno menos lo que le toca (como balances() en app.js y Balances.of en la app).
export function balancesOf(people, expenses) {
  const b = {};
  people.forEach((p) => { b[p.id] = 0; });
  expenses.forEach((e) => {
    b[e.payerId] = (b[e.payerId] || 0) + e.amountCents;
    Object.keys(e.shares).forEach((id) => { b[id] = (b[id] || 0) - e.shares[id]; });
  });
  return b;
}

// Si el árbol sirve de algo: si con los pagos normales ([{ from, to, cents }]) alguien recibiría más de fanIn.
export function helps(transfers, fanIn = FAN_IN) {
  const n = {};
  transfers.forEach((t) => { n[t.to] = (n[t.to] || 0) + 1; });
  return Object.values(n).some((c) => c > fanIn);
}

const byId = (a, b) => { a = BigInt(a); b = BigInt(b); return a < b ? -1 : a > b ? 1 : 0; };

// Los pagos del árbol para dejar a cero los saldos del grupo, primero los que se pueden hacer ya:
// [{ from, to, cents, waitsFor, parts }]. waitsFor: quienes le tienen que pagar antes a quien paga (lo suyo va
// incluido en cents). parts: en cuántos pagos hacerlo si pasa del máximo (solo cuando ni ensanchando se puede
// evitar: alguien debe por sí solo más del máximo). maxCents: lo más que se puede mandar de una vez; null, sin límite.
export function plan(people, expenses, maxCents = null, fanIn = FAN_IN) {
  if (!(fanIn >= 1)) throw new Error("fanIn");
  if (maxCents != null && !(maxCents > 0)) throw new Error("maxCents");
  const balances = balancesOf(people, expenses);
  if (Object.values(balances).every((v) => v === 0)) return [];
  const spent = balancesOf(people, expenses.filter((e) => !e.isTransfer));
  const val = (m, id) => m[id] || 0;
  const byOrder = people.map((p) => p.id);
  const maxBy = (ids, f) => ids.reduce((best, id) => (best == null || f(id) > f(best) ? id : best), null);
  const root = maxBy(byOrder.filter((id) => val(spent, id) > 0), (id) => val(spent, id)) ??
    maxBy(Object.keys(balances).filter((id) => balances[id] > 0).sort(byId), (id) => balances[id]);
  if (root == null) return [];
  // Quien debe va por orden del grupo. Detrás, los otros que han adelantado dinero: así quedan abajo, sin nadie
  // colgando, y no reciben de dos hijos y además de su padre (serían 3 pagos). Al fondo, quien solo tiene saldo
  // por reembolsos.
  const nodes = [...new Set([
    ...byOrder.filter((id) => val(spent, id) < 0),
    ...byOrder.filter((id) => val(spent, id) > 0),
    ...byOrder.filter((id) => val(balances, id) !== 0),
    ...Object.keys(balances).filter((id) => balances[id] !== 0).sort(byId),
  ])].filter((id) => id !== root);
  if (!nodes.length) return [];

  // Lo ancho que es el árbol: el menor que deja todos los pagos (según los gastos) por debajo del máximo. Quien
  // debe por sí solo más del máximo no cabe ni en estrella: a ese pago se le deja llegar a lo suyo, pero sin que
  // nadie más le cuelgue, y los demás pagos siguen sin pasar del máximo.
  let width = fanIn;
  if (maxCents != null) {
    for (width = fanIn; width < Math.max(fanIn, nodes.length); width++) {
      const e = edges(nodes, spent, parents(nodes.length, width));
      if (e.every((x, i) => Math.abs(x) <= Math.max(maxCents, Math.abs(val(spent, nodes[i]))))) break;
    }
  }
  const up = parents(nodes.length, width);
  const subtree = edges(nodes, balances, up);
  const parent = (i) => (up[i] < 0 ? root : nodes[up[i]]);
  const transfers = [];
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (subtree[i] < 0) transfers.push({ from: nodes[i], to: parent(i), cents: -subtree[i] });
    else if (subtree[i] > 0) transfers.push({ from: parent(i), to: nodes[i], cents: subtree[i] });
  }
  const payments = transfers.map((t) => ({
    ...t,
    waitsFor: transfers.filter((x) => x.to === t.from).map((x) => x.from).sort((a, b) => byOrder.indexOf(a) - byOrder.indexOf(b)),
    parts: maxCents == null ? 1 : Math.ceil(t.cents / maxCents),
  }));
  // Primero los que no esperan a nadie y cada pago detrás de los que espera. De abajo arriba casi siempre basta,
  // pero un pago hacia otro que ha adelantado dinero va de arriba abajo y espera a los de su rama.
  const done = new Set(), left = payments.slice(), ordered = [];
  while (left.length) {
    const i = Math.max(0, left.findIndex((p) => p.waitsFor.every((id) => done.has(id))));
    const next = left.splice(i, 1)[0];
    ordered.push(next); done.add(next.from);
  }
  return ordered;
}

// De quién cuelga cada uno de n nodos (-1, de la raíz), por niveles: los width primeros, de la raíz, y cada nivel
// siguiente se reparte por turnos entre los del nivel de arriba. Así las ramas quedan parejas: si en el último
// nivel sobra sitio, cada uno recibe de uno en vez de llenar primero a los de la izquierda (con un máximo por
// pago, eso obligaba a ensanchar mucho más el árbol).
function parents(n, width) {
  const up = new Array(n).fill(-1);
  let levelStart = 0, levelSize = Math.min(width, n), next = levelSize;
  while (next < n) {
    const size = Math.min(levelSize * width, n - next);
    for (let j = 0; j < size; j++) up[next + j] = levelStart + (j % levelSize);
    levelStart = next; levelSize = size; next += size;
  }
  return up;
}

// Lo que suma cada nodo con todo lo que cuelga de él. Los hijos van después que su padre: de atrás adelante.
function edges(nodes, balances, up) {
  const subtree = nodes.map((id) => balances[id] || 0);
  for (let i = nodes.length - 1; i >= 0; i--) if (up[i] >= 0) subtree[up[i]] += subtree[i];
  return subtree;
}

// Los mismos casos que PaymentTreeTest.kt de la app. Ejecutar: node --test tests/tree.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { plan, helps, balancesOf } from "../g/tree.js";

const people = Array.from({ length: 30 }, (_, i) => ({ id: String(i + 1), name: "P" + (i + 1) }));
const ids = (n) => people.slice(0, n).map((p) => p.id);

// Como splitCents/equalShares en app.js (y Balances.equalShares en la app): el resto, a los primeros.
function equalShares(total, forIds) {
  const base = Math.floor(total / forIds.length), o = {};
  forIds.forEach((id, i) => { o[id] = base + (i < total - base * forIds.length ? 1 : 0); });
  return o;
}
const expense = (id, payer, cents, forIds) => ({ id: String(id), title: "Gasto " + id, payerId: String(payer), amountCents: cents, shares: equalShares(cents, forIds), isTransfer: false });
const group = (n, expenses) => ({ people: people.slice(0, n), expenses });
// Apunta t como lo hace la web: un reembolso de quien paga a quien recibe.
const paying = (g, t) => ({ ...g, expenses: [...g.expenses, { id: String(1000 + g.expenses.length), title: "", payerId: t.from, amountCents: t.cents, shares: { [t.to]: t.cents }, isTransfer: true }] });
const payAll = (g, ts) => ts.reduce(paying, g);
const settled = (g) => Object.values(balancesOf(g.people, g.expenses)).every((v) => v === 0);
const planOf = (g, max = null) => plan(g.people, g.expenses, max);
const counts = (ts, k) => { const c = {}; ts.forEach((t) => { c[t[k]] = (c[t[k]] || 0) + 1; }); return Object.values(c); };
const plain = (ts) => ts.map((t) => ({ from: t.from, to: t.to, cents: t.cents }));
const minus = (ts, x) => ts.filter((t) => !(t.from === x.from && t.to === x.to && t.cents === x.cents));

// Una comida de 30 personas a 40 € que paga la primera.
const dinner = group(30, [expense(1, 1, 120000, ids(30))]);

test("en una comida de 30 nadie recibe más de 2 pagos ni hace más de 1", () => {
  const p = planOf(dinner);
  assert.equal(p.length, 29);
  assert.ok(counts(p, "to").every((c) => c <= 2));
  assert.ok(counts(p, "from").every((c) => c === 1));
  const intoRoot = p.filter((t) => t.to === "1");
  assert.deepEqual(new Set(intoRoot.map((t) => t.from)), new Set(["2", "3"]));
  // Los dos de arriba juntan lo de 14 y 15 personas.
  assert.deepEqual(new Set(intoRoot.map((t) => t.cents)), new Set([56000, 60000]));
  // Con los pagos normales, la que pagó recibiría 29.
  assert.ok(helps(ids(30).slice(1).map((id) => ({ from: id, to: "1", cents: 4000 }))));
});

test("hechos todos los pagos del árbol no queda nada por saldar", () => {
  const done = payAll(dinner, planOf(dinner));
  assert.ok(settled(done));
  assert.deepEqual(planOf(done), []);
});

test("los primeros pagos son los que no esperan a nadie y los de arriba esperan a sus hijos", () => {
  const p = planOf(dinner);
  assert.deepEqual(p[0].waitsFor, []);
  // Cada nivel se reparte por turnos entre los de encima: P4 y P6 bajo P2, P5 y P7 bajo P3.
  assert.deepEqual(p.find((t) => t.from === "2").waitsFor, ["4", "6"]);
});

test("con un máximo el árbol se ensancha lo justo y las ramas quedan parejas", () => {
  // 10 personas, 400 € que paga P1 (40 € cada uno) y un máximo de 100 €: caben 2 por rama.
  // Repartiendo por turnos basta con que P1 reciba 5 pagos; llenando por la izquierda, recibía 8.
  const g = group(10, [expense(1, 1, 40000, ids(10))]);
  const p = planOf(g, 10000);
  assert.ok(p.every((t) => t.cents <= 10000));
  assert.equal(p.filter((t) => t.to === "1").length, 5);
  assert.ok(counts(p.filter((t) => t.to !== "1"), "to").every((c) => c === 1));
  assert.ok(settled(payAll(g, p)));
});

test("al apuntar un pago de abajo el resto del árbol no cambia", () => {
  const before = plain(planOf(dinner));
  const leaf = before[0];
  assert.deepEqual(plain(planOf(paying(dinner, leaf))), minus(before, leaf));
});

test("si alguien de arriba adelanta lo suyo y lo de abajo, sus hijos le siguen pagando a él", () => {
  const before = plain(planOf(dinner));
  const top = before.find((t) => t.from === "2");
  const after = plain(planOf(paying(dinner, top)));
  assert.deepEqual(after, minus(before, top));
  assert.ok(after.some((t) => t.to === "2"));
});

test("con dos que han pagado también cuadra y nadie recibe más de 2", () => {
  const g = group(9, [expense(1, 1, 9000, ids(9)), expense(2, 5, 4500, ids(9))]);
  const p = planOf(g);
  assert.ok(counts(p, "to").every((c) => c <= 2));
  assert.ok(settled(payAll(g, p)));
});

test("otro que ha pagado no recibe 3 pagos aunque quede en medio del árbol", () => {
  // P1 y P2 pagan lo mismo: P2 iba en medio, recibía de sus dos hijos y además de P1.
  const g = group(7, [expense(1, 1, 7000, ids(7)), expense(2, 2, 7000, ids(7))]);
  const p = planOf(g);
  assert.ok(counts(p, "to").every((c) => c <= 2));
  assert.ok(settled(payAll(g, p)));
});

test("con varios que han pagado siempre cuadra, nadie recibe más de 2 y nadie paga antes de tiempo", () => {
  for (let n = 4; n <= 12; n++) for (let second = 2; second <= n; second++) for (const cents of [1000, 3000, 7000, 20000]) {
    const g = group(n, [expense(1, 1, 10000, ids(n)), expense(2, second, cents, ids(n))]);
    const p = planOf(g), label = "n=" + n + ", segundo=P" + second + ", " + cents;
    p.forEach((t, i) => assert.ok(t.waitsFor.every((id) => p.slice(0, i).some((x) => x.from === id)), label));
    assert.ok(counts(p, "to").every((c) => c <= 2), label);
    assert.ok(settled(payAll(g, p)), label);
  }
});

test("si uno debe más del máximo los demás pagos siguen sin pasarse", () => {
  // P5 debe 120 € él solo; los demás, 20 €. Máximo de 50 €: solo el pago de P5 se pasa.
  const g = group(12, [expense(1, 1, 22000, ids(12).filter((id) => id !== "5")), expense(2, 1, 12000, ["5"])]);
  const p = planOf(g, 5000);
  const over = p.filter((t) => t.cents > 5000);
  assert.deepEqual(over.map((t) => t.from), ["5"]);
  assert.equal(over[0].parts, 3);
  assert.ok(p.filter((t) => t.from !== "5").every((t) => t.parts === 1));
  assert.ok(settled(payAll(g, p)));
});

test("una sola persona o todo saldado no da pagos", () => {
  assert.deepEqual(planOf(group(1, [expense(1, 1, 3000, ["1"])])), []);
  const g = paying(group(2, [expense(1, 1, 2000, ["1", "2"])]), { from: "2", to: "1", cents: 1000 });
  assert.deepEqual(planOf(g), []);
});

test("al deshacer un pago vuelve el mismo árbol", () => {
  const before = planOf(dinner);
  const paid = paying(dinner, before[0]);
  assert.deepEqual(planOf({ ...paid, expenses: paid.expenses.slice(0, -1) }), before);
});

test("entra también quien solo tiene saldo por un reembolso", () => {
  // P5 le adelantó algo a P2 sin estar en el gasto.
  const g = paying(group(5, [expense(1, 1, 4000, ids(4))]), { from: "5", to: "2", cents: 1000 });
  assert.ok(settled(payAll(g, planOf(g))));
});

test("con un máximo por pago el árbol se ensancha hasta que todo cabe", () => {
  const p = planOf(dinner, 30000);
  assert.ok(p.every((t) => t.cents <= 30000));
  // Binario no cabe (la raíz recibiría 560 y 600 €): hace falta que la raíz reciba de más gente.
  const intoRoot = p.filter((t) => t.to === "1").length;
  assert.ok(intoRoot >= 3 && intoRoot <= 6, String(intoRoot));
  assert.ok(counts(p, "to").every((c) => c <= intoRoot));
  assert.ok(settled(payAll(dinner, p)));
});

test("con el máximo el árbol tampoco cambia al ir pagando", () => {
  const before = plain(planOf(dinner, 30000));
  const leaf = before[0];
  assert.deepEqual(plain(planOf(paying(dinner, leaf), 30000)), minus(before, leaf));
});

test("si alguien debe por sí solo más del máximo lo paga en varias veces", () => {
  const g = group(3, [expense(1, 1, 300000, ids(3))]);
  assert.ok(planOf(g, 60000).every((t) => t.to === "1" && t.cents === 100000 && t.parts === 2));
  assert.ok(planOf(dinner).every((t) => t.parts === 1));
});

test("sin deudas no hay árbol y con pocos no hace falta", () => {
  assert.deepEqual(planOf(group(3, [])), []);
  assert.equal(helps([{ from: "2", to: "1", cents: 1000 }, { from: "3", to: "1", cents: 1000 }]), false);
});

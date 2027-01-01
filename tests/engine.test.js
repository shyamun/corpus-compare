// Run with: node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../web/engine.js");

const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const zero = { inflation: 0, incomeGrowth: 0, preReturn: 0, postReturn: 0, cashReturn: 0, stepUp: 0, loanRate: 0 };
const plan = (p) => E.normalize({ ...p, rates: { ...zero, ...(p.rates || {}) } });

test("SIP matches the annuity formula", () => {
  const r = E.project(plan({
    profile: { age: 30, retireAge: 40, lifeAge: 40 }, rates: { preReturn: 12 },
    incomes: [{ amount: 10000 }], investments: [{ sip: 10000 }],
  }));
  const i = Math.pow(1.12, 1 / 12) - 1;
  near(r.corpusAtRetire, 10000 * ((Math.pow(1 + i, 120) - 1) / i));
});

test("money is conserved every year", () => {
  let prev = E.SAMPLE.profile.cash + E.SAMPLE.investments.reduce((s, v) => s + v.balance, 0);
  for (const y of E.project(E.SAMPLE).years) {
    const paid = y.tax + y.expense + y.premium + y.emi + y.goal - y.shortfall - y.goalShortfall;
    near(y.cash + y.invested, prev + y.growth + y.income + y.payroll - paid, 1);
    prev = y.cash + y.invested;
  }
});

test("standard EMI clears the loan in its tenure", () => {
  const i = 0.09 / 12, n = 120, emi = (1e6 * i) / (1 - Math.pow(1 + i, -n));
  const r = E.project(plan({
    profile: { age: 30, retireAge: 60, lifeAge: 60 },
    incomes: [{ amount: 50000 }], loans: [{ balance: 1e6, rate: 9, emi }],
  }));
  assert.equal(r.loans[0].paidAge, 39);
  near(r.years[9].debt, 0);
  assert.ok(r.years[8].debt > 0);
  near(r.years.reduce((s, y) => s + y.emi, 0), emi * n, 2);
});

test("an EMI below the interest never clears", () => {
  const r = E.project(plan({ profile: { age: 30, retireAge: 60, lifeAge: 60 }, loans: [{ balance: 1e6, rate: 12, emi: 5000 }] }));
  assert.equal(r.loans[0].paidAge, null);
  assert.ok(r.loans[0].left > 1e6);
});

test("each expense uses its own inflation, blank inherits the plan's", () => {
  const r = E.project(plan({
    profile: { age: 30, retireAge: 31, lifeAge: 40 }, rates: { inflation: 6 },
    expenses: [{ amount: 1000 }, { amount: 1000, rate: 10 }, { amount: 1000, rate: 0 }],
  }));
  near(r.years[10].expense, 12000 * (Math.pow(1.06, 10) + Math.pow(1.1, 10) + 1));
});

test("return switches at retirement; retirement spending percentage applies", () => {
  const r = E.project(plan({
    profile: { age: 59, retireAge: 60, lifeAge: 60 }, expenses: [{ amount: 1000, retirePct: 50, from: 60 }],
    investments: [{ balance: 1e6, pre: 10, post: 0 }],
  }));
  near(r.years[0].invested, 1.1e6);
  near(r.years[1].invested, 1.1e6 - 6000);
});

test("locked money is not spent early", () => {
  const r = E.project(plan({
    profile: { age: 50, retireAge: 51, lifeAge: 60 }, expenses: [{ amount: 1000 }],
    investments: [{ balance: 1e6, lockAge: 55 }],
  }));
  assert.equal(r.firstShortfallAge, 50);
  assert.equal(r.years.find((y) => y.age === 55).shortfall, 0);
  near(r.years[4].invested, 1e6);
});

test("contributions shrink to available cash instead of creating money", () => {
  const r = E.project(plan({
    profile: { age: 30, retireAge: 31, lifeAge: 30 }, incomes: [{ amount: 100 }],
    expenses: [{ amount: 60 }], investments: [{ sip: 100 }],
  }));
  near(r.years[0].contributed, 480, 0.01);
  near(r.years[0].skipped, 720, 0.01);
  assert.equal(r.firstShortfallAge, null);
});

test("corpus needed is exactly enough, with and without existing savings", () => {
  const base = { profile: { age: 60, retireAge: 60, lifeAge: 79 }, expenses: [{ amount: 10000 }] };
  near(E.corpusNeeded(plan(base)), 2400000, 10);
  near(E.corpusNeeded(plan({ ...base, investments: [{ balance: 50000 }] })), 2400000, 10);

  const rates = { inflation: 6, postReturn: 8 };
  const a = E.corpusNeeded(plan({ ...base, rates }));
  const b = E.corpusNeeded(plan({ ...base, rates, investments: [{ balance: 50000 }] }));
  near(a, b, 20);
  assert.ok(E.project(plan({ ...base, rates, investments: [{ balance: a + 50 }] })).ok);
  assert.ok(!E.project(plan({ ...base, rates, investments: [{ balance: a - 500 }] })).ok);
});

test("extra SIP closes the gap and a little less does not", () => {
  const p = plan({
    profile: { age: 30, retireAge: 60, lifeAge: 85 }, rates: { inflation: 6, preReturn: 10, postReturn: 7 },
    expenses: [{ amount: 30000, from: 60 }],
  });
  const x = E.extraSipNeeded(p);
  assert.ok(x > 0);
  assert.ok(E.project(p, { extraSip: x }).retirementOk);
  assert.ok(!E.project(p, { extraSip: x * 0.99 }).retirementOk);
});

test("goals report what could be paid", () => {
  const r = E.project(plan({
    profile: { age: 30, retireAge: 60, lifeAge: 60, cash: 1000 }, goals: [{ cost: 1500, age: 30 }, { cost: 10, age: 20 }],
  }));
  assert.deepEqual(r.goals[0], { cost: 1500, paid: 1000, inPlan: true });
  assert.equal(r.goals[1].inPlan, false);
});

test("goal SIP reaches the goal", () => {
  const p = plan({ profile: { age: 30, retireAge: 60, lifeAge: 60 }, rates: { inflation: 6, preReturn: 10 } });
  const sip = E.goalSip(p, { cost: 1e6, rate: null, age: 40 });
  const i = Math.pow(1.1, 1 / 12) - 1;
  let b = 0;
  for (let m = 0; m < 120; m++) b = b * (1 + i) + sip;
  near(b, 1e6 * Math.pow(1.06, 10));
});

test("life cover need", () => {
  const c = E.lifeCover(plan({
    profile: { age: 30, retireAge: 60, lifeAge: 85, cash: 100000, familyYears: 10, familyShare: 50 },
    incomes: [{ amount: 1000, continues: true }, { amount: 9000 }], expenses: [{ amount: 10000 }],
    loans: [{ balance: 50000 }], insurance: [{ kind: "life", cover: 200000 }, { kind: "health", cover: 999999 }],
  }));
  near(c.need, 600000 + 50000 - 120000 - 100000);
  near(c.gap, 230000);
});

test("income tax: published new-regime examples", () => {
  const taxable = (x) => E.incomeTax({ other: x });
  assert.equal(taxable(1200000).total, 0);
  // Income Tax Department FAQ: 12.10 lakh is 61,500 by slab, 10,000 after marginal relief (before cess)
  near(taxable(1210000).slab, 61500, 0.01);
  near(taxable(1210000).total, 10400, 0.01);
  near(taxable(1600000).total, 120000 * 1.04, 0.01);
  near(taxable(2400000).total, 300000 * 1.04, 0.01);
  near(taxable(5000000).total, 1080000 * 1.04, 0.01);
  near(taxable(5100000).total, 1227200, 0.01); // surcharge with marginal relief
  near(taxable(5100000).surcharge, 70000, 0.01);
  near(taxable(9000000).total, 2280000 * 1.1 * 1.04, 0.01);
  near(taxable(15000000).total, 4080000 * 1.15 * 1.04, 0.01);
  near(taxable(60000000).total, 17580000 * 1.25 * 1.04, 0.01); // 25% is the top surcharge
  assert.equal(E.incomeTax({ salary: 1275000 }).total, 0);
  assert.equal(E.incomeTax({ salary: 50000 }).taxable, 0);
  assert.equal(E.incomeTax({ rent: 1000000 }).taxable, 700000);
});

test("income tax never rises by more than the extra income, plus cess", () => {
  let prev = 0;
  for (let x = 0; x <= 21000000; x += 5000) {
    const t = E.incomeTax({ other: x }).total;
    assert.ok(t >= prev - 0.01 && t - prev <= 5200.01, `jump at ${x}`);
    prev = t;
  }
});

test("income tax in the projection: per person, take-home untouched, slabs can rise", () => {
  const profile = { age: 30, retireAge: 31, lifeAge: 31 };
  const run = (incomes, rates) => E.project(plan({ profile, incomes, rates })).years;
  const half = { amount: 100000, tax: "salary" };
  near(run([half, { ...half, who: "spouse" }])[0].tax, 0);
  near(run([half, half])[0].tax, E.incomeTax({ salary: 2400000 }).total);
  near(run([{ amount: 200000 }])[0].tax, 0);
  near(run([half, half])[1].tax, 0);
  const both = [{ amount: 200000, tax: "salary", until: 40 }];
  const y = run(both, { incomeGrowth: 10, slabGrowth: 10 });
  near(y[1].tax, y[0].tax * 1.1);
  assert.ok(run(both, { incomeGrowth: 10 })[1].tax > y[1].tax);
});

test("rate shifts move inherited and overridden rates, and leave the plan alone", () => {
  const before = JSON.stringify(E.SAMPLE);
  const s = E.shiftReturns(E.SAMPLE, -1);
  assert.equal(s.rates.preReturn, 9);
  assert.equal(s.investments[0].pre, 7);
  assert.equal(s.investments[0].post, null);
  assert.equal(E.shiftInflation(E.SAMPLE, 1).expenses[4].rate, 11);
  assert.equal(JSON.stringify(E.SAMPLE), before);
});

test("normalize survives junk and keeps zero rates", () => {
  for (const junk of [null, 5, "x", [], { incomes: "no", rates: { inflation: "abc" }, expenses: [null, { amount: -5 }] }]) {
    E.project(E.normalize(junk));
  }
  assert.equal(E.normalize({ rates: { inflation: 0 } }).rates.inflation, 0);
  assert.equal(E.normalize({ expenses: [{ rate: 0 }] }).expenses[0].rate, 0);
  assert.equal(E.normalize({ expenses: [{ rate: "" }] }).expenses[0].rate, null);
});

test("compare matches the original Python app", () => {
  // Values from simulate() in corpus_compare_gui.py with its default scenarios.
  const base = { c1: 50000, y1: 10, gap: 1, c2: 75000, y2: 10, wYears: 10 };
  const a = E.compareSimulate({ ...base, roi: 7 });
  const b = E.compareSimulate({ ...base, roi: 12 });
  near(a.corpusAtStart, 2490312.4704, 0.01);
  near(a.withdrawal, 354564.4705, 0.01);
  near(b.corpusAtStart, 4368362.7432, 0.01);
  near(b.withdrawal, 773131.0288, 0.01);
  near(b.timeline.at(-1), 0, 0.01);
});

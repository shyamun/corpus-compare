/*
 * Financial planner calculation engine. No DOM access, so it runs in the
 * browser (window.Engine) and in Node (require) for the tests.
 *
 * Conventions
 *  - Amounts the user types are in today's rupees; each grows at its own rate.
 *  - Rates are percentages per year. A blank (null) rate on a row inherits the
 *    matching rate in plan.rates.
 *  - The projection steps monthly: balances grow first, then money moves.
 *    Prices, salaries and SIP step-ups change once a year.
 *  - Investment returns are effective annual rates. Loan rates are nominal
 *    annual rates charged monthly (rate / 12), the way Indian lenders quote.
 *  - "From" ages are inclusive, "until" ages are exclusive. The plan covers
 *    the current age through the life expectancy age, inclusive.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const EPS = 0.5; // rupees; ignores floating point dust

  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  const or = (v, fallback) => (isNum(v) ? v : fallback);
  const monthly = (pct) => Math.pow(1 + pct / 100, 1 / 12) - 1;
  const grow = (pct, years) => Math.pow(1 + pct / 100, years);

  // ---- income tax ----------------------------------------------------------
  // India, new regime (section 202, Income-tax Act 2025), resident individual,
  // tax year 2026-27. Review after every Union Budget and update the tests too.
  const TAX = {
    year: "2026-27",
    slabs: [[400000, 0], [800000, 5], [1200000, 10], [1600000, 15], [2000000, 20], [2400000, 25], [Infinity, 30]],
    rebateLimit: 1200000, // no tax up to here; just above it, tax can't exceed the excess
    standardDeduction: 75000, // salary and pension
    rentDeduction: 30, // % of rent
    surcharge: [[20000000, 25], [10000000, 15], [5000000, 10]],
    cess: 4,
  };

  function slabTax(taxable) {
    let tax = 0, from = 0;
    for (const [to, rate] of TAX.slabs) {
      if (taxable > from) tax += ((Math.min(taxable, to) - from) * rate) / 100;
      from = to;
    }
    return tax;
  }
  const afterRebate = (x) => (x <= TAX.rebateLimit ? 0 : Math.min(slabTax(x), x - TAX.rebateLimit));
  function withSurcharge(x) {
    const band = TAX.surcharge.find(([limit]) => x > limit);
    const tax = afterRebate(x);
    if (!band) return tax;
    // marginal relief: crossing a limit can't cost more than the amount above it
    return Math.min(tax * (1 + band[1] / 100), withSurcharge(band[0]) + x - band[0]);
  }

  /**
   * One person's tax for a year. scale > 1 means every rupee limit in the law
   * has risen by that factor.
   */
  function incomeTax({ salary = 0, rent = 0, other = 0 }, scale = 1) {
    const standard = Math.min(salary, TAX.standardDeduction * scale);
    const rentCut = (rent * TAX.rentDeduction) / 100;
    const taxable = salary - standard + rent - rentCut + other;
    const x = taxable / scale;
    const slab = slabTax(x), tax = afterRebate(x), charged = withSurcharge(x);
    const cess = (charged * TAX.cess) / 100;
    return {
      gross: salary + rent + other, standard, rentCut, taxable, slab: slab * scale, rebate: (slab - tax) * scale,
      surcharge: (charged - tax) * scale, cess: cess * scale, total: (charged + cess) * scale,
    };
  }

  /** Yearly income and tax at an age. keep: optional filter on income rows. */
  function incomeAt(plan, age, keep) {
    const P = plan.profile, R = plan.rates, t = age - P.age;
    const people = { me: { salary: 0, rent: 0, other: 0 }, spouse: { salary: 0, rent: 0, other: 0 } };
    let gross = 0;
    for (const i of plan.incomes) {
      if (keep && !keep(i)) continue;
      if (age < or(i.from, 0) || age >= or(i.until, Math.max(P.retireAge, P.age))) continue;
      const amount = i.amount * 12 * grow(or(i.rate, R.incomeGrowth), t);
      gross += amount;
      if (i.tax !== "none") people[i.who][i.tax] += amount;
    }
    const scale = grow(R.slabGrowth, t);
    const me = incomeTax(people.me, scale), spouse = incomeTax(people.spouse, scale);
    return { gross, tax: me.total + spouse.total, me, spouse };
  }

  // ---- schema ------------------------------------------------------------
  // [type, default, min, max]. "rate?" / "age?" / "num?" may be blank (null).

  const SCHEMA = {
    profile: {
      age: ["int", 30, 0, 100], retireAge: ["int", 60, 1, 110], lifeAge: ["int", 85, 1, 120],
      cash: ["num", 0, 0, 1e13],
      familyYears: ["int", 30, 0, 80], familyShare: ["num", 75, 0, 100],
    },
    rates: {
      inflation: ["num", 6, -20, 50], incomeGrowth: ["num", 7, -50, 50],
      preReturn: ["num", 10, -50, 50], postReturn: ["num", 7, -50, 50],
      cashReturn: ["num", 4, -50, 50], stepUp: ["num", 5, -50, 50], loanRate: ["num", 9, 0, 60],
      slabGrowth: ["num", 0, 0, 30],
    },
    incomes: {
      // plans saved before tax was added hold take-home pay, so "none" is the default
      tax: ["enum", "none", ["none", "salary", "rent", "other"]], who: ["enum", "me", ["me", "spouse"]],
      name: ["str", "Income"], amount: ["num", 0, 0, 1e12], rate: ["rate?", null, -50, 50],
      from: ["age?", null, 0, 120], until: ["age?", null, 0, 121], continues: ["bool", false],
    },
    expenses: {
      name: ["str", "Expense"], amount: ["num", 0, 0, 1e12], rate: ["rate?", null, -50, 50],
      from: ["age?", null, 0, 120], until: ["age?", null, 0, 121], retirePct: ["num", 100, 0, 1000],
    },
    investments: {
      name: ["str", "Investment"], balance: ["num", 0, 0, 1e13], sip: ["num", 0, 0, 1e12],
      stepUp: ["rate?", null, -50, 50], pre: ["rate?", null, -50, 50], post: ["rate?", null, -50, 50],
      lockAge: ["age?", null, 0, 120], payroll: ["bool", false],
    },
    loans: {
      name: ["str", "Loan"], balance: ["num", 0, 0, 1e13], rate: ["rate?", null, 0, 60],
      emi: ["num", 0, 0, 1e12],
    },
    insurance: {
      name: ["str", "Policy"], kind: ["enum", "life", ["life", "health", "other"]], cover: ["num", 0, 0, 1e13],
      premium: ["num", 0, 0, 1e12], rate: ["num", 0, -50, 50], until: ["age?", null, 0, 121],
    },
    goals: {
      name: ["str", "Goal"], cost: ["num", 0, 0, 1e13], rate: ["rate?", null, -50, 50],
      age: ["int", 40, 0, 120],
    },
  };
  const LISTS = ["incomes", "expenses", "investments", "loans", "insurance", "goals"];

  function cleanValue(def, v) {
    const [type, dflt, min, max] = def;
    if (type === "str") return typeof v === "string" ? v.slice(0, 80) : dflt;
    if (type === "bool") return typeof v === "boolean" ? v : dflt;
    if (type === "enum") return min.includes(v) ? v : dflt;
    if (type.endsWith("?") && (v === null || v === undefined || v === "")) return null;
    let n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
    if (!isNum(n)) return dflt;
    if (type === "int" || type === "age?") n = Math.round(n);
    return Math.min(max, Math.max(min, n));
  }

  function cleanGroup(schema, raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const out = {};
    for (const k of Object.keys(schema)) out[k] = cleanValue(schema[k], src[k]);
    return out;
  }

  /** Turn anything (an imported file, old saved data) into a valid plan. */
  function normalize(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const plan = {
      version: 1,
      profile: cleanGroup(SCHEMA.profile, src.profile),
      rates: cleanGroup(SCHEMA.rates, src.rates),
    };
    for (const list of LISTS) {
      plan[list] = (Array.isArray(src[list]) ? src[list] : []).slice(0, 100)
        .map((r) => cleanGroup(SCHEMA[list], r));
    }
    return plan;
  }

  const newRow = (list) => cleanGroup(SCHEMA[list], {});

  // ---- projection --------------------------------------------------------

  /**
   * opts.extraSip        extra money invested per month until retirement, from outside the plan
   * opts.scaleAtRetire   multiply every balance by this on the day of retirement
   */
  function project(plan, opts) {
    const o = opts || {};
    const P = plan.profile, R = plan.rates;
    const age0 = P.age, retire = Math.max(P.retireAge, age0), last = Math.max(P.lifeAge, age0);

    const pots = plan.investments.map((v) => ({
      balance: v.balance, sip: v.sip, stepUp: or(v.stepUp, R.stepUp),
      pre: monthly(or(v.pre, R.preReturn)), post: monthly(or(v.post, R.postReturn)),
      lockAge: or(v.lockAge, 0), payroll: v.payroll,
    }));
    const extra = { balance: 0, sip: 0, stepUp: 0, pre: monthly(R.preReturn), post: monthly(R.postReturn), lockAge: 0 };
    const wealthPots = pots.concat(extra);
    const loans = plan.loans.map((l) => ({ balance: l.balance, r: or(l.rate, R.loanRate) / 1200, emi: l.emi, paidAge: null }));
    const cashR = monthly(R.cashReturn);
    let cash = P.cash;

    const invested = () => wealthPots.reduce((s, p) => s + p.balance, 0);
    const debt = () => loans.reduce((s, l) => s + l.balance, 0);

    const years = [];
    const goals = plan.goals.map((g) => ({ cost: 0, paid: 0, inPlan: g.age >= age0 && g.age <= last }));
    let corpusAtRetire = null, debtAtRetire = 0;

    /** Pay from cash, then from unlocked investments pro rata. Returns what could not be paid. */
    function draw(need, age) {
      const fromCash = Math.min(cash, need);
      cash -= fromCash;
      need -= fromCash;
      if (need <= 0) return 0;
      const open = wealthPots.filter((p) => p.balance > 0 && age >= p.lockAge);
      const total = open.reduce((s, p) => s + p.balance, 0);
      if (total <= 0) return need;
      const take = Math.min(total, need);
      for (const p of open) p.balance = Math.max(0, p.balance - (take * p.balance) / total);
      return need - take;
    }

    for (let age = age0; age <= last; age++) {
      const t = age - age0;
      const retired = age >= retire;
      if (age === retire) {
        const k = or(o.scaleAtRetire, 1);
        if (k !== 1) {
          cash *= k;
          for (const p of wealthPots) p.balance *= k;
        }
        corpusAtRetire = cash + invested();
        debtAtRetire = debt();
      }

      const earned = incomeAt(plan, age);
      const income = earned.gross / 12, tax = earned.tax / 12;
      const expense = plan.expenses.reduce((s, e) =>
        age >= or(e.from, 0) && age < or(e.until, Infinity)
          ? s + e.amount * grow(or(e.rate, R.inflation), t) * (retired ? e.retirePct / 100 : 1) : s, 0);
      const premium = plan.insurance.reduce((s, p) =>
        age < or(p.until, Infinity) ? s + (p.premium / 12) * grow(p.rate, t) : s, 0);

      const y = {
        age, retired, income: 0, tax: 0, expense: 0, premium: 0, emi: 0, goal: 0,
        contributed: 0, payroll: 0, skipped: 0, shortfall: 0, goalShortfall: 0, growth: 0,
        cash: 0, invested: 0, debt: 0, net: 0,
      };

      for (let m = 0; m < 12; m++) {
        // growth on opening balances
        const cg = cash * cashR;
        cash += cg;
        y.growth += cg;
        for (const p of wealthPots) {
          const g = p.balance * (retired ? p.post : p.pre);
          p.balance += g;
          y.growth += g;
        }

        // loan payments (the last one only covers what is left)
        let emi = 0;
        for (const l of loans) {
          if (l.balance <= 0) continue;
          l.balance *= 1 + l.r;
          const pay = Math.min(l.emi, l.balance);
          l.balance -= pay;
          emi += pay;
          if (l.balance < EPS) { l.balance = 0; l.paidAge = age; }
        }

        y.income += income; y.tax += tax; y.expense += expense; y.premium += premium; y.emi += emi;
        cash += income;
        y.shortfall += draw(tax + expense + premium + emi, age);

        // goals are paid at the start of the year they fall in
        if (m === 0) {
          plan.goals.forEach((g, i) => {
            if (g.age !== age) return;
            const cost = g.cost * grow(or(g.rate, R.inflation), t);
            const miss = draw(cost, age);
            goals[i].cost = cost;
            goals[i].paid = cost - miss;
            y.goal += cost;
            y.goalShortfall += miss;
          });
        }

        // planned investing, limited to the cash actually on hand
        if (!retired) {
          let want = 0;
          for (const p of pots) {
            const sip = p.sip * grow(p.stepUp, t);
            if (p.payroll) { p.balance += sip; y.payroll += sip; } else want += sip;
          }
          const can = Math.min(want, cash);
          if (want > 0) {
            for (const p of pots) if (!p.payroll) p.balance += (can * p.sip * grow(p.stepUp, t)) / want;
            cash -= can;
            y.contributed += can;
            y.skipped += want - can;
          }
          if (o.extraSip) extra.balance += o.extraSip;
        }
      }

      y.cash = cash;
      y.invested = invested();
      y.debt = debt();
      y.net = y.cash + y.invested - y.debt;
      years.push(y);
    }

    const firstGap = years.find((y) => y.shortfall > EPS);
    const late = years.filter((y) => y.retired);
    return {
      years, goals, corpusAtRetire, debtAtRetire,
      loans: loans.map((l) => ({ paidAge: l.paidAge, left: l.balance })),
      firstShortfallAge: firstGap ? firstGap.age : null,
      retirementOk: late.every((y) => y.shortfall <= EPS && y.goalShortfall <= EPS),
      ok: years.every((y) => y.shortfall <= EPS && y.goalShortfall <= EPS),
      endBalance: cash + invested(),
    };
  }

  /** Smallest x in [0, limit] for which test(x) is true; test must be monotonic. null if none. */
  function smallest(test, start, limit) {
    if (test(0)) return 0;
    let hi = start;
    while (!test(hi)) { hi *= 2; if (hi > limit) return null; }
    let lo = hi === start ? 0 : hi / 2;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (test(mid)) hi = mid; else lo = mid;
    }
    return hi;
  }

  /** Savings needed on the day of retirement so nothing goes unpaid afterwards. */
  function corpusNeeded(plan) {
    const P = plan.profile;
    if (Math.max(P.retireAge, P.age) > Math.max(P.lifeAge, P.age)) return 0;
    const base = project(plan);
    if (base.corpusAtRetire > 1) {
      const k = smallest((x) => project(plan, { scaleAtRetire: x }).retirementOk, 1, 1e9);
      return k === null ? null : k * base.corpusAtRetire;
    }
    // No savings to scale: work back from the last month at the post-retirement rate.
    const r = monthly(plan.rates.postReturn);
    let w = 0;
    const late = base.years.filter((y) => y.retired).reverse();
    for (const y of late) {
      const net = (y.tax + y.expense + y.premium + y.emi - y.income) / 12;
      for (let m = 11; m >= 0; m--) w = Math.max(0, w + net + (m === 0 ? y.goal : 0)) / (1 + r);
    }
    return w;
  }

  /** Extra money to invest each month from now to retirement for retirement to be fully paid for. */
  function extraSipNeeded(plan) {
    if (plan.profile.age >= plan.profile.retireAge) return project(plan).retirementOk ? 0 : null;
    return smallest((x) => project(plan, { extraSip: x }).retirementOk, 1000, 1e11);
  }

  const withChange = (plan, fn) => {
    const copy = JSON.parse(JSON.stringify(plan));
    fn(copy);
    return copy;
  };

  /** Earliest retirement age with nothing unpaid at any point in the plan. */
  function earliestRetirement(plan) {
    for (let a = plan.profile.age; a <= plan.profile.lifeAge; a++) {
      if (project(withChange(plan, (p) => { p.profile.retireAge = a; })).ok) return a;
    }
    return null;
  }

  // ---- what-ifs ----------------------------------------------------------

  /** Shift every inflation rate, or every investment return, by some points. */
  function shiftInflation(plan, by) {
    return withChange(plan, (p) => {
      p.rates.inflation += by;
      for (const r of p.expenses.concat(p.goals)) if (isNum(r.rate)) r.rate += by;
    });
  }
  function shiftReturns(plan, by) {
    return withChange(plan, (p) => {
      for (const k of ["preReturn", "postReturn", "cashReturn"]) p.rates[k] += by;
      for (const v of p.investments) {
        if (isNum(v.pre)) v.pre += by;
        if (isNum(v.post)) v.post += by;
      }
    });
  }
  const shiftRetirement = (plan, by) =>
    withChange(plan, (p) => { p.profile.retireAge = Math.max(p.profile.age, p.profile.retireAge + by); });

  // ---- insurance ---------------------------------------------------------

  /** Life cover the family would need if the earner died today (needs-based method). */
  function lifeCover(plan) {
    const P = plan.profile, R = plan.rates;
    const disc = (t) => grow(R.postReturn, t);
    let living = 0, familyIncome = 0;
    for (let t = 0; t < P.familyYears; t++) {
      const age = P.age + t;
      for (const e of plan.expenses) {
        if (age >= or(e.from, 0) && age < or(e.until, Infinity)) {
          living += (e.amount * 12 * grow(or(e.rate, R.inflation), t) * P.familyShare) / 100 / disc(t);
        }
      }
      const kept = incomeAt(plan, age, (i) => i.continues);
      familyIncome += (kept.gross - kept.tax) / disc(t);
    }
    const debts = plan.loans.reduce((s, l) => s + l.balance, 0);
    const goals = plan.goals.reduce((s, g) => {
      const t = g.age - P.age;
      return t >= 0 && t <= P.familyYears ? s + (g.cost * grow(or(g.rate, R.inflation), t)) / disc(t) : s;
    }, 0);
    const assets = P.cash + plan.investments.reduce((s, v) => s + v.balance, 0);
    const have = plan.insurance.reduce((s, p) =>
      p.kind === "life" && P.age < or(p.until, Infinity) ? s + p.cover : s, 0);
    const need = Math.max(0, living + debts + goals - familyIncome - assets);
    return { living, debts, goals, familyIncome, assets, need, have, gap: Math.max(0, need - have) };
  }

  /** Level monthly amount that reaches a goal by itself, at the pre-retirement return. */
  function goalSip(plan, goal) {
    const months = (goal.age - plan.profile.age) * 12;
    const cost = goal.cost * grow(or(goal.rate, plan.rates.inflation), months / 12);
    if (months <= 0) return null;
    const r = monthly(plan.rates.preReturn);
    return Math.abs(r) < 1e-12 ? cost / months : (cost * r) / (Math.pow(1 + r, months) - 1);
  }

  // ---- the original Corpus Compare maths (yearly, year-end) ----------------

  function compareSimulate({ c1, y1, gap, c2, y2, roi, wYears }) {
    const r = roi / 100, accumYears = y1 + gap + y2;
    let corpus = 0;
    const timeline = [0];
    for (let yr = 1; yr <= accumYears; yr++) {
      corpus = corpus * (1 + r) + (yr <= y1 ? c1 : yr <= y1 + gap ? 0 : c2);
      timeline.push(corpus);
    }
    const corpusAtStart = corpus;
    const withdrawal = Math.max(0, Math.abs(r) < 1e-9
      ? corpus / wYears : (corpus * r) / (1 - Math.pow(1 + r, -wYears)));
    for (let i = 0; i < wYears; i++) {
      corpus = corpus * (1 + r) - withdrawal;
      timeline.push(Math.max(0, corpus));
    }
    return {
      totalInvested: c1 * y1 + c2 * y2, corpusAtStart, withdrawal,
      totalWithdrawn: withdrawal * wYears, accumYears, totalYears: accumYears + wYears, timeline,
    };
  }

  // ---- sample ------------------------------------------------------------

  const SAMPLE = normalize({
    profile: { age: 30, retireAge: 60, lifeAge: 85, cash: 200000, familyYears: 30, familyShare: 75 },
    incomes: [
      { name: "Salary", amount: 90000, tax: "salary" },
    ],
    expenses: [
      { name: "Rent", amount: 22000, until: 60 },
      { name: "Food and groceries", amount: 12000 },
      { name: "Utilities and phone", amount: 5000 },
      { name: "Transport", amount: 6000, retirePct: 60 },
      { name: "Medical", amount: 3000, rate: 10, retirePct: 150 },
      { name: "Leisure and shopping", amount: 10000, retirePct: 80 },
      { name: "School fees", amount: 8000, rate: 9, from: 36, until: 52 },
    ],
    investments: [
      { name: "EPF, employer's share", balance: 150000, sip: 4500, pre: 8, lockAge: 58, payroll: true },
      { name: "EPF, my share", balance: 150000, sip: 4500, pre: 8, lockAge: 58 },
      { name: "PPF", balance: 150000, sip: 5000, pre: 7, stepUp: 0, lockAge: 45 },
      { name: "Equity mutual funds", balance: 400000, sip: 15000, pre: 11, stepUp: 8 },
      { name: "Fixed deposit", balance: 200000, pre: 6.5 },
    ],
    loans: [{ name: "Car loan", balance: 400000, rate: 9.5, emi: 10000 }],
    insurance: [
      { name: "Term life", kind: "life", cover: 10000000, premium: 14000, until: 60 },
      { name: "Family health", kind: "health", cover: 1000000, premium: 22000, rate: 8 },
    ],
    goals: [
      { name: "House down payment", cost: 1500000, age: 40 },
      { name: "Child's higher education", cost: 2000000, rate: 9, age: 51 },
    ],
  });

  return {
    SCHEMA, LISTS, SAMPLE, TAX, incomeTax, incomeAt, normalize, newRow, cleanValue, project, corpusNeeded, extraSipNeeded,
    earliestRetirement, shiftInflation, shiftReturns, shiftRetirement, lifeCover, goalSip,
    compareSimulate, grow,
  };
});

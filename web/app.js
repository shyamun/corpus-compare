(function () {
  "use strict";
  const E = window.Engine;
  const KEY = "financial-planner-v1";
  const $ = (id) => document.getElementById(id);

  // ---- small helpers -----------------------------------------------------

  /** Create an element. Text always goes through textContent, never HTML. */
  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (k in n) n[k] = v;
      else n.setAttribute(k, v);
    }
    n.append(...kids.filter((k) => k !== null && k !== undefined));
    return n;
  }

  const grouping = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
  const inr = (n) => { const r = Math.round(n) || 0; return (r < 0 ? "−₹" : "₹") + grouping.format(Math.abs(r)); };
  function short(n) {
    const a = Math.abs(n), sign = n < 0 ? "−" : "";
    const f = (v) => grouping.format(Number(v.toFixed(v < 10 ? 2 : v < 100 ? 1 : 0)));
    if (a >= 1e7) return `${sign}₹${f(a / 1e7)} Cr`;
    if (a >= 1e5) return `${sign}₹${f(a / 1e5)} L`;
    return inr(n);
  }
  const pct = (n) => `${grouping.format(n)}%`;

  // ---- state -------------------------------------------------------------

  const COMPARE_FIELDS = [
    ["c1", "Phase 1 (₹ a year)", 1e12], ["y1", "Phase 1 years", 60], ["gap", "Gap years", 60],
    ["c2", "Phase 2 (₹ a year)", 1e12], ["y2", "Phase 2 years", 60], ["roi", "Return %", 50], ["wYears", "Withdrawal years", 60],
  ];
  const COMPARE_DEFAULT = [
    { name: "Conservative", c1: 50000, y1: 10, gap: 1, c2: 75000, y2: 10, roi: 7, wYears: 10 },
    { name: "Growth", c1: 50000, y1: 10, gap: 1, c2: 75000, y2: 10, roi: 12, wYears: 10 },
  ];
  function cleanCompare(raw) {
    return COMPARE_DEFAULT.map((d, i) => {
      const src = (Array.isArray(raw) && raw[i]) || {};
      const out = { name: E.cleanValue(["str", d.name], src.name) };
      for (const [k, , max] of COMPARE_FIELDS) {
        const whole = k === "y1" || k === "y2" || k === "gap" || k === "wYears";
        out[k] = E.cleanValue([whole ? "int" : "num", d[k], k === "wYears" ? 1 : k === "roi" ? -50 : 0, max], src[k]);
      }
      return out;
    });
  }

  let plan, compare, real = true, tab = "overview", lastResult = null;
  const whatIf = { inflation: 1, returns: 2, early: 3 };

  function load() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* no storage, or unreadable */ }
    plan = saved ? E.normalize(saved.plan) : E.normalize(E.SAMPLE);
    compare = cleanCompare(saved && saved.compare);
    if (!saved) say("This is a sample plan. Change any number, or choose Start blank to enter your own.");
  }
  function store() {
    try { localStorage.setItem(KEY, JSON.stringify({ plan, compare })); } catch (e) { /* storage blocked */ }
  }
  function say(text, undo) {
    const m = $("message");
    m.replaceChildren(text);
    if (undo) m.append(el("button", { type: "button", textContent: "Undo", onclick: undo }));
    m.hidden = false;
  }
  function replaceState(next, text) {
    const old = { plan, compare };
    plan = next.plan;
    compare = next.compare;
    say(text, () => { plan = old.plan; compare = old.compare; $("message").hidden = true; render(); });
    render();
  }

  // ---- inputs ------------------------------------------------------------

  let refreshers = []; // run after every recalculation while the current tab is open
  let timer = 0;
  function changed() {
    store();
    clearTimeout(timer);
    timer = setTimeout(recalc, 120);
  }

  /** An input bound to obj[key]. o: { money, blank: () => text shown when left empty, label } */
  function input(obj, key, def, o) {
    const type = def[0];
    if (type === "bool") {
      return el("input", { type: "checkbox", checked: obj[key], onchange: (e) => { obj[key] = e.target.checked; changed(); } });
    }
    const show = () => (obj[key] === null ? "" : o.money ? grouping.format(obj[key]) : String(obj[key]));
    const n = el("input", { type: "text", value: show(), autocomplete: "off" });
    if (type !== "str") n.inputMode = def[2] < 0 ? "text" : "decimal";
    if (o.label) n.setAttribute("aria-label", o.label);
    n.addEventListener("input", () => {
      const raw = type === "str" ? n.value : n.value.replace(/[,₹%\s]/g, "");
      const partial = type !== "str" && raw !== "" && !Number.isFinite(Number(raw));
      if (partial) return; // e.g. "-" on the way to "-2"
      obj[key] = E.cleanValue(def, raw);
      changed();
    });
    n.addEventListener("blur", () => { n.value = show(); });
    if (o.blank) {
      const hint = () => { n.placeholder = o.blank(); };
      hint();
      refreshers.push(hint);
    }
    return n;
  }

  function field(obj, key, def, label, o) {
    const opt = o || {};
    const control = input(obj, key, def, opt);
    if (def[0] === "bool") return el("label", { className: "check wide" }, control, label);
    return el("label", { className: "field" + (opt.wide ? " wide" : "") }, el("span", {}, label), control);
  }

  // Which plan-wide rate a blank rate falls back to
  const INHERIT = {
    incomes: { rate: "incomeGrowth" }, expenses: { rate: "inflation" }, goals: { rate: "inflation" },
    investments: { stepUp: "stepUp", pre: "preReturn", post: "postReturn" }, loans: { rate: "loanRate" },
  };
  const inherited = (list, key) => {
    const k = (INHERIT[list] || {})[key];
    return k ? () => `${plan.rates[k]} (plan)` : undefined;
  };

  // ---- editable lists ----------------------------------------------------

  const retirementAge = () => `${plan.profile.retireAge} (retirement)`;
  const COLUMNS = {
    incomes: [["name", "Name", { wide: true }], ["tax", "Type", { options: [["salary", "Salary or pension, before tax"],
      ["rent", "Rent received, before tax"], ["other", "Other, before tax"], ["none", "Already after tax, or tax-free"]], wide: true }],
      ["who", "Earned by", { options: [["me", "Me"], ["spouse", "Spouse"]] }], ["amount", "₹ a month today", { money: true }], ["rate", "Growth % a year"],
      ["from", "From age", { blank: () => "now" }], ["until", "Until age", { blank: retirementAge }],
      ["continues", "Family keeps this if I die"]],
    expenses: [["name", "Name", { wide: true }], ["amount", "₹ a month today", { money: true }], ["rate", "Inflation % a year"],
      ["from", "From age", { blank: () => "now" }], ["until", "Until age", { blank: () => "for life" }],
      ["retirePct", "% kept in retirement"]],
    investments: [["name", "Name", { wide: true }], ["balance", "Value today ₹", { money: true }], ["sip", "Adding ₹ a month", { money: true }],
      ["stepUp", "Yearly step-up %"], ["pre", "Return % until retirement"], ["post", "Return % after"],
      ["lockAge", "Locked until age", { blank: () => "not locked" }], ["payroll", "Not paid from the income I entered"]],
    loans: [["name", "Name", { wide: true }], ["balance", "Balance left ₹", { money: true }], ["rate", "Interest % a year"],
      ["emi", "EMI ₹ a month", { money: true }]],
    insurance: [["name", "Name", { wide: true }], ["kind", "Type", { options: [["life", "Life"], ["health", "Health"], ["other", "Other"]] }], ["cover", "Cover ₹", { money: true }],
      ["premium", "Premium ₹ a year", { money: true }], ["rate", "Premium rise % a year"], ["until", "Until age", { blank: () => "for life" }]],
    goals: [["name", "Name", { wide: true }], ["cost", "Cost today ₹", { money: true }], ["rate", "Inflation % a year"], ["age", "My age then"]],
  };

  function listCard(list, title, hint, addLabel, note) {
    const rows = el("div");
    const addRow = (row, focus) => {
      const box = el("div", { className: "row" });
      const fields = el("div", { className: "fields" });
      for (const [key, label, o] of COLUMNS[list]) {
        if (o && o.options) {
          const sel = el("select", { onchange: (e) => { row[key] = e.target.value; changed(); } },
            ...o.options.map(([v, t]) => el("option", { value: v, textContent: t })));
          sel.value = row[key];
          fields.append(el("label", { className: "field" + (o.wide ? " wide" : "") }, el("span", {}, label), sel));
        } else {
          fields.append(field(row, key, E.SCHEMA[list][key], label, { blank: inherited(list, key), ...o }));
        }
      }
      const out = el("output");
      if (note) {
        refreshers.push(() => {
          const i = plan[list].indexOf(row);
          if (i >= 0) out.textContent = note(row, i, lastResult);
        });
      }
      const remove = el("button", { type: "button", textContent: "Remove", onclick: () => {
        const i = plan[list].indexOf(row);
        plan[list].splice(i, 1);
        box.remove();
        changed();
        say(`Removed ${row.name || "row"}.`, () => { plan[list].splice(i, 0, row); $("message").hidden = true; render(); });
      } });
      refreshers.push(() => remove.setAttribute("aria-label", `Remove ${row.name}`));
      box.append(fields, el("div", { className: "row-foot" }, out, remove));
      rows.append(box);
      if (focus) { const f = box.querySelector("input"); f.focus(); f.select(); }
    };
    plan[list].forEach((r) => addRow(r));
    return el("section", { className: "card" }, el("h2", {}, title), el("p", { className: "hint" }, hint), rows,
      el("button", { type: "button", className: "add", textContent: addLabel, onclick: () => {
        const row = E.newRow(list);
        if (list === "incomes") row.tax = "salary";
        if (list === "goals") row.age = Math.min(plan.profile.lifeAge, plan.profile.age + 10);
        plan[list].push(row);
        addRow(row, true);
        changed();
      } }));
  }

  // ---- results -----------------------------------------------------------

  const deflate = (p, v, years) => (real ? v / E.grow(p.rates.inflation, years) : v);
  const atRetire = (p, v) => deflate(p, v, Math.max(0, p.profile.retireAge - p.profile.age));

  function analyse(p) {
    const r = E.project(p);
    const needed = r.corpusAtRetire === null ? null : E.corpusNeeded(p);
    return { p, r, needed };
  }
  const lasts = (a) => (a.r.firstShortfallAge === null ? `Past ${a.p.profile.lifeAge}` : `Runs short at ${a.r.firstShortfallAge}`);

  function recalc() {
    clearTimeout(timer);
    lastResult = analyse(plan);
    lastResult.extraSip = lastResult.r.corpusAtRetire === null ? null : E.extraSipNeeded(plan);
    lastResult.earliest = E.earliestRetirement(plan);
    lastResult.cover = E.lifeCover(plan);
    renderSummary();
    refreshers.forEach((f) => f());
  }

  function verdictText(a) {
    const P = plan.profile, r = a.r;
    if (P.age > P.lifeAge) return "Your age is above the life expectancy. Change one of them on the Overview tab.";
    if (r.corpusAtRetire === null) return "Your retirement age is above the life expectancy. Change one of them on the Overview tab.";
    if (!plan.incomes.length && !plan.expenses.length) return "Add your income and expenses to see your plan.";
    if (r.ok) return `On track: your money covers everything up to age ${P.lifeAge}.`;
    if (r.retirementOk) {
      return r.firstShortfallAge !== null
        ? `Your money falls short at age ${r.firstShortfallAge}, before you retire.`
        : "Retirement is covered, but a goal before it is not fully paid for.";
    }
    if (r.firstShortfallAge !== null && r.firstShortfallAge < P.retireAge) {
      return `Your money falls short at age ${r.firstShortfallAge}, and retirement is not fully covered.`;
    }
    const lead = r.firstShortfallAge !== null
      ? `Your money falls short at age ${r.firstShortfallAge}.` : "A goal after you retire is not fully paid for.";
    return a.extraSip ? `${lead} Investing ${inr(a.extraSip)} more a month from now until you retire would close the gap.` : lead;
  }

  function renderSummary() {
    const a = lastResult, P = plan.profile;
    $("verdict").textContent = verdictText(a);
    const stat = (k, v) => el("div", {}, el("dt", {}, k), el("dd", {}, v));
    const have = a.r.corpusAtRetire, empty = !plan.incomes.length && !plan.expenses.length;
    $("stats").replaceChildren(
      stat(`Savings at ${P.retireAge}`, have === null ? "–" : short(atRetire(plan, have))),
      stat(`Needed at ${P.retireAge}`, a.needed === null ? "–" : short(atRetire(plan, a.needed))),
      stat("Money lasts", empty ? "–" : lasts(a)),
      stat("Earliest retirement that works", empty ? "–" : a.earliest === null ? "None" : `Age ${a.earliest}`));
    document.querySelectorAll("[data-real]").forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.real === "1") === real)));
  }

  function notices(a) {
    const out = [], P = plan.profile, { r, cover } = a;
    const bad = (title, text) => out.push([true, title, text]);
    const info = (title, text) => out.push([false, title, text]);
    const y0 = r.years[0];

    const gap = r.years.find((y) => y.shortfall > 0.5);
    if (gap && gap.invested > gap.shortfall) {
      bad("Money is locked.", `At age ${gap.age} you would have ${short(deflate(plan, gap.invested, gap.age - P.age + 1))} invested but can't reach enough of it. Keep more in cash or unlocked investments.`);
    }
    if (y0.skipped > 0.5) {
      bad("Investing more than you have left.", `This year's plan is ${inr(y0.skipped / 12)} a month above what is left after tax and expenses, so the projection invests less.`);
    } else {
      const later = r.years.find((y) => y.skipped > 0.5);
      if (later) info("Investing gets squeezed.", `From age ${later.age} there isn't always enough left over to invest the full planned amount.`);
    }
    plan.loans.forEach((l, i) => {
      if (l.balance > 0 && r.loans[i].paidAge === null) bad("Loan not paid off.", `At this EMI, ${l.name} is never cleared within the plan.`);
    });
    plan.goals.forEach((g, i) => {
      const s = r.goals[i];
      if (!s.inPlan) info("Goal left out.", `${g.name} is set for age ${g.age}, outside the plan's ages.`);
      else if (s.cost - s.paid > 0.5) bad("Goal falls short.", `${g.name} would be ${Math.floor((s.paid / s.cost) * 100)}% paid for.`);
    });
    if (cover.gap > 0) bad("Life cover is low.", `Your family would need about ${short(cover.gap)} more. See Loans & insurance.`);
    if (!plan.insurance.some((p) => p.kind === "health" && p.cover > 0)) info("No health cover entered.", "One hospital stay can undo years of saving.");
    const monthlyOut = (y0.expense + y0.emi + y0.premium) / 12;
    if (monthlyOut > 0 && P.cash < monthlyOut * 6) {
      info("Emergency money is thin.", `Your cash covers ${(P.cash / monthlyOut).toFixed(1)} months of spending. Six months is a common target.`);
    }
    return out;
  }

  // ---- tabs --------------------------------------------------------------

  const chartCard = (title, hint, get) => {
    const host = el("div"), update = window.lineChart(host);
    refreshers.push(() => update(get()));
    return el("section", { className: "card" }, el("h2", {}, title), el("p", { className: "hint" }, hint), host);
  };
  const retireMarker = () => ({ x: plan.profile.retireAge, label: "Retire" });

  function taxCard() {
    const head = el("thead"), body = el("tbody"), big = el("p", { className: "big" });
    const scroll = el("div", { className: "scroll" }, el("table", {}, head, body));
    refreshers.push(() => {
      const now = E.incomeAt(plan, plan.profile.age);
      const people = [["Me", now.me], ["Spouse", now.spouse]].filter(([, x]) => x.gross > 0);
      big.textContent = !people.length ? "No taxable income this year"
        : now.tax < 0.5 ? "No income tax this year" : `${inr(now.tax)} income tax this year`;
      scroll.hidden = !people.length;
      head.replaceChildren(el("tr", {}, el("th", { scope: "col" }, "This year"), ...people.map(([n]) => el("th", { scope: "col" }, n))));
      const line = (label, get) => el("tr", {}, el("td", {}, label), ...people.map(([, x]) => el("td", {}, inr(get(x)))));
      body.replaceChildren(
        line("Income before tax", (x) => x.gross), line("Less standard deduction", (x) => -x.standard),
        ...(people.some(([, x]) => x.rentCut) ? [line("Less 30% of rent", (x) => -x.rentCut)] : []),
        line("Taxable income", (x) => x.taxable), line("Tax by slab", (x) => x.slab), line("Less rebate and relief", (x) => -x.rebate),
        ...(people.some(([, x]) => x.surcharge) ? [line("Surcharge", (x) => x.surcharge)] : []),
        line(`Health and education cess (${E.TAX.cess}%)`, (x) => x.cess), line("Total tax", (x) => x.total),
        line("Left after tax, a month", (x) => (x.gross - x.total) / 12));
    });
    return el("section", { className: "card" }, el("h2", {}, "Income tax"),
      el("p", { className: "hint" }, `New tax regime for residents, tax year ${E.TAX.year}. Later years use the same slabs unless you set a yearly rise; the government changes them from time to time.`),
      el("div", { className: "fields" }, field(plan.rates, "slabGrowth", E.SCHEMA.rates.slabGrowth, "Slabs rise % a year")),
      el("div", { style: "margin-top:16px" }, big), scroll);
  }

  const TABS = {
    overview: ["Overview", () => {
      const S = E.SCHEMA.profile;
      const list = el("ul", { className: "notices" });
      const noteHead = el("h2", {}, "Worth a look");
      const noteCard = el("section", { className: "card" }, noteHead, list);
      refreshers.push(() => {
        const n = notices(lastResult);
        noteCard.hidden = !n.length;
        list.replaceChildren(...n.map(([isBad, title, text]) => el("li", { className: isBad ? "bad" : "" }, el("b", {}, title), text)));
      });

      const body = el("tbody");
      const by = (key, max, unit, label) => el("span", { className: "by" }, input(whatIf, key, [key === "early" ? "int" : "num", 0, 0, max], { label }), unit);
      const scenario = (label, control, fn) => {
        const cells = [0, 1, 2].map(() => el("td"));
        body.append(el("tr", {}, el("td", {}, label, control ? " " : null, control), ...cells));
        refreshers.push(() => {
          const a = fn ? analyse(fn()) : lastResult, have = a.r.corpusAtRetire;
          cells[0].textContent = have === null ? "–" : short(atRetire(a.p, have));
          cells[1].textContent = a.needed === null ? "–" : short(atRetire(a.p, a.needed));
          cells[2].textContent = lasts(a);
          cells[2].className = a.r.firstShortfallAge === null ? "" : "short";
        });
      };
      scenario("Your plan", null, null);
      scenario("All inflation up by", by("inflation", 10, "% points", "Inflation rise in percentage points"), () => E.shiftInflation(plan, whatIf.inflation));
      scenario("All returns down by", by("returns", 20, "% points", "Fall in returns in percentage points"), () => E.shiftReturns(plan, -whatIf.returns));
      scenario("Retire earlier by", by("early", 40, "years", "Years earlier"), () => E.shiftRetirement(plan, -whatIf.early));
      scenario("All three together", null, () =>
        E.shiftRetirement(E.shiftReturns(E.shiftInflation(plan, whatIf.inflation), -whatIf.returns), -whatIf.early));

      return [
        el("section", { className: "card" }, el("h2", {}, "About you"), el("p", { className: "hint" }, "Cash means your bank balance and emergency money. Anything left over each month is added to it."),
          el("div", { className: "fields" },
            field(plan.profile, "age", S.age, "Age now"), field(plan.profile, "retireAge", S.retireAge, "Retire at"),
            field(plan.profile, "lifeAge", S.lifeAge, "Plan until age"), field(plan.profile, "cash", S.cash, "Cash today ₹", { money: true }))),
        noteCard,
        chartCard("Savings over time", "Cash and investments at the end of each year.", () => {
          const ys = lastResult.r.years;
          return {
            xs: ys.map((y) => y.age), xLabel: "Age", marker: retireMarker(), fmt: short, fmtFull: inr, label: "Line chart of savings by age",
            series: [{ name: "Savings", color: "var(--series-1)", values: ys.map((y, i) => deflate(plan, y.cash + y.invested, i + 1)) }],
          };
        }),
        chartCard("Money in and money out", "Yearly income against everything you pay for: income tax, expenses, EMIs, premiums and goals. Investing is not counted as spending.", () => {
          const ys = lastResult.r.years;
          return {
            xs: ys.map((y) => y.age), xLabel: "Age", marker: retireMarker(), fmt: short, fmtFull: inr, label: "Line chart of yearly income and spending by age",
            series: [
              { name: "Income", color: "var(--series-1)", values: ys.map((y, i) => deflate(plan, y.income, i)) },
              { name: "Spending", color: "var(--series-2)", values: ys.map((y, i) => deflate(plan, y.tax + y.expense + y.emi + y.premium + y.goal, i)) },
            ],
          };
        }),
        el("section", { className: "card" }, el("h2", {}, "What if things go worse?"), el("p", { className: "hint" }, "Change the amounts to test your plan. These don't alter the plan itself."),
          el("div", { className: "scroll" }, el("table", {},
            el("thead", {}, el("tr", {}, ...["Scenario", "Savings at retirement", "Needed at retirement", "Money lasts"].map((t) => el("th", { scope: "col" }, t)))), body))),
      ];
    }],

    cashflow: ["Income, tax & expenses", () => [
      listCard("incomes", "Income", "For salary, enter the monthly amount before tax, without your employer's PF and gratuity. Income stops at retirement unless you set an until age; for rent or a pension that lasts for life, enter 120.", "Add income",
        (row) => (row.amount ? `${inr(row.amount * 12)} a year at today's amount` : "")),
      taxCard(),
      listCard("expenses", "Expenses", "Give each expense its own inflation, or leave it empty to use the plan's. Enter EMIs, premiums and SIPs on their own tabs, not here.", "Add expense",
        (row) => {
          const t = plan.profile.retireAge - plan.profile.age;
          if (!row.amount || t <= 0) return "";
          const rate = row.rate === null ? plan.rates.inflation : row.rate;
          return `At today's lifestyle, ${inr(row.amount * E.grow(rate, t))} a month by age ${plan.profile.retireAge}`;
        }),
    ]],

    investments: ["Investments", () => [
      listCard("investments", "Savings and investments", "Returns are yearly and after tax. Tick the box for money your employer adds, or that was already cut from the income you entered. Adding stops when you retire. Spending in retirement uses cash first, then unlocked investments.", "Add investment",
        (row) => {
          const t = plan.profile.retireAge - plan.profile.age;
          if (t <= 0) return "";
          const post = row.post === null ? plan.rates.postReturn : row.post;
          const pre = row.pre === null ? plan.rates.preReturn : row.pre;
          return `${pct(pre)} until ${plan.profile.retireAge}, then ${pct(post)}`;
        }),
    ]],

    protection: ["Loans & insurance", () => {
      const S = E.SCHEMA.profile, table = el("tbody"), big = el("p", { className: "big" });
      refreshers.push(() => {
        const c = lastResult.cover;
        big.textContent = c.gap > 0 ? `${short(c.gap)} more life cover needed` : "Your life cover is enough";
        const line = (k, v) => el("tr", {}, el("td", {}, k), el("td", {}, v));
        table.replaceChildren(
          line("Family living costs", inr(c.living)), line("Loans to clear", inr(c.debts)), line("Goals", inr(c.goals)),
          line("Less income the family keeps", inr(-c.familyIncome)), line("Less savings today", inr(-c.assets)),
          line("Cover needed", inr(c.need)), line("Cover you have", inr(c.have)));
      });
      return [
        listCard("loans", "Loans", "For a floating-rate loan, update the interest when your bank changes it.", "Add loan",
          (row, i, a) => {
            const s = a.r.loans[i];
            if (!s || row.balance <= 0) return "";
            return s.paidAge === null ? "Never cleared at this EMI" : `Cleared at age ${s.paidAge}`;
          }),
        listCard("insurance", "Insurance", "Premiums are paid from your income each year. Payouts are not part of the projection.", "Add policy"),
        el("section", { className: "card" }, el("h2", {}, "How much life cover do you need?"),
          el("p", { className: "hint" }, "What your family would need if you died today, in today's money, assuming the payout earns the plan's after-retirement return."),
          el("div", { className: "fields" },
            field(plan.profile, "familyYears", S.familyYears, "Years to support family"),
            field(plan.profile, "familyShare", S.familyShare, "% of expenses that continue")),
          el("div", { style: "margin-top:16px" }, big), el("div", { className: "scroll" }, el("table", {}, table))),
      ];
    }],

    goals: ["Goals", () => [
      listCard("goals", "Goals", "Large one-time costs. Each is paid from your savings at the start of the year you reach that age.", "Add goal",
        (row, i, a) => {
          const s = a.r.goals[i];
          if (!s) return "";
          if (!s.inPlan) return "Outside the plan's ages";
          const paid = s.cost < 1 ? "" : s.cost - s.paid <= 0.5 ? "Fully paid for" : `${Math.floor((s.paid / s.cost) * 100)}% paid for`;
          const sip = E.goalSip(plan, row);
          return s.cost < 1 ? "" : `Costs ${short(s.cost)} by then. ${paid}.` + (sip ? ` To save for it separately: ${inr(sip)} a month.` : "");
        }),
    ]],

    rates: ["Rates", () => {
      const S = E.SCHEMA.rates;
      const r = (k, label) => field(plan.rates, k, S[k], label);
      const rows = [];
      const add = (list, type, keys) => plan[list].forEach((row) => keys.forEach(([key, what]) => {
        const box = input(row, key, E.SCHEMA[list][key], { blank: inherited(list, key), label: `${row.name}: ${what}` });
        rows.push(el("tr", {}, el("td", {}, row.name), el("td", {}, type), el("td", {}, what), el("td", {}, box)));
      }));
      add("incomes", "Income", [["rate", "Growth"]]);
      add("expenses", "Expense", [["rate", "Inflation"]]);
      add("investments", "Investment", [["pre", "Return until retirement"], ["post", "Return after retirement"], ["stepUp", "Yearly step-up"]]);
      add("loans", "Loan", [["rate", "Interest"]]);
      add("insurance", "Insurance", [["rate", "Premium rise"]]);
      add("goals", "Goal", [["rate", "Inflation"]]);
      return [
        el("section", { className: "card" }, el("h2", {}, "Plan rates"),
          el("p", { className: "hint" }, "Percent a year. Anything without its own rate uses these, so one change here updates the whole plan. They are starting assumptions, not forecasts."),
          el("div", { className: "fields" }, r("inflation", "Inflation %"), r("incomeGrowth", "Income growth %"),
            r("preReturn", "Return until retirement %"), r("postReturn", "Return after retirement %"), r("cashReturn", "Interest on cash %"),
            r("loanRate", "Loan interest %"), r("stepUp", "SIP step-up %"), r("slabGrowth", "Tax slabs rise %"))),
        el("section", { className: "card" }, el("h2", {}, "Rates for each item"),
          el("p", { className: "hint" }, "Clear a box to go back to the plan rate. Insurance has no plan rate, so clearing it means no rise."),
          el("div", { className: "scroll" }, el("table", {},
            el("thead", {}, el("tr", {}, ...["Item", "Type", "Rate", "% a year"].map((t) => el("th", { scope: "col" }, t)))), el("tbody", {}, ...rows)))),
      ];
    }],

    years: ["Year by year", () => {
      const body = el("tbody");
      const HEAD = ["Age", "Income", "Income tax", "Expenses", "EMIs", "Premiums", "Goals", "Invested from income", "Invested by employer / payroll", "Growth", "Unpaid", "Cash", "Investments", "Loans", "Net worth"];
      const data = () => lastResult.r.years.map((y, i) => [y.age,
        ...[y.income, y.tax, y.expense, y.emi, y.premium, y.goal, y.contributed, y.payroll, y.growth, y.shortfall + y.goalShortfall].map((v) => deflate(plan, v, i)),
        ...[y.cash, y.invested, y.debt, y.net].map((v) => deflate(plan, v, i + 1))].map((v) => Math.round(v) || 0));
      refreshers.push(() => body.replaceChildren(...data().map((r) =>
        el("tr", { className: r[0] === plan.profile.retireAge ? "mark" : "" },
          ...r.map((v, c) => el("td", { className: c === 10 && v > 0 ? "short" : "" }, c ? inr(v) : String(v)))))));
      return [el("section", { className: "card" },
        el("div", { className: "card-head" }, el("h2", {}, "Year by year"),
          el("button", { type: "button", textContent: "Download CSV", onclick: () =>
            download(real ? "plan-todays-rupees.csv" : "plan-future-rupees.csv", "text/csv", [HEAD, ...data()].map((r) => r.join(",")).join("\r\n")) })),
        el("p", { className: "hint" }, "The shaded row is the year you retire. Balances are at the end of each year."),
        el("div", { className: "tall" }, el("table", {}, el("thead", {}, el("tr", {}, ...HEAD.map((h) => el("th", { scope: "col" }, h)))), body)))];
    }],

    compare: ["Compare two plans", () => {
      const results = () => compare.map((c) => E.compareSimulate(c));
      const panels = compare.map((c, i) => {
        const big = el("p", { className: "big" });
        refreshers.push(() => { big.textContent = `${inr(results()[i].withdrawal)} a year`; });
        return el("section", { className: "card" }, el("div", { className: "fields" },
          field(c, "name", ["str", ""], "Name", { wide: true }),
          ...COMPARE_FIELDS.map(([k, label, max]) => field(c, k,
            [["y1", "y2", "gap", "wYears"].includes(k) ? "int" : "num", k === "wYears" ? 1 : 0, k === "wYears" ? 1 : k === "roi" ? -50 : 0, max],
            label, { money: k === "c1" || k === "c2" }))),
        el("p", { className: "hint", style: "margin:16px 0 0" }, "Equal yearly withdrawal"), big);
      });
      const body = el("tbody"), heads = compare.map(() => el("th", { scope: "col" }));
      refreshers.push(() => {
        const [a, b] = results();
        heads.forEach((h, i) => { h.textContent = compare[i].name || `Plan ${i + 1}`; });
        body.replaceChildren(...[["Total invested", "totalInvested"], ["Final corpus", "corpusAtStart"], ["Yearly withdrawal", "withdrawal"], ["Total withdrawn", "totalWithdrawn"]]
          .map(([t, k]) => el("tr", {}, ...[t, inr(a[k]), inr(b[k]), inr(b[k] - a[k])].map((v) => el("td", {}, v)))));
      });
      return [
        el("p", { className: "hint", style: "margin:0" }, "Invest yearly, pause, invest again, then withdraw an equal amount each year until the money is used up. This is separate from your plan and always in future ₹, with no inflation."),
        el("div", { className: "two" }, ...panels),
        chartCard("Corpus over time", "Year-end balances.", () => {
          const rs = results(), n = Math.max(...rs.map((r) => r.timeline.length));
          return {
            xs: Array.from({ length: n }, (_, i) => i), xLabel: "Year", fmt: short, fmtFull: inr, label: "Line chart comparing two corpus plans by year",
            series: rs.map((r, i) => ({ name: compare[i].name || `Plan ${i + 1}`, color: `var(--series-${i + 1})`, values: r.timeline })),
          };
        }),
        el("section", { className: "card" }, el("div", { className: "scroll" }, el("table", {},
          el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Result"), ...heads, el("th", { scope: "col" }, "Difference"))), body))),
      ];
    }],
  };

  function render() {
    refreshers = [];
    $("tabs").replaceChildren(...Object.entries(TABS).map(([id, [label]]) => {
      const b = el("button", { type: "button", textContent: label, onclick: () => {
        tab = id;
        render();
        $("tabs").querySelector("[aria-current]").focus({ preventScroll: true });
      } });
      if (id === tab) b.setAttribute("aria-current", "page");
      return b;
    }));
    const cur = $("tabs").querySelector("[aria-current]");
    $("tabs").scrollLeft = cur.offsetLeft - $("tabs").offsetLeft - 40;
    $("view").replaceChildren(...TABS[tab][1]());
    store();
    recalc();
  }

  // ---- files -------------------------------------------------------------

  function download(name, type, text) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = el("a", { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $("save-file").onclick = () => download("financial-plan.json", "application/json", JSON.stringify({ plan, compare }, null, 2));
  $("open-file").onclick = () => $("file").click();
  $("file").onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (!d || !d.plan || !d.plan.profile) throw new Error("not a plan");
      replaceState({ plan: E.normalize(d.plan), compare: cleanCompare(d.compare) }, `Opened ${f.name}.`);
    } catch (err) {
      say(`Couldn't open ${f.name}. Choose a file made with Save to file.`);
    }
  };
  $("blank").onclick = () => replaceState({ plan: E.normalize({}), compare }, "Started a blank plan.");
  $("sample").onclick = () => replaceState({ plan: E.normalize(E.SAMPLE), compare }, "Loaded the sample plan.");
  document.querySelectorAll("[data-real]").forEach((b) => { b.onclick = () => { real = b.dataset.real === "1"; recalc(); }; });

  load();
  render();
})();

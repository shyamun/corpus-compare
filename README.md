# Financial Planner

Projects your whole financial life year by year: income, expenses, savings and investments, loans, insurance, goals and retirement. It runs in the browser, with nothing to install and no data leaving your device.

## Run

Open https://shyamun.github.io/corpus-compare/, or open `index.html` from this folder in any modern browser.

Your plan is saved in that browser as you type. Use **Save to file** to back it up or move it to another device.

## What it covers

- **Income and expenses:** any number of each, with their own growth or inflation and start/end ages.
- **Income tax:** India's new regime for tax year 2026-27, worked out separately for you and your spouse, with the standard deduction, rebate, marginal relief, surcharge and cess.
- **Investments:** balance, monthly SIP, yearly step-up, lock-in age, and separate returns before and after retirement.
- **Loans and insurance:** payoff age, premiums, and how much life cover your family would need.
- **Goals:** inflated cost, whether the plan can pay for it, and the monthly SIP to reach it separately.
- **Retirement:** savings at retirement against what you need, the age money runs short, the extra SIP that closes the gap, and the earliest retirement age that works.
- **What-ifs:** higher inflation, lower returns and early retirement.
- **Rates:** every inflation, interest and return rate is editable, for the whole plan or per item. An item left empty uses the plan rate.
- **Compare two plans:** the original Corpus Compare calculator.

## Assumptions

- Amounts are entered in today's rupees. Prices, salaries and SIPs step up once a year; balances move monthly.
- Investment returns are effective yearly rates. Loan interest is charged monthly at a twelfth of the yearly rate.
- Each rate stays the same throughout the plan, apart from returns, which can change at retirement.
- Money left over each month goes to cash. Spending uses cash first, then unlocked investments in proportion to their value.
- If there isn't enough left to invest the planned amount, less is invested.
- Income tax is for resident individuals on salary, pension, rent and other income taxed at slab rates. Each plan year is treated as one tax year. The slabs stay as they are unless you set a yearly rise.
- Not calculated: tax on investment interest and capital gains (enter after-tax returns), the old regime, employer NPS deduction, home loan interest on a rented-out house, tax on employer contributions above ₹7.5 lakh, and professional tax.
- The tax rules are in the `TAX` block at the top of `engine.js`. Check them after every Union Budget.

Results are planning estimates, not guarantees or financial advice.

## Development

| File | Purpose |
|---|---|
| `engine.js` | All calculations, no page access |
| `app.js`, `chart.js` | Screens and charts |
| `tests/engine.test.js` | Calculation tests; run `node --test` (Node 20+) |

## Original desktop app

The two-plan comparison is still available as a Python app:

```
pip install -r requirements.txt
python corpus_compare_gui.py
```

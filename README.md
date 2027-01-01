# Financial Planner

Projects your whole financial life year by year: income, expenses, savings and investments, loans, insurance, goals and retirement. It runs in the browser, with nothing to install and no data leaving your device.

## Run

Open `web/index.html` in any modern browser.

Your plan is saved in that browser as you type. Use **Save to file** to back it up or move it to another device.

## What it covers

- **Income and expenses:** any number of each, with their own growth or inflation and start/end ages.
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
- Income tax and tax on withdrawals are not calculated: enter take-home income and after-tax returns.

Results are planning estimates, not guarantees or financial advice.

## Development

| File | Purpose |
|---|---|
| `web/engine.js` | All calculations, no page access |
| `web/app.js`, `web/chart.js` | Screens and charts |
| `tests/engine.test.js` | Calculation tests; run `node --test` (Node 20+) |

## Original desktop app

The two-plan comparison is still available as a Python app:

```
pip install -r requirements.txt
python corpus_compare_gui.py
```

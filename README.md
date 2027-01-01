# Corpus Compare

A desktop app that compares two contribution-and-withdrawal plans side by side.

Each plan contributes a yearly amount for a run of years, pauses for a gap, contributes again, then withdraws an equal amount every year until the corpus is used up. Change any number and the results, comparison table and chart update immediately.

## Run

```
pip install -r requirements.txt
python corpus_compare_gui.py
```

## Assumptions

- Contributions and withdrawals happen at year-end.
- Returns compound annually at the ROI you enter.
- The withdrawal is sized to use up the whole corpus over the chosen number of years.

The results are planning estimates, not guarantees.

"""Predict churn reason from exit-survey answers.

Loads survey-responses.csv from this folder and fits a simple baseline:
the most common reason per plan. Sample code for the Lupi demo library.
"""

import csv
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).parent


def load_rows(path: Path = HERE / "survey-responses.csv") -> list[dict[str, str]]:
    with path.open(newline="") as f:
        return list(csv.DictReader(f))


def fit(rows: list[dict[str, str]]) -> dict[str, str]:
    by_plan: dict[str, Counter[str]] = defaultdict(Counter)
    for row in rows:
        by_plan[row["plan"]][row["reason_for_leaving"]] += 1
    return {plan: counts.most_common(1)[0][0] for plan, counts in by_plan.items()}


def accuracy(model: dict[str, str], rows: list[dict[str, str]]) -> float:
    hits = sum(model[r["plan"]] == r["reason_for_leaving"] for r in rows)
    return hits / len(rows)


if __name__ == "__main__":
    rows = load_rows()
    model = fit(rows)
    print("Most common reason per plan:", model)
    print(f"Baseline accuracy: {accuracy(model, rows):.1%}")

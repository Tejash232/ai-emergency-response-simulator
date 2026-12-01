"""Multi-seed policy comparison on the synthetic city.

    python -m app.simulation.evaluate --seeds 20 --ticks 240

Every policy is run on the same seeds, so each seed gives all policies identical incidents
and traffic (the random streams never look at simulation state). Reported as mean +/- std
over seeds, plus paired win/tie/loss counts against a reference policy.
All numbers are simulation estimates on synthetic data, not a real dispatch system.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass, field

import numpy as np

from app.models.entities import IncidentStatus
from app.simulation.engine import POLICIES, Simulation, SimulationConfig
from app.simulation.metrics import SimulationMetrics, compute_metrics
from app.simulation.scenario import default_fleet, default_hospitals
from app.simulation.synthetic_city import build_grid_city

EPS = 1e-9

# (key, column header)
COLUMNS = [
    ("served", "served"),
    ("unserved", "unserved"),
    ("unserved_severity_points", "unserved sev"),
    ("mean_response_min", "mean resp"),
    ("p95_response_min", "p95 resp"),
    ("total_distance_km", "distance"),
    ("mean_utilization", "util"),
    ("hospital_wait_min_total", "bed wait"),
]
PAIRED_METRICS = [  # lower is better
    ("unserved_severity_points", "unserved severity points"),
    ("mean_response_min", "mean response"),
]


@dataclass
class RunResult:
    policy: str
    seed: int
    metrics: SimulationMetrics
    unserved_severity_points: int  # sum of severity (1-4) over incidents never reached

    def value(self, key: str) -> float | None:
        if key == "unserved_severity_points":
            return float(self.unserved_severity_points)
        return getattr(self.metrics, key)


@dataclass
class Stat:
    mean: float | None
    std: float | None
    n: int


@dataclass
class ComparisonReport:
    ticks: int
    seeds: list[int]
    reference: str | None
    runs: list[RunResult]
    stats: dict[str, dict[str, Stat]]  # policy -> key -> Stat
    paired: dict[str, dict[str, tuple[int, int, int]]] = field(default_factory=dict)  # W/T/L


def run_policy(policy: str, seed: int, ticks: int, **config_kwargs) -> RunResult:
    sim = Simulation(
        build_grid_city(), default_fleet(), default_hospitals(),
        SimulationConfig(seed=seed, policy=policy, **config_kwargs),
    )
    sim.run(ticks)
    severity_points = sum(
        int(i.severity) for i in sim.incidents
        if i.status in (IncidentStatus.PENDING, IncidentStatus.UNASSIGNED)
    )
    return RunResult(policy, seed, compute_metrics(sim), severity_points)


def _stat(values: list[float | None]) -> Stat:
    clean = [v for v in values if v is not None]
    if not clean:
        return Stat(None, None, 0)
    std = float(np.std(clean, ddof=1)) if len(clean) > 1 else 0.0
    return Stat(float(np.mean(clean)), std, len(clean))


def compare_policies(
    policies: tuple[str, ...] | list[str] = POLICIES,
    seeds: list[int] | range = range(20),
    ticks: int = 240,
    reference: str | None = "baseline",
    **config_kwargs,
) -> ComparisonReport:
    seeds = list(seeds)
    runs = [run_policy(p, s, ticks, **config_kwargs) for p in policies for s in seeds]
    by_policy = {p: [r for r in runs if r.policy == p] for p in policies}

    stats = {
        p: {key: _stat([r.value(key) for r in rs]) for key, _ in COLUMNS}
        for p, rs in by_policy.items()
    }

    paired: dict[str, dict[str, tuple[int, int, int]]] = {}
    if reference in by_policy:
        ref_by_seed = {r.seed: r for r in by_policy[reference]}
        for p, rs in by_policy.items():
            if p == reference:
                continue
            paired[p] = {}
            for key, _ in PAIRED_METRICS:
                wins = ties = losses = 0
                for r in rs:
                    a, b = r.value(key), ref_by_seed[r.seed].value(key)
                    if a is None or b is None:
                        continue
                    if abs(a - b) <= EPS:
                        ties += 1
                    elif a < b:
                        wins += 1
                    else:
                        losses += 1
                paired[p][key] = (wins, ties, losses)
    return ComparisonReport(ticks, seeds, reference if reference in by_policy else None,
                            runs, stats, paired)


def _fmt(stat: Stat, digits: int = 1) -> str:
    if stat.mean is None:
        return "n/a"
    return f"{stat.mean:.{digits}f}±{stat.std:.{digits}f}"


def format_report(report: ComparisonReport) -> str:
    seed_range = (f"{report.seeds[0]}..{report.seeds[-1]}" if report.seeds else "none")
    lines = [
        "Policy comparison on synthetic data (simulation estimates, not a real dispatch system)",
        f"{len(report.seeds)} seeds ({seed_range}), "
        f"{report.ticks} simulated minutes per run; mean±std over seeds",
        "",
        f"{'policy':<10}" + "".join(f"{header:>14}" for _, header in COLUMNS),
    ]
    for policy, stats in report.stats.items():
        digits = {"mean_utilization": 2}
        cells = "".join(f"{_fmt(stats[key], digits.get(key, 1)):>14}" for key, _ in COLUMNS)
        lines.append(f"{policy:<10}{cells}")
    if report.paired:
        lines += ["", f"Paired against '{report.reference}' on the same seeds "
                      "(wins/ties/losses, lower is better):"]
        for policy, metrics in report.paired.items():
            parts = [f"{label} {w}/{t}/{l}" for (key, label) in PAIRED_METRICS
                     for (w, t, l) in [metrics[key]]]
            lines.append(f"  {policy:<10}" + "; ".join(parts))
    lines += ["", "Response times cover served incidents only; read them next to 'served' and 'unserved'."]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compare dispatch policies over many seeds.")
    parser.add_argument("--seeds", type=int, default=20, help="number of seeds (0..N-1)")
    parser.add_argument("--ticks", type=int, default=240, help="simulated minutes per run")
    parser.add_argument("--policies", nargs="+", choices=POLICIES, default=list(POLICIES))
    parser.add_argument("--reference", choices=POLICIES, default="baseline")
    parser.add_argument("--surge-count", type=int, default=0)
    parser.add_argument("--surge-tick", type=int, default=0)
    parser.add_argument("--surge-window", type=int, default=1)
    args = parser.parse_args(argv)
    if args.seeds < 1:
        parser.error("--seeds must be at least 1")
    report = compare_policies(
        args.policies, range(args.seeds), args.ticks, args.reference,
        surge_incident_count=args.surge_count,
        surge_arrival_tick=args.surge_tick,
        surge_arrival_window_ticks=args.surge_window,
    )
    print(format_report(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

import pytest

from app.models import IncidentStatus
from app.simulation.evaluate import (
    Stat, _stat, compare_policies, format_report, main, run_policy,
)

POLICIES = ["baseline", "optimal", "nearest", "random"]


def test_stat_helper():
    s = _stat([1.0, 2.0, 3.0])
    assert (s.mean, s.std, s.n) == (2.0, 1.0, 3)
    assert _stat([None, 4.0]) == Stat(4.0, 0.0, 1)
    assert _stat([None, None]) == Stat(None, None, 0)


def test_run_policy_reports_unserved_severity_points():
    result = run_policy("baseline", seed=3, ticks=120)
    assert result.policy == "baseline" and result.seed == 3
    assert result.metrics.policy == "baseline"
    assert result.unserved_severity_points >= result.metrics.unserved  # every point is >= 1
    assert result.value("unserved_severity_points") == float(result.unserved_severity_points)
    assert result.value("served") == result.metrics.served


def test_compare_policies_structure():
    report = compare_policies(POLICIES, range(3), ticks=60)
    assert len(report.runs) == 12
    assert set(report.stats) == set(POLICIES)
    for stats in report.stats.values():
        assert stats["served"].n == 3
        assert 0.0 <= stats["mean_utilization"].mean <= 1.0
    assert report.reference == "baseline" and "baseline" not in report.paired
    assert set(report.paired) == {"optimal", "nearest", "random"}
    for metrics in report.paired.values():
        for wins, ties, losses in metrics.values():
            assert wins + ties + losses <= 3


def test_comparison_is_deterministic():
    a = format_report(compare_policies(POLICIES, range(3), ticks=60))
    b = format_report(compare_policies(POLICIES, range(3), ticks=60))
    assert a == b


def test_same_seed_surge_comparison_uses_identical_config_and_is_repeatable():
    kwargs = dict(surge_incident_count=5, surge_arrival_tick=2,
                  surge_arrival_window_ticks=2, incident_probability=0.0,
                  traffic_change_probability=0.0)
    a = compare_policies(["baseline", "optimal"], [9], ticks=30, **kwargs)
    b = compare_policies(["baseline", "optimal"], [9], ticks=30, **kwargs)
    assert a.runs == b.runs
    assert a.stats == b.stats
    assert a.stats["baseline"]["unserved"].n == 1
    assert a.stats["optimal"]["p95_response_min"].n == 1


def test_a_policy_row_does_not_depend_on_the_other_policies():
    full = compare_policies(POLICIES, range(3), ticks=60)
    alone = compare_policies(["baseline"], range(3), ticks=60)
    assert full.stats["baseline"] == alone.stats["baseline"]


def test_nearest_and_random_are_worse_than_baseline_on_severity():
    report = compare_policies(["baseline", "nearest", "random"], range(10), ticks=200)
    base = report.stats["baseline"]["mean_response_min"].mean
    assert report.stats["nearest"]["mean_response_min"].mean > base
    assert report.stats["random"]["mean_response_min"].mean > base


def test_reference_handling_and_single_seed():
    none = compare_policies(["baseline", "nearest"], range(1), ticks=40, reference=None)
    assert none.paired == {} and none.reference is None
    assert none.stats["baseline"]["served"].std == 0.0
    missing = compare_policies(["nearest"], range(2), ticks=40, reference="baseline")
    assert missing.reference is None and missing.paired == {}


def test_format_report_is_labelled():
    text = format_report(compare_policies(POLICIES, range(2), ticks=40))
    assert "synthetic data" in text and "not a real dispatch system" in text
    for name in POLICIES:
        assert name in text
    assert "Paired against 'baseline'" in text
    assert "served" in text and "unserved sev" in text


def test_empty_seed_report_formats_without_misleading_statistics():
    report = compare_policies(["baseline"], [], ticks=10)
    output = format_report(report)
    assert "0 seeds (none)" in output
    assert "n/a" in output


def test_cli_runs_and_validates_arguments(capsys):
    assert main(["--seeds", "2", "--ticks", "40", "--policies", "baseline", "nearest"]) == 0
    out = capsys.readouterr().out
    assert "baseline" in out and "nearest" in out and "optimal" not in out
    with pytest.raises(SystemExit):
        main(["--seeds", "0"])
    with pytest.raises(SystemExit):
        main(["--policies", "teleport"])


def test_unserved_points_only_count_never_reached_incidents():
    from app.simulation.engine import Simulation, SimulationConfig
    from app.simulation.scenario import default_fleet, default_hospitals
    from app.simulation.synthetic_city import build_grid_city

    sim = Simulation(build_grid_city(), default_fleet(), default_hospitals(),
                     SimulationConfig(seed=5))
    sim.run(200)
    expected = sum(int(i.severity) for i in sim.incidents
                   if i.status in (IncidentStatus.PENDING, IncidentStatus.UNASSIGNED))
    assert run_policy("baseline", 5, 200).unserved_severity_points == expected

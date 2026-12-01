import json

import pytest

from app.models import Ambulance, Capability, Hospital, Severity
from app.simulation.engine import Simulation, SimulationConfig
from app.simulation.metrics import compute_metrics, percentile
from app.simulation.scenario import default_fleet, default_hospitals
from app.simulation.synthetic_city import build_grid_city


def scripted(ambulances, hospitals, **kw) -> Simulation:
    cfg = SimulationConfig(incident_probability=0.0, traffic_change_probability=0.0, **kw)
    return Simulation(build_grid_city(), ambulances, hospitals, cfg)


def full_sim(seed=0, policy="baseline") -> Simulation:
    cfg = SimulationConfig(seed=seed, policy=policy)
    return Simulation(build_grid_city(), default_fleet(), default_hospitals(), cfg)


# ---- percentile helper -----------------------------------------------------
def test_percentile_helper():
    assert percentile(list(range(1, 101)), 95) == pytest.approx(95.05)
    assert percentile([4.0], 95) == 4.0
    assert percentile([], 95) is None


# ---- scripted values ----------------------------------------------------------
def test_single_incident_metrics():
    sim = scripted([Ambulance(1, 11)], [Hospital(1, 24, "H", 5)])
    sim.add_incident(12, Severity.HIGH)
    sim.run(40)
    m = compute_metrics(sim)
    assert (m.incidents_total, m.served, m.resolved, m.unserved) == (1, 1, 1, 0)
    for value in (m.mean_response_min, m.median_response_min, m.p95_response_min, m.max_response_min):
        assert value == pytest.approx(60 / 70)
    assert m.total_distance_km == pytest.approx(5.0)
    assert m.utilization_by_ambulance[1] == pytest.approx(18 / 40)
    assert m.mean_utilization == pytest.approx(0.45)
    assert m.hospital_delayed_missions == 0 and m.hospital_wait_min_total == 0.0
    assert m.hospital_occupancy_ratio == pytest.approx(1 / 5)  # patient still in a bed
    assert m.policy == "baseline" and m.simulated_minutes == 40.0


def test_response_by_severity():
    sim = scripted([Ambulance(1, 11), Ambulance(2, 0)], [Hospital(1, 24, "H", 5)])
    sim.add_incident(12, Severity.HIGH)
    sim.add_incident(12, Severity.LOW)
    sim.run(6)  # the second ambulance needs about 4.1 minutes
    m = compute_metrics(sim)
    assert m.mean_response_by_severity["HIGH"] == pytest.approx(60 / 70)
    assert m.mean_response_by_severity["LOW"] == pytest.approx(2 * 1.2 + 2 * 60 / 70)
    assert m.p95_response_min > m.median_response_min


def test_hospital_wait_is_measured():
    sim = scripted(
        [Ambulance(1, 11), Ambulance(2, 13)], [Hospital(1, 24, "H", 1)], patient_stay_min=20.0)
    sim.add_incident(12, Severity.HIGH)
    sim.add_incident(12, Severity.MEDIUM)
    sim.run(120)
    m = compute_metrics(sim)
    assert m.hospital_delayed_missions == 1
    # second ambulance finished on scene at 60/70 + 8 and got a bed when the first was discharged at tick 33
    assert m.hospital_wait_min_total == pytest.approx(33.0 - (60 / 70 + 8.0))
    assert m.hospital_occupancy_ratio == 0.0


def test_ambulance_still_waiting_at_end_counts_as_delay():
    trauma_only = Hospital(1, 24, "H", 5, 0, frozenset({Capability.TRAUMA}))
    sim = scripted([Ambulance(1, 11)], [trauma_only])
    sim.add_incident(12, Severity.HIGH)
    sim.run(60)
    m = compute_metrics(sim)
    assert m.hospital_delayed_missions == 1
    assert m.hospital_wait_min_total == pytest.approx(60.0 - (60 / 70 + 8.0))
    assert m.resolved == 0 and m.served == 1


def test_unserved_incidents_without_available_ambulances_remain_pending():
    sim = scripted([], [Hospital(1, 24, "H", 5)], incident_timeout_ticks=5)
    sim.add_incident(12, Severity.HIGH)
    sim.add_incident(13, Severity.LOW)
    sim.run(3)
    m = compute_metrics(sim)
    assert (m.unserved, m.still_pending, m.expired, m.served) == (2, 2, 0, 0)
    assert m.mean_response_min is None and m.p95_response_min is None
    assert m.mean_response_by_severity == {}
    sim.run(10)
    m = compute_metrics(sim)
    assert (m.unserved, m.still_pending, m.expired) == (2, 2, 0)


def test_empty_and_zero_length_runs():
    sim = scripted([Ambulance(1, 0)], [Hospital(1, 24, "H", 5)])
    m = compute_metrics(sim)  # nothing has run yet
    assert m.simulated_minutes == 0.0 and m.mean_utilization == 0.0
    sim.run(10)
    m = compute_metrics(sim)
    assert m.incidents_total == 0 and m.unserved == 0 and m.mean_response_min is None
    assert m.total_distance_km == 0.0 and m.mean_utilization == 0.0


def test_to_dict_is_json_serializable():
    sim = full_sim(seed=2)
    sim.run(60)
    data = compute_metrics(sim).to_dict()
    text = json.dumps(data)
    assert "disclaimer" in json.loads(text)
    assert "synthetic" in data["disclaimer"]


# ---- invariants on random runs ----------------------------------------------------
@pytest.mark.parametrize("policy", ["baseline", "optimal"])
@pytest.mark.parametrize("seed", [1, 2, 3])
def test_metric_invariants(policy, seed):
    sim = full_sim(seed=seed, policy=policy)
    sim.run(180)
    m = compute_metrics(sim)
    assert m.resolved <= m.served and m.served + m.unserved <= m.incidents_total
    assert m.unserved == m.expired + m.still_pending
    assert 0.0 <= m.mean_utilization <= 1.0
    assert all(0.0 <= u <= 1.0 for u in m.utilization_by_ambulance.values())
    assert m.total_distance_km == pytest.approx(sum(m.distance_by_ambulance_km.values()))
    assert m.median_response_min <= m.p95_response_min <= m.max_response_min
    assert 0.0 <= m.mean_response_min <= m.max_response_min
    assert 0.0 <= m.hospital_occupancy_ratio <= 1.0
    assert m.hospital_wait_min_total >= 0.0


def test_metrics_are_deterministic():
    a, b = full_sim(seed=9), full_sim(seed=9)
    a.run(150)
    b.run(150)
    assert compute_metrics(a).to_dict() == compute_metrics(b).to_dict()

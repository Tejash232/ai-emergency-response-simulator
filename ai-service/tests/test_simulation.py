import pytest

from app.models import (
    Ambulance, AmbulanceStatus, Capability, Hospital, IncidentStatus, Severity,
)
from app.simulation.engine import Simulation, SimulationConfig
from app.simulation.scenario import default_fleet, default_hospitals
from app.simulation.synthetic_city import build_grid_city


def quiet(**kw) -> SimulationConfig:
    """Config with no random incidents or traffic, for scripted scenarios."""
    config = {"incident_probability": 0.0, "traffic_change_probability": 0.0}
    config.update(kw)
    return SimulationConfig(**config)


def scripted(ambulances, hospitals, **kw) -> Simulation:
    return Simulation(build_grid_city(), ambulances, hospitals, quiet(**kw))


def full_sim(seed=0, policy="baseline") -> Simulation:
    cfg = SimulationConfig(seed=seed, policy=policy)
    return Simulation(build_grid_city(), default_fleet(), default_hospitals(), cfg)


def fingerprint(sim: Simulation):
    return [(e.tick, round(e.time_min, 6), e.event_type, e.entity_id) for e in sim.events]


def test_traffic_stays_stable_when_simulation_has_no_active_work():
    sim = scripted(default_fleet(), default_hospitals(), traffic_change_probability=1.0)
    sim.run(8)
    assert not sim.has_active_work
    assert not any(event.event_type == "traffic_changed" for event in sim.events)


def test_traffic_evolves_while_manual_incident_is_active():
    sim = scripted(default_fleet(), default_hospitals(), traffic_change_probability=1.0)
    sim.add_incident(12, Severity.CRITICAL)
    sim.step()
    assert sim.has_active_work
    assert any(event.event_type == "traffic_changed" for event in sim.events)


def test_pending_incident_does_not_expire_while_all_ambulances_are_busy_and_dispatches_later():
    ambulance = Ambulance(1, 11, status=AmbulanceStatus.TO_INCIDENT)
    sim = scripted([ambulance], [Hospital(1, 24, "H", 5)], incident_timeout_ticks=2)
    incident = sim.add_incident(12, Severity.HIGH)
    sim.run(5)
    assert incident.status == IncidentStatus.PENDING
    assert sim.has_active_work

    ambulance.status = AmbulanceStatus.AVAILABLE
    sim.step()
    assert incident.status in (IncidentStatus.EN_ROUTE, IncidentStatus.ARRIVED)
    assert ambulance.assigned_incident_id == incident.id
    assert sim.missions[ambulance.id].incident_id == incident.id


# ---- scripted timeline ------------------------------------------------
def test_full_mission_timeline():
    sim = scripted([Ambulance(1, 11)], [Hospital(1, 24, "H", 5)])
    inc = sim.add_incident(12, Severity.HIGH)
    sim.run(40)
    times = {e.event_type: e.time_min for e in sim.events}
    assert times["ambulance_dispatched"] == pytest.approx(0.0)
    assert times["ambulance_arrived"] == pytest.approx(60 / 70)
    assert times["scene_complete"] == pytest.approx(60 / 70 + 8.0)
    # hospital route 12 -> 24: 2 arterial roads (60/70 min each) + 2 local roads (1.2 min each)
    assert times["hospital_arrival"] == pytest.approx(60 / 70 + 8.0 + 2 * 60 / 70 + 2 * 1.2)
    assert times["incident_resolved"] == pytest.approx(times["hospital_arrival"] + 5.0)
    assert inc.status == IncidentStatus.RESOLVED
    assert sim.ambulances[0].is_available
    assert sim.ambulances[0].current_node_id == 24


def test_response_time_distance_and_busy_time():
    sim = scripted([Ambulance(1, 11)], [Hospital(1, 24, "H", 5)])
    inc = sim.add_incident(12, Severity.HIGH)
    sim.run(40)
    assert sim.response_times_min[inc.id] == pytest.approx(60 / 70)
    assert sim.ambulance_distance_km[1] == pytest.approx(5.0)  # 1 km out + 4 km to hospital
    assert sim.ambulance_busy_min[1] == pytest.approx(18.0)    # 18 ticks, tick granularity


def test_ambulance_already_at_incident_has_zero_response():
    sim = scripted([Ambulance(1, 12)], [Hospital(1, 24, "H", 5)])
    inc = sim.add_incident(12, Severity.HIGH)
    sim.run(1)
    assert sim.response_times_min[inc.id] == pytest.approx(0.0)
    assert inc.status == IncidentStatus.ARRIVED


def test_incident_status_flow_and_ambulance_statuses():
    sim = scripted([Ambulance(1, 11)], [Hospital(1, 24, "H", 5)])
    inc = sim.add_incident(12, Severity.HIGH)
    seen = []
    for _ in range(25):
        sim.step()
        if not seen or seen[-1][0] != inc.status:
            seen.append((inc.status, sim.ambulances[0].status))
    assert seen == [
        (IncidentStatus.ARRIVED, AmbulanceStatus.AT_INCIDENT),
        (IncidentStatus.TRANSPORTING, AmbulanceStatus.TO_HOSPITAL),
        (IncidentStatus.RESOLVED, AmbulanceStatus.AVAILABLE),
    ]


def test_unknown_node_rejected():
    sim = scripted([Ambulance(1, 0)], [Hospital(1, 24, "H", 5)])
    with pytest.raises(ValueError):
        sim.add_incident(999, Severity.LOW)


def test_config_validation():
    with pytest.raises(ValueError):
        SimulationConfig(policy="teleport")
    with pytest.raises(ValueError):
        SimulationConfig(tick_minutes=0)
    with pytest.raises(ValueError):
        SimulationConfig(incident_probability=1.5)
    with pytest.raises(ValueError):
        SimulationConfig(surge_incident_count=-1)


def test_active_route_recalculates_after_traffic_change_without_resetting_progress():
    sim = scripted([Ambulance(1, 0)], [Hospital(1, 24, "H", 5)], scene_service_min=0)
    inc = sim.add_incident(2, Severity.HIGH)
    sim.step()  # one minute into the first 1.2-minute road
    mission = sim.missions[1]
    assert mission.phase.value == "TO_INCIDENT" and mission.step_left == pytest.approx(0.2)
    distance_before = sim.ambulance_distance_km[1]
    sim.city.set_traffic_factor(sim.city.road_between(1, 2).id, 3.0)
    sim.step()
    assert mission.phase.value == "TO_INCIDENT"
    assert sim.ambulances[0].assigned_incident_id == inc.id
    assert sim.ambulance_distance_km[1] > distance_before
    assert any(e.event_type == "route_recalculated" for e in sim.events)
    assert mission.steps[0].from_node == sim.ambulances[0].current_node_id


def test_active_route_reroutes_around_new_blockage():
    sim = scripted([Ambulance(1, 0)], [Hospital(1, 24, "H", 5)], scene_service_min=0)
    inc = sim.add_incident(2, Severity.HIGH)
    sim.step()
    sim.city.set_blocked(sim.city.road_between(1, 2).id, True)
    sim.step()
    mission = sim.missions[1]
    assert mission.phase.value == "TO_INCIDENT"
    assert sim.ambulances[0].assigned_incident_id == inc.id
    assert mission.steps and mission.steps[0].from_node == sim.ambulances[0].current_node_id
    assert mission.steps[0].to_node != 2


def test_active_route_waits_explicitly_when_destination_becomes_unreachable():
    sim = scripted([Ambulance(1, 0)], [Hospital(1, 24, "H", 5)], scene_service_min=0)
    sim.add_incident(2, Severity.HIGH)
    sim.step()
    for road in sim.city.roads:
        if road.to_node == 2:
            sim.city.set_blocked(road.id, True)
    sim.run(5)
    mission = sim.missions[1]
    assert mission.route_unreachable
    assert sim.ambulances[0].current_node_id != 2
    assert sum(e.event_type == "route_unreachable" for e in sim.events) == 1


def test_unchanged_road_costs_do_not_recalculate_route():
    sim = scripted([Ambulance(1, 0)], [Hospital(1, 24, "H", 5)])
    sim.add_incident(2, Severity.HIGH)
    sim.run(4)
    assert not any(e.event_type in ("route_recalculated", "route_unreachable") for e in sim.events)


def test_surge_generation_is_seeded_scheduled_and_respects_resource_shortage():
    from app.models import IncidentStatus

    config = quiet(seed=33, surge_incident_count=6, surge_arrival_tick=2,
                   surge_arrival_window_ticks=2)
    a = Simulation(build_grid_city(), [Ambulance(1, 0)], [Hospital(1, 24, "H", 1)], config)
    b = Simulation(build_grid_city(), [Ambulance(1, 0)], [Hospital(1, 24, "H", 1)], config)
    a.run(2)
    assert not a.incidents
    a.run(2)
    b.run(4)
    assert len(a.incidents) == len(b.incidents) == 6
    assert [(i.node_id, i.severity, i.required_capability) for i in a.incidents] == [
        (i.node_id, i.severity, i.required_capability) for i in b.incidents
    ]
    assert all(0 <= i.node_id < 25 for i in a.incidents)
    assert sum(i.status == IncidentStatus.EN_ROUTE for i in a.incidents) <= 1
    assert any(i.status == IncidentStatus.PENDING for i in a.incidents)


# ---- hospitals --------------------------------------------------------
def test_full_hospital_makes_ambulance_wait_then_proceed_after_discharge():
    sim = scripted(
        [Ambulance(1, 11), Ambulance(2, 13)], [Hospital(1, 24, "H", 1)], patient_stay_min=20.0)
    first = sim.add_incident(12, Severity.HIGH)
    second = sim.add_incident(12, Severity.MEDIUM)
    for _ in range(120):
        sim.step()
        h = sim.hospitals[0]
        assert 0 <= h.occupied_capacity <= h.total_capacity
    assert first.status == second.status == IncidentStatus.RESOLVED
    starts = [e for e in sim.events if e.event_type == "transport_started"]
    assert len(starts) == 2
    discharge = next(e for e in sim.events if e.event_type == "patient_discharged")
    assert starts[1].time_min >= discharge.time_min  # second waited for a free bed
    assert sim.hospitals[0].occupied_capacity == 0


def test_bed_released_after_patient_stay():
    sim = scripted([Ambulance(1, 11)], [Hospital(1, 24, "H", 5)], patient_stay_min=30.0)
    sim.add_incident(12, Severity.HIGH)
    sim.run(20)
    assert sim.hospitals[0].occupied_capacity == 1
    sim.run(40)
    assert sim.hospitals[0].occupied_capacity == 0


def test_no_capable_hospital_leaves_ambulance_waiting():
    trauma_only = Hospital(1, 24, "H", 5, 0, frozenset({Capability.TRAUMA}))
    sim = scripted([Ambulance(1, 11)], [trauma_only])
    inc = sim.add_incident(12, Severity.HIGH, Capability.GENERAL)
    sim.run(60)
    assert inc.status == IncidentStatus.ARRIVED
    assert sim.ambulances[0].status == AmbulanceStatus.AT_INCIDENT


# ---- unserved incidents -----------------------------------------------
def test_incident_remains_pending_when_no_ambulance_is_available():
    sim = scripted([], [Hospital(1, 24, "H", 5)], incident_timeout_ticks=5)
    inc = sim.add_incident(12, Severity.HIGH)
    sim.run(7)
    assert inc.status == IncidentStatus.PENDING
    assert not any(e.event_type == "incident_unassigned" for e in sim.events)


def test_unreachable_incident_stays_pending_while_ambulance_serves_other_work():
    sim = scripted([Ambulance(1, 0)], [Hospital(1, 0, "H", 5)], incident_timeout_ticks=3)
    for road in sim.city.roads:
        if road.to_node == 24:  # no road leads into node 24
            sim.city.set_blocked(road.id, True)
    unreachable = sim.add_incident(24, Severity.CRITICAL)
    reachable = sim.add_incident(1, Severity.LOW)
    sim.run(10)
    assert unreachable.status == IncidentStatus.PENDING
    assert reachable.status in (IncidentStatus.ARRIVED, IncidentStatus.TRANSPORTING,
                                IncidentStatus.RESOLVED)


# ---- determinism and fairness ------------------------------------------
def test_same_seed_gives_identical_run():
    a, b = full_sim(seed=7), full_sim(seed=7)
    a.run(120)
    b.run(120)
    assert fingerprint(a) == fingerprint(b)
    assert a.response_times_min == b.response_times_min


def test_different_seeds_differ():
    a, b = full_sim(seed=1), full_sim(seed=2)
    a.run(120)
    b.run(120)
    assert fingerprint(a) != fingerprint(b)


def test_policies_face_identical_incidents_and_traffic():
    a, b = full_sim(seed=3, policy="baseline"), full_sim(seed=3, policy="optimal")
    a.run(150)
    b.run(150)

    def world(sim):
        return [(e.tick, e.event_type, e.entity_id, e.detail) for e in sim.events
                if e.event_type in ("incident_created", "traffic_changed")]

    assert world(a) == world(b)
    assert len(world(a)) > 10


def test_both_policies_resolve_incidents():
    for policy in ("baseline", "optimal"):
        sim = full_sim(seed=5, policy=policy)
        sim.run(200)
        assert sim.status_counts().get("RESOLVED", 0) > 5


# ---- invariants over a long run -----------------------------------------
@pytest.mark.parametrize("policy", ["baseline", "optimal"])
def test_state_invariants_hold_every_tick(policy):
    sim = full_sim(seed=11, policy=policy)
    for _ in range(250):
        sim.step()
        busy = {a.id for a in sim.ambulances if not a.is_available}
        assert busy == set(sim.missions)
        incident_ids = [m.incident_id for m in sim.missions.values()]
        assert len(incident_ids) == len(set(incident_ids))
        for h in sim.hospitals:
            assert 0 <= h.occupied_capacity <= h.total_capacity
        for amb in sim.ambulances:
            if not amb.is_available:
                assert amb.assigned_incident_id == sim.missions[amb.id].incident_id
        assert all(r.traffic_factor >= 1.0 for r in sim.city.roads)
    for amb in sim.ambulances:
        assert 0.0 <= sim.ambulance_busy_min[amb.id] <= sim.time_min + 1e-9


def test_capability_rules_respected_end_to_end():
    sim = full_sim(seed=9)
    sim.run(250)
    amb_cap = {a.id: a.capability for a in sim.ambulances}
    for inc in sim.incidents:
        if inc.required_capability == Capability.TRAUMA and inc.assigned_ambulance_id:
            assert amb_cap[inc.assigned_ambulance_id] == Capability.TRAUMA

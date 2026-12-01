import pytest
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def create(**config):
    return client.post("/simulations", json={"config": config})


def test_create_returns_frontend_compatible_isolated_state():
    response = create(seed=19, policy="optimal", incident_probability=0,
                      traffic_change_probability=0, max_ticks=4)
    assert response.status_code == 200
    state = response.json()
    assert state["status"] == "IDLE" and state["tick"] == 0
    assert state["config"] == {
        "scenario_id": "grid-5x5", "policy": "optimal", "seed": 19,
        "tick_minutes": 1, "incident_probability": 0,
        "automatic_incident_generation": False,
        "traffic_change_probability": 0, "max_ticks": 4,
    }
    assert len(state["city"]["nodes"]) == 25
    assert len(state["city"]["roads"]) == 80
    assert len(state["ambulances"]) == 5 and len(state["hospitals"]) == 3
    assert state["incidents"] == [] and state["events"] == []
    assert set(state["ambulances"][0]) == {
        "id", "current_node_id", "status", "capability", "assigned_incident_id",
        "position", "route", "destination_node_id", "destination_hospital_id",
    }


def test_start_pause_step_reset_and_invalid_lifecycle_transitions():
    state = create(incident_probability=0, traffic_change_probability=0, max_ticks=4).json()
    simulation_id = state["id"]
    assert client.post(f"/simulations/{simulation_id}/start").json()["status"] == "RUNNING"
    assert client.post(f"/simulations/{simulation_id}/start").status_code == 409
    assert client.post(f"/simulations/{simulation_id}/pause").json()["status"] == "PAUSED"
    assert client.post(f"/simulations/{simulation_id}/pause").status_code == 409
    stepped = client.post(f"/simulations/{simulation_id}/step").json()
    assert stepped["tick"] == 1 and stepped["status"] == "PAUSED"
    reset = client.post(f"/simulations/{simulation_id}/reset").json()
    assert reset["id"] == simulation_id and reset["tick"] == 0 and reset["status"] == "IDLE"
    assert reset["events"][0]["event_type"] == "simulation_reset"


def test_max_ticks_finish_and_step_after_finish_is_rejected():
    state = create(incident_probability=0, traffic_change_probability=0, max_ticks=1).json()
    simulation_id = state["id"]
    finished = client.post(f"/simulations/{simulation_id}/step").json()
    assert finished["tick"] == 1 and finished["status"] == "FINISHED"
    assert client.post(f"/simulations/{simulation_id}/step").status_code == 409
    assert client.post(f"/simulations/{simulation_id}/start").status_code == 409


def test_running_session_returns_to_idle_without_work_and_can_resume_for_manual_incident():
    state = create(automatic_incident_generation=False, incident_probability=0,
                   traffic_change_probability=1, max_ticks=100).json()
    simulation_id = state["id"]
    client.post(f"/simulations/{simulation_id}/start")
    idle = client.post(f"/simulations/{simulation_id}/step").json()
    assert idle["status"] == "IDLE"
    assert not any(event["event_type"] == "traffic_changed" for event in idle["events"])

    incident = client.post(f"/simulations/{simulation_id}/incidents", json={
        "node_id": 12, "severity": "CRITICAL", "required_capability": "general",
    })
    assert incident.status_code == 200
    client.post(f"/simulations/{simulation_id}/start")
    active = client.post(f"/simulations/{simulation_id}/step").json()
    assert active["status"] == "RUNNING"
    assert active["incidents"][0]["assigned_ambulance_id"] is not None
    assert any(event["event_type"] == "traffic_changed" for event in active["events"])
    paused = client.post(f"/simulations/{simulation_id}/pause").json()
    assert paused["status"] == "PAUSED"
    assert client.post(f"/simulations/{simulation_id}/start").json()["status"] == "RUNNING"
    assert client.post(f"/simulations/{simulation_id}/pause").json()["status"] == "PAUSED"
    reset = client.post(f"/simulations/{simulation_id}/reset").json()
    assert reset["status"] == "IDLE" and reset["tick"] == 0


def test_automatic_generation_keeps_running_but_idle_traffic_is_stable():
    state = create(automatic_incident_generation=True, incident_probability=0,
                   traffic_change_probability=1, max_ticks=100).json()
    client.post(f"/simulations/{state['id']}/start")
    tick = client.post(f"/simulations/{state['id']}/step").json()
    assert tick["status"] == "RUNNING"
    assert not any(event["event_type"] == "traffic_changed" for event in tick["events"])


def test_incident_and_road_updates_mutate_authoritative_simulation():
    state = create(incident_probability=0, traffic_change_probability=0).json()
    simulation_id = state["id"]
    incident = client.post(f"/simulations/{simulation_id}/incidents", json={
        "node_id": 12, "severity": "high", "required_capability": "general",
    })
    assert incident.status_code == 200
    assert incident.json()["node_id"] == 12 and incident.json()["severity"] == "HIGH"
    assert incident.json()["status"] == "PENDING"
    updated = client.patch(f"/simulations/{simulation_id}/roads/0", json={
        "is_blocked": True, "traffic_factor": 2,
    })
    assert updated.status_code == 200
    assert updated.json()["is_blocked"] is True and updated.json()["traffic_factor"] == 2
    current = client.get(f"/simulations/{simulation_id}/state").json()
    assert len(current["incidents"]) == 1
    assert current["city"]["roads"][0]["is_blocked"] is True
    assert client.patch(f"/simulations/{simulation_id}/roads/999", json={"is_blocked": True}).status_code == 422
    assert client.post(f"/simulations/{simulation_id}/incidents", json={
        "node_id": 999, "severity": "LOW",
    }).status_code == 422


def test_automatic_incidents_default_off_but_can_be_enabled():
    default_state = create(incident_probability=1, traffic_change_probability=0).json()
    assert default_state["config"]["automatic_incident_generation"] is False
    simulation_id = default_state["id"]
    for _ in range(5):
        client.post(f"/simulations/{simulation_id}/step")
    assert client.get(f"/simulations/{simulation_id}/state").json()["incidents"] == []

    enabled = create(automatic_incident_generation=True, incident_probability=1,
                     traffic_change_probability=0).json()
    client.post(f"/simulations/{enabled['id']}/step")
    after_tick = client.get(f"/simulations/{enabled['id']}/state").json()
    assert after_tick["config"]["automatic_incident_generation"] is True
    assert len(after_tick["incidents"]) == 1


@pytest.mark.parametrize("automatic", [False, True])
def test_manual_incidents_dispatch_in_both_modes_and_reset_preserves_setting(automatic):
    state = create(automatic_incident_generation=automatic, incident_probability=0,
                   traffic_change_probability=0).json()
    simulation_id = state["id"]
    incident = client.post(f"/simulations/{simulation_id}/incidents", json={
        "node_id": 12, "severity": "CRITICAL", "required_capability": "general",
    }).json()
    dispatched = client.post(f"/simulations/{simulation_id}/step").json()
    assert dispatched["incidents"][0]["id"] == incident["id"]
    assert dispatched["incidents"][0]["assigned_ambulance_id"] is not None
    assert dispatched["decisions"]

    reset = client.post(f"/simulations/{simulation_id}/reset").json()
    assert reset["config"]["automatic_incident_generation"] is automatic
    assert reset["incidents"] == []


def test_incident_remains_in_snapshot_from_dispatch_through_hospital_transport():
    state = create(automatic_incident_generation=False, incident_probability=0,
                   traffic_change_probability=0, max_ticks=100).json()
    simulation_id = state["id"]
    incident = client.post(f"/simulations/{simulation_id}/incidents", json={
        "node_id": 12, "severity": "CRITICAL", "required_capability": "general",
    }).json()
    client.post(f"/simulations/{simulation_id}/start")
    transported = None
    for _ in range(30):
        snapshot = client.post(f"/simulations/{simulation_id}/step").json()
        assert any(item["id"] == incident["id"] for item in snapshot["incidents"])
        if snapshot["incidents"][0]["status"] == "TRANSPORTING":
            transported = snapshot
            break
    assert transported is not None
    ambulance = next(a for a in transported["ambulances"]
                     if a["assigned_incident_id"] == incident["id"])
    assert ambulance["status"] == "TO_HOSPITAL"
    assert ambulance["destination_hospital_id"] is not None
    assert len(ambulance["route"]) > 1


def test_two_close_manual_incidents_keep_ids_and_get_independent_assignments():
    state = create(automatic_incident_generation=False, incident_probability=0,
                   traffic_change_probability=0).json()
    simulation_id = state["id"]
    created = [client.post(f"/simulations/{simulation_id}/incidents", json={
        "node_id": node_id, "severity": "HIGH", "required_capability": "general",
    }).json() for node_id in (12, 13)]
    dispatched = client.post(f"/simulations/{simulation_id}/step").json()
    incidents = {incident["id"]: incident for incident in dispatched["incidents"]}
    assert all(incidents[item["id"]]["assigned_ambulance_id"] is not None for item in created)
    assigned = [incidents[item["id"]]["assigned_ambulance_id"] for item in created]
    assert len(set(assigned)) == 2
    assert all(incidents[item["id"]]["status"] in ("EN_ROUTE", "ARRIVED") for item in created)


def test_metrics_match_existing_engine_metrics():
    state = create(seed=8, incident_probability=0, traffic_change_probability=0,
                   max_ticks=30).json()
    simulation_id = state["id"]
    client.post(f"/simulations/{simulation_id}/incidents", json={
        "node_id": 12, "severity": "HIGH", "required_capability": "general",
    })
    for _ in range(20):
        client.post(f"/simulations/{simulation_id}/step")
    metrics = client.get(f"/simulations/{simulation_id}/metrics")
    assert metrics.status_code == 200
    body = metrics.json()
    assert body["incidents_total"] == 1 and body["served"] == 1
    assert body["mean_response_min"] is not None
    assert body["total_distance_km"] > 0
    assert "disclaimer" in body


def test_evaluation_replays_identical_seeded_policies_and_validates_request():
    request = {"policies": ["baseline", "optimal"], "seeds": [3, 4], "ticks": 20}
    response = client.post("/evaluations", json=request)
    assert response.status_code == 200
    result = response.json()
    assert result["request"] == request
    assert len(result["runs"]) == 4
    assert {(run["policy"], run["seed"]) for run in result["runs"]} == {
        (policy, seed) for policy in request["policies"] for seed in request["seeds"]
    }
    assert all("mean_utilization" in run and "disclaimer" in run for run in result["runs"])
    assert client.post("/evaluations", json={
        "policies": ["baseline", "baseline"], "seeds": [0], "ticks": 10,
    }).status_code == 422


def test_unknown_simulation_ids_and_invalid_config_are_clear():
    missing = "not-a-uuid"
    assert client.get(f"/simulations/{missing}/state").status_code == 404
    assert client.get(f"/simulations/{missing}/metrics").status_code == 404
    assert client.post("/simulations", json={"config": {"policy": "teleport"}}).status_code == 422
    assert client.post("/simulations", json={"config": {"seed": -1}}).status_code == 422

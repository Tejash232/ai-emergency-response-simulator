import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.simulation.synthetic_city import build_grid_city

client = TestClient(app)


def city_payload(city=None):
    """Grid city in the API's JSON shape (architecture-doc field names)."""
    city = city or build_grid_city()
    return {
        "nodes": [{"id": n.id, "x": n.x, "y": n.y, "label": n.label} for n in city.nodes],
        "roads": [
            {"id": r.id, "from_node": r.from_node, "to_node": r.to_node,
             "distance": r.distance_km, "speed_limit": r.speed_limit_kmh,
             "traffic_factor": r.traffic_factor, "is_blocked": r.is_blocked}
            for r in city.roads
        ],
    }


def route(from_node, to_node, payload=None):
    return client.post("/route/plan", json={
        "city": payload or city_payload(), "from_node": from_node, "to_node": to_node})


def dispatch(ambulances, incidents, policy="baseline", tick=10, payload=None):
    return client.post("/dispatch/assign", json={
        "city": payload or city_payload(), "policy": policy, "current_tick": tick,
        "ambulances": ambulances, "incidents": incidents})


def hospital_select(hospitals, from_node=12, capability="GENERAL", payload=None):
    return client.post("/hospital/select", json={
        "city": payload or city_payload(), "from_node": from_node,
        "required_capability": capability, "hospitals": hospitals,
    })


def amb(id, node, **kw):
    return {"id": id, "current_node_id": node, **kw}


def inc(id, node, severity="HIGH", created_at=0, **kw):
    return {"id": id, "node_id": node, "severity": severity, "created_at": created_at, **kw}


# ---- health / docs ----------------------------------------------------------
def test_health():
    body = client.get("/health").json()
    assert body["status"] == "ok" and body["service"] == "ai-service"
    assert "synthetic" in body["disclaimer"]


def test_openapi_lists_required_endpoints():
    paths = client.get("/openapi.json").json()["paths"]
    assert "/route/plan" in paths and "/dispatch/assign" in paths
    assert "/hospital/select" in paths


# ---- /route/plan ------------------------------------------------------------
def test_route_plan_finds_optimal_route():
    r = route(0, 24)
    assert r.status_code == 200
    body = r.json()
    assert body["found"] is True
    assert body["path"][0] == 0 and body["path"][-1] == 24
    assert len(body["steps"]) == 8
    assert body["total_time_min"] == pytest.approx(4 * 1.2 + 4 * 60 / 70)
    assert body["total_distance"] == pytest.approx(8.0)
    assert body["explanation"].startswith("Simulation estimate")
    assert "synthetic" in body["disclaimer"]
    step = body["steps"][0]
    assert set(step) == {"road_id", "from_node", "to_node", "distance", "time_min"}


def test_route_plan_start_equals_goal():
    body = route(7, 7).json()
    assert body["found"] and body["path"] == [7] and body["steps"] == []
    assert body["total_time_min"] == 0.0


def test_route_plan_respects_blocked_and_traffic():
    payload = city_payload()
    direct = next(r for r in payload["roads"] if (r["from_node"], r["to_node"]) == (0, 1))
    direct["is_blocked"] = True
    assert route(0, 1, payload).json()["path"] == [0, 5, 6, 1]
    direct["is_blocked"] = False
    direct["traffic_factor"] = 5.0
    assert route(0, 1, payload).json()["path"] == [0, 5, 6, 1]


def test_route_plan_unreachable_is_200_with_found_false():
    payload = city_payload()
    for r in payload["roads"]:
        if r["to_node"] == 24:
            r["is_blocked"] = True
    r = route(0, 24, payload)
    assert r.status_code == 200
    body = r.json()
    assert body["found"] is False and body["path"] == [] and body["steps"] == []
    assert body["total_time_min"] is None and body["total_distance"] is None


def test_route_plan_unknown_node_is_422():
    r = route(0, 999)
    assert r.status_code == 422
    assert r.json()["error"] == "unknown_node"


def test_route_plan_invalid_city_errors():
    dup = city_payload()
    dup["nodes"].append(dict(dup["nodes"][0]))
    assert route(0, 1, dup).json()["error"] == "invalid_city"

    shortcut = city_payload()
    shortcut["roads"].append({"id": 999, "from_node": 0, "to_node": 12, "distance": 1.0,
                              "speed_limit": 50.0})  # straight line is ~2.83 km
    r = route(0, 12, shortcut)
    assert r.status_code == 422 and r.json()["error"] == "invalid_city"

    dangling = city_payload()
    dangling["roads"].append({"id": 998, "from_node": 0, "to_node": 500, "distance": 9.0,
                              "speed_limit": 50.0})
    assert route(0, 1, dangling).json()["error"] == "invalid_city"


@pytest.mark.parametrize("field,value", [("distance", -1.0), ("speed_limit", 0),
                                         ("traffic_factor", 0.5)])
def test_route_plan_rejects_invalid_road_values(field, value):
    payload = city_payload()
    payload["roads"][0][field] = value
    r = route(0, 1, payload)
    assert r.status_code == 422 and r.json()["error"] == "invalid_request"
    assert isinstance(r.json()["detail"], list)


def test_route_plan_size_cap():
    payload = city_payload()
    payload["nodes"] = [{"id": i, "x": 0.0, "y": 0.0} for i in range(2001)]
    assert route(0, 1, payload).status_code == 422


def test_route_plan_missing_field_is_422():
    r = client.post("/route/plan", json={"city": city_payload(), "from_node": 0})
    assert r.status_code == 422 and r.json()["error"] == "invalid_request"


# ---- /dispatch/assign ---------------------------------------------------------
def test_dispatch_baseline_assigns_nearest():
    r = dispatch([amb(1, 11), amb(2, 0)], [inc(7, 12)])
    assert r.status_code == 200
    body = r.json()
    assert body["policy"] == "baseline" and body["current_tick"] == 10
    d = body["decisions"][0]
    assert (d["incident_id"], d["ambulance_id"]) == (7, 1)
    assert d["response_time_min"] == pytest.approx(60 / 70)
    assert d["route"]["path"] == [11, 12]
    assert d["route"]["total_time_min"] == pytest.approx(60 / 70)
    assert [c["ambulance_id"] for c in d["candidates"]] == [1, 2]
    assert d["explanation"].startswith("Simulation estimate")
    assert "synthetic" in body["disclaimer"]


def test_dispatch_optimal_beats_greedy_on_conflict():
    ambulances = [amb(1, 2), amb(2, 9)]
    incidents = [inc(1, 3), inc(2, 1)]
    greedy = dispatch(ambulances, incidents, "baseline", tick=1).json()["decisions"]
    optimal = dispatch(ambulances, incidents, "optimal", tick=1).json()["decisions"]
    assert [(d["incident_id"], d["ambulance_id"]) for d in greedy] == [(1, 1), (2, 2)]
    assert [(d["incident_id"], d["ambulance_id"]) for d in optimal] == [(1, 2), (2, 1)]
    assert sum(d["response_time_min"] for d in optimal) == pytest.approx(3.6)
    assert sum(d["response_time_min"] for d in optimal) < sum(d["response_time_min"] for d in greedy)


def test_dispatch_accepts_case_insensitive_severity_and_capability():
    r = dispatch(
        [amb(1, 11, capability="TRAUMA")],
        [inc(1, 12, severity="critical", required_capability="Trauma")],
    )
    assert r.status_code == 200
    assert r.json()["decisions"][0]["ambulance_id"] == 1


def test_dispatch_priority_critical_first():
    r = dispatch([amb(1, 11)], [inc(1, 12, "LOW", 0), inc(2, 12, "CRITICAL", 5)])
    decisions = r.json()["decisions"]
    assert [(d["incident_id"], d["ambulance_id"]) for d in decisions] == [(2, 1), (1, None)]


def test_dispatch_unserved_incident_has_nulls():
    d = dispatch([], [inc(1, 12)]).json()["decisions"][0]
    assert d["ambulance_id"] is None and d["response_time_min"] is None and d["route"] is None
    assert "no feasible ambulance" in d["explanation"]


def test_dispatch_ignores_unavailable_ambulances_and_non_pending_incidents():
    r = dispatch(
        [amb(1, 11, status="TO_INCIDENT"), amb(2, 0)],
        [inc(1, 12), inc(2, 13, status="ASSIGNED")],
    )
    decisions = r.json()["decisions"]
    assert [(d["incident_id"], d["ambulance_id"]) for d in decisions] == [(1, 2)]


def test_dispatch_with_no_incidents_returns_empty_list():
    assert dispatch([amb(1, 0)], []).json()["decisions"] == []


def test_dispatch_is_stateless_and_deterministic():
    args = ([amb(1, 2), amb(2, 9)], [inc(1, 3), inc(2, 1)], "optimal")
    assert dispatch(*args).json() == dispatch(*args).json()


def test_dispatch_respects_blocked_roads():
    payload = city_payload()
    for r in payload["roads"]:
        if r["to_node"] == 24:
            r["is_blocked"] = True
    d = dispatch([amb(1, 0)], [inc(1, 24)], payload=payload).json()["decisions"][0]
    assert d["ambulance_id"] is None
    assert d["candidates"][0]["note"] == "rejected: no route with current closures"


def test_dispatch_validation_errors():
    assert dispatch([amb(1, 0), amb(1, 4)], [inc(1, 12)]).json()["error"] == "duplicate_id"
    assert dispatch([amb(1, 0)], [inc(1, 12), inc(1, 13)]).json()["error"] == "duplicate_id"
    assert dispatch([amb(1, 999)], [inc(1, 12)]).json()["error"] == "unknown_node"
    assert dispatch([amb(1, 0)], [inc(1, 999)]).json()["error"] == "unknown_node"
    assert dispatch([amb(1, 0)], [inc(1, 12, severity="URGENT")]).json()["error"] == "invalid_request"
    assert dispatch([amb(1, 0)], [inc(1, 12)], policy="random").status_code == 422
    assert dispatch([amb(1, 0)], [inc(1, 12)], tick=-1).status_code == 422
    assert dispatch([amb(1, 0, capability="flying")], [inc(1, 12)]).status_code == 422


def test_dispatch_size_caps():
    ambulances = [amb(i, 0) for i in range(201)]
    assert dispatch(ambulances, [inc(1, 12)]).status_code == 422


def test_hospital_select_recommends_without_reserving_capacity():
    hs = [
        {"id": 1, "node_id": 24, "name": "Far", "total_capacity": 4},
        {"id": 2, "node_id": 11, "name": "Near", "total_capacity": 2},
    ]
    body = hospital_select(hs).json()
    assert body["hospital_id"] == 2
    assert body["route"]["path"] == [12, 11]
    assert "No bed capacity was reserved" in body["explanation"]
    assert "synthetic" in body["disclaimer"]


def test_hospital_select_reports_full_incompatible_unreachable_and_empty():
    hs = [
        {"id": 1, "node_id": 11, "name": "Full", "total_capacity": 1,
         "occupied_capacity": 1},
        {"id": 2, "node_id": 24, "name": "Trauma", "total_capacity": 2,
         "supported_categories": ["TRAUMA"]},
    ]
    body = hospital_select(hs, capability="GENERAL").json()
    assert body["hospital_id"] is None and body["route"] is None
    assert [c["note"] for c in body["candidates"]] == [
        "rejected: no available capacity", "rejected: lacks general capability",
    ]
    unreachable = city_payload()
    for road in unreachable["roads"]:
        if road["from_node"] == 12:
            road["is_blocked"] = True
    body = hospital_select([
        {"id": 3, "node_id": 11, "name": "Cut off", "total_capacity": 1}
    ], payload=unreachable).json()
    assert body["hospital_id"] is None
    assert body["candidates"][0]["note"] == "rejected: no route with current closures"
    assert hospital_select([]).json()["candidates"] == []


def test_hospital_select_validation_errors():
    good = {"id": 1, "node_id": 11, "name": "H", "total_capacity": 2}
    assert hospital_select([good, dict(good)]).json()["error"] == "duplicate_id"
    bad_node = {**good, "node_id": 999}
    assert hospital_select([bad_node]).json()["error"] == "unknown_node"
    assert hospital_select([{**good, "occupied_capacity": 3}]).json()["error"] == "invalid_request"
    assert hospital_select([good], from_node=999).json()["error"] == "unknown_node"

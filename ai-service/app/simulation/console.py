"""Console runner for the simulation.

    python -m app.simulation.console --seed 42 --ticks 120 --policy baseline
    python -m app.simulation.console --seed 42 --ticks 60 --events

All numbers are simulation estimates on synthetic data, not a real dispatch system.
"""
from __future__ import annotations

import argparse

from app.simulation.engine import POLICIES, Simulation, SimulationConfig
from app.simulation.scenario import default_fleet, default_hospitals
from app.simulation.synthetic_city import build_grid_city


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run the synthetic emergency simulation.")
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--ticks", type=int, default=120, help="simulated minutes to run")
    parser.add_argument("--policy", choices=POLICIES, default="baseline")
    parser.add_argument("--surge-count", type=int, default=0)
    parser.add_argument("--surge-tick", type=int, default=0)
    parser.add_argument("--surge-window", type=int, default=1)
    parser.add_argument("--events", action="store_true", help="print the full event log")
    args = parser.parse_args(argv)

    sim = Simulation(
        build_grid_city(), default_fleet(), default_hospitals(),
        SimulationConfig(seed=args.seed, policy=args.policy,
                         surge_incident_count=args.surge_count,
                         surge_arrival_tick=args.surge_tick,
                         surge_arrival_window_ticks=args.surge_window),
    )
    sim.run(args.ticks)

    if args.events:
        for e in sim.events:
            print(f"t={e.time_min:7.2f}  {e.event_type:20s} #{e.entity_id}  {e.detail}")
        print()

    print("Simulation estimates on synthetic data (not a real dispatch system)")
    print(f"policy={args.policy} seed={args.seed} ticks={args.ticks}")
    print(f"incidents created: {len(sim.incidents)}")
    for status, count in sorted(sim.status_counts().items()):
        print(f"  {status}: {count}")
    times = list(sim.response_times_min.values())
    if times:
        print(f"first-arrival response: {len(times)} served, simple mean {sum(times) / len(times):.2f} min")
    else:
        print("first-arrival response: no incident reached yet")
    distances = ", ".join(f"{a}: {d:.1f}" for a, d in sorted(sim.ambulance_distance_km.items()))
    print(f"distance km by ambulance: {distances}")
    beds = ", ".join(f"{h.id}: {h.occupied_capacity}/{h.total_capacity}" for h in sim.hospitals)
    print(f"hospital beds used: {beds}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

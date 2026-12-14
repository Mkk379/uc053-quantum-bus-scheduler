"""
UC-053 Transit Schedule Decoder, Vehicle Trip-Chaining & MTW Act 1961 Crew Rostering Engine.

Decodes QUBO binary bitstrings (or manual/classical headways) into:
  - Per-route, per-time-band service frequencies, load factors, wait times
  - Depot-constrained vehicle trip blocks (staggered departures, revenue km, deadhead km, layovers)
  - Solver-agnostic paired Driver + Conductor crew rosters respecting India's Motor Transport
    Workers Act, 1961 (Sections 13-16: max 8h regular duty, max 10h spread-over, 30m break after 5h, 2x OT)
"""
from __future__ import annotations

from typing import Dict, List
import math
import numpy as np

from .qubo_builder import (
    COST_RATES,
    DEFAULT_NODES,
    QUBOProblem,
    SCENARIOS,
    TIME_BANDS,
    deadhead_km,
    has_festival_hub,
    route_distance_km,
)
from .routing import compute_network_travel_summary, compute_route_avg_travel_stats


def _fmt_time(mins: float) -> str:
    total = int(round(mins))
    h, m = divmod(total, 60)
    return f"{h:02d}:{m:02d}"


def decode_qubo_to_headways(routes: List[dict], qubo: QUBOProblem, bitstring: np.ndarray) -> List[dict]:
    """Converts a QUBO binary solution vector into route headway schedules."""
    decoded = []
    active_idx = 0
    for r in routes:
        r_copy = dict(r)
        if not r.get("active", True):
            r_copy["headways"] = [0, 0, 0, 0]
            decoded.append(r_copy)
            continue

        hws = []
        for b_idx in range(len(TIME_BANDS)):
            chosen_hw = None
            for l_idx, hw in enumerate(qubo.headway_levels):
                q = qubo.var_index[(active_idx, b_idx, l_idx)]
                if int(bitstring[q]) == 1:
                    chosen_hw = hw
                    break
            if chosen_hw is None:
                chosen_hw = 15 if b_idx in (0, 2) else 20
            hws.append(chosen_hw)
        r_copy["headways"] = hws
        decoded.append(r_copy)
        active_idx += 1
    return decoded


def solve_classical_joint_headways(
    routes: List[dict],
    scenario_key: str = "weekday",
    fleet_cap: int = 72,
    bus_cap: int = 60,
    max_peak_headway: int = 15,
    nodes: Dict[str, dict] = DEFAULT_NODES,
) -> List[dict]:
    """Classical demand-proportional joint headway heuristic respecting fleet cap."""
    sc = SCENARIOS.get(scenario_key, SCENARIOS["weekday"])
    eff_cap = max(18, int(round(fleet_cap * sc["fleet_mult"])))
    configs = []

    for r in routes:
        r_copy = dict(r)
        dkm = float(r.get("custom_dist_km") or route_distance_km(r["stops"], nodes))
        cycle = (round((dkm / COST_RATES["avg_speed_kmh"]) * 60.0) + COST_RATES["layover_min"]) * 2.0
        is_fest = has_festival_hub(r["stops"])
        hws = []
        for b_idx in range(len(TIME_BANDS)):
            mult = sc["demand_mult"][b_idx] * (sc["sim_boost"] if is_fest else 1.0)
            dem = r["base_demand"][b_idx] * mult
            req_trips = max(1.5, dem / (bus_cap * 0.80))
            h = int(round(60.0 / req_trips))
            if b_idx in (0, 2):
                h = min(h, max_peak_headway)
            hws.append(max(6, min(35, h)))
        r_copy["headways"] = hws
        r_copy["_cycle"] = cycle
        configs.append(r_copy)

    # Relax lowest-load route if fleet exceeds cap
    for _ in range(50):
        used = sum(
            max(1, int(math.ceil(c["_cycle"] / min(c["headways"]))))
            for c in configs if c.get("active", True)
        )
        if used <= eff_cap:
            break
        active = [c for c in configs if c.get("active", True) and min(c["headways"][0], c["headways"][2]) < 22]
        if not active:
            break
        active.sort(key=lambda c: c["base_demand"][0] / ((60.0 / c["headways"][0]) * bus_cap))
        active[0]["headways"][0] = min(24, active[0]["headways"][0] + 1)
        active[0]["headways"][2] = min(24, active[0]["headways"][2] + 1)

    for c in configs:
        c.pop("_cycle", None)
    return configs


def evaluate_full_schedule(
    route_configs: List[dict],
    mode_name: str,
    scenario_key: str = "weekday",
    fleet_cap: int = 72,
    bus_cap: int = 60,
    max_regular_duty_hrs: float = 8.0,
    nodes: Dict[str, dict] = DEFAULT_NODES,
) -> dict:
    """
    Solver-agnostic operational KPI, vehicle trip-chaining, and MTW Act 1961 crew roster evaluator.
    Applies identical vehicle-blocking and shift-splitting rules across all solver modes so
    manual, classical, SQA, and QAOA schedules are benchmarked on a strictly level playing field.
    """
    sc = SCENARIOS.get(scenario_key, SCENARIOS["weekday"])
    is_baseline = mode_name == "manual_baseline"

    total_base_cap = sum(n.get("fleet_cap", 0) for n in nodes.values() if n.get("type") == "depot")
    eff_total = max(18, int(round(fleet_cap * sc["fleet_mult"])))
    depot_caps = {}
    allocated = 0
    depots = [n for n in nodes.values() if n.get("type") == "depot"]
    for idx, d in enumerate(depots):
        if idx < len(depots) - 1:
            cap = max(4, int(round((d["fleet_cap"] / max(1, total_base_cap)) * eff_total)))
            depot_caps[d["id"]] = cap
            allocated += cap
        else:
            depot_caps[d["id"]] = max(4, eff_total - allocated)
    depot_caps["TOTAL"] = eff_total

    total_demand_pax = 0.0
    total_served_pax = 0.0
    total_weighted_wait = 0.0
    total_reliable_trips = 0.0
    total_scheduled_trips = 0.0
    total_rev_km = 0.0
    total_dh_km = 0.0

    band_demand_totals = [0, 0, 0, 0]
    band_capacity_totals = [0, 0, 0, 0]
    route_metrics: Dict[str, dict] = {}
    vehicles: List[dict] = []
    crew_duties: List[dict] = []
    depot_used: Dict[str, int] = {d["id"]: 0 for d in depots}

    bus_counter = 101
    crew_counter = 1

    for rc in route_configs:
        dkm = float(rc.get("custom_dist_km") or route_distance_km(rc["stops"], nodes))
        one_way = round((dkm / COST_RATES["avg_speed_kmh"]) * 60.0)
        cycle = int((one_way + COST_RATES["layover_min"]) * 2)
        dh_one_way = deadhead_km(rc["depot"], rc["stops"][0], nodes)
        active = rc.get("active", True)
        hws = rc.get("headways") or rc.get("manual_headways") or [15, 15, 15, 20]
        is_fest = has_festival_hub(rc["stops"])

        band_stats = []
        for b_idx, band in enumerate(TIME_BANDS):
            mult = sc["demand_mult"][b_idx] * (sc["sim_boost"] if is_fest else 1.0)
            dem_hr = int(round(rc["base_demand"][b_idx] * mult))
            total_demand_pax += dem_hr * band["hours"]
            band_demand_totals[b_idx] += dem_hr

            if not active or hws[b_idx] <= 0:
                band_stats.append({
                    "band_idx": b_idx, "headway": 0, "demand_hr": dem_hr,
                    "capacity_hr": 0, "load_factor": 0.0, "avg_wait_min": 60.0, "buses_needed": 0,
                })
                continue

            hw = max(4, min(45, int(hws[b_idx])))
            trips_hr = 60.0 / hw
            cap_hr = trips_hr * bus_cap
            load_factor = dem_hr / max(1.0, cap_hr)
            served_hr = min(dem_hr, cap_hr * 1.12)
            served_pax = served_hr * band["hours"]
            avg_wait = hw / 2.0 + (max(0.0, load_factor - 0.95) * 14.0)
            buses_needed = max(1, int(math.ceil(cycle / hw)))

            total_served_pax += served_pax
            total_weighted_wait += avg_wait * served_pax
            band_capacity_totals[b_idx] += int(round(cap_hr))

            band_trips = round(trips_hr * band["hours"])
            total_scheduled_trips += band_trips
            on_time = 0.68 if load_factor > 1.05 else (0.84 if load_factor > 0.88 else 0.96)
            total_reliable_trips += band_trips * on_time

            band_stats.append({
                "band_idx": b_idx,
                "headway": hw,
                "demand_hr": dem_hr,
                "capacity_hr": int(round(cap_hr)),
                "load_factor": round(load_factor, 3),
                "avg_wait_min": round(avg_wait, 1),
                "buses_needed": buses_needed,
            })

        peak_buses = max((bs["buses_needed"] for bs in band_stats), default=0) if active else 0
        off_peak_buses = min(band_stats[1]["buses_needed"], peak_buses) if active else 0
        am_hw = max(4, band_stats[0]["headway"] if band_stats and band_stats[0]["headway"] > 0 else 15)

        for b in range(peak_buses):
            bus_prefix = rc.get("bus_prefix") or "AP31-Z"
            bus_id = f"{bus_prefix}-{bus_counter}"
            bus_counter += 1
            is_all_day = b < off_peak_buses
            depot = rc["depot"]
            depot_used[depot] = depot_used.get(depot, 0) + 1

            segments = []
            rev_km = 0.0
            dh_km_bus = dh_one_way * 2.0
            # Stagger bus departures along the AM headway so vehicles don't bunch at 06:00
            stagger = (b * am_hw) % max(1, cycle)

            if is_all_day:
                runs_late = b < max(1, band_stats[3]["buses_needed"])
                end_time = 1365 if runs_late else 1200
                start_t = 360 + stagger
                pull_out_start = max(330, start_t - 15)
                segments.append({"type": "deadhead", "start": pull_out_start, "end": start_t, "label": "Pull-out"})
                t = start_t
                while t + cycle <= end_time:
                    b_id = 0 if t < 600 else (1 if t < 960 else (2 if t < 1200 else 3))
                    trip_end = t + cycle - int(COST_RATES["layover_min"])
                    segments.append({"type": "trip", "start": t, "end": trip_end, "label": f"{rc['id']} Trip", "band_idx": b_id})
                    segments.append({"type": "layover", "start": trip_end, "end": t + cycle, "label": "Layover"})
                    rev_km += dkm * 2.0
                    t += cycle
                pull_in_end = min(1380, t + 15)
                segments.append({"type": "deadhead", "start": t, "end": pull_in_end, "label": "Pull-in"})

                mid = int(round((pull_out_start + pull_in_end) / 2))
                for sh_s, sh_e in ((pull_out_start, mid), (mid, pull_in_end)):
                    spread_hrs = round((sh_e - sh_s) / 60.0, 1)
                    brk = 0.5 if spread_hrs > 5.0 else 0.0
                    duty_hrs = round(spread_hrs - brk, 1)
                    ot_hrs = max(0.0, round(duty_hrs - max_regular_duty_hrs, 1))
                    status = "Violation" if spread_hrs > 10.0 else ("Overtime" if ot_hrs > 0 else "Compliant")
                    cost = int(round((min(duty_hrs, max_regular_duty_hrs) + ot_hrs * COST_RATES["crew_ot_multiplier"]) * COST_RATES["crew_reg_per_hr"]))
                    crew_duties.append({
                        "id": f"CRW-{crew_counter:03d}", "driver": f"D-{100 + crew_counter}",
                        "conductor": f"C-{200 + crew_counter}", "depot": depot,
                        "depot_name": rc.get("depot_name") or nodes.get(depot, {}).get("name", depot),
                        "bus_id": bus_id, "route_id": rc["id"],
                        "shift_window": f"{_fmt_time(sh_s)}-{_fmt_time(sh_e)}",
                        "duty_hrs": duty_hrs, "break_taken": "30m @ 4.5h" if brk > 0 else "N/A (<5h)",
                        "spread_hrs": spread_hrs, "ot_hrs": ot_hrs, "cost_inr": cost, "status": status,
                    })
                    crew_counter += 1
            else:
                dh_km_bus = dh_one_way * 4.0
                am_start = 360 + min(45, stagger)
                segments.append({"type": "deadhead", "start": am_start - 15, "end": am_start, "label": "AM Pull-out"})
                t1 = am_start
                while t1 + cycle <= 600:
                    segments.append({"type": "trip", "start": t1, "end": t1 + cycle - int(COST_RATES["layover_min"]), "label": f"{rc['id']} AM", "band_idx": 0})
                    rev_km += dkm * 2.0
                    t1 += cycle
                am_end = t1 + 12
                segments.append({"type": "deadhead", "start": t1, "end": am_end, "label": "Depot Rest"})

                pm_start = 960 + min(45, stagger)
                segments.append({"type": "deadhead", "start": pm_start - 15, "end": pm_start, "label": "PM Pull-out"})
                t2 = pm_start
                while t2 + cycle <= 1200:
                    segments.append({"type": "trip", "start": t2, "end": t2 + cycle - int(COST_RATES["layover_min"]), "label": f"{rc['id']} PM", "band_idx": 2})
                    rev_km += dkm * 2.0
                    t2 += cycle
                pm_end = t2 + 12
                segments.append({"type": "deadhead", "start": t2, "end": pm_end, "label": "Pull-in"})

                for sh_s, sh_e in ((am_start - 15, am_end), (pm_start - 15, pm_end)):
                    spread_hrs = max(1.0, round((sh_e - sh_s) / 60.0, 1))
                    brk = 0.5 if spread_hrs > 5.0 else 0.0
                    duty_hrs = round(spread_hrs - brk, 1)
                    ot_hrs = max(0.0, round(duty_hrs - max_regular_duty_hrs, 1))
                    status = "Violation" if spread_hrs > 10.0 else ("Overtime" if ot_hrs > 0 else "Compliant")
                    cost = int(round((min(duty_hrs, max_regular_duty_hrs) + ot_hrs * COST_RATES["crew_ot_multiplier"]) * COST_RATES["crew_reg_per_hr"]))
                    crew_duties.append({
                        "id": f"CRW-{crew_counter:03d}", "driver": f"D-{100 + crew_counter}",
                        "conductor": f"C-{200 + crew_counter}", "depot": depot,
                        "depot_name": rc.get("depot_name") or nodes.get(depot, {}).get("name", depot),
                        "bus_id": bus_id, "route_id": rc["id"],
                        "shift_window": f"{_fmt_time(sh_s)}-{_fmt_time(sh_e)}",
                        "duty_hrs": duty_hrs, "break_taken": "30m @ 4.5h" if brk > 0 else "N/A (<5h)",
                        "spread_hrs": spread_hrs, "ot_hrs": ot_hrs, "cost_inr": cost, "status": status,
                    })
                    crew_counter += 1

            total_rev_km += rev_km
            total_dh_km += dh_km_bus
            vehicles.append({
                "bus_id": bus_id, "depot": depot,
                "depot_name": rc.get("depot_name") or nodes.get(depot, {}).get("name", depot),
                "route_id": rc["id"], "route_name": rc.get("name", rc["id"]),
                "is_all_day": is_all_day, "rev_km": int(round(rev_km)), "dh_km": int(round(dh_km_bus)),
                "segments": segments,
            })

        travel_stats = compute_route_avg_travel_stats(rc, band_stats, nodes=nodes, one_way_min=one_way)
        route_metrics[rc["id"]] = {
            "dist_km": dkm, "one_way_min": one_way, "cycle_min": cycle,
            "peak_buses": peak_buses, "band_stats": band_stats,
            "max_load": max((bs["load_factor"] for bs in band_stats), default=0.0),
            **travel_stats,
        }

    active_buses = len(vehicles)
    fleet_overflow = max(0, active_buses - depot_caps["TOTAL"])
    idle_buses = max(0, depot_caps["TOTAL"] - active_buses)

    fuel_cost = int(round(total_rev_km * COST_RATES["fuel_per_km"]))
    deadhead_cost = int(round(total_dh_km * COST_RATES["deadhead_per_km"]))
    fixed_fleet_cost = int(round(active_buses * COST_RATES["fixed_bus_per_day"]))

    regular_crew_cost = 0
    overtime_crew_cost = 0
    total_ot_hrs = 0.0
    violation_count = 0
    overtime_crew_count = 0
    compliant_crew_count = 0

    for cd in crew_duties:
        reg_h = min(cd["duty_hrs"], max_regular_duty_hrs)
        regular_crew_cost += int(round(reg_h * COST_RATES["crew_reg_per_hr"]))
        overtime_crew_cost += int(round(cd["ot_hrs"] * COST_RATES["crew_reg_per_hr"] * COST_RATES["crew_ot_multiplier"]))
        total_ot_hrs += cd["ot_hrs"]
        if cd["status"] == "Violation":
            violation_count += 1
        elif cd["status"] == "Overtime":
            overtime_crew_count += 1
        else:
            compliant_crew_count += 1

    total_cost = fuel_cost + deadhead_cost + fixed_fleet_cost + regular_crew_cost + overtime_crew_cost
    coverage_pct = min(100.0, (total_served_pax / max(1.0, total_demand_pax)) * 100.0)
    reliability_pct = min(100.0, (total_reliable_trips / max(1.0, total_scheduled_trips)) * 100.0)
    avg_wait_min = total_weighted_wait / max(1.0, total_served_pax)
    travel_summary = compute_network_travel_summary(
        route_configs, nodes=nodes, route_metrics=route_metrics, use_manual=is_baseline
    )

    return {
        "mode": mode_name,
        "scenario": scenario_key,
        "kpis": {
            "coverage_pct": round(coverage_pct, 1),
            "reliability_pct": round(reliability_pct, 1),
            "total_cost_inr": total_cost,
            "avg_wait_min": round(avg_wait_min, 1),
            "avg_travel_time_min": travel_summary["avg_travel_time_min"],
            "avg_in_vehicle_min": travel_summary["avg_in_vehicle_min"],
            "avg_shortest_dist_km": travel_summary["avg_shortest_dist_km"],
            "connectivity_pct": travel_summary["connectivity_pct"],
            "connected_stop_pairs": travel_summary["connected_stop_pairs"],
            "total_stop_pairs": travel_summary["total_stop_pairs"],
            "active_buses": active_buses,
            "idle_buses": idle_buses,
            "fleet_cap": depot_caps["TOTAL"],
            "fleet_overflow": fleet_overflow,
            "total_ot_hrs": round(total_ot_hrs, 1),
            "violation_count": violation_count,
            "overtime_crew_count": overtime_crew_count,
            "compliant_crew_count": compliant_crew_count,
            "total_rev_km": int(round(total_rev_km)),
            "total_dh_km": int(round(total_dh_km)),
        },
        "costs": {
            "fuel_cost": fuel_cost,
            "deadhead_cost": deadhead_cost,
            "fixed_fleet_cost": fixed_fleet_cost,
            "regular_crew_cost": regular_crew_cost,
            "overtime_crew_cost": overtime_crew_cost,
        },
        "band_demand_totals": band_demand_totals,
        "band_capacity_totals": band_capacity_totals,
        "depot_used": depot_used,
        "depot_caps": depot_caps,
        "route_metrics": route_metrics,
        "travel_summary": travel_summary,
        "routes": route_configs,
        "vehicles": vehicles,
        "crew_duties": crew_duties,
    }

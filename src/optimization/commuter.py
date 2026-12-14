"""
Commuter-facing Transit Intelligence Engine (Chennai One / Tummoc style).

Computes strictly passenger-relevant transit information from the published
optimized bus network:
  - Which buses pass through any area / stop (in both directions)
  - Exact estimated clock times when each bus reaches a stop & downstream areas
  - Average ticket cost (Ordinary, Express/AC, and average fare in INR)
  - End-to-end commuter journey plans with boarding/alighting clock times & crowd levels
"""
from __future__ import annotations

from typing import Dict, List, Optional, Tuple

from .qubo_builder import DEFAULT_NODES, TIME_BANDS, haversine_km
from .routing import compute_route_segments, find_shortest_transit_routes

SERVICE_START_MIN = 360   # 06:00 AM
SERVICE_END_MIN = 1380    # 11:00 PM

DEFAULT_COMMUTER_FARE_CONFIG: Dict[str, float] = {
    "base_fare_inr": 10.0,
    "base_km": 2.0,
    "per_km_inr": 1.6,
    "min_fare_inr": 10.0,
    "max_fare_inr": 50.0,
    "express_multiplier": 1.35,
    "transfer_discount_pct": 10.0,
}


def format_clock_12h(minutes_from_midnight: float) -> str:
    """Formats minutes since midnight into 12-hour clock (e.g. '08:15 AM')."""
    total = int(round(minutes_from_midnight)) % 1440
    h24, m = divmod(total, 60)
    suffix = "AM" if h24 < 12 else "PM"
    h12 = h24 % 12
    if h12 == 0:
        h12 = 12
    return f"{h12:02d}:{m:02d} {suffix}"


def band_idx_for_minute(minute_of_day: int) -> Tuple[int, bool, int]:
    """
    Returns (band_idx, is_operating_now, effective_query_min).
    If outside 06:00-23:00, falls back to AM Peak starting at 06:00 AM.
    """
    m = int(minute_of_day) % 1440
    for idx, b in enumerate(TIME_BANDS):
        if b["start_min"] <= m < b["end_min"]:
            return idx, True, m
    return 0, False, SERVICE_START_MIN


def compute_ticket_fare(
    dist_km: float,
    transfers: int = 0,
    fare_config: Optional[dict] = None,
) -> dict:
    """Computes realistic stage-based Indian city bus fares in INR."""
    cfg = {**DEFAULT_COMMUTER_FARE_CONFIG, **(fare_config or {})}
    base_fare = float(cfg["base_fare_inr"])
    base_km = float(cfg["base_km"])
    per_km = float(cfg["per_km_inr"])
    min_fare = float(cfg["min_fare_inr"])
    max_fare = float(cfg["max_fare_inr"])
    exp_mult = float(cfg["express_multiplier"])
    xfer_disc = float(cfg.get("transfer_discount_pct", 0.0))

    raw_ord = base_fare + max(0.0, float(dist_km) - base_km) * per_km
    ordinary = max(min_fare, min(max_fare, raw_ord))
    if transfers > 0 and xfer_disc > 0:
        ordinary = max(min_fare, ordinary * (1.0 - min(40.0, xfer_disc) / 100.0))

    ordinary_inr = int(round(ordinary))
    express_inr = int(round(max(ordinary_inr + 3, min(max_fare * exp_mult, ordinary * exp_mult))))
    avg_ticket_inr = int(round((ordinary_inr + express_inr) / 2.0))

    return {
        "ordinary_fare_inr": ordinary_inr,
        "express_fare_inr": express_inr,
        "avg_ticket_inr": avg_ticket_inr,
        "fare_range_label": f"₹{ordinary_inr}–₹{express_inr}",
    }


def _crowd_label(load_factor: float) -> str:
    if load_factor >= 0.92:
        return "Crowded"
    if load_factor >= 0.65:
        return "Moderate"
    return "Seats Available"


def _route_band_headway_and_load(
    route: dict,
    band_idx: int,
    route_metrics: Optional[Dict[str, dict]] = None,
) -> Tuple[int, float]:
    if route_metrics and route["id"] in route_metrics:
        b_stats = route_metrics[route["id"]].get("band_stats") or []
        if 0 <= band_idx < len(b_stats):
            hw = int(b_stats[band_idx].get("headway", 0))
            lf = float(b_stats[band_idx].get("load_factor", 0.65))
            return hw, lf
    hws = route.get("headways") or route.get("manual_headways") or [15, 14, 15, 16]
    hw = int(hws[band_idx]) if 0 <= band_idx < len(hws) else 15
    return hw, 0.65


def _build_directional_stop_offsets(
    route: dict,
    nodes: Dict[str, dict],
    reverse: bool = False,
) -> List[dict]:
    """
    Returns ordered list of stops in a single direction with cumulative
    ride time (min) and cumulative distance (km) from the direction's origin terminal.
    """
    segs = compute_route_segments(route, nodes=nodes)
    if not segs:
        return []

    if not reverse:
        entries = [{
            "stop_id": segs[0]["from_stop"],
            "stop_name": segs[0]["from_name"],
            "cum_min": 0.0,
            "cum_km": 0.0,
        }]
        for seg in segs:
            entries.append({
                "stop_id": seg["to_stop"],
                "stop_name": seg["to_name"],
                "cum_min": float(seg["cum_time_min"]),
                "cum_km": float(seg["cum_dist_km"]),
            })
        return entries

    rev_segs = list(reversed(segs))
    entries = [{
        "stop_id": rev_segs[0]["to_stop"],
        "stop_name": rev_segs[0]["to_name"],
        "cum_min": 0.0,
        "cum_km": 0.0,
    }]
    acc_min = 0.0
    acc_km = 0.0
    for seg in rev_segs:
        acc_min = round(acc_min + float(seg["travel_min"]), 1)
        acc_km = round(acc_km + float(seg["dist_km"]), 2)
        entries.append({
            "stop_id": seg["from_stop"],
            "stop_name": seg["from_name"],
            "cum_min": acc_min,
            "cum_km": acc_km,
        })
    return entries


def _upcoming_arrivals_at_offset(
    route_id: str,
    offset_min: float,
    headway_min: int,
    band_idx: int,
    eff_query_min: int,
    reverse: bool = False,
    count: int = 3,
) -> List[float]:
    """Generates upcoming bus arrival clock minutes at a stop offset >= eff_query_min."""
    if headway_min <= 0:
        return []
    band = TIME_BANDS[band_idx]
    stagger = (sum(ord(c) for c in route_id) + (headway_min // 2 if reverse else 0)) % max(1, headway_min)
    # Build departures from the band start (or service start) so buses arrive reliably across band boundaries
    first_dep = max(SERVICE_START_MIN, band["start_min"] - headway_min * 3) + stagger
    arrivals: List[float] = []
    t_dep = float(first_dep)
    while t_dep <= SERVICE_END_MIN:
        arr_t = t_dep + offset_min
        if arr_t >= eff_query_min and arr_t <= SERVICE_END_MIN + 60:
            arrivals.append(round(arr_t, 1))
            if len(arrivals) >= count:
                break
        t_dep += headway_min

    # If near end of service window and no arrival left today, show first bus next morning
    if not arrivals:
        next_day_first = 1440 + SERVICE_START_MIN + stagger + offset_min
        arrivals.append(round(next_day_first, 1))
    return arrivals


def build_commuter_stop_arrivals(
    stop_id: str,
    routes: List[dict],
    nodes: Dict[str, dict] = DEFAULT_NODES,
    route_metrics: Optional[Dict[str, dict]] = None,
    query_min: int = 540,
    fare_config: Optional[dict] = None,
) -> dict:
    """
    Returns all buses passing through `stop_id`, when each bus arrives at this stop,
    every downstream area/stop with exact ETA clock times, crowd level, and average ticket cost.
    """
    if stop_id not in nodes:
        return {
            "stop_id": stop_id,
            "stop_name": stop_id,
            "is_operating_now": False,
            "query_clock": format_clock_12h(query_min),
            "band_label": TIME_BANDS[0]["name"],
            "buses": [],
        }

    band_idx, is_operating_now, eff_query_min = band_idx_for_minute(query_min)
    band = TIME_BANDS[band_idx]
    node = nodes[stop_id]
    buses: List[dict] = []

    for r in routes:
        if not r.get("active", True):
            continue
        hw, load_factor = _route_band_headway_and_load(r, band_idx, route_metrics)
        if hw <= 0:
            continue

        for reverse in (False, True):
            entries = _build_directional_stop_offsets(r, nodes, reverse=reverse)
            if len(entries) < 2:
                continue
            stop_pos = next((i for i, e in enumerate(entries) if e["stop_id"] == stop_id), None)
            if stop_pos is None or stop_pos == len(entries) - 1:
                # Don't list a bus whose terminal end is this stop with 0 downstream stops
                continue

            cur_entry = entries[stop_pos]
            arrivals = _upcoming_arrivals_at_offset(
                route_id=r["id"],
                offset_min=cur_entry["cum_min"],
                headway_min=hw,
                band_idx=band_idx,
                eff_query_min=eff_query_min,
                reverse=reverse,
                count=3,
            )
            if not arrivals:
                continue

            next_arr = arrivals[0]
            wait_min = max(0, int(round(next_arr - (query_min if is_operating_now else eff_query_min))))
            if not is_operating_now and next_arr >= 1440:
                wait_min = int(round(next_arr - (query_min % 1440)))

            downstream = entries[stop_pos + 1 :]
            stops_ahead = []
            for d_entry in downstream:
                delta_km = round(max(0.4, d_entry["cum_km"] - cur_entry["cum_km"]), 1)
                delta_min = round(max(1.0, d_entry["cum_min"] - cur_entry["cum_min"]), 1)
                arr_at_target = next_arr + delta_min
                fare = compute_ticket_fare(delta_km, transfers=0, fare_config=fare_config)
                stops_ahead.append({
                    "stop_id": d_entry["stop_id"],
                    "stop_name": d_entry["stop_name"],
                    "ride_min": delta_min,
                    "dist_km": delta_km,
                    "eta_clock": format_clock_12h(arr_at_target),
                    "avg_ticket_inr": fare["avg_ticket_inr"],
                    "ordinary_fare_inr": fare["ordinary_fare_inr"],
                    "express_fare_inr": fare["express_fare_inr"],
                })

            max_rem_km = stops_ahead[-1]["dist_km"] if stops_ahead else 4.0
            typical_km = max(2.0, max_rem_km * 0.6)
            avg_fare = compute_ticket_fare(typical_km, transfers=0, fare_config=fare_config)
            min_fare = compute_ticket_fare(stops_ahead[0]["dist_km"] if stops_ahead else 1.5, 0, fare_config)
            max_fare = compute_ticket_fare(max_rem_km, 0, fare_config)

            buses.append({
                "route_id": r["id"],
                "route_name": r["name"],
                "direction": "return" if reverse else "outbound",
                "towards_stop_id": entries[-1]["stop_id"],
                "towards_stop_name": entries[-1]["stop_name"],
                "headway_min": hw,
                "next_arrival_min": wait_min,
                "next_arrival_clock": format_clock_12h(next_arr),
                "upcoming_clocks": [format_clock_12h(a) for a in arrivals],
                "crowd_level": _crowd_label(load_factor),
                "load_pct": int(round(load_factor * 100)),
                "avg_ticket_inr": avg_fare["avg_ticket_inr"],
                "fare_range_label": f"₹{min_fare['ordinary_fare_inr']}–₹{max_fare['express_fare_inr']}",
                "areas_covered": [e["stop_name"] for e in entries],
                "stop_ids": [e["stop_id"] for e in entries],
                "stops_ahead": stops_ahead,
            })

    buses.sort(key=lambda b: (b["next_arrival_min"], b["route_id"]))
    return {
        "stop_id": stop_id,
        "stop_name": node["name"],
        "stop_type": node.get("type", "hub"),
        "lat": node["lat"],
        "lng": node["lng"],
        "google_maps_place_url": build_google_maps_place_url(node["lat"], node["lng"]),
        "is_operating_now": is_operating_now,
        "query_clock": format_clock_12h(query_min),
        "service_note": (
            f"Showing {band['name']} buses ({band['window']})"
            if is_operating_now
            else "Night hours (23:00–06:00) · Showing first morning buses at 06:00 AM"
        ),
        "band_idx": band_idx,
        "band_label": band["name"],
        "buses": buses,
    }


def build_commuter_routes_directory(
    routes: List[dict],
    nodes: Dict[str, dict] = DEFAULT_NODES,
    route_metrics: Optional[Dict[str, dict]] = None,
    query_min: int = 540,
    fare_config: Optional[dict] = None,
) -> List[dict]:
    """Returns passenger-friendly route cards with areas covered, timings, and average ticket cost."""
    band_idx, _, eff_query_min = band_idx_for_minute(query_min)
    directory: List[dict] = []

    for r in routes:
        if not r.get("active", True):
            continue
        entries = _build_directional_stop_offsets(r, nodes, reverse=False)
        if len(entries) < 2:
            continue
        hw, load_factor = _route_band_headway_and_load(r, band_idx, route_metrics)
        if hw <= 0:
            continue

        total_dist_km = round(entries[-1]["cum_km"], 1)
        end_to_end_min = int(round(entries[-1]["cum_min"]))
        avg_fare = compute_ticket_fare(max(2.0, total_dist_km * 0.6), transfers=0, fare_config=fare_config)
        min_fare = compute_ticket_fare(1.5, transfers=0, fare_config=fare_config)
        max_fare = compute_ticket_fare(total_dist_km, transfers=0, fare_config=fare_config)

        # Next departure from origin terminal for stop-by-stop clock preview
        next_deps = _upcoming_arrivals_at_offset(r["id"], 0.0, hw, band_idx, eff_query_min, reverse=False, count=1)
        base_dep = next_deps[0] if next_deps else float(SERVICE_START_MIN)

        stop_timings = []
        for e in entries:
            f_seg = compute_ticket_fare(e["cum_km"], transfers=0, fare_config=fare_config) if e["cum_km"] > 0 else {"avg_ticket_inr": 0}
            stop_timings.append({
                "stop_id": e["stop_id"],
                "stop_name": e["stop_name"],
                "cum_min": int(round(e["cum_min"])),
                "cum_km": round(e["cum_km"], 1),
                "sample_arrival_clock": format_clock_12h(base_dep + e["cum_min"]),
                "avg_ticket_from_start_inr": f_seg["avg_ticket_inr"],
            })

        directory.append({
            "route_id": r["id"],
            "route_name": r["name"],
            "origin_name": entries[0]["stop_name"],
            "terminal_name": entries[-1]["stop_name"],
            "stop_ids": [e["stop_id"] for e in entries],
            "areas": [e["stop_name"] for e in entries],
            "total_dist_km": total_dist_km,
            "end_to_end_min": end_to_end_min,
            "headway_min": hw,
            "first_bus_clock": "06:00 AM",
            "last_bus_clock": "11:00 PM",
            "crowd_level": _crowd_label(load_factor),
            "avg_ticket_inr": avg_fare["avg_ticket_inr"],
            "min_fare_inr": min_fare["ordinary_fare_inr"],
            "max_fare_inr": max_fare["express_fare_inr"],
            "stop_timings": stop_timings,
        })

    return directory


def _enrich_itinerary_for_commuter(
    itinerary: dict,
    routes: List[dict],
    nodes: Dict[str, dict],
    route_metrics: Optional[Dict[str, dict]],
    band_idx: int,
    eff_query_min: int,
    fare_config: Optional[dict],
) -> dict:
    route_by_id = {r["id"]: r for r in routes}
    total_fare = compute_ticket_fare(itinerary["total_dist_km"], transfers=itinerary["transfers"], fare_config=fare_config)

    cur_clock = float(eff_query_min)
    enriched_legs: List[dict] = []
    stop_clock_map: Dict[int, float] = {0: cur_clock}
    path_idx = 0

    for leg_idx, leg in enumerate(itinerary.get("legs", [])):
        rid = leg["route_id"]
        r_obj = route_by_id.get(rid)
        hw = int(leg.get("headway_min", 15))
        load_factor = 0.65
        if r_obj:
            _, load_factor = _route_band_headway_and_load(r_obj, band_idx, route_metrics)

        # Find offset of boarding stop in this route's direction
        board_clock = cur_clock + float(leg.get("wait_min", hw / 2.0)) + float(leg.get("transfer_min", 0.0))
        if r_obj:
            stop_seq = r_obj.get("stops") or []
            rev = False
            if leg["from_stop"] in stop_seq and leg["to_stop"] in stop_seq:
                rev = stop_seq.index(leg["from_stop"]) > stop_seq.index(leg["to_stop"])
            entries = _build_directional_stop_offsets(r_obj, nodes, reverse=rev)
            board_entry = next((e for e in entries if e["stop_id"] == leg["from_stop"]), None)
            if board_entry is not None:
                arrs = _upcoming_arrivals_at_offset(
                    route_id=rid,
                    offset_min=board_entry["cum_min"],
                    headway_min=hw,
                    band_idx=band_idx,
                    eff_query_min=int(round(cur_clock + float(leg.get("transfer_min", 0.0)))),
                    reverse=rev,
                    count=1,
                )
                if arrs:
                    board_clock = arrs[0]

        if leg_idx == 0:
            stop_clock_map[0] = board_clock

        alight_clock = board_clock + float(leg["ride_min"])
        leg_fare = compute_ticket_fare(leg["dist_km"], transfers=0, fare_config=fare_config)
        num_hops = max(1, len(leg.get("stops", [])) - 1)
        per_hop_ride = float(leg["ride_min"]) / num_hops
        for h in range(1, num_hops + 1):
            path_idx += 1
            stop_clock_map[path_idx] = board_clock + per_hop_ride * h

        prev_clock = cur_clock
        cur_clock = alight_clock
        enriched_legs.append({
            **leg,
            "board_clock": format_clock_12h(board_clock),
            "alight_clock": format_clock_12h(alight_clock),
            "wait_until_bus_min": max(0, int(round(board_clock - prev_clock))),
            "avg_ticket_inr": leg_fare["avg_ticket_inr"],
            "ordinary_fare_inr": leg_fare["ordinary_fare_inr"],
            "express_fare_inr": leg_fare["express_fare_inr"],
            "crowd_level": _crowd_label(load_factor),
        })

    enriched_stops: List[dict] = []
    for idx, ps in enumerate(itinerary.get("path_stops", [])):
        clk = stop_clock_map.get(idx, eff_query_min + float(ps.get("cum_time_min", 0.0)))
        enriched_stops.append({
            **ps,
            "eta_clock": format_clock_12h(clk),
        })

    dep_clk = stop_clock_map.get(0, float(eff_query_min))
    arr_clk = cur_clock if enriched_legs else dep_clk
    total_journey_min = max(0, int(round(arr_clk - dep_clk))) if enriched_legs else 0

    return {
        **itinerary,
        "departure_clock": format_clock_12h(dep_clk),
        "arrival_clock": format_clock_12h(arr_clk),
        "next_bus_in_min": max(0, int(round(dep_clk - eff_query_min))) if enriched_legs else 0,
        "estimated_ride_total_min": total_journey_min,
        "avg_ticket_inr": total_fare["avg_ticket_inr"] if enriched_legs else 0,
        "ordinary_fare_inr": total_fare["ordinary_fare_inr"] if enriched_legs else 0,
        "express_fare_inr": total_fare["express_fare_inr"] if enriched_legs else 0,
        "fare_range_label": total_fare["fare_range_label"] if enriched_legs else "₹0",
        "legs": enriched_legs,
        "path_stops": enriched_stops,
    }


def build_google_maps_walk_url(origin_lat: float, origin_lng: float, dest_lat: float, dest_lng: float) -> str:
    return (
        f"https://www.google.com/maps/dir/?api=1"
        f"&origin={origin_lat:.6f},{origin_lng:.6f}"
        f"&destination={dest_lat:.6f},{dest_lng:.6f}"
        f"&travelmode=walking"
    )


def build_google_maps_transit_url(origin_lat: float, origin_lng: float, dest_lat: float, dest_lng: float) -> str:
    return (
        f"https://www.google.com/maps/dir/?api=1"
        f"&origin={origin_lat:.6f},{origin_lng:.6f}"
        f"&destination={dest_lat:.6f},{dest_lng:.6f}"
        f"&travelmode=transit"
    )


def build_google_maps_place_url(lat: float, lng: float) -> str:
    return f"https://www.google.com/maps/search/?api=1&query={lat:.6f},{lng:.6f}"


def find_nearest_bus_stops(
    lat: float,
    lng: float,
    routes: List[dict],
    nodes: Dict[str, dict] = DEFAULT_NODES,
    route_metrics: Optional[Dict[str, dict]] = None,
    query_min: int = 540,
    fare_config: Optional[dict] = None,
    limit: int = 5,
) -> dict:
    """
    Finds the nearest bus stops from a commuter's GPS coordinates, estimates walking
    distance and time, generates official Google Maps walking/place links, and lists
    catchable buses arriving after the user walks to each stop.
    """
    band_idx, is_operating_now, eff_query_min = band_idx_for_minute(query_min)
    ranked: List[dict] = []

    for nid, n in nodes.items():
        straight_km = haversine_km(lat, lng, float(n["lat"]), float(n["lng"]))
        walk_km = round(straight_km * 1.25, 2)
        walk_m = int(round(walk_km * 1000))
        walk_min = max(1, int(round((walk_km / 4.8) * 60.0))) if walk_m > 30 else 0

        # Check buses arriving at this stop after walking there
        arrival_query_min = (query_min + walk_min) if is_operating_now else eff_query_min
        stop_info = build_commuter_stop_arrivals(
            stop_id=nid,
            routes=routes,
            nodes=nodes,
            route_metrics=route_metrics,
            query_min=arrival_query_min,
            fare_config=fare_config,
        )
        # Fallback if terminal only has arrivals in one direction: check any active routes touching stop
        serving_ids = sorted({b["route_id"] for b in stop_info["buses"]})
        if not serving_ids:
            serving_ids = [r["id"] for r in routes if r.get("active", True) and nid in (r.get("stops") or [])]

        ranked.append({
            "stop_id": nid,
            "stop_name": n["name"],
            "stop_type": n.get("type", "hub"),
            "lat": float(n["lat"]),
            "lng": float(n["lng"]),
            "straight_km": round(straight_km, 2),
            "walk_dist_km": walk_km,
            "walk_dist_m": walk_m,
            "walk_min": walk_min,
            "reach_stop_clock": format_clock_12h(eff_query_min + walk_min),
            "routes_serving": serving_ids,
            "next_buses": stop_info["buses"][:4],
            "google_maps_walk_url": build_google_maps_walk_url(lat, lng, float(n["lat"]), float(n["lng"])),
            "google_maps_place_url": build_google_maps_place_url(float(n["lat"]), float(n["lng"])),
        })

    ranked.sort(key=lambda item: (item["walk_dist_km"], -len(item["next_buses"])))
    nearest = ranked[0] if ranked else None
    far_from_city = bool(nearest and nearest["straight_km"] > 60.0)

    return {
        "user_lat": lat,
        "user_lng": lng,
        "query_clock": format_clock_12h(query_min),
        "is_operating_now": is_operating_now,
        "band_idx": band_idx,
        "band_label": TIME_BANDS[band_idx]["name"],
        "far_from_city": far_from_city,
        "nearest_stop": nearest,
        "nearby_stops": ranked[: max(1, limit)],
    }


def plan_commuter_trip(
    origin: str,
    destination: str,
    routes: List[dict],
    nodes: Dict[str, dict] = DEFAULT_NODES,
    route_metrics: Optional[Dict[str, dict]] = None,
    query_min: int = 540,
    optimize_for: str = "fastest",
    fare_config: Optional[dict] = None,
    user_lat: Optional[float] = None,
    user_lng: Optional[float] = None,
) -> dict:
    """Computes commuter-ready trip options with exact stop arrival clock times and ticket costs."""
    band_idx, is_operating_now, eff_query_min = band_idx_for_minute(query_min)
    walk_to_stop = None
    effective_start_min = eff_query_min

    if user_lat is not None and user_lng is not None and origin in nodes:
        onode = nodes[origin]
        straight_km = haversine_km(user_lat, user_lng, float(onode["lat"]), float(onode["lng"]))
        walk_km = round(straight_km * 1.25, 2)
        walk_m = int(round(walk_km * 1000))
        walk_min = max(1, int(round((walk_km / 4.8) * 60.0))) if walk_m > 30 else 0
        walk_to_stop = {
            "from_lat": user_lat,
            "from_lng": user_lng,
            "to_stop_id": origin,
            "to_stop_name": onode["name"],
            "walk_dist_km": walk_km,
            "walk_dist_m": walk_m,
            "walk_min": walk_min,
            "leave_clock": format_clock_12h(eff_query_min),
            "arrive_stop_clock": format_clock_12h(eff_query_min + walk_min),
            "google_maps_walk_url": build_google_maps_walk_url(user_lat, user_lng, float(onode["lat"]), float(onode["lng"])),
        }
        if walk_km <= 60.0:
            effective_start_min = eff_query_min + walk_min

    raw = find_shortest_transit_routes(
        origin=origin,
        destination=destination,
        routes=routes,
        nodes=nodes,
        band_idx=band_idx,
        optimize_for=optimize_for,
        route_metrics=route_metrics,
    )

    if not raw.get("reachable"):
        return {
            **raw,
            "is_operating_now": is_operating_now,
            "query_clock": format_clock_12h(query_min),
            "band_label": TIME_BANDS[band_idx]["name"],
            "walk_to_stop": walk_to_stop,
        }

    def _enrich_with_gmaps(it: Optional[dict]) -> Optional[dict]:
        if not it:
            return None
        en = _enrich_itinerary_for_commuter(
            it, routes, nodes, route_metrics, band_idx, effective_start_min, fare_config
        )
        if origin in nodes and destination in nodes:
            onode, dnode = nodes[origin], nodes[destination]
            start_lat = user_lat if (user_lat is not None and walk_to_stop and walk_to_stop["walk_dist_km"] <= 60.0) else float(onode["lat"])
            start_lng = user_lng if (user_lng is not None and walk_to_stop and walk_to_stop["walk_dist_km"] <= 60.0) else float(onode["lng"])
            en["google_maps_transit_url"] = build_google_maps_transit_url(
                float(start_lat), float(start_lng), float(dnode["lat"]), float(dnode["lng"])
            )
            en["google_maps_stop_to_stop_url"] = build_google_maps_transit_url(
                float(onode["lat"]), float(onode["lng"]), float(dnode["lat"]), float(dnode["lng"])
            )
        return en

    modes_enriched = {k: _enrich_with_gmaps(v) for k, v in (raw.get("modes") or {}).items()}
    return {
        **raw,
        "is_operating_now": is_operating_now,
        "query_clock": format_clock_12h(query_min),
        "band_label": TIME_BANDS[band_idx]["name"],
        "walk_to_stop": walk_to_stop,
        "best": _enrich_with_gmaps(raw.get("best")),
        "alternatives": [_enrich_with_gmaps(a) for a in (raw.get("alternatives") or []) if a],
        "modes": modes_enriched,
    }

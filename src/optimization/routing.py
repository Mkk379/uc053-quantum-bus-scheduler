"""
UC-053 Transit Stop Connectivity, Shortest-Route Finder & Average Travel-Time Engine.

Connects all stops/hubs/depots across active bus routes into a bidirectional
transit graph and computes:
  - Per-route stop-by-stop segment distances and cumulative travel times
  - Shortest / fastest / fewest-transfer journeys between any two stops (Dijkstra)
  - Network-wide average travel time, in-vehicle time, shortest distance, and
    stop-pair connectivity across all time bands
"""
from __future__ import annotations

import heapq
from typing import Dict, List, Optional, Tuple

from .qubo_builder import COST_RATES, DEFAULT_NODES, TIME_BANDS, haversine_km


def compute_route_segments(
    route: dict,
    nodes: Dict[str, dict] = DEFAULT_NODES,
    avg_speed_kmh: float = COST_RATES["avg_speed_kmh"],
) -> List[dict]:
    """Returns ordered stop-to-stop legs with distance (km) and in-vehicle travel time (min)."""
    stops = [s for s in (route.get("stops") or []) if s in nodes]
    if len(stops) < 2:
        return []

    raw_dists: List[float] = []
    for i in range(len(stops) - 1):
        n1 = nodes[stops[i]]
        n2 = nodes[stops[i + 1]]
        raw_dists.append(max(0.4, haversine_km(n1["lat"], n1["lng"], n2["lat"], n2["lng"]) * 1.28))

    raw_total = sum(raw_dists)
    target_total = float(route.get("custom_dist_km") or 0.0)
    scale = (target_total / raw_total) if (target_total > 0 and raw_total > 0) else 1.0

    segments: List[dict] = []
    cum_dist = 0.0
    cum_min = 0.0
    for i in range(len(stops) - 1):
        u, v = stops[i], stops[i + 1]
        d_km = round(raw_dists[i] * scale, 2)
        t_min = round((d_km / max(5.0, avg_speed_kmh)) * 60.0, 1)
        cum_dist = round(cum_dist + d_km, 2)
        cum_min = round(cum_min + t_min, 1)
        segments.append({
            "from_stop": u,
            "to_stop": v,
            "from_name": nodes[u]["name"],
            "to_name": nodes[v]["name"],
            "dist_km": d_km,
            "travel_min": t_min,
            "cum_dist_km": cum_dist,
            "cum_time_min": cum_min,
        })
    return segments


def compute_route_avg_travel_stats(
    route: dict,
    band_stats: List[dict],
    nodes: Dict[str, dict] = DEFAULT_NODES,
    one_way_min: Optional[float] = None,
) -> dict:
    """Computes stop-segment breakdown and average travel time metrics for a single route."""
    segments = compute_route_segments(route, nodes=nodes)
    stops = [s for s in (route.get("stops") or []) if s in nodes]
    n_stops = len(stops)

    if segments:
        seg_times = [s["travel_min"] for s in segments]
        end_to_end_min = float(one_way_min if one_way_min is not None else round(sum(seg_times), 1))
        # Exact mean in-vehicle ride time over all stop pairs (i < j) along the corridor
        pair_sum = 0.0
        pair_count = 0
        for i in range(len(seg_times)):
            acc = 0.0
            for j in range(i, len(seg_times)):
                acc += seg_times[j]
                pair_sum += acc
                pair_count += 1
        avg_in_vehicle_min = round(pair_sum / max(1, pair_count), 1)
    else:
        end_to_end_min = float(one_way_min or 0.0)
        avg_in_vehicle_min = round(end_to_end_min * 0.65, 1)

    active = bool(route.get("active", True))
    band_avg_travel_min: List[float] = []
    band_end_to_end_min: List[float] = []
    total_w = 0.0
    weighted_avg = 0.0
    weighted_e2e = 0.0

    for b_idx, bs in enumerate(band_stats):
        if not active or bs.get("headway", 0) <= 0:
            band_avg_travel_min.append(0.0)
            band_end_to_end_min.append(0.0)
            continue
        wait = float(bs.get("avg_wait_min", 0.0))
        avg_tot = round(avg_in_vehicle_min + wait, 1)
        e2e_tot = round(end_to_end_min + wait, 1)
        band_avg_travel_min.append(avg_tot)
        band_end_to_end_min.append(e2e_tot)
        w = max(1.0, float(bs.get("demand_hr", 0)) * TIME_BANDS[b_idx]["hours"])
        weighted_avg += avg_tot * w
        weighted_e2e += e2e_tot * w
        total_w += w

    return {
        "stops": stops,
        "stop_names": [nodes[s]["name"] for s in stops],
        "stop_count": n_stops,
        "segments": segments,
        "avg_in_vehicle_min": avg_in_vehicle_min,
        "band_avg_travel_min": band_avg_travel_min,
        "band_end_to_end_min": band_end_to_end_min,
        "avg_travel_time_min": round(weighted_avg / total_w, 1) if total_w > 0 else 0.0,
        "end_to_end_avg_min": round(weighted_e2e / total_w, 1) if total_w > 0 else 0.0,
    }


def _route_wait_min(
    route: dict,
    band_idx: int,
    route_metrics: Optional[Dict[str, dict]] = None,
    use_manual: bool = False,
) -> float:
    if not use_manual and route_metrics and route["id"] in route_metrics:
        b_stats = route_metrics[route["id"]].get("band_stats") or []
        if 0 <= band_idx < len(b_stats):
            hw = b_stats[band_idx].get("headway", 0)
            if hw > 0:
                return float(b_stats[band_idx].get("avg_wait_min", hw / 2.0))
    key = "manual_headways" if use_manual else "headways"
    hws = route.get(key) or route.get("manual_headways") or [15, 14, 15, 16]
    hw = float(hws[band_idx] if 0 <= band_idx < len(hws) else 15)
    return round(hw / 2.0, 1) if hw > 0 else 30.0


def _build_route_adjacency(
    routes: List[dict],
    nodes: Dict[str, dict],
    band_idx: int,
    route_metrics: Optional[Dict[str, dict]] = None,
) -> Tuple[
    Dict[str, List[dict]],
    Dict[Tuple[str, str], List[Tuple[str, float, float]]],
    Dict[str, dict],
]:
    """
    Builds bidirectional stop-to-stop edges per active route and stop->routes lookup.
    """
    stop_routes: Dict[str, List[dict]] = {nid: [] for nid in nodes}
    route_edges: Dict[Tuple[str, str], List[Tuple[str, float, float]]] = {}
    route_map: Dict[str, dict] = {}

    for r in routes:
        if not r.get("active", True):
            continue
        rid = r["id"]
        hws = r.get("headways") or r.get("manual_headways") or [15, 14, 15, 16]
        if 0 <= band_idx < len(hws) and int(hws[band_idx]) <= 0:
            continue

        segs = compute_route_segments(r, nodes=nodes)
        if not segs:
            continue

        route_map[rid] = r
        seen_stops = set()
        for seg in segs:
            u, v = seg["from_stop"], seg["to_stop"]
            d_km, t_min = float(seg["dist_km"]), float(seg["travel_min"])
            route_edges.setdefault((rid, u), []).append((v, d_km, t_min))
            route_edges.setdefault((rid, v), []).append((u, d_km, t_min))
            seen_stops.add(u)
            seen_stops.add(v)

        for sid in seen_stops:
            if sid in stop_routes:
                stop_routes[sid].append(r)

    return stop_routes, route_edges, route_map


def _run_dijkstra(
    origin: str,
    destination: str,
    stop_routes: Dict[str, List[dict]],
    route_edges: Dict[Tuple[str, str], List[Tuple[str, float, float]]],
    route_map: Dict[str, dict],
    nodes: Dict[str, dict],
    band_idx: int,
    optimize_for: str = "fastest",
    route_metrics: Optional[Dict[str, dict]] = None,
    transfer_penalty_min: float = 2.0,
    blocked_edges: Optional[set] = None,
    blocked_routes: Optional[set] = None,
) -> Optional[dict]:
    """
    Dijkstra over transit states (stop_id, onboard_route_id_or_tag).
    Tags:
      - "__START__": initial unboarded state at origin (first boarding has 0 transfer)
      - "__WAIT__": alighted at an intermediate stop (subsequent boarding adds transfer)
      - "<route_id>": currently riding on route <route_id>
    """
    if origin not in nodes or destination not in nodes:
        return None
    if origin == destination:
        n = nodes[origin]
        return {
            "reachable": True,
            "origin": origin,
            "destination": destination,
            "origin_name": n["name"],
            "destination_name": n["name"],
            "total_dist_km": 0.0,
            "in_vehicle_min": 0.0,
            "wait_min": 0.0,
            "transfer_min": 0.0,
            "avg_travel_time_min": 0.0,
            "transfers": 0,
            "routes_used": [],
            "path_stops": [{
                "id": origin, "name": n["name"], "type": n.get("type", "hub"),
                "lat": n["lat"], "lng": n["lng"],
                "cum_dist_km": 0.0, "cum_time_min": 0.0,
                "route_id": None, "is_transfer": False,
            }],
            "legs": [],
        }

    blocked_edges = blocked_edges or set()
    blocked_routes = blocked_routes or set()

    def _cost_key(time_m: float, dist_k: float, xfers: int) -> Tuple[float, float, int]:
        if optimize_for == "shortest":
            return (round(dist_k, 4), round(time_m, 4), xfers)
        if optimize_for == "fewest_transfers":
            return (float(xfers), round(time_m, 4), round(dist_k, 4))
        return (round(time_m, 4), round(dist_k, 4), xfers)

    start_state = (origin, "__START__")
    # Priority queue item: (cost_tuple, stop_id, tag, total_time, total_dist, wait_sum, xfer_sum, xfers, ride_sum)
    pq: List[Tuple[Tuple[float, float, int], str, str, float, float, float, float, int, float]] = [
        ((0.0, 0.0, 0), origin, "__START__", 0.0, 0.0, 0.0, 0.0, 0, 0.0)
    ]
    best_cost: Dict[Tuple[str, str], Tuple[float, float, int]] = {start_state: (0.0, 0.0, 0)}
    # prev[state] = (prev_state, action_type, route_id, seg_dist, seg_ride, wait_added, xfer_added)
    prev: Dict[Tuple[str, str], Tuple[Optional[Tuple[str, str]], str, Optional[str], float, float, float, float]] = {}
    best_goal: Optional[Tuple[Tuple[float, float, int], Tuple[str, str], float, float, float, float, int, float]] = None

    while pq:
        cost, u, tag, tot_t, tot_d, tot_w, tot_x, xfers, tot_r = heapq.heappop(pq)
        state = (u, tag)
        if cost > best_cost.get(state, (1e18, 1e18, 999)):
            continue

        if u == destination and tag not in ("__START__", "__WAIT__"):
            if best_goal is None or cost < best_goal[0]:
                best_goal = (cost, state, tot_t, tot_d, tot_w, tot_x, xfers, tot_r)
            break

        if tag in ("__START__", "__WAIT__"):
            is_transfer_board = tag == "__WAIT__"
            for r in stop_routes.get(u, []):
                rid = r["id"]
                if rid in blocked_routes:
                    continue
                wait = _route_wait_min(r, band_idx, route_metrics=route_metrics, use_manual=False)
                x_pen = transfer_penalty_min if is_transfer_board else 0.0
                new_xfers = xfers + (1 if is_transfer_board else 0)
                new_t = tot_t + wait + x_pen
                new_w = tot_w + wait
                new_x = tot_x + x_pen
                nxt = (u, rid)
                ncost = _cost_key(new_t, tot_d, new_xfers)
                if ncost < best_cost.get(nxt, (1e18, 1e18, 999)):
                    best_cost[nxt] = ncost
                    prev[nxt] = (state, "board", rid, 0.0, 0.0, wait, x_pen)
                    heapq.heappush(pq, (ncost, u, rid, new_t, tot_d, new_w, new_x, new_xfers, tot_r))
        else:
            rid = tag
            # Option 1: Ride along current route to adjacent stops
            for v, d_km, r_min in route_edges.get((rid, u), []):
                if (rid, u, v) in blocked_edges:
                    continue
                new_t = tot_t + r_min
                new_d = tot_d + d_km
                new_r = tot_r + r_min
                nxt = (v, rid)
                ncost = _cost_key(new_t, new_d, xfers)
                if ncost < best_cost.get(nxt, (1e18, 1e18, 999)):
                    best_cost[nxt] = ncost
                    prev[nxt] = (state, "ride", rid, d_km, r_min, 0.0, 0.0)
                    heapq.heappush(pq, (ncost, v, rid, new_t, new_d, tot_w, tot_x, xfers, new_r))

            # Option 2: Alight at stop u to transfer (unless at origin or destination)
            if u != origin and u != destination:
                nxt = (u, "__WAIT__")
                if cost < best_cost.get(nxt, (1e18, 1e18, 999)):
                    best_cost[nxt] = cost
                    prev[nxt] = (state, "alight", rid, 0.0, 0.0, 0.0, 0.0)
                    heapq.heappush(pq, (cost, u, "__WAIT__", tot_t, tot_d, tot_w, tot_x, xfers, tot_r))

    if best_goal is None:
        return None

    _, goal_state, tot_t, tot_d, tot_w, tot_x, xfers, tot_r = best_goal
    actions = []
    cur: Optional[Tuple[str, str]] = goal_state
    while cur and cur != start_state:
        p_state, act, rid, d_km, r_min, w_add, x_add = prev[cur]
        actions.append((cur[0], act, rid, d_km, r_min, w_add, x_add))
        cur = p_state
    actions.reverse()

    # Reconstruct route legs and stop timeline
    legs: List[dict] = []
    path_stops: List[dict] = []
    origin_node = nodes[origin]
    path_stops.append({
        "id": origin,
        "name": origin_node["name"],
        "type": origin_node.get("type", "hub"),
        "lat": origin_node["lat"],
        "lng": origin_node["lng"],
        "cum_dist_km": 0.0,
        "cum_time_min": 0.0,
        "route_id": None,
        "is_transfer": False,
    })

    cum_d = 0.0
    cum_t = 0.0
    cur_leg: Optional[dict] = None
    for stop_id, act, rid, d_km, r_min, w_add, x_add in actions:
        if act == "board" and rid is not None:
            r_obj = route_map[rid]
            cum_t = round(cum_t + w_add + x_add, 1)
            if path_stops and len(path_stops) > 1 and path_stops[-1]["id"] == stop_id:
                path_stops[-1]["is_transfer"] = True
                path_stops[-1]["cum_time_min"] = cum_t
            else:
                path_stops[0]["route_id"] = rid
            hw = int((r_obj.get("headways") or r_obj.get("manual_headways") or [15, 14, 15, 16])[band_idx])
            cur_leg = {
                "route_id": rid,
                "route_name": r_obj.get("name", rid),
                "from_stop": stop_id,
                "to_stop": stop_id,
                "from_name": nodes[stop_id]["name"],
                "to_name": nodes[stop_id]["name"],
                "stops": [stop_id],
                "dist_km": 0.0,
                "ride_min": 0.0,
                "wait_min": round(w_add, 1),
                "transfer_min": round(x_add, 1),
                "total_min": round(w_add + x_add, 1),
                "headway_min": hw,
            }
        elif act == "ride" and cur_leg is not None:
            cum_d = round(cum_d + d_km, 2)
            cum_t = round(cum_t + r_min, 1)
            n_obj = nodes[stop_id]
            cur_leg["stops"].append(stop_id)
            cur_leg["to_stop"] = stop_id
            cur_leg["to_name"] = n_obj["name"]
            cur_leg["dist_km"] = round(cur_leg["dist_km"] + d_km, 2)
            cur_leg["ride_min"] = round(cur_leg["ride_min"] + r_min, 1)
            cur_leg["total_min"] = round(cur_leg["total_min"] + r_min, 1)
            path_stops.append({
                "id": stop_id,
                "name": n_obj["name"],
                "type": n_obj.get("type", "hub"),
                "lat": n_obj["lat"],
                "lng": n_obj["lng"],
                "cum_dist_km": cum_d,
                "cum_time_min": cum_t,
                "route_id": rid,
                "is_transfer": False,
            })
        elif act == "alight" and cur_leg is not None:
            legs.append(cur_leg)
            cur_leg = None

    if cur_leg is not None:
        legs.append(cur_leg)

    # Calculate manual baseline travel time on the exact same legs
    baseline_wait = sum(
        _route_wait_min(route_map[lg["route_id"]], band_idx, use_manual=True)
        for lg in legs
    )
    baseline_travel_min = round(tot_r + baseline_wait + tot_x, 1)
    avg_travel_min = round(tot_t, 1)

    return {
        "reachable": True,
        "origin": origin,
        "destination": destination,
        "origin_name": nodes[origin]["name"],
        "destination_name": nodes[destination]["name"],
        "total_dist_km": round(tot_d, 2),
        "in_vehicle_min": round(tot_r, 1),
        "wait_min": round(tot_w, 1),
        "transfer_min": round(tot_x, 1),
        "avg_travel_time_min": avg_travel_min,
        "baseline_travel_time_min": baseline_travel_min,
        "time_saved_min": round(baseline_travel_min - avg_travel_min, 1),
        "transfers": xfers,
        "routes_used": [lg["route_id"] for lg in legs],
        "path_stops": path_stops,
        "legs": legs,
    }


def find_shortest_transit_routes(
    origin: str,
    destination: str,
    routes: List[dict],
    nodes: Dict[str, dict] = DEFAULT_NODES,
    band_idx: int = 0,
    optimize_for: str = "fastest",
    route_metrics: Optional[Dict[str, dict]] = None,
    transfer_penalty_min: float = 2.0,
    max_alternatives: int = 3,
) -> dict:
    """
    Finds the best shortest/fastest route and alternative itineraries connecting
    `origin` and `destination` across active bus routes & stops.
    """
    if origin not in nodes or destination not in nodes:
        return {
            "reachable": False,
            "origin": origin,
            "destination": destination,
            "band_idx": band_idx,
            "optimize_for": optimize_for,
            "error": "Selected origin or destination stop does not exist in active network.",
            "best": None,
            "alternatives": [],
            "modes": {},
        }

    stop_routes, route_edges, route_map = _build_route_adjacency(
        routes=routes,
        nodes=nodes,
        band_idx=band_idx,
        route_metrics=route_metrics,
    )

    modes_map: Dict[str, Optional[dict]] = {}
    for mode in ("fastest", "shortest", "fewest_transfers"):
        modes_map[mode] = _run_dijkstra(
            origin=origin,
            destination=destination,
            stop_routes=stop_routes,
            route_edges=route_edges,
            route_map=route_map,
            nodes=nodes,
            band_idx=band_idx,
            optimize_for=mode,
            route_metrics=route_metrics,
            transfer_penalty_min=transfer_penalty_min,
        )

    primary = modes_map.get(optimize_for) or modes_map.get("fastest")

    if primary is None:
        return {
            "reachable": False,
            "origin": origin,
            "destination": destination,
            "origin_name": nodes[origin]["name"],
            "destination_name": nodes[destination]["name"],
            "band_idx": band_idx,
            "optimize_for": optimize_for,
            "error": f"No active bus route sequence connects {nodes[origin]['name']} to {nodes[destination]['name']}.",
            "best": None,
            "alternatives": [],
            "modes": modes_map,
        }

    candidates = [primary]
    seen_sigs = {(tuple(primary["routes_used"]), tuple(s["id"] for s in primary["path_stops"]))}

    if origin != destination:
        # Include other optimization modes as alternatives if distinct
        for mode in ("fastest", "shortest", "fewest_transfers"):
            cand = modes_map.get(mode)
            if cand:
                sig = (tuple(cand["routes_used"]), tuple(s["id"] for s in cand["path_stops"]))
                if sig not in seen_sigs:
                    seen_sigs.add(sig)
                    candidates.append(cand)

        # Also block individual routes from the primary path to surface diverse route options
        for rid_block in primary["routes_used"]:
            if len(candidates) >= max_alternatives + 1:
                break
            cand = _run_dijkstra(
                origin=origin, destination=destination,
                stop_routes=stop_routes, route_edges=route_edges, route_map=route_map,
                nodes=nodes, band_idx=band_idx, optimize_for=optimize_for,
                route_metrics=route_metrics, transfer_penalty_min=transfer_penalty_min,
                blocked_routes={rid_block},
            )
            if cand:
                sig = (tuple(cand["routes_used"]), tuple(s["id"] for s in cand["path_stops"]))
                if sig not in seen_sigs:
                    seen_sigs.add(sig)
                    candidates.append(cand)

    return {
        "reachable": True,
        "origin": origin,
        "destination": destination,
        "origin_name": nodes[origin]["name"],
        "destination_name": nodes[destination]["name"],
        "band_idx": band_idx,
        "optimize_for": optimize_for,
        "best": candidates[0],
        "alternatives": candidates[1 : max_alternatives + 1],
        "modes": modes_map,
    }


def compute_network_travel_summary(
    routes: List[dict],
    nodes: Dict[str, dict] = DEFAULT_NODES,
    route_metrics: Optional[Dict[str, dict]] = None,
    use_manual: bool = False,
) -> dict:
    """
    Computes all-pairs shortest-path connectivity and average travel-time KPIs
    across the active stop network.
    """
    eval_routes = routes
    if use_manual:
        eval_routes = [
            {**r, "headways": list(r.get("manual_headways") or [15, 14, 15, 16])}
            for r in routes
        ]
        eval_metrics = None
    else:
        eval_metrics = route_metrics

    node_ids = list(nodes.keys())
    total_pairs = len(node_ids) * max(0, len(node_ids) - 1)

    band_summaries = []
    # Also accumulate per-stop outgoing travel times for AM Peak (band 0) as directory reference
    stop_routes_b0, _, _ = _build_route_adjacency(eval_routes, nodes, band_idx=0, route_metrics=eval_metrics)

    band_weights = [b["hours"] for b in TIME_BANDS]
    weighted_travel = 0.0
    weighted_in_veh = 0.0
    weighted_wait = 0.0
    weighted_dist = 0.0
    total_w = 0.0

    best_connected_pairs = 0
    sample_od_paths: List[dict] = []
    b0_pair_paths: List[dict] = []
    stop_outgoing_times: Dict[str, List[float]] = {nid: [] for nid in node_ids}
    stop_reachable_targets: Dict[str, set] = {nid: set() for nid in node_ids}

    for b_idx in range(len(TIME_BANDS)):
        stop_routes, route_edges, route_map = _build_route_adjacency(
            eval_routes, nodes, band_idx=b_idx, route_metrics=eval_metrics
        )
        travels: List[float] = []
        in_vehs: List[float] = []
        waits: List[float] = []
        dists: List[float] = []
        pair_paths: List[dict] = []

        for o in node_ids:
            for d in node_ids:
                if o == d:
                    continue
                res = _run_dijkstra(
                    origin=o, destination=d,
                    stop_routes=stop_routes, route_edges=route_edges, route_map=route_map,
                    nodes=nodes, band_idx=b_idx, optimize_for="fastest",
                    route_metrics=eval_metrics,
                )
                if res:
                    travels.append(res["avg_travel_time_min"])
                    in_vehs.append(res["in_vehicle_min"])
                    waits.append(res["wait_min"] + res["transfer_min"])
                    dists.append(res["total_dist_km"])
                    if b_idx == 0:
                        stop_outgoing_times[o].append(res["avg_travel_time_min"])
                        stop_reachable_targets[o].add(d)
                        pair_paths.append(res)

        conn_cnt = len(travels)
        best_connected_pairs = max(best_connected_pairs, conn_cnt)
        avg_t = round(sum(travels) / conn_cnt, 1) if conn_cnt else 0.0
        avg_iv = round(sum(in_vehs) / conn_cnt, 1) if conn_cnt else 0.0
        avg_w = round(sum(waits) / conn_cnt, 1) if conn_cnt else 0.0
        avg_dk = round(sum(dists) / conn_cnt, 1) if conn_cnt else 0.0

        band_summaries.append({
            "band_idx": b_idx,
            "avg_travel_time_min": avg_t,
            "avg_in_vehicle_min": avg_iv,
            "avg_wait_transfer_min": avg_w,
            "avg_shortest_dist_km": avg_dk,
            "connected_pairs": conn_cnt,
        })

        if conn_cnt:
            w = float(band_weights[b_idx])
            weighted_travel += avg_t * w
            weighted_in_veh += avg_iv * w
            weighted_wait += avg_w * w
            weighted_dist += avg_dk * w
            total_w += w

        if b_idx == 0 and pair_paths:
            # Pick diverse representative OD pairs sorted by distance (longest + medium + transfers)
            pair_paths.sort(key=lambda p: (-p["transfers"], -p["total_dist_km"]))
            b0_pair_paths = list(pair_paths)
            seen_od = set()
            for p in b0_pair_paths:
                key = tuple(sorted((p["origin"], p["destination"])))
                if key in seen_od:
                    continue
                seen_od.add(key)
                sample_od_paths.append({
                    "origin": p["origin"],
                    "destination": p["destination"],
                    "origin_name": p["origin_name"],
                    "destination_name": p["destination_name"],
                    "dist_km": p["total_dist_km"],
                    "in_vehicle_min": p["in_vehicle_min"],
                    "wait_min": p["wait_min"],
                    "avg_travel_time_min": p["avg_travel_time_min"],
                    "baseline_travel_time_min": p["baseline_travel_time_min"],
                    "time_saved_min": p["time_saved_min"],
                    "transfers": p["transfers"],
                    "routes_used": p["routes_used"],
                    "stop_sequence": [s["id"] for s in p["path_stops"]],
                })
                if len(sample_od_paths) >= 10:
                    break

    stop_directory = []
    for nid in node_ids:
        n = nodes[nid]
        serving = [r["id"] for r in stop_routes_b0.get(nid, [])]
        times = stop_outgoing_times[nid]
        stop_directory.append({
            "id": nid,
            "name": n["name"],
            "type": n.get("type", "hub"),
            "lat": n["lat"],
            "lng": n["lng"],
            "routes_serving": serving,
            "reachable_stops": len(stop_reachable_targets[nid]),
            "avg_outgoing_travel_min": round(sum(times) / len(times), 1) if times else 0.0,
        })

    recommended_pair: Optional[dict] = None
    if sample_od_paths:
        # Prefer a pair where fastest, shortest, and fewest_transfers differ so the user immediately sees route trade-offs
        sr_b0, re_b0, rm_b0 = _build_route_adjacency(eval_routes, nodes, band_idx=0, route_metrics=eval_metrics)
        best_score = -1
        for p in b0_pair_paths:
            s_p = _run_dijkstra(p["origin"], p["destination"], sr_b0, re_b0, rm_b0, nodes, 0, "shortest", eval_metrics)
            t_p = _run_dijkstra(p["origin"], p["destination"], sr_b0, re_b0, rm_b0, nodes, 0, "fewest_transfers", eval_metrics)
            sigs = {tuple(x["routes_used"]) for x in (p, s_p, t_p) if x}
            score = len(sigs) * 10 + (1 if p["transfers"] > 0 else 0)
            if score > best_score:
                best_score = score
                recommended_pair = {"origin": p["origin"], "destination": p["destination"]}
            if len(sigs) >= 3:
                break
        if not recommended_pair:
            recommended_pair = {"origin": sample_od_paths[0]["origin"], "destination": sample_od_paths[0]["destination"]}

    return {
        "avg_travel_time_min": round(weighted_travel / total_w, 1) if total_w else 0.0,
        "avg_in_vehicle_min": round(weighted_in_veh / total_w, 1) if total_w else 0.0,
        "avg_wait_transfer_min": round(weighted_wait / total_w, 1) if total_w else 0.0,
        "avg_shortest_dist_km": round(weighted_dist / total_w, 1) if total_w else 0.0,
        "connected_stop_pairs": best_connected_pairs,
        "total_stop_pairs": total_pairs,
        "connectivity_pct": round((best_connected_pairs / max(1, total_pairs)) * 100.0, 1),
        "band_travel_summary": band_summaries,
        "stop_directory": stop_directory,
        "sample_shortest_paths": sample_od_paths,
        "recommended_pair": recommended_pair,
    }

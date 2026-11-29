"""
UC-053 FastAPI Backend Server.
Exposes REST APIs for APSRTC transit network management, CSV/JSON/GeoJSON import,
Quantum Optimization (QAOA Statevector + Path-Integral SQA + Classical Joint + Manual Baseline),
SQLite run history, and CSV/JSON schedule exports.
"""
from __future__ import annotations

from io import StringIO
from typing import Dict, List, Optional
import csv
import json
import time

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from src.db.database import (
    get_optimization_run,
    init_db,
    list_optimization_runs,
    load_network_routes,
    save_network_routes,
    save_optimization_run,
)
from src.optimization.cities import CITY_CATALOG, detect_city_from_text, get_city_bundle, list_supported_cities, map_place_to_city_node
from src.optimization import (
    DEFAULT_NODES,
    BENGALURU_NODES,
    DEFAULT_ROUTES,
    HEADWAY_LEVELS,
    SCENARIOS,
    TIME_BANDS,
    build_transit_qubo,
    decode_qubo_to_headways,
    evaluate_full_schedule,
    solve_classical_joint_headways,
    solve_qaoa_decomposed,
    solve_sqa_pimc,
)

app = FastAPI(
    title="UC-053 APSRTC Quantum Bus Scheduling API",
    version="1.0.0",
    description="Joint route selection, time-band frequency optimization, vehicle chaining, and MTW Act 1961 crew rostering using QUBO/QAOA and Simulated Quantum Annealing.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class RouteInput(BaseModel):
    id: str = Field(..., min_length=1, max_length=24)
    name: str = Field(..., min_length=2, max_length=160)
    depot: str = Field("MDP")
    stops: List[str] = Field(..., min_items=2)
    active: bool = True
    base_demand: List[int] = Field(..., min_items=4, max_items=4)
    manual_headways: Optional[List[int]] = None
    headways: Optional[List[int]] = None


class OptimizeRequest(BaseModel):
    solver_mode: str = Field("qubo_qaoa", description="qubo_qaoa | sqa_pimc | classical_joint | manual_baseline")
    scenario: str = Field("weekday", description="weekday | surge | festival | shortage")
    alpha: float = Field(45.0, ge=5.0, le=90.0)
    beta: float = Field(30.0, ge=5.0, le=90.0)
    gamma: float = Field(25.0, ge=5.0, le=90.0)
    fleet_cap: int = Field(72, ge=20, le=200)
    bus_cap: int = Field(60, ge=30, le=100)
    max_peak_headway: int = Field(15, ge=5, le=30)
    max_regular_duty_hrs: float = Field(8.0, ge=6.0, le=10.0)
    qaoa_depth_p: int = Field(2, ge=1, le=3)
    sqa_trotter_slices: int = Field(8, ge=4, le=16)
    routes: Optional[List[dict]] = None


@app.on_event("startup")
def on_startup() -> None:
    init_db()
    if load_network_routes() is None:
        save_network_routes(DEFAULT_ROUTES)



def _select_active_nodes(routes: List[dict]) -> Dict[str, dict]:
    custom_nodes: Dict[str, dict] = {}
    for r in routes:
        if isinstance(r.get("custom_nodes"), dict):
            custom_nodes.update(r["custom_nodes"])
    if custom_nodes:
        return custom_nodes
    for r in routes:
        ck = r.get("city")
        if ck and ck in CITY_CATALOG:
            return CITY_CATALOG[ck]["nodes"]
    for r in routes:
        dep = r.get("depot")
        for ck, meta in CITY_CATALOG.items():
            if dep in meta["nodes"]:
                return meta["nodes"]
    return DEFAULT_NODES

def _select_active_city(routes: List[dict]) -> dict:
    for r in routes:
        ck = r.get("city")
        if ck and ck in CITY_CATALOG:
            return {"key": ck, "label": CITY_CATALOG[ck]["label"]}
    for r in routes:
        dep = r.get("depot")
        for ck, meta in CITY_CATALOG.items():
            if dep in meta["nodes"]:
                return {"key": ck, "label": meta["label"]}
    return {"key": "visakhapatnam", "label": CITY_CATALOG["visakhapatnam"]["label"]}

@app.get("/api/v1/health")
def health_check() -> dict:
    return {
        "status": "ok",
        "service": "uc053-quantum-bus-scheduler",
        "quantum_engines": ["qubo_qaoa", "sqa_pimc"],
        "nodes_loaded": len(DEFAULT_NODES),
    }


@app.get("/api/v1/network")
def get_network() -> dict:
    routes = load_network_routes() or DEFAULT_ROUTES
    city_info = _select_active_city(routes)
    return {
        "city": city_info["key"],
        "city_label": city_info["label"],
        "cities": list_supported_cities(),
        "nodes": _select_active_nodes(routes),
        "time_bands": TIME_BANDS,
        "headway_levels": HEADWAY_LEVELS,
        "scenarios": SCENARIOS,
        "routes": routes,
    }


@app.get("/api/v1/cities")
def get_cities() -> dict:
    return {"cities": list_supported_cities()}


@app.post("/api/v1/network/city/{city_key}")
def switch_city_network(city_key: str) -> dict:
    ck, label, nodes, routes = get_city_bundle(city_key)
    save_network_routes(routes)
    return {"status": "switched", "city": ck, "city_label": label, "nodes": nodes, "routes": routes}


@app.post("/api/v1/network/reset")
def reset_network() -> dict:
    ck, label, nodes, routes = get_city_bundle("visakhapatnam")
    save_network_routes(routes)
    return {"status": "reset", "city": ck, "city_label": label, "nodes": nodes, "routes": routes}


@app.post("/api/v1/network/routes")
def add_or_update_route(route: RouteInput) -> dict:
    routes = load_network_routes() or list(DEFAULT_ROUTES)
    depot = route.depot if route.depot in DEFAULT_NODES else "MDP"
    stops = [s for s in route.stops if s in DEFAULT_NODES]
    if len(stops) < 2:
        raise HTTPException(status_code=400, detail="Route must contain at least 2 valid node IDs.")

    new_item = {
        "id": route.id.strip().upper(),
        "name": route.name.strip(),
        "depot": depot,
        "stops": stops,
        "active": route.active,
        "base_demand": [int(x) for x in route.base_demand],
        "manual_headways": route.manual_headways or [15, 14, 15, 16],
        "headways": route.headways or [10, 15, 10, 24],
    }

    updated = False
    for idx, r in enumerate(routes):
        if r["id"] == new_item["id"]:
            routes[idx] = new_item
            updated = True
            break
    if not updated:
        routes.append(new_item)

    save_network_routes(routes)
    return {"status": "saved", "routes": routes}


def _parse_uploaded_routes(filename: str, raw_text: str) -> List[dict]:
    name_low = filename.lower()
    city_key = detect_city_from_text(filename, raw_text)
    city_meta = CITY_CATALOG[city_key]
    city_nodes = city_meta["nodes"]
    bus_prefix = city_meta["bus_prefix"]
    city_depots = [n for n in city_nodes.values() if n.get("type") == "depot"] or list(city_nodes.values())[:3]
    all_node_ids = list(city_nodes.keys())

    def _safe_float(val: str, default: float = 0.0) -> float:
        try:
            return float(str(val).strip())
        except Exception:
            return default

    def _build_city_stops(frm_s: str, to_s: str, dep_id: str, idx: int) -> List[str]:
        s_start = map_place_to_city_node(frm_s, city_key, idx)
        s_end = map_place_to_city_node(to_s, city_key, idx + 2)
        if s_start == s_end:
            s_end = all_node_ids[(all_node_ids.index(s_start) + 1) % len(all_node_ids)]
        mid = dep_id if dep_id not in (s_start, s_end) else all_node_ids[0]
        if mid in (s_start, s_end):
            return [s_start, s_end]
        return [s_start, mid, s_end]

    if name_low.endswith(".json") or name_low.endswith(".geojson"):
        data = json.loads(raw_text)
        if isinstance(data, dict) and data.get("type") == "FeatureCollection":
            parsed = []
            for idx, feat in enumerate(data.get("features", [])):
                props = feat.get("properties") or {}
                geom = feat.get("geometry") or {}
                rid = str(props.get("id") or props.get("route_id") or f"G{idx + 1}")
                dep = city_depots[idx % len(city_depots)]
                r_custom_nodes = {}
                stops = [s for s in (props.get("stops") or []) if s in city_nodes]
                if geom.get("type") == "LineString" and len(geom.get("coordinates") or []) >= 2:
                    coords = geom["coordinates"]
                    s0, s1 = f"{rid}_S", f"{rid}_E"
                    r_custom_nodes[s0] = {"id": s0, "name": props.get("from") or f"{rid} Start", "type": "depot", "lat": float(coords[0][1]), "lng": float(coords[0][0]), "fleet_cap": 24}
                    r_custom_nodes[s1] = {"id": s1, "name": props.get("to") or f"{rid} End", "type": "terminal", "lat": float(coords[-1][1]), "lng": float(coords[-1][0])}
                    stops = [s0, s1]
                if len(stops) < 2:
                    stops = _build_city_stops(str(props.get("name", "")), "", dep["id"], idx)
                parsed.append({
                    "id": rid.upper(),
                    "name": str(props.get("name") or f"Corridor {rid}"),
                    "city": city_key,
                    "bus_prefix": bus_prefix,
                    "depot": stops[0] if r_custom_nodes else dep["id"],
                    "depot_name": r_custom_nodes[stops[0]]["name"] if r_custom_nodes else dep["name"],
                    "stops": stops,
                    "custom_nodes": r_custom_nodes or None,
                    "active": props.get("active", True),
                    "base_demand": props.get("base_demand") or [320, 180, 340, 110],
                    "manual_headways": props.get("manual_headways") or [15, 14, 15, 16],
                })
            return parsed[:16]

        items = data if isinstance(data, list) else data.get("routes", [])
        if not isinstance(items, list) or not items:
            raise ValueError("JSON must be a list of routes or an object containing a non-empty 'routes' array.")
        parsed = []
        for idx, r in enumerate(items):
            dep = city_depots[idx % len(city_depots)]
            stops = [s for s in (r.get("stops") or []) if s in city_nodes]
            if len(stops) < 2:
                stops = _build_city_stops(str(r.get("name", "")), "", dep["id"], idx)
            parsed.append({
                "id": str(r.get("id", f"R{idx+1}")).upper(),
                "name": str(r.get("name", r.get("id", "Route"))),
                "city": city_key,
                "bus_prefix": bus_prefix,
                "depot": r.get("depot") if r.get("depot") in city_nodes else dep["id"],
                "depot_name": city_nodes.get(r.get("depot"), dep)["name"],
                "stops": stops,
                "active": bool(r.get("active", True)),
                "base_demand": [int(x) for x in (r.get("base_demand") or [300, 170, 320, 100])][:4],
                "manual_headways": [int(x) for x in (r.get("manual_headways") or [15, 14, 15, 16])][:4],
            })
        return parsed[:16]

    # CSV parsing (supports standard CSV, explicit from_lat/from_lng/to_lat/to_lng, and two-row FROM/TO CSVs)
    all_rows = list(csv.reader(StringIO(raw_text)))
    if len(all_rows) < 2:
        raise ValueError("CSV file contains no data rows.")

    row0_low = [c.strip().lower() for c in all_rows[0]]
    row1_low = [c.strip().lower() for c in all_rows[1]]
    is_two_row = ("from" in row1_low and "to" in row1_low)

    parsed = []
    if is_two_row:
        idx_route = next((i for i, c in enumerate(row1_low) if "no" in c and "route" in row0_low[i]), 2)
        idx_from = row1_low.index("from")
        idx_to = row1_low.index("to")
        idx_len = next((i for i, c in enumerate(row1_low) if "length" in c), 5)
        idx_sch = next((i for i, c in enumerate(row1_low) if "sch" in c), 6)
        idx_trips = next((i for i, c in enumerate(row1_low) if "total" in c), 9)

        seen_ids = set()
        for r_i, cols in enumerate(all_rows[2:]):
            if len(cols) <= max(idx_from, idx_to):
                continue
            rid = cols[idx_route].strip() if idx_route < len(cols) else ""
            frm = cols[idx_from].strip()
            to = cols[idx_to].strip()
            if not rid or not frm or not to:
                continue
            if rid.upper() in seen_ids:
                rid = f"{rid}-{r_i}"
            seen_ids.add(rid.upper())

            dist_km = max(3.5, _safe_float(cols[idx_len] if idx_len < len(cols) else "12", 12.0))
            sch_buses = max(1.0, _safe_float(cols[idx_sch] if idx_sch < len(cols) else "2", 2.0))
            total_trips = max(8.0, _safe_float(cols[idx_trips] if idx_trips < len(cols) else "20", 20.0))

            am_dem = int(min(540, max(140, round(total_trips * 1.75))))
            dep_node = map_place_to_city_node(frm, city_key, len(parsed))
            if city_nodes[dep_node].get("type") != "depot":
                dep_obj = city_depots[len(parsed) % len(city_depots)]
            else:
                dep_obj = city_nodes[dep_node]

            parsed.append({
                "id": rid.upper(),
                "name": f"{frm} - {to}",
                "city": city_key,
                "bus_prefix": bus_prefix,
                "depot": dep_obj["id"],
                "depot_name": dep_obj["name"],
                "stops": _build_city_stops(frm, to, dep_obj["id"], len(parsed)),
                "custom_dist_km": round(dist_km, 1),
                "scheduled_buses": int(round(sch_buses)),
                "total_trips": int(round(total_trips)),
                "active": True,
                "base_demand": [am_dem, int(round(am_dem * 0.52)), int(round(am_dem * 1.06)), int(round(am_dem * 0.32))],
                "manual_headways": [15, 14, 15, 16],
            })
        if len(parsed) > 16:
            parsed.sort(key=lambda x: (x.get("total_trips", 0), x.get("scheduled_buses", 0)), reverse=True)
            parsed = parsed[:16]
        return parsed

    reader = csv.DictReader(StringIO(raw_text))
    rows = list(reader)
    if not rows:
        raise ValueError("CSV file contains no data rows.")

    for idx, row in enumerate(rows):
        norm = {k.strip().lower(): (v.strip() if isinstance(v, str) else "") for k, v in row.items() if k}
        rid = (norm.get("id") or norm.get("route_id") or norm.get("route_no") or f"R{idx + 1}").upper()
        frm = norm.get("from") or norm.get("origin") or ""
        to = norm.get("to") or norm.get("destination") or ""
        r_name = f"{frm} - {to}" if (frm and to) else (norm.get("name") or norm.get("corridor") or f"Corridor {rid}")

        # Support explicit lat/lng columns for ANY city worldwide
        r_custom_nodes = {}
        f_lat = _safe_float(norm.get("from_lat", ""), 0.0)
        f_lng = _safe_float(norm.get("from_lng", ""), 0.0)
        t_lat = _safe_float(norm.get("to_lat", ""), 0.0)
        t_lng = _safe_float(norm.get("to_lng", ""), 0.0)
        dep_obj = city_depots[idx % len(city_depots)]

        if f_lat and f_lng and t_lat and t_lng:
            s0, s1 = f"{rid}_S", f"{rid}_E"
            r_custom_nodes[s0] = {"id": s0, "name": frm or f"{rid} Origin", "type": "depot", "lat": f_lat, "lng": f_lng, "fleet_cap": 24}
            r_custom_nodes[s1] = {"id": s1, "name": to or f"{rid} Terminal", "type": "terminal", "lat": t_lat, "lng": t_lng}
            stops = [s0, s1]
            dep_id, dep_name = s0, r_custom_nodes[s0]["name"]
        else:
            stops_raw = norm.get("stops", "")
            stops = [s.strip().upper() for s in stops_raw.split("|") if s.strip().upper() in city_nodes]
            if len(stops) < 2:
                stops = _build_city_stops(frm or r_name, to or r_name, dep_obj["id"], idx)
            dep_cand = norm.get("depot", "").upper()
            if dep_cand in city_nodes:
                dep_id, dep_name = dep_cand, city_nodes[dep_cand]["name"]
            else:
                dep_id, dep_name = dep_obj["id"], dep_obj["name"]

        am = int(_safe_float(norm.get("am_demand") or norm.get("peak_demand") or "320", 320.0))
        mid = int(_safe_float(norm.get("mid_demand") or str(round(am * 0.55)), round(am * 0.55)))
        pm = int(_safe_float(norm.get("pm_demand") or str(round(am * 1.05)), round(am * 1.05)))
        late = int(_safe_float(norm.get("late_demand") or str(round(am * 0.35)), round(am * 0.35)))
        dist_val = _safe_float(norm.get("length") or norm.get("distance_km") or "", 0.0)

        item = {
            "id": rid,
            "name": r_name,
            "city": city_key,
            "bus_prefix": bus_prefix,
            "depot": dep_id,
            "depot_name": dep_name,
            "stops": stops,
            "active": True,
            "base_demand": [am, mid, pm, late],
            "manual_headways": [15, 14, 15, 16],
        }
        if dist_val > 0:
            item["custom_dist_km"] = round(dist_val, 1)
        if r_custom_nodes:
            item["custom_nodes"] = r_custom_nodes
        parsed.append(item)

    if len(parsed) > 16:
        parsed.sort(key=lambda x: x["base_demand"][0], reverse=True)
        parsed = parsed[:16]
    return parsed


@app.post("/api/v1/network/upload")
async def upload_network_file(file: UploadFile = File(...)) -> dict:
    try:
        content = (await file.read()).decode("utf-8-sig")
        routes = _parse_uploaded_routes(file.filename or "upload.csv", content)
        if not routes:
            raise ValueError("No valid routes extracted from uploaded file.")
        save_network_routes(routes)
        c_info = _select_active_city(routes)
        return {"status": "uploaded", "filename": file.filename, "count": len(routes), "city": c_info["key"], "city_label": c_info["label"], "nodes": _select_active_nodes(routes), "routes": routes}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to parse network file: {exc}")


@app.post("/api/v1/optimize")
def run_optimization(req: OptimizeRequest) -> dict:
    routes = req.routes if req.routes else (load_network_routes() or list(DEFAULT_ROUTES))
    if len(routes) > 16:
        routes = sorted(routes, key=lambda r: (r.get("base_demand") or [0])[0], reverse=True)[:16]
    weights = {"alpha": req.alpha, "beta": req.beta, "gamma": req.gamma}
    active_nodes = _select_active_nodes(routes)

    # Always compute Manual Baseline for benchmark comparison
    baseline_configs = [
        {**r, "headways": list(r.get("manual_headways") or [15, 14, 15, 16])}
        for r in routes
    ]
    baseline_eval = evaluate_full_schedule(
        baseline_configs,
        mode_name="manual_baseline",
        scenario_key=req.scenario,
        fleet_cap=req.fleet_cap,
        bus_cap=req.bus_cap,
        max_regular_duty_hrs=req.max_regular_duty_hrs,
        nodes=active_nodes,
    )

    # Build QUBO matrix for all quantum modes & reporting
    qubo = build_transit_qubo(
        routes=routes,
        scenario_key=req.scenario,
        weights=weights,
        fleet_cap=req.fleet_cap,
        bus_cap=req.bus_cap,
        max_peak_headway=req.max_peak_headway,
        nodes=active_nodes,
    )

    quantum_meta: Dict[str, object] = {
        "total_qubits": qubo.num_qubits,
        "quadratic_couplings": qubo.num_couplings,
        "headway_levels": qubo.headway_levels,
        "backend_used": "Classical",
        "circuit_depth_p": 0,
        "optimal_gammas": [],
        "optimal_betas": [],
        "top_quantum_states": [],
        "trotter_slices": 0,
    }

    if req.solver_mode == "manual_baseline":
        t0 = time.perf_counter()
        active_eval = baseline_eval
        convergence = [{"iter": i, "energy": 0.0, "current": 0.0} for i in range(1, 21)]
        runtime_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        quantum_meta["backend_used"] = "Stage-by-Stage Manual Heuristic"

    elif req.solver_mode == "classical_joint":
        t0 = time.perf_counter()
        cls_configs = solve_classical_joint_headways(
            routes=routes,
            scenario_key=req.scenario,
            fleet_cap=req.fleet_cap,
            bus_cap=req.bus_cap,
            max_peak_headway=req.max_peak_headway,
        )
        active_eval = evaluate_full_schedule(
            cls_configs,
            mode_name="classical_joint",
            scenario_key=req.scenario,
            fleet_cap=req.fleet_cap,
            bus_cap=req.bus_cap,
            max_regular_duty_hrs=req.max_regular_duty_hrs,
        )
        runtime_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        convergence = [{"iter": i, "energy": round(100.0 / (1 + 0.15 * i), 2), "current": round(100.0 / (1 + 0.15 * i), 2)} for i in range(1, 31)]
        quantum_meta["backend_used"] = "Joint Classical Heuristic"

    elif req.solver_mode == "sqa_pimc":
        sqa_res = solve_sqa_pimc(qubo, trotter_slices=req.sqa_trotter_slices, sweeps=110)
        decoded = decode_qubo_to_headways(routes, qubo, sqa_res.best_bitstring)
        active_eval = evaluate_full_schedule(
            decoded,
            mode_name="sqa_pimc",
            scenario_key=req.scenario,
            fleet_cap=req.fleet_cap,
            bus_cap=req.bus_cap,
            max_regular_duty_hrs=req.max_regular_duty_hrs,
        )
        convergence = sqa_res.convergence
        runtime_ms = sqa_res.runtime_ms
        quantum_meta.update({
            "backend_used": sqa_res.backend_used,
            "trotter_slices": sqa_res.trotter_slices,
            "best_qubo_energy": sqa_res.best_energy,
        })

    else:
        # Default: Quantum Approximate Optimization Algorithm (QAOA) with Sub-QUBO decomposition
        qaoa_res = solve_qaoa_decomposed(qubo, p=req.qaoa_depth_p, sweeps=2)
        decoded = decode_qubo_to_headways(routes, qubo, qaoa_res.best_bitstring)
        active_eval = evaluate_full_schedule(
            decoded,
            mode_name="qubo_qaoa",
            scenario_key=req.scenario,
            fleet_cap=req.fleet_cap,
            bus_cap=req.bus_cap,
            max_regular_duty_hrs=req.max_regular_duty_hrs,
        )
        convergence = qaoa_res.convergence
        runtime_ms = qaoa_res.runtime_ms
        quantum_meta.update({
            "backend_used": qaoa_res.backend_used,
            "circuit_depth_p": qaoa_res.circuit_depth_p,
            "subproblem_qubits": qaoa_res.subproblem_qubits,
            "optimal_gammas": qaoa_res.optimal_gammas,
            "optimal_betas": qaoa_res.optimal_betas,
            "top_quantum_states": qaoa_res.top_quantum_states,
            "best_qubo_energy": qaoa_res.best_energy,
        })

    response_payload = {
        "status": "done",
        "solver_mode": req.solver_mode,
        "scenario": req.scenario,
        "runtime_ms": runtime_ms,
        "quantum": quantum_meta,
        "convergence": convergence,
        "baseline_kpis": baseline_eval["kpis"],
        "baseline_costs": baseline_eval["costs"],
        "city": _select_active_city(routes)["key"],
        "city_label": _select_active_city(routes)["label"],
        "nodes": active_nodes,
        "baseline_band_capacity": baseline_eval["band_capacity_totals"],
        **active_eval,
    }

    run_id = save_optimization_run(
        solver_mode=req.solver_mode,
        scenario=req.scenario,
        result_payload=response_payload,
        qubo_qubits=qubo.num_qubits,
        runtime_ms=runtime_ms,
    )
    response_payload["run_id"] = run_id
    return response_payload


@app.get("/api/v1/runs")
def get_runs(limit: int = 20) -> dict:
    return {"runs": list_optimization_runs(limit=limit)}


@app.get("/api/v1/export/{run_id}/{kind}")
def export_run_artifact(run_id: int, kind: str):
    run = get_optimization_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail=f"Run {run_id} not found.")
    payload = run["payload"]

    if kind == "vehicles":
        out = StringIO()
        writer = csv.writer(out)
        writer.writerow(["BusID", "Depot", "RouteID", "BlockType", "RevenueKm", "DeadheadKm"])
        for v in payload["vehicles"]:
            writer.writerow([v["bus_id"], v["depot"], v["route_id"], "AllDay" if v["is_all_day"] else "PeakBooster", v["rev_km"], v["dh_km"]])
        return PlainTextResponse(out.getvalue(), media_type="text/csv")

    if kind == "crew":
        out = StringIO()
        writer = csv.writer(out)
        writer.writerow(["DutyID", "Driver", "Conductor", "Depot", "BusID", "RouteID", "ShiftWindow", "DutyHrs", "Break", "SpreadOverHrs", "OvertimeHrs", "CostINR", "MTWStatus"])
        for c in payload["crew_duties"]:
            writer.writerow([c["id"], c["driver"], c["conductor"], c["depot"], c["bus_id"], c["route_id"], c["shift_window"], c["duty_hrs"], c["break_taken"], c["spread_hrs"], c["ot_hrs"], c["cost_inr"], c["status"]])
        return PlainTextResponse(out.getvalue(), media_type="text/csv")

    raise HTTPException(status_code=400, detail="Export kind must be 'vehicles' or 'crew'.")

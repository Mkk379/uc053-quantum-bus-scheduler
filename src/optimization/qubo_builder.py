"""
UC-053: Public Transport Network & Bus Scheduling
QUBO (Quadratic Unconstrained Binary Optimization) & Ising Hamiltonian Formulation.

Encodes the tightly coupled transit decisions:
  1. Route activation & discrete headway selection per time band: x_{r,b,l} in {0, 1}
  2. One-hot selection constraint per (route, time band)
  3. Coupled fleet capacity constraint across corridors
  4. Passenger coverage, service reliability, operating cost (fuel, fixed fleet, deadhead, crew) & SLA penalties
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Set, Tuple
import math
import numpy as np


# Verified Visakhapatnam APSRTC nodes (lat, lng)
DEFAULT_NODES: Dict[str, dict] = {
    "RTC":  {"id": "RTC",  "name": "Dwaraka Bus Station (RTC Complex)", "type": "hub",      "lat": 17.7237, "lng": 83.3072},
    "MDP":  {"id": "MDP",  "name": "Maddilapalem Bus Depot",            "type": "depot",    "lat": 17.7359, "lng": 83.3189, "fleet_cap": 30},
    "VSKP": {"id": "VSKP", "name": "Visakhapatnam Railway Station",     "type": "hub",      "lat": 17.7221, "lng": 83.2897},
    "GJK":  {"id": "GJK",  "name": "Gajuwaka Bus Depot",                "type": "depot",    "lat": 17.6857, "lng": 83.2124, "fleet_cap": 24},
    "SIM":  {"id": "SIM",  "name": "Simhachalam Bus Depot",             "type": "depot",    "lat": 17.7608, "lng": 83.2664, "fleet_cap": 18},
    "MVP":  {"id": "MVP",  "name": "MVP Colony",                        "type": "hub",      "lat": 17.7425, "lng": 83.3389},
    "MDW":  {"id": "MDW",  "name": "Madhurawada IT Hub",                "type": "hub",      "lat": 17.8017, "lng": 83.3533},
    "RSK":  {"id": "RSK",  "name": "Rushikonda IT Park / Beach",        "type": "hub",      "lat": 17.7825, "lng": 83.3851},
    "KMD":  {"id": "KMD",  "name": "Kommadi Terminal",                  "type": "terminal", "lat": 17.8428, "lng": 83.3215},
    "VLP":  {"id": "VLP",  "name": "Velampeta / Jagadamba",             "type": "hub",      "lat": 17.7046, "lng": 83.2962},
}


# Verified Bengaluru BMTC nodes (lat, lng)
BENGALURU_NODES: Dict[str, dict] = {
    "KBS": {"id": "KBS", "name": "Kempegowda Bus Station (Majestic Depot 1)", "type": "depot",    "lat": 12.9768, "lng": 77.5726, "fleet_cap": 30},
    "KRM": {"id": "KRM", "name": "K R Market / Shantinagar (Depot 2)",        "type": "depot",    "lat": 12.9702, "lng": 77.5603, "fleet_cap": 24},
    "SHV": {"id": "SHV", "name": "Shivajinagar Bus Station (Depot 3)",        "type": "depot",    "lat": 12.9900, "lng": 77.6000, "fleet_cap": 20},
    "YPR": {"id": "YPR", "name": "Yeshwanthpur TTMC (Depot 9)",               "type": "depot",    "lat": 13.0200, "lng": 77.5500, "fleet_cap": 24},
    "HBL": {"id": "HBL", "name": "Hebbal Junction",                           "type": "hub",      "lat": 13.0402, "lng": 77.5888},
    "MRH": {"id": "MRH", "name": "Marathahalli / ORR Bridge",                 "type": "hub",      "lat": 12.9657, "lng": 77.7188},
    "WFD": {"id": "WFD", "name": "Whitefield ITPL",                           "type": "terminal", "lat": 12.9700, "lng": 77.7150},
    "KNG": {"id": "KNG", "name": "Kengeri TTMC",                              "type": "hub",      "lat": 12.9100, "lng": 77.4800},
    "BSK": {"id": "BSK", "name": "Banashankari / South Hub",                  "type": "hub",      "lat": 12.9041, "lng": 77.5616},
    "SRJ": {"id": "SRJ", "name": "Attibele / Sarjapur Corridor",              "type": "terminal", "lat": 12.8626, "lng": 77.7524},
    "RJR": {"id": "RJR", "name": "Rajajinagar / Jalahalli Corridor",          "type": "hub",      "lat": 13.0003, "lng": 77.5497},
}

# Primary festival / major central hubs across supported Indian cities
FESTIVAL_HUBS: Set[str] = {"SIM", "KBS", "CMBT", "MGBS", "CSMT", "ISBT", "ESP"}

TIME_BANDS: List[dict] = [
    {"id": 0, "name": "Morning Peak",    "short": "AM Peak", "window": "06:00-10:00", "start_min": 360,  "end_min": 600,  "hours": 4},
    {"id": 1, "name": "Midday Off-Peak", "short": "Midday",  "window": "10:00-16:00", "start_min": 600,  "end_min": 960,  "hours": 6},
    {"id": 2, "name": "Evening Peak",    "short": "PM Peak", "window": "16:00-20:00", "start_min": 960,  "end_min": 1200, "hours": 4},
    {"id": 3, "name": "Late Evening",    "short": "Late",    "window": "20:00-23:00", "start_min": 1200, "end_min": 1380, "hours": 3},
]

# Discrete headway levels encoded in QUBO (minutes)
HEADWAY_LEVELS: List[int] = [6, 10, 15, 24]

COST_RATES: Dict[str, float] = {
    "fuel_per_km": 42.0,
    "deadhead_per_km": 48.0,
    "fixed_bus_per_day": 1650.0,
    "crew_reg_per_hr": 320.0,
    "crew_ot_multiplier": 2.0,  # Motor Transport Workers Act, 1961 (2x ordinary rate)
    "avg_speed_kmh": 26.0,
    "layover_min": 8.0,
}

DEFAULT_ROUTES: List[dict] = [
    {
        "id": "400",
        "name": "RTC Complex - Railway Stn - Gajuwaka",
        "depot": "GJK",
        "stops": ["RTC", "VSKP", "GJK"],
        "active": True,
        "base_demand": [520, 270, 560, 175],
        "manual_headways": [14, 12, 14, 14],
    },
    {
        "id": "28K",
        "name": "Velampeta - RTC - Maddilapalem - Madhurawada - Kommadi",
        "depot": "MDP",
        "stops": ["VLP", "RTC", "MDP", "MDW", "KMD"],
        "active": True,
        "base_demand": [490, 240, 510, 160],
        "manual_headways": [16, 12, 16, 15],
    },
    {
        "id": "900K",
        "name": "Railway Stn - RTC - MVP Colony - Rushikonda",
        "depot": "MDP",
        "stops": ["VSKP", "RTC", "MVP", "RSK"],
        "active": True,
        "base_demand": [370, 210, 410, 140],
        "manual_headways": [16, 12, 16, 15],
    },
    {
        "id": "60S",
        "name": "Velampeta - Railway Stn - Simhachalam",
        "depot": "SIM",
        "stops": ["VLP", "VSKP", "SIM"],
        "active": True,
        "base_demand": [330, 230, 350, 120],
        "manual_headways": [16, 12, 16, 15],
    },
    {
        "id": "541",
        "name": "Maddilapalem - RTC Complex - Gajuwaka Express",
        "depot": "GJK",
        "stops": ["MDP", "RTC", "GJK"],
        "active": True,
        "base_demand": [310, 145, 340, 95],
        "manual_headways": [14, 12, 14, 14],
    },
    {
        "id": "25G",
        "name": "Gajuwaka - Simhachalam - Kommadi Outer Ring",
        "depot": "SIM",
        "stops": ["GJK", "SIM", "KMD"],
        "active": True,
        "base_demand": [230, 110, 250, 70],
        "manual_headways": [16, 12, 16, 15],
    },
    {
        "id": "10K",
        "name": "RTC - Maddilapalem - MVP - Rushikonda Coastal",
        "depot": "MDP",
        "stops": ["RTC", "MDP", "MVP", "RSK"],
        "active": True,
        "base_demand": [195, 130, 245, 90],
        "manual_headways": [14, 12, 14, 14],
    },
]

SCENARIOS: Dict[str, dict] = {
    "weekday":  {"label": "Standard Weekday",             "demand_mult": [1.0, 1.0, 1.0, 1.0],   "fleet_mult": 1.0, "sim_boost": 1.0},
    "surge":    {"label": "IT & Industrial Surge (+30%)", "demand_mult": [1.3, 1.1, 1.3, 1.1],   "fleet_mult": 1.0, "sim_boost": 1.0},
    "festival": {"label": "Festival & Major Hub Rush",    "demand_mult": [1.15, 1.25, 1.15, 1.1],"fleet_mult": 1.0, "sim_boost": 1.65},
    "shortage": {"label": "Fleet Shortage (-20% Buses)",  "demand_mult": [1.05, 1.0, 1.05, 1.0], "fleet_mult": 0.8, "sim_boost": 1.0},
}


def has_festival_hub(stops: List[str]) -> bool:
    return any(s in FESTIVAL_HUBS for s in stops)


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = math.sin(d_lat / 2) ** 2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lng / 2) ** 2
    return 2.0 * r * math.asin(math.sqrt(a))


def route_distance_km(stops: List[str], nodes: Dict[str, dict] = DEFAULT_NODES) -> float:
    km = 0.0
    for i in range(len(stops) - 1):
        n1 = nodes.get(stops[i])
        n2 = nodes.get(stops[i + 1])
        if n1 and n2:
            km += haversine_km(n1["lat"], n1["lng"], n2["lat"], n2["lng"]) * 1.28
    return max(3.5, round(km, 1))


def deadhead_km(depot_id: str, start_stop_id: str, nodes: Dict[str, dict] = DEFAULT_NODES) -> float:
    if depot_id == start_stop_id:
        return 0.6
    d = nodes.get(depot_id)
    s = nodes.get(start_stop_id)
    if not d or not s:
        return 1.5
    return round(haversine_km(d["lat"], d["lng"], s["lat"], s["lng"]) * 1.25, 1)


@dataclass
class QUBOProblem:
    Q: np.ndarray                     # Upper-triangular QUBO matrix (N x N)
    offset: float                     # Constant energy offset
    var_index: Dict[Tuple[int, int, int], int]  # (route_idx, band_idx, level_idx) -> qubit index
    index_to_var: List[Tuple[int, int, int]]
    headway_levels: List[int]
    num_qubits: int
    num_couplings: int


def build_transit_qubo(
    routes: List[dict],
    scenario_key: str = "weekday",
    weights: Dict[str, float] | None = None,
    fleet_cap: int = 72,
    bus_cap: int = 60,
    max_peak_headway: int = 15,
    nodes: Dict[str, dict] = DEFAULT_NODES,
) -> QUBOProblem:
    """
    Constructs the coupled QUBO matrix Q for UC-053:
        min_x  x^T Q x + offset,   x in {0, 1}^N

    Variables:
        x_{r,b,l} = 1 iff active route r operates at headway HEADWAY_LEVELS[l] during time band b.
    """
    weights = weights or {"alpha": 45.0, "beta": 30.0, "gamma": 25.0}
    w_sum = max(1e-6, weights["alpha"] + weights["beta"] + weights["gamma"])
    w_cov = weights["alpha"] / w_sum
    w_rel = weights["beta"] / w_sum
    w_cost = weights["gamma"] / w_sum

    sc = SCENARIOS.get(scenario_key, SCENARIOS["weekday"])
    eff_fleet_cap = max(18, int(round(fleet_cap * sc["fleet_mult"])))

    active_routes = [r for r in routes if r.get("active", True)]
    levels = HEADWAY_LEVELS
    n_levels = len(levels)

    var_index: Dict[Tuple[int, int, int], int] = {}
    index_to_var: List[Tuple[int, int, int]] = []
    for r_idx in range(len(active_routes)):
        for b_idx in range(len(TIME_BANDS)):
            for l_idx in range(n_levels):
                idx = len(index_to_var)
                var_index[(r_idx, b_idx, l_idx)] = idx
                index_to_var.append((r_idx, b_idx, l_idx))

    n_vars = len(index_to_var)
    Q = np.zeros((n_vars, n_vars), dtype=np.float64)
    offset = 0.0

    # Precompute route physics
    route_cycles = []
    route_dists = []
    route_dh = []
    for r in active_routes:
        dkm = float(r.get("custom_dist_km") or route_distance_km(r["stops"], nodes))
        one_way = round((dkm / COST_RATES["avg_speed_kmh"]) * 60.0)
        cycle = (one_way + COST_RATES["layover_min"]) * 2.0
        route_dists.append(dkm)
        route_cycles.append(cycle)
        route_dh.append(deadhead_km(r["depot"], r["stops"][0], nodes))

    # 1. Linear Objective Terms (Coverage, Reliability, Operating Cost, SLA)
    buses_required: Dict[int, int] = {}
    for r_idx, r in enumerate(active_routes):
        dkm = route_dists[r_idx]
        cycle = route_cycles[r_idx]
        dh_one = route_dh[r_idx]
        is_fest = has_festival_hub(r["stops"])
        for b_idx, band in enumerate(TIME_BANDS):
            mult = sc["demand_mult"][b_idx] * (sc["sim_boost"] if is_fest else 1.0)
            dem_hr = r["base_demand"][b_idx] * mult
            for l_idx, hw in enumerate(levels):
                q = var_index[(r_idx, b_idx, l_idx)]
                trips_hr = 60.0 / hw
                cap_hr = trips_hr * bus_cap
                load = dem_hr / max(1.0, cap_hr)
                served_ratio = min(1.0, (cap_hr * 1.12) / max(1.0, dem_hr))
                on_time_prob = 0.68 if load > 1.05 else (0.84 if load > 0.88 else 0.96)
                buses = max(1, int(math.ceil(cycle / hw)))
                buses_required[q] = buses

                # Band fuel + crew + amortized fixed fleet & deadhead cost proxy normalized
                band_rev_km = trips_hr * band["hours"] * dkm * 2.0
                band_cost = (
                    band_rev_km * COST_RATES["fuel_per_km"]
                    + buses * band["hours"] * COST_RATES["crew_reg_per_hr"]
                    + buses * (COST_RATES["fixed_bus_per_day"] / len(TIME_BANDS))
                    + buses * dh_one * 0.5 * COST_RATES["deadhead_per_km"]
                )
                norm_cost = band_cost / 50000.0

                # SLA penalty if peak headway exceeds max_peak_headway
                sla_pen = 0.0
                if b_idx in (0, 2) and hw > max_peak_headway:
                    sla_pen = 2.8 * (hw - max_peak_headway) / 5.0

                # Over-supply waste penalty when load < 0.45
                waste_pen = max(0.0, 0.45 - load) * 1.6

                # Energy contribution (minimize)
                e_lin = (
                    w_cost * norm_cost * 8.0
                    - w_cov * served_ratio * 14.0
                    - w_rel * on_time_prob * 10.0
                    + sla_pen
                    + waste_pen
                )
                Q[q, q] += e_lin

    # 2. Hard One-Hot Constraint: sum_l x_{r,b,l} = 1 for every (r, b)
    lambda_onehot = 28.0
    for r_idx in range(len(active_routes)):
        for b_idx in range(len(TIME_BANDS)):
            qs = [var_index[(r_idx, b_idx, l_idx)] for l_idx in range(n_levels)]
            offset += lambda_onehot
            for i in range(n_levels):
                Q[qs[i], qs[i]] -= lambda_onehot
                for j in range(i + 1, n_levels):
                    Q[qs[i], qs[j]] += 2.0 * lambda_onehot

    # 3. Coupled Fleet Budget Constraint per Time Band:
    #    lambda_fleet * (sum_{r,l} buses_{r,l} x_{r,b,l} - target_fleet_b)^2
    lambda_fleet = 0.09
    for b_idx in range(len(TIME_BANDS)):
        target_b = eff_fleet_cap * (0.94 if b_idx in (0, 2) else (0.55 if b_idx == 1 else 0.35))
        band_qs = [var_index[(r_idx, b_idx, l_idx)] for r_idx in range(len(active_routes)) for l_idx in range(n_levels)]
        offset += lambda_fleet * (target_b ** 2)
        idx_arr = np.array(band_qs, dtype=np.int32)
        b_arr = np.array([buses_required[q] for q in band_qs], dtype=np.float64)
        Q[idx_arr, idx_arr] += lambda_fleet * (b_arr ** 2 - 2.0 * target_b * b_arr)
        outer = 2.0 * lambda_fleet * np.triu(np.outer(b_arr, b_arr), k=1)
        Q[np.ix_(idx_arr, idx_arr)] += outer

    # 4. Inter-Band Fleet Continuity Coupling (discourage extreme jumps between AM Peak & PM Peak)
    lambda_smooth = 0.35
    for r_idx in range(len(active_routes)):
        for l_idx in range(n_levels):
            q_am = var_index[(r_idx, 0, l_idx)]
            q_pm = var_index[(r_idx, 2, l_idx)]
            if q_am < q_pm:
                Q[q_am, q_pm] -= lambda_smooth
            else:
                Q[q_pm, q_am] -= lambda_smooth

    num_couplings = int(np.count_nonzero(np.triu(Q, k=1)))
    return QUBOProblem(
        Q=Q,
        offset=float(offset),
        var_index=var_index,
        index_to_var=index_to_var,
        headway_levels=levels,
        num_qubits=n_vars,
        num_couplings=num_couplings,
    )


def encode_headways_to_bitstring(routes: List[dict], qubo: QUBOProblem) -> np.ndarray:
    """Projects a route headway schedule onto the nearest discrete QUBO one-hot bitstring for energy comparison."""
    x = np.zeros(qubo.num_qubits, dtype=np.int32)
    active_idx = 0
    for r in routes:
        if not r.get("active", True):
            continue
        hws = r.get("headways") or r.get("manual_headways") or [15, 14, 15, 16]
        for b_idx in range(len(TIME_BANDS)):
            hw = hws[b_idx] if b_idx < len(hws) else 15
            l_idx = min(range(len(qubo.headway_levels)), key=lambda i: abs(qubo.headway_levels[i] - hw))
            x[qubo.var_index[(active_idx, b_idx, l_idx)]] = 1
        active_idx += 1
    return x


def qubo_to_ising(Q: np.ndarray, offset: float = 0.0) -> Tuple[np.ndarray, np.ndarray, float]:
    """
    Converts QUBO (x in {0, 1}^n) to Ising Hamiltonian (s in {-1, +1}^n) via x_i = (1 - s_i) / 2:
        H(s) = sum_i h_i s_i + sum_{i<j} J_{ij} s_i s_j + ising_offset
    """
    n = Q.shape[0]
    diag = np.diag(Q)
    upper = np.triu(Q, k=1)

    h = np.zeros(n, dtype=np.float64)
    J = np.zeros((n, n), dtype=np.float64)
    ising_offset = offset + 0.5 * np.sum(diag) + 0.25 * np.sum(upper)

    for i in range(n):
        row_sum = np.sum(upper[i, :]) + np.sum(upper[:, i])
        h[i] = -0.5 * diag[i] - 0.25 * row_sum

    for i in range(n):
        for j in range(i + 1, n):
            if upper[i, j] != 0.0:
                J[i, j] = 0.25 * upper[i, j]

    return h, J, float(ising_offset)


def evaluate_qubo_energy(Q: np.ndarray, x: np.ndarray, offset: float = 0.0) -> float:
    return float(x @ Q @ x + offset)

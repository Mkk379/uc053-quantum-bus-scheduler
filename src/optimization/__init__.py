"""Package init for UC-053 Quantum Optimization modules."""
from .qubo_builder import (
    DEFAULT_NODES,
    BENGALURU_NODES,
    DEFAULT_ROUTES,
    TIME_BANDS,
    SCENARIOS,
    HEADWAY_LEVELS,
    build_transit_qubo,
    qubo_to_ising,
    evaluate_qubo_energy,
)
from .quantum_qaoa import solve_qaoa_decomposed
from .quantum_annealing import solve_sqa_pimc
from .scheduler import decode_qubo_to_headways, solve_classical_joint_headways, evaluate_full_schedule
from .routing import (
    compute_route_segments,
    compute_route_avg_travel_stats,
    find_shortest_transit_routes,
    compute_network_travel_summary,
)
from .commuter import (
    DEFAULT_COMMUTER_FARE_CONFIG,
    build_commuter_routes_directory,
    build_commuter_stop_arrivals,
    compute_ticket_fare,
    find_nearest_bus_stops,
    plan_commuter_trip,
)

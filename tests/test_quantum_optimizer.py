"""Automated verification tests for UC-053 Quantum Optimization & FastAPI backend."""
from __future__ import annotations

from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from fastapi.testclient import TestClient

from src.db import database as db_mod
from src.optimization import (
    DEFAULT_NODES,
    DEFAULT_ROUTES,
    build_transit_qubo,
    qubo_to_ising,
    evaluate_qubo_energy,
    solve_qaoa_decomposed,
    solve_sqa_pimc,
    decode_qubo_to_headways,
    evaluate_full_schedule,
    find_shortest_transit_routes,
)
from src.optimization.cities import detect_city_from_text
from src.optimization.quantum_annealing import compute_swap_classical_delta
from src.optimization.scheduler import _fmt_time
from src.api.main import app


class TestUC053QuantumOptimization(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self._test_db = Path(self._tmpdir.name) / "test_uc053.db"
        self._db_patch = patch.object(db_mod, "DB_PATH", self._test_db)
        self._db_patch.start()
        # Ensure module-level default arguments in database helpers use the temp DB
        self._orig_get_conn = db_mod.get_connection

        def _temp_get_conn(db_path: Path = self._test_db):
            return self._orig_get_conn(self._test_db)

        self._conn_patch = patch.object(db_mod, "get_connection", side_effect=_temp_get_conn)
        self._conn_patch.start()
        db_mod.init_db(self._test_db)

    def tearDown(self):
        self._conn_patch.stop()
        self._db_patch.stop()
        self._tmpdir.cleanup()

    def test_qubo_and_ising_equivalence(self):
        qubo = build_transit_qubo(DEFAULT_ROUTES, scenario_key="weekday", fleet_cap=72)
        self.assertEqual(qubo.num_qubits, len(DEFAULT_ROUTES) * 4 * 4)
        self.assertGreater(qubo.num_couplings, 0)

        h, J, ising_off = qubo_to_ising(qubo.Q, qubo.offset)
        rng = np.random.default_rng(42)
        x = rng.integers(0, 2, size=qubo.num_qubits)
        s = 1 - 2 * x
        e_qubo = evaluate_qubo_energy(qubo.Q, x, qubo.offset)
        e_ising = float(s @ h + s @ np.triu(J, k=1) @ s + ising_off)
        self.assertAlmostEqual(e_qubo, e_ising, places=5)

    def test_sqa_swap_delta_matches_exact_ising_difference(self):
        qubo = build_transit_qubo(DEFAULT_ROUTES, scenario_key="weekday", fleet_cap=72)
        h, J, ising_off = qubo_to_ising(qubo.Q, qubo.offset)
        J_sym = J + J.T

        rng = np.random.default_rng(7)
        s = np.ones(qubo.num_qubits, dtype=np.int8)
        for g in range(0, qubo.num_qubits, 4):
            s[g + int(rng.integers(0, 4))] = -1

        def ising_energy(sv: np.ndarray) -> float:
            return float(sv @ h + sv @ np.triu(J, k=1) @ sv + ising_off)

        for g in range(0, qubo.num_qubits, 4):
            old_i = g + int(np.where(s[g:g + 4] == -1)[0][0])
            new_i = g + ((old_i - g + 1) % 4)
            s_new = s.copy()
            s_new[old_i] = 1
            s_new[new_i] = -1
            exact_dE = ising_energy(s_new) - ising_energy(s)
            calc_dE = compute_swap_classical_delta(h, J_sym, s, old_i, new_i)
            self.assertAlmostEqual(calc_dE, exact_dE, places=6)

    def test_qaoa_solver_produces_valid_schedule(self):
        qubo = build_transit_qubo(DEFAULT_ROUTES, scenario_key="weekday", fleet_cap=72)
        res = solve_qaoa_decomposed(qubo, p=1, sweeps=2)
        self.assertEqual(len(res.best_bitstring), qubo.num_qubits)
        self.assertGreater(len(res.convergence), 1)
        self.assertGreater(len(res.top_quantum_states), 0)
        self.assertEqual(res.backend_used, "Exact Statevector QAOA (NumPy/SciPy)")

        decoded = decode_qubo_to_headways(DEFAULT_ROUTES, qubo, res.best_bitstring)
        sched = evaluate_full_schedule(decoded, mode_name="qubo_qaoa", fleet_cap=72)
        self.assertGreater(sched["kpis"]["coverage_pct"], 80.0)
        self.assertEqual(sched["kpis"]["violation_count"], 0)

    def test_sqa_pimc_solver_produces_competitive_low_energy_schedule(self):
        qubo = build_transit_qubo(DEFAULT_ROUTES, scenario_key="weekday", fleet_cap=72)
        res = solve_sqa_pimc(qubo, trotter_slices=8, sweeps=80)
        self.assertLess(res.best_energy, -170.0)

        decoded = decode_qubo_to_headways(DEFAULT_ROUTES, qubo, res.best_bitstring)
        sched = evaluate_full_schedule(decoded, mode_name="sqa_pimc", fleet_cap=72)
        self.assertGreater(sched["kpis"]["coverage_pct"], 80.0)
        self.assertEqual(sched["kpis"]["violation_count"], 0)

    def test_evaluator_is_solver_agnostic_on_identical_headways(self):
        # Evaluating identical headways under manual_baseline vs qubo_qaoa must yield identical crew & cost metrics
        same_routes = [{**r, "headways": list(r["manual_headways"])} for r in DEFAULT_ROUTES]
        s_base = evaluate_full_schedule(same_routes, mode_name="manual_baseline", fleet_cap=72)
        s_qaoa = evaluate_full_schedule(same_routes, mode_name="qubo_qaoa", fleet_cap=72)
        self.assertEqual(s_base["kpis"]["violation_count"], s_qaoa["kpis"]["violation_count"])
        self.assertEqual(s_base["kpis"]["total_cost_inr"], s_qaoa["kpis"]["total_cost_inr"])
        self.assertEqual(s_base["kpis"]["active_buses"], s_qaoa["kpis"]["active_buses"])

    def test_city_detection_and_time_formatting_edge_cases(self):
        # Generic filename containing "best" must NOT falsely match Mumbai
        self.assertEqual(detect_city_from_text("best_routes_sample.csv", "id,from,to\n1,Alpha,Beta"), "visakhapatnam")
        self.assertEqual(detect_city_from_text("mumbai_best_bus.csv", "CSMT,Dadar,Bandra"), "mumbai")
        # Time rollover edge case
        self.assertEqual(_fmt_time(59.6), "01:00")
        self.assertEqual(_fmt_time(360.0), "06:00")

    def test_fastapi_endpoints_end_to_end(self):
        with TestClient(app) as client:
            h = client.get("/api/v1/health")
            self.assertEqual(h.status_code, 200)
            self.assertEqual(h.json()["status"], "ok")

            net = client.get("/api/v1/network")
            self.assertEqual(net.status_code, 200)
            self.assertEqual(len(net.json()["routes"]), 7)

            opt = client.post("/api/v1/optimize", json={
                "solver_mode": "qubo_qaoa",
                "scenario": "weekday",
                "qaoa_depth_p": 1,
            })
            self.assertEqual(opt.status_code, 200)
            body = opt.json()
            self.assertEqual(body["status"], "done")
            self.assertIn("run_id", body)
            self.assertGreater(body["kpis"]["coverage_pct"], 80.0)

            # Verify classical_joint returns real evaluated QUBO energy (not synthetic 100/(1+0.15i))
            cls_opt = client.post("/api/v1/optimize", json={
                "solver_mode": "classical_joint",
                "scenario": "weekday",
            })
            self.assertEqual(cls_opt.status_code, 200)
            cls_body = cls_opt.json()
            self.assertEqual(len(cls_body["convergence"]), 2)
            self.assertIn("best_qubo_energy", cls_body["quantum"])

            # Verify city switching works cleanly in isolated DB
            sw = client.post("/api/v1/network/city/bengaluru")
            self.assertEqual(sw.status_code, 200)
            self.assertEqual(sw.json()["city"], "bengaluru")

            exp = client.get(f"/api/v1/export/{body['run_id']}/crew")
            self.assertEqual(exp.status_code, 200)
            self.assertIn("DutyID,Driver,Conductor", exp.text)

            sr_post = client.post("/api/v1/network/shortest-route", json={
                "origin": "GJK",
                "destination": "RSK",
                "band_idx": 0,
                "optimize_for": "fastest",
                "routes": body["routes"],
                "route_metrics": body["route_metrics"],
            })
            self.assertEqual(sr_post.status_code, 200)
            sr_data = sr_post.json()
            self.assertTrue(sr_data["reachable"])
            self.assertGreater(sr_data["best"]["avg_travel_time_min"], 0.0)
            self.assertGreaterEqual(len(sr_data["best"]["path_stops"]), 2)

            # Reset to Vizag before GET shortest-route check
            client.post("/api/v1/network/reset")
            sr_get = client.get("/api/v1/network/shortest-route?origin=VLP&destination=KMD&band_idx=0")
            self.assertEqual(sr_get.status_code, 200)
            self.assertTrue(sr_get.json()["reachable"])

    def test_shortest_route_and_avg_travel_time(self):
        sched = evaluate_full_schedule(DEFAULT_ROUTES, mode_name="manual_baseline", fleet_cap=72, nodes=DEFAULT_NODES)
        self.assertIn("avg_travel_time_min", sched["kpis"])
        self.assertGreater(sched["kpis"]["avg_travel_time_min"], 0.0)
        self.assertEqual(sched["kpis"]["connectivity_pct"], 100.0)
        self.assertIn("travel_summary", sched)
        self.assertGreater(len(sched["travel_summary"]["sample_shortest_paths"]), 0)

        for r in DEFAULT_ROUTES:
            rm = sched["route_metrics"][r["id"]]
            self.assertEqual(len(rm["segments"]), len(r["stops"]) - 1)
            self.assertGreater(rm["avg_travel_time_min"], 0.0)

        direct = find_shortest_transit_routes("VLP", "KMD", DEFAULT_ROUTES, nodes=DEFAULT_NODES, band_idx=0, optimize_for="fastest")
        self.assertTrue(direct["reachable"])
        self.assertEqual(direct["best"]["path_stops"][0]["id"], "VLP")
        self.assertEqual(direct["best"]["path_stops"][-1]["id"], "KMD")

        xfer = find_shortest_transit_routes("GJK", "RSK", DEFAULT_ROUTES, nodes=DEFAULT_NODES, band_idx=0, optimize_for="fastest")
        self.assertTrue(xfer["reachable"])
        self.assertGreaterEqual(xfer["best"]["transfers"], 1)
        self.assertGreater(xfer["best"]["avg_travel_time_min"], xfer["best"]["in_vehicle_min"])

        same = find_shortest_transit_routes("RTC", "RTC", DEFAULT_ROUTES, nodes=DEFAULT_NODES, band_idx=0)
        self.assertTrue(same["reachable"])
        self.assertEqual(same["best"]["avg_travel_time_min"], 0.0)

        mdp_sim_fast = find_shortest_transit_routes("MDP", "SIM", DEFAULT_ROUTES, nodes=DEFAULT_NODES, band_idx=0, optimize_for="fastest")
        mdp_sim_short = find_shortest_transit_routes("MDP", "SIM", DEFAULT_ROUTES, nodes=DEFAULT_NODES, band_idx=0, optimize_for="shortest")
        self.assertIn("fastest", mdp_sim_fast["modes"])
        self.assertIn("shortest", mdp_sim_fast["modes"])
        self.assertIn("fewest_transfers", mdp_sim_fast["modes"])
        self.assertLess(mdp_sim_short["best"]["total_dist_km"], mdp_sim_fast["best"]["total_dist_km"])
        self.assertIsNotNone(sched["travel_summary"]["recommended_pair"])


if __name__ == "__main__":
    unittest.main()

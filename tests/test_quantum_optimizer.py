"""Automated verification tests for UC-053 Quantum Optimization & FastAPI backend."""
from __future__ import annotations

import unittest
from fastapi.testclient import TestClient

from src.optimization import (
    DEFAULT_ROUTES,
    build_transit_qubo,
    qubo_to_ising,
    evaluate_qubo_energy,
    solve_qaoa_decomposed,
    solve_sqa_pimc,
    decode_qubo_to_headways,
    evaluate_full_schedule,
)
from src.api.main import app


class TestUC053QuantumOptimization(unittest.TestCase):
    def test_qubo_and_ising_equivalence(self):
        qubo = build_transit_qubo(DEFAULT_ROUTES, scenario_key="weekday", fleet_cap=72)
        self.assertEqual(qubo.num_qubits, len(DEFAULT_ROUTES) * 4 * 4)
        self.assertGreater(qubo.num_couplings, 0)

        h, J, ising_off = qubo_to_ising(qubo.Q, qubo.offset)
        # Verify exact energy equivalence on a random binary vector
        import numpy as np
        rng = np.random.default_rng(42)
        x = rng.integers(0, 2, size=qubo.num_qubits)
        s = 1 - 2 * x
        e_qubo = evaluate_qubo_energy(qubo.Q, x, qubo.offset)
        e_ising = float(s @ h + s @ np.triu(J, k=1) @ s + ising_off)
        self.assertAlmostEqual(e_qubo, e_ising, places=5)

    def test_qaoa_solver_produces_valid_schedule(self):
        qubo = build_transit_qubo(DEFAULT_ROUTES, scenario_key="weekday", fleet_cap=72)
        res = solve_qaoa_decomposed(qubo, p=1, sweeps=1)
        self.assertEqual(len(res.best_bitstring), qubo.num_qubits)
        self.assertGreater(len(res.convergence), 1)
        self.assertGreater(len(res.top_quantum_states), 0)

        decoded = decode_qubo_to_headways(DEFAULT_ROUTES, qubo, res.best_bitstring)
        sched = evaluate_full_schedule(decoded, mode_name="qubo_qaoa", fleet_cap=72)
        self.assertGreater(sched["kpis"]["coverage_pct"], 80.0)
        self.assertEqual(sched["kpis"]["violation_count"], 0)

    def test_sqa_pimc_solver_produces_valid_schedule(self):
        qubo = build_transit_qubo(DEFAULT_ROUTES, scenario_key="weekday", fleet_cap=72)
        res = solve_sqa_pimc(qubo, trotter_slices=6, sweeps=40)
        decoded = decode_qubo_to_headways(DEFAULT_ROUTES, qubo, res.best_bitstring)
        sched = evaluate_full_schedule(decoded, mode_name="sqa_pimc", fleet_cap=72)
        self.assertGreater(sched["kpis"]["coverage_pct"], 80.0)
        self.assertEqual(sched["kpis"]["violation_count"], 0)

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

            exp = client.get(f"/api/v1/export/{body['run_id']}/crew")
            self.assertEqual(exp.status_code, 200)
            self.assertIn("DutyID,Driver,Conductor", exp.text)


if __name__ == "__main__":
    unittest.main()

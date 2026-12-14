"""
UC-053 Path-Integral Monte Carlo Simulated Quantum Annealing (SQA / Trotter-Suzuki) Solver.

Simulates quantum tunneling across the transverse-field Ising Hamiltonian:
    H(t) = A(t) sum_i (-X_i) + B(t) [ sum_i h_i Z_i + sum_{i<j} J_{ij} Z_i Z_j ]
using M Trotter replicas coupled along the imaginary-time dimension by:
    J_perp(t) = -(T / 2) * ln(tanh(Gamma(t) / (M * T)))
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List
import math
import time
import numpy as np

from .qubo_builder import QUBOProblem, qubo_to_ising, evaluate_qubo_energy


@dataclass
class SQAResult:
    best_bitstring: np.ndarray
    best_energy: float
    convergence: List[Dict[str, float]]
    trotter_slices: int
    sweeps: int
    total_qubits: int
    backend_used: str
    runtime_ms: float


def compute_swap_classical_delta(
    h: np.ndarray,
    J_sym: np.ndarray,
    s: np.ndarray,
    old_i: int,
    new_i: int,
) -> float:
    """
    Exact classical Ising energy change when flipping old_i (-1 -> +1) and new_i (+1 -> -1).
    Since s[old_i] * s[new_i] = -1 both before and after the swap, the direct pair term
    J_sym[old_i, new_i] * s[old_i] * s[new_i] is invariant; subtracting 2 * J_sym[old_i, new_i]
    removes the double-counted cross term included in (J_sym[old_i] - J_sym[new_i]) @ s.
    """
    return float(
        2.0 * (
            h[old_i] - h[new_i]
            + np.dot(J_sym[old_i], s) - np.dot(J_sym[new_i], s)
            - 2.0 * J_sym[old_i, new_i]
        )
    )


def solve_sqa_pimc(
    qubo: QUBOProblem,
    trotter_slices: int = 8,
    sweeps: int = 120,
    seed: int = 530017,
) -> SQAResult:
    """
    Runs Path-Integral Monte Carlo Simulated Quantum Annealing over the full
    city-scale UC-053 QUBO matrix with one-hot-preserving cluster updates.
    """
    t0 = time.perf_counter()
    rng = np.random.default_rng(seed)

    n = qubo.num_qubits
    n_levels = len(qubo.headway_levels)
    h, J, _ = qubo_to_ising(qubo.Q, qubo.offset)
    J_sym = J + J.T

    # Initialize M Trotter replicas with feasible one-hot states (spin = -1 for bit=1, +1 for bit=0)
    replicas = np.ones((trotter_slices, n), dtype=np.int8)
    for m in range(trotter_slices):
        for g in range(0, n, n_levels):
            choice = int(rng.integers(0, min(n_levels, n - g)))
            replicas[m, g + choice] = -1

    def spins_to_bits(s: np.ndarray) -> np.ndarray:
        return ((1 - s) // 2).astype(np.int32)

    best_x = spins_to_bits(replicas[0])
    best_e = evaluate_qubo_energy(qubo.Q, best_x, qubo.offset)
    convergence: List[Dict[str, float]] = [{"iter": 0, "energy": round(best_e, 3), "current": round(best_e, 3)}]

    temp = 0.85
    gamma_start = 4.5
    gamma_end = 0.05

    for step in range(1, sweeps + 1):
        frac = step / sweeps
        gamma = gamma_start * ((gamma_end / gamma_start) ** frac)
        arg = max(1e-6, min(20.0, gamma / (trotter_slices * temp)))
        j_perp = -0.5 * temp * math.log(max(1e-9, math.tanh(arg)))

        # Perform one-hot-preserving swap moves across Trotter slices
        for m in range(trotter_slices):
            s = replicas[m]
            s_prev = replicas[(m - 1) % trotter_slices]
            s_next = replicas[(m + 1) % trotter_slices]

            # One-hot preserving swap inside each (route, band) group
            for g in range(0, n, n_levels):
                end_g = min(g + n_levels, n)
                active_locals = np.where(s[g:end_g] == -1)[0]
                if len(active_locals) != 1:
                    continue
                old_i = g + int(active_locals[0])
                new_i = g + int(rng.integers(0, end_g - g))
                if new_i == old_i:
                    continue

                d_classical = compute_swap_classical_delta(h, J_sym, s, old_i, new_i)
                # Transverse-field Trotter coupling delta
                d_quantum = -2.0 * j_perp * (
                    (s_prev[old_i] + s_next[old_i]) * (-s[old_i])
                    + (s_prev[new_i] + s_next[new_i]) * (-s[new_i])
                )
                d_total = d_classical / trotter_slices + d_quantum

                if d_total <= 0.0 or rng.random() < math.exp(-d_total / max(0.05, temp)):
                    s[old_i] = 1
                    s[new_i] = -1

        # Evaluate lowest-energy replica at this sweep
        step_best_e = float("inf")
        step_best_x = None
        for m in range(trotter_slices):
            xm = spins_to_bits(replicas[m])
            em = evaluate_qubo_energy(qubo.Q, xm, qubo.offset)
            if em < step_best_e:
                step_best_e = em
                step_best_x = xm
        if step_best_x is not None and step_best_e < best_e:
            best_e = step_best_e
            best_x = step_best_x.copy()

        convergence.append({
            "iter": step,
            "energy": round(best_e, 3),
            "current": round(step_best_e, 3),
        })

    runtime_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return SQAResult(
        best_bitstring=best_x,
        best_energy=round(best_e, 3),
        convergence=convergence,
        trotter_slices=trotter_slices,
        sweeps=sweeps,
        total_qubits=n,
        backend_used="Path-Integral Monte Carlo SQA (Trotter-Suzuki)",
        runtime_ms=runtime_ms,
    )

"""
UC-053 Quantum Approximate Optimization Algorithm (QAOA) Solver.

Implements:
  1. Exact Statevector QAOA Simulator in NumPy + SciPy COBYLA:
     - Prepares uniform superposition |+>^{otimes n}
     - Applies p layers of cost unitary U_C(gamma) = exp(-i gamma H_C)
       and mixer unitary U_B(beta) = prod_j exp(-i beta X_j)
     - Optimizes variational parameters (gamma, beta) via COBYLA
     - Samples top bitstrings from exact quantum amplitudes |psi|^2
  2. Coupling-Aware Sub-QUBO Decomposition (QAOA-in-the-Loop) to solve full
     city-scale QUBO matrices (N = 100+ qubits) by alternating:
       - Inter-route same-band 8-qubit blocks (co-optimizing fleet budget couplings)
       - Intra-route AM/PM & Midday/Late 8-qubit blocks (co-optimizing continuity couplings)
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Tuple
import time
import numpy as np
from scipy.optimize import minimize

from .qubo_builder import QUBOProblem, qubo_to_ising, evaluate_qubo_energy


@dataclass
class QAOAResult:
    best_bitstring: np.ndarray
    best_energy: float
    convergence: List[Dict[str, float]]
    circuit_depth_p: int
    subproblem_qubits: int
    total_qubits: int
    optimal_gammas: List[float]
    optimal_betas: List[float]
    top_quantum_states: List[Dict[str, object]]
    backend_used: str
    runtime_ms: float


def _apply_rx_all(state: np.ndarray, beta: float, n_qubits: int) -> np.ndarray:
    """Applies exp(-i * beta * X) to every qubit in an n-qubit statevector."""
    c = np.cos(beta)
    s = -1j * np.sin(beta)
    psi = state.reshape([2] * n_qubits)
    for q in range(n_qubits):
        psi = np.moveaxis(psi, q, 0)
        p0 = psi[0].copy()
        p1 = psi[1].copy()
        psi[0] = c * p0 + s * p1
        psi[1] = s * p0 + c * p1
        psi = np.moveaxis(psi, 0, q)
    return psi.reshape(-1)


def _ising_diagonal_energies(h: np.ndarray, J: np.ndarray, offset: float) -> np.ndarray:
    """Computes exact diagonal energy vector H_C|z> for all 2^n computational basis states."""
    n = len(h)
    dim = 1 << n
    idx = np.arange(dim, dtype=np.int32)
    # Spin s_k in {+1, -1}: bit=0 -> +1, bit=1 -> -1
    spins = np.empty((dim, n), dtype=np.float64)
    for k in range(n):
        spins[:, k] = 1.0 - 2.0 * ((idx >> (n - 1 - k)) & 1)

    energies = np.full(dim, offset, dtype=np.float64) + spins @ h
    rows, cols = np.nonzero(J)
    for r, c in zip(rows, cols):
        energies += J[r, c] * spins[:, r] * spins[:, c]
    return energies


def solve_subqubo_qaoa_exact(
    Q_sub: np.ndarray,
    offset_sub: float = 0.0,
    p: int = 2,
    maxiter: int = 45,
) -> Tuple[np.ndarray, float, List[float], List[float], List[Dict[str, object]]]:
    """
    Runs exact statevector QAOA (depth p) on a sub-QUBO of size n <= 12 qubits.
    Returns (best_x, best_energy, gammas, betas, top_states).
    """
    n = Q_sub.shape[0]
    h, J, ising_off = qubo_to_ising(Q_sub, offset_sub)
    diag_E = _ising_diagonal_energies(h, J, ising_off)

    # Normalize scale for stable angle optimization
    e_scale = max(1.0, float(np.std(diag_E)))
    diag_E_norm = diag_E / e_scale

    dim = 1 << n
    init_state = np.full(dim, 1.0 / np.sqrt(dim), dtype=np.complex128)

    def expectation(params: np.ndarray) -> float:
        gammas = params[:p]
        betas = params[p:]
        psi = init_state.copy()
        for layer in range(p):
            psi *= np.exp(-1j * gammas[layer] * diag_E_norm)
            psi = _apply_rx_all(psi, betas[layer], n)
        probs = np.abs(psi) ** 2
        return float(np.dot(probs, diag_E))

    # Linear annealing-inspired QAOA initialization
    init_gammas = np.linspace(0.35, 0.85, p)
    init_betas = np.linspace(0.75, 0.25, p)
    x0 = np.concatenate([init_gammas, init_betas])

    res = minimize(expectation, x0, method="COBYLA", options={"maxiter": maxiter, "rhobeg": 0.25})
    opt_params = res.x
    opt_gammas = [round(float(g), 4) for g in opt_params[:p]]
    opt_betas = [round(float(b), 4) for b in opt_params[p:]]

    # Final statevector measurement probabilities
    psi = init_state.copy()
    for layer in range(p):
        psi *= np.exp(-1j * opt_params[layer] * diag_E_norm)
        psi = _apply_rx_all(psi, opt_params[p + layer], n)
    probs = np.abs(psi) ** 2

    # Pick lowest-energy bitstring among top-16 high-probability quantum measurement outcomes
    top_indices = np.argsort(probs)[::-1][: min(16, dim)]
    best_idx = int(min(top_indices, key=lambda idx: diag_E[idx]))

    best_x = np.array([(best_idx >> (n - 1 - k)) & 1 for k in range(n)], dtype=np.int32)
    best_e = float(diag_E[best_idx])

    top_states = []
    for idx in top_indices[:5]:
        bits = format(int(idx), f"0{n}b")
        top_states.append({
            "bitstring": bits,
            "probability": round(float(probs[idx]), 4),
            "energy": round(float(diag_E[idx]), 3),
        })

    return best_x, best_e, opt_gammas, opt_betas, top_states


def _extract_subqubo(
    Q: np.ndarray,
    offset: float,
    x_fixed: np.ndarray,
    sub_indices: List[int],
) -> Tuple[np.ndarray, float]:
    """Clamps all variables outside `sub_indices` to `x_fixed` and returns the exact induced sub-QUBO."""
    k = len(sub_indices)
    Q_sub = np.zeros((k, k), dtype=np.float64)
    sub_set = set(sub_indices)
    other_indices = [i for i in range(Q.shape[0]) if i not in sub_set]

    # Constant offset from fixed variables
    x_other = x_fixed.copy()
    x_other[sub_indices] = 0
    off_sub = evaluate_qubo_energy(Q, x_other, offset)

    for a, qi in enumerate(sub_indices):
        lin = Q[qi, qi]
        for oj in other_indices:
            if x_fixed[oj] == 1:
                lin += Q[qi, oj] if qi < oj else Q[oj, qi]
        Q_sub[a, a] = lin
        for b in range(a + 1, k):
            qj = sub_indices[b]
            Q_sub[a, b] = Q[qi, qj] if qi < qj else Q[qj, qi]

    return Q_sub, float(off_sub)


def _build_sweep_blocks(
    qubo: QUBOProblem,
    sweep: int,
) -> List[List[int]]:
    """
    Constructs coupling-aware <=8-qubit sub-QUBO blocks:
      - Even sweeps: pair two routes within the same time band (captures fleet budget couplings).
      - Odd sweeps: pair (AM Peak, PM Peak) and (Midday, Late) within each route (captures continuity couplings).
    """
    n_levels = len(qubo.headway_levels)
    route_indices = sorted({r_idx for (r_idx, _, _) in qubo.index_to_var})
    band_indices = sorted({b_idx for (_, b_idx, _) in qubo.index_to_var})

    def _group_vars(r_idx: int, b_idx: int) -> List[int]:
        return [qubo.var_index[(r_idx, b_idx, l_idx)] for l_idx in range(n_levels)]

    blocks: List[List[int]] = []
    if sweep % 2 == 0 and len(route_indices) >= 2:
        # Inter-route same-band pairs (with staggered shift on sweep >= 2 to mix route pairings)
        shift = (sweep // 2) % len(route_indices)
        ordered_routes = route_indices[shift:] + route_indices[:shift]
        for b_idx in band_indices:
            for i in range(0, len(ordered_routes), 2):
                r1 = ordered_routes[i]
                sub = _group_vars(r1, b_idx)
                if i + 1 < len(ordered_routes):
                    r2 = ordered_routes[i + 1]
                    cand = sub + _group_vars(r2, b_idx)
                    if len(cand) <= 10:
                        sub = cand
                blocks.append(sub)
    else:
        # Intra-route coupled peak (AM/PM) and off-peak (Midday/Late) pairs
        band_pairs = [(0, 2), (1, 3)] if len(band_indices) == 4 else [(b,) for b in band_indices]
        for r_idx in route_indices:
            for pair in band_pairs:
                sub: List[int] = []
                for b_idx in pair:
                    if (r_idx, b_idx, 0) in qubo.var_index:
                        sub.extend(_group_vars(r_idx, b_idx))
                if sub:
                    blocks.append(sub if len(sub) <= 10 else sub[:n_levels])

    return blocks


def solve_qaoa_decomposed(
    qubo: QUBOProblem,
    p: int = 2,
    sweeps: int = 3,
) -> QAOAResult:
    """
    Solves the full UC-053 transit QUBO via Coupling-Aware Hybrid Sub-QUBO QAOA Decomposition:
    Alternates inter-route same-band blocks (fleet coupling) and intra-route AM/PM blocks
    (peak continuity coupling), solving each <=8-qubit sub-QUBO with an exact statevector QAOA circuit.
    """
    t0 = time.perf_counter()
    n_total = qubo.num_qubits
    n_levels = len(qubo.headway_levels)

    backend_name = "Exact Statevector QAOA (NumPy/SciPy)"

    # Initialize feasible one-hot bitstring (middle headway level = 15 min)
    x = np.zeros(n_total, dtype=np.int32)
    for i in range(0, n_total, n_levels):
        grp = list(range(i, min(i + n_levels, n_total)))
        x[grp[min(2, len(grp) - 1)]] = 1

    best_x = x.copy()
    best_e = evaluate_qubo_energy(qubo.Q, best_x, qubo.offset)
    convergence: List[Dict[str, float]] = [{"iter": 0, "energy": round(best_e, 3), "current": round(best_e, 3)}]

    last_gammas: List[float] = [0.4, 0.8]
    last_betas: List[float] = [0.7, 0.3]
    last_top_states: List[Dict[str, object]] = []
    step_idx = 0

    # Adaptive sweep/iteration budget so large uploaded networks stay fast (<2s)
    eff_sweeps = 1 if n_total > 128 else sweeps
    eff_maxiter = 18 if n_total > 128 else 30

    for sweep in range(eff_sweeps):
        blocks = _build_sweep_blocks(qubo, sweep)
        for sub_vars in blocks:
            Q_sub, off_sub = _extract_subqubo(qubo.Q, qubo.offset, x, sub_vars)
            sub_x, _, gammas, betas, top_states = solve_subqubo_qaoa_exact(
                Q_sub, off_sub, p=p, maxiter=eff_maxiter
            )

            cand_x = x.copy()
            for loc_i, glob_i in enumerate(sub_vars):
                cand_x[glob_i] = sub_x[loc_i]
            cand_e = evaluate_qubo_energy(qubo.Q, cand_x, qubo.offset)

            if cand_e <= best_e + 1e-6:
                x = cand_x
                if cand_e < best_e:
                    best_x = cand_x.copy()
                    best_e = cand_e

            last_gammas = gammas
            last_betas = betas
            last_top_states = top_states
            step_idx += 1
            convergence.append({
                "iter": step_idx,
                "energy": round(best_e, 3),
                "current": round(cand_e, 3),
            })

    runtime_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return QAOAResult(
        best_bitstring=best_x,
        best_energy=round(best_e, 3),
        convergence=convergence,
        circuit_depth_p=p,
        subproblem_qubits=min(8, n_total),
        total_qubits=n_total,
        optimal_gammas=last_gammas,
        optimal_betas=last_betas,
        top_quantum_states=last_top_states,
        backend_used=backend_name,
        runtime_ms=runtime_ms,
    )

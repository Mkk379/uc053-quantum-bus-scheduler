# UC-053: Public Transport Network & Bus Scheduling — Quantum Optimization Platform

A full-stack transit optimization platform built from scratch for **APSRTC and city transit authorities** (pre-loaded with a verified Visakhapatnam city network), jointly optimizing route selection, time-band service frequencies, depot-constrained vehicle trip chains, and **Motor Transport Workers Act, 1961** compliant Driver + Conductor crew rosters using **Quantum Optimization (QUBO, QAOA & Path-Integral Simulated Quantum Annealing)**.

## Architecture
- **Quantum Optimization Engine (`src/optimization/`)**:
  - `qubo_builder.py`: Encodes route activation, discrete time-band headways, one-hot selection constraints, coupled depot fleet limits, and inter-band continuity into an exact QUBO matrix $Q \in \mathbb{R}^{N \times N}$ and Ising Hamiltonian $H_C = \sum_i h_i Z_i + \sum_{i<j} J_{ij} Z_i Z_j + C_0$.
  - `quantum_qaoa.py`: Exact statevector **Quantum Approximate Optimization Algorithm (QAOA)** with $p$ alternating cost unitary $U_C(\gamma)$ and transverse-field mixer unitary $U_B(\beta)$ layers optimized via SciPy `COBYLA`, scaled to city-wide networks via **Sub-QUBO Decomposition** (QAOA-in-the-loop). Automatically detects `qiskit` if installed.
  - `quantum_annealing.py`: **Path-Integral Monte Carlo Simulated Quantum Annealing (SQA / Trotter-Suzuki)** simulating quantum tunneling across $M$ imaginary-time Trotter replicas over the full city-scale QUBO landscape.
  - `scheduler.py`: Decodes QUBO bitstrings into time-band headways, depot-constrained vehicle trip-chaining Gantt blocks, and **Motor Transport Workers Act, 1961 (Sections 13–16)** compliant paired Driver + Conductor rosters (8h regular duty, max 10h spread-over, mandatory 30-min rest break after 5h, 2x overtime pay).
- **FastAPI Backend (`src/api/main.py`) & SQLite (`src/db/database.py`)**:
  - `GET /api/v1/health`, `GET /api/v1/network`, `POST /api/v1/network/routes`, `POST /api/v1/network/upload` (`.csv`, `.json`, `.geojson`), `POST /api/v1/optimize`, `GET /api/v1/runs`, `GET /api/v1/export/{run_id}/{vehicles|crew}`.
- **React + TypeScript + Vite + Tailwind CSS Frontend (`frontend/`)**:
  - Interactive Leaflet network map (ArcGIS Street tiles), Recharts demand/cost/convergence plots, QAOA quantum basis-state amplitude inspector, Vehicle Trip-Chaining Gantt, and MTW Act 1961 Crew Compliance Roster.

## Quick Start (Windows 11)
1. Double-click `run_all.bat` (or run `run_backend.bat` and `run_frontend.bat` in separate terminals).
2. Open **http://localhost:5173** in your browser (FastAPI docs at **http://127.0.0.1:8000/docs**).

## Quick Start (Linux / macOS)
```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn src.api.main:app --host 127.0.0.1 --port 8000 --reload
```
In a second terminal:
```bash
cd frontend && npm install && npm run dev
```

*(Optional)* Install Qiskit / D-Wave Ocean adapters: `pip install -r requirements-quantum.txt`.

## Running Tests
```bash
python3 -m unittest discover -s tests -v
```

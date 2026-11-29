"""
SQLite persistence layer for UC-053 Quantum Bus Scheduling Optimizer.
Uses Python's built-in sqlite3 module for zero-dependency reliability on Windows/Linux/macOS.
"""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
import json
import sqlite3

DB_PATH = Path(__file__).resolve().parents[2] / "uc053.db"


def get_connection(db_path: Path = DB_PATH) -> sqlite3.Connection:
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    return conn


def init_db(db_path: Path = DB_PATH) -> None:
    with get_connection(db_path) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS optimization_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                solver_mode TEXT NOT NULL,
                scenario TEXT NOT NULL,
                status TEXT NOT NULL,
                coverage_pct REAL NOT NULL,
                reliability_pct REAL NOT NULL,
                total_cost_inr INTEGER NOT NULL,
                active_buses INTEGER NOT NULL,
                qubo_qubits INTEGER NOT NULL,
                runtime_ms REAL NOT NULL,
                payload_json TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS network_state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                updated_at TEXT NOT NULL,
                routes_json TEXT NOT NULL
            )
            """
        )
        conn.commit()


def save_network_routes(routes: List[dict], db_path: Path = DB_PATH) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO network_state (id, updated_at, routes_json)
            VALUES (1, ?, ?)
            ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, routes_json = excluded.routes_json
            """,
            (now, json.dumps(routes)),
        )
        conn.commit()


def load_network_routes(db_path: Path = DB_PATH) -> Optional[List[dict]]:
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT routes_json FROM network_state WHERE id = 1").fetchone()
        if not row:
            return None
        return json.loads(row["routes_json"])


def save_optimization_run(
    solver_mode: str,
    scenario: str,
    result_payload: Dict[str, Any],
    qubo_qubits: int,
    runtime_ms: float,
    db_path: Path = DB_PATH,
) -> int:
    now = datetime.now(timezone.utc).isoformat()
    kpis = result_payload["kpis"]
    with get_connection(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO optimization_runs (
                created_at, solver_mode, scenario, status,
                coverage_pct, reliability_pct, total_cost_inr,
                active_buses, qubo_qubits, runtime_ms, payload_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                now,
                solver_mode,
                scenario,
                "done",
                float(kpis["coverage_pct"]),
                float(kpis["reliability_pct"]),
                int(kpis["total_cost_inr"]),
                int(kpis["active_buses"]),
                int(qubo_qubits),
                float(runtime_ms),
                json.dumps(result_payload),
            ),
        )
        conn.commit()
        return int(cur.lastrowid)


def list_optimization_runs(limit: int = 20, db_path: Path = DB_PATH) -> List[dict]:
    with get_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, created_at, solver_mode, scenario, status,
                   coverage_pct, reliability_pct, total_cost_inr,
                   active_buses, qubo_qubits, runtime_ms
            FROM optimization_runs
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        return [dict(r) for r in rows]


def get_optimization_run(run_id: int, db_path: Path = DB_PATH) -> Optional[dict]:
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM optimization_runs WHERE id = ?", (run_id,)
        ).fetchone()
        if not row:
            return None
        d = dict(row)
        d["payload"] = json.loads(d.pop("payload_json"))
        return d

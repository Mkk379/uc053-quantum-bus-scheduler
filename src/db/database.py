"""
SQLite persistence layer for UC-053 Quantum Bus Scheduling Optimizer.
Uses Python's built-in sqlite3 module with WAL mode and automatic run retention pruning.
"""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
import json
import sqlite3

DB_PATH = Path(__file__).resolve().parents[2] / "uc053.db"
MAX_STORED_RUNS = 50

DEFAULT_FARE_CONFIG: Dict[str, Any] = {
    "base_fare_inr": 10.0,
    "base_km": 2.0,
    "per_km_inr": 1.6,
    "min_fare_inr": 10,
    "max_fare_inr": 50,
    "express_multiplier": 1.35,
    "transfer_discount_pct": 10.0,
}


def get_connection(db_path: Path = DB_PATH) -> sqlite3.Connection:
    conn = sqlite3.connect(str(db_path), timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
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
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                updated_at TEXT NOT NULL,
                value_json TEXT NOT NULL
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
        # Prune oldest runs beyond MAX_STORED_RUNS to prevent unbounded DB bloat
        conn.execute(
            """
            DELETE FROM optimization_runs
            WHERE id NOT IN (
                SELECT id FROM optimization_runs ORDER BY id DESC LIMIT ?
            )
            """,
            (MAX_STORED_RUNS,),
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


def get_latest_optimization_run(db_path: Path = DB_PATH) -> Optional[dict]:
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM optimization_runs ORDER BY id DESC LIMIT 1"
        ).fetchone()
        if not row:
            return None
        d = dict(row)
        d["payload"] = json.loads(d.pop("payload_json"))
        return d


def set_setting(key: str, value: Any, db_path: Path = DB_PATH) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO app_settings (key, updated_at, value_json)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET updated_at = excluded.updated_at, value_json = excluded.value_json
            """,
            (key, now, json.dumps(value)),
        )
        conn.commit()


def get_setting(key: str, db_path: Path = DB_PATH) -> Optional[Any]:
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT value_json FROM app_settings WHERE key = ?", (key,)
        ).fetchone()
        if not row:
            return None
        return json.loads(row["value_json"])


def load_fare_config(db_path: Path = DB_PATH) -> Dict[str, Any]:
    saved = get_setting("fare_config", db_path=db_path)
    cfg = dict(DEFAULT_FARE_CONFIG)
    if isinstance(saved, dict):
        cfg.update(saved)
    return cfg


def save_fare_config(cfg: Dict[str, Any], db_path: Path = DB_PATH) -> Dict[str, Any]:
    merged = dict(DEFAULT_FARE_CONFIG)
    merged.update(cfg)
    set_setting("fare_config", merged, db_path=db_path)
    return merged

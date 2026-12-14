"""Unit tests for Commuter (Chennai One / Tummoc style) & Admin Role Separation."""
from __future__ import annotations

import gc
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from src.db import database as db_mod
from src.optimization import (
    DEFAULT_NODES,
    DEFAULT_ROUTES,
    build_commuter_routes_directory,
    build_commuter_stop_arrivals,
    compute_ticket_fare,
    evaluate_full_schedule,
    plan_commuter_trip,
)
from src.api import main as api_main


class TestCommuterAndAdminSeparation(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self._test_db = Path(self._tmpdir.name) / "test_commuter_admin.db"
        self._db_patch = patch.object(db_mod, "DB_PATH", self._test_db)
        self._db_patch.start()
        self._orig_get_conn = db_mod.get_connection

        def _temp_get_conn(db_path: Path = self._test_db):
            return self._orig_get_conn(self._test_db)

        self._conn_patch = patch.object(db_mod, "get_connection", side_effect=_temp_get_conn)
        self._conn_patch.start()
        db_mod.init_db(self._test_db)
        db_mod.save_network_routes(DEFAULT_ROUTES, db_path=self._test_db)

    def tearDown(self):
        self._conn_patch.stop()
        self._db_patch.stop()
        gc.collect()
        self._tmpdir.cleanup()

    def test_ticket_fare_and_stop_arrivals(self):
        fare_short = compute_ticket_fare(2.0, transfers=0)
        fare_long = compute_ticket_fare(15.0, transfers=0)
        self.assertGreaterEqual(fare_short["ordinary_fare_inr"], 10)
        self.assertGreater(fare_long["avg_ticket_inr"], fare_short["avg_ticket_inr"])
        self.assertGreater(fare_long["express_fare_inr"], fare_long["ordinary_fare_inr"])

        sched = evaluate_full_schedule(DEFAULT_ROUTES, mode_name="manual_baseline", fleet_cap=72, nodes=DEFAULT_NODES)
        arrivals = build_commuter_stop_arrivals(
            stop_id="RTC",
            routes=DEFAULT_ROUTES,
            nodes=DEFAULT_NODES,
            route_metrics=sched["route_metrics"],
            query_min=510,  # 08:30 AM
        )
        self.assertEqual(arrivals["stop_id"], "RTC")
        self.assertTrue(arrivals["is_operating_now"])
        self.assertGreater(len(arrivals["buses"]), 0)
        first_bus = arrivals["buses"][0]
        self.assertIn("next_arrival_clock", first_bus)
        self.assertIn("avg_ticket_inr", first_bus)
        self.assertGreater(len(first_bus["stops_ahead"]), 0)
        self.assertIn("eta_clock", first_bus["stops_ahead"][0])

    def test_commuter_directory_and_trip_planner(self):
        sched = evaluate_full_schedule(DEFAULT_ROUTES, mode_name="manual_baseline", fleet_cap=72, nodes=DEFAULT_NODES)
        directory = build_commuter_routes_directory(
            routes=DEFAULT_ROUTES,
            nodes=DEFAULT_NODES,
            route_metrics=sched["route_metrics"],
            query_min=660,  # 11:00 AM
        )
        self.assertEqual(len(directory), len(DEFAULT_ROUTES))
        for item in directory:
            self.assertGreater(item["avg_ticket_inr"], 0)
            self.assertGreaterEqual(len(item["areas"]), 2)
            self.assertEqual(len(item["stop_timings"]), len(item["areas"]))

        trip = plan_commuter_trip(
            origin="GJK",
            destination="RSK",
            routes=DEFAULT_ROUTES,
            nodes=DEFAULT_NODES,
            route_metrics=sched["route_metrics"],
            query_min=510,
            optimize_for="fastest",
        )
        self.assertTrue(trip["reachable"])
        best = trip["best"]
        self.assertIsNotNone(best)
        self.assertGreater(best["avg_ticket_inr"], 0)
        self.assertIn("departure_clock", best)
        self.assertIn("arrival_clock", best)
        self.assertGreater(len(best["path_stops"]), 2)
        self.assertIn("eta_clock", best["path_stops"][0])

    def test_admin_auth_and_commuter_feed_isolation(self):
        # Missing or invalid credentials must fail
        with self.assertRaises(HTTPException) as ctx_bad:
            api_main.admin_login(api_main.AdminLoginRequest(username="admin", password="wrong-password"))
        self.assertEqual(ctx_bad.exception.status_code, 401)

        with self.assertRaises(HTTPException) as ctx_unauth:
            api_main.require_admin(None)
        self.assertEqual(ctx_unauth.exception.status_code, 401)

        # Valid login issues bearer token
        tok_res = api_main.admin_login(
            api_main.AdminLoginRequest(username=api_main.ADMIN_USERNAME, password=api_main.ADMIN_PASSWORD)
        )
        self.assertEqual(tok_res["role"], "admin")
        verified = api_main.require_admin(f"Bearer {tok_res['access_token']}")
        self.assertEqual(verified["role"], "admin")

        # Admin updates fare tariff; commuter feed reflects it without leaking quantum internals
        api_main.update_admin_fare_config(
            api_main.FareConfigRequest(
                base_fare_inr=15.0,
                base_km=2.0,
                per_km_inr=2.0,
                min_fare_inr=15.0,
                max_fare_inr=60.0,
                express_multiplier=1.4,
                transfer_discount_pct=10.0,
            ),
            _admin=verified,
        )

        feed = api_main.get_commuter_feed(minute_of_day=540)
        self.assertEqual(feed["fare_config"]["base_fare_inr"], 15.0)
        self.assertNotIn("quantum", feed)
        self.assertNotIn("crew_duties", feed)
        self.assertNotIn("vehicles", feed)
        self.assertGreater(len(feed["routes_directory"]), 0)

        stop_res = api_main.get_commuter_stop_arrivals(stop_id="RTC", minute_of_day=540)
        self.assertGreater(len(stop_res["buses"]), 0)

        trip_res = api_main.post_commuter_trip_plan(
            api_main.CommuterTripRequest(
                origin="GJK",
                destination="RSK",
                minute_of_day=540,
                optimize_for="fastest",
                user_lat=17.6880,
                user_lng=83.2140,
            )
        )
        self.assertTrue(trip_res["reachable"])
        self.assertGreaterEqual(trip_res["best"]["ordinary_fare_inr"], 15)
        self.assertIn("https://www.google.com/maps/dir/?api=1", trip_res["best"]["google_maps_transit_url"])
        self.assertIn("travelmode=transit", trip_res["best"]["google_maps_transit_url"])
        self.assertIsNotNone(trip_res["walk_to_stop"])
        self.assertIn("travelmode=walking", trip_res["walk_to_stop"]["google_maps_walk_url"])

        nearest_res = api_main.get_commuter_nearest_stop(lat=17.7250, lng=83.3080, minute_of_day=540)
        self.assertIsNotNone(nearest_res["nearest_stop"])
        self.assertEqual(nearest_res["nearest_stop"]["stop_id"], "RTC")
        self.assertFalse(nearest_res["far_from_city"])
        self.assertIn("travelmode=walking", nearest_res["nearest_stop"]["google_maps_walk_url"])
        self.assertGreater(nearest_res["nearest_stop"]["walk_dist_m"], 0)


if __name__ == "__main__":
    unittest.main()

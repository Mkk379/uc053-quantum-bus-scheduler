import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Bus,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Crosshair,
  ExternalLink,
  Footprints,
  IndianRupee,
  Loader2,
  Lock,
  LocateFixed,
  MapPin,
  Navigation,
  RefreshCw,
  Route,
  Search,
  Ticket,
  Timer,
  Users,
} from 'lucide-react';
import {
  CommuterFeedResponse,
  CommuterItinerary,
  CommuterNearestStopResponse,
  CommuterStopArrivalsResponse,
  CommuterTripResponse,
  fetchCommuterFeed,
  fetchNearestBusStop,
  fetchStopArrivals,
  planCommuterTrip,
} from '../api/client';
import { NetworkMap } from './NetworkMap';

type CommuterTab = 'planner' | 'stops' | 'routes';

interface Props {
  onOpenAdmin: () => void;
}

function getNowMinute(): number {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

function minuteToTimeInput(m: number): string {
  const clamped = ((Math.round(m) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const min = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function timeInputToMinute(val: string): number {
  const [hh, mm] = val.split(':').map(Number);
  if (Number.isNaN(hh) || Number.isNaN(mm)) return getNowMinute();
  return hh * 60 + mm;
}

function crowdBadgeClass(level: string): string {
  if (level === 'Crowded') return 'bg-rose-50 text-rose-700 border-rose-200';
  if (level === 'Moderate') return 'bg-amber-50 text-amber-800 border-amber-200';
  return 'bg-emerald-50 text-emerald-700 border-emerald-200';
}

export const CommuterDashboard: React.FC<Props> = ({ onOpenAdmin }) => {
  const [tab, setTab] = useState<CommuterTab>('planner');
  const [feed, setFeed] = useState<CommuterFeedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Commuter time selector ("Now" or custom time)
  const [useLiveNow, setUseLiveNow] = useState(true);
  const [queryMinute, setQueryMinute] = useState<number>(getNowMinute);

  // Journey Planner state
  const [originStop, setOriginStop] = useState('');
  const [destStop, setDestStop] = useState('');
  const [optMode, setOptMode] = useState<'fastest' | 'shortest' | 'fewest_transfers'>('fastest');
  const [tripResult, setTripResult] = useState<CommuterTripResponse | null>(null);
  const [tripLoading, setTripLoading] = useState(false);
  const [selectedItinIdx, setSelectedItinIdx] = useState(0);
  const [mapPickTarget, setMapPickTarget] = useState<'origin' | 'destination'>('origin');
  const [selectedRouteId, setSelectedRouteId] = useState('');

  // Stop Arrivals ("Buses Passing Through Area") state
  const [activeStopId, setActiveStopId] = useState('');
  const [stopArrivals, setStopArrivals] = useState<CommuterStopArrivalsResponse | null>(null);
  const [stopLoading, setStopLoading] = useState(false);
  const [expandedBusIdx, setExpandedBusIdx] = useState<number | null>(0);

  // All Routes Directory search & expand
  const [routeSearch, setRouteSearch] = useState('');
  const [expandedRouteDirId, setExpandedRouteDirId] = useState<string | null>(null);

  // User Location -> Nearest Bus Stop & Google Maps Navigation
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [nearestRes, setNearestRes] = useState<CommuterNearestStopResponse | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [pickUserLocationMode, setPickUserLocationMode] = useState(false);

  const effectiveMinute = useLiveNow ? getNowMinute() : queryMinute;

  const loadFeed = useCallback(async (minOverride?: number) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchCommuterFeed(minOverride);
      setFeed(data);
      const nodeIds = Object.keys(data.nodes || {});
      if (nodeIds.length >= 2) {
        const rec = data.recommended_pair;
        const validRec = rec && data.nodes[rec.origin] && data.nodes[rec.destination] && rec.origin !== rec.destination;
        setOriginStop((prev) => (prev && data.nodes[prev] ? prev : validRec ? rec!.origin : nodeIds[0]));
        setDestStop((prev) => (prev && data.nodes[prev] ? prev : validRec ? rec!.destination : nodeIds[nodeIds.length - 1]));
        setActiveStopId((prev) => (prev && data.nodes[prev] ? prev : validRec ? rec!.origin : nodeIds[0]));
      }
      if (data.routes?.[0]) {
        setSelectedRouteId((prev) => (prev && data.routes.some((r) => r.id === prev) ? prev : data.routes[0].id));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load transit schedule');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFeed(useLiveNow ? undefined : queryMinute);
  }, [loadFeed, useLiveNow, queryMinute]);

  // Fetch trip plan whenever Origin, Destination, Preference, Time, or UserLocation changes
  useEffect(() => {
    if (!feed || !originStop || !destStop) return;
    if (!feed.nodes[originStop] || !feed.nodes[destStop]) return;
    let cancelled = false;
    setTripLoading(true);
    planCommuterTrip({
      origin: originStop,
      destination: destStop,
      minute_of_day: effectiveMinute,
      optimize_for: optMode,
      user_lat: userLocation?.lat,
      user_lng: userLocation?.lng,
    })
      .then((res) => {
        if (!cancelled) {
          setTripResult(res);
          setSelectedItinIdx(0);
        }
      })
      .catch(() => {
        if (!cancelled) setTripResult(null);
      })
      .finally(() => {
        if (!cancelled) setTripLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [feed, originStop, destStop, optMode, effectiveMinute, userLocation]);

  // Fetch nearest bus stops whenever userLocation or time changes
  useEffect(() => {
    if (!feed || !userLocation) return;
    let cancelled = false;
    setLocating(true);
    fetchNearestBusStop(userLocation.lat, userLocation.lng, effectiveMinute)
      .then((res) => {
        if (!cancelled) {
          setNearestRes(res);
        }
      })
      .catch(() => {
        if (!cancelled) setNearestRes(null);
      })
      .finally(() => {
        if (!cancelled) setLocating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [feed, userLocation, effectiveMinute]);

  const handleUseMyGpsLocation = useCallback(() => {
    setLocationError(null);
    setPickUserLocationMode(false);
    if (!navigator.geolocation) {
      setLocationError('GPS geolocation is not supported in this browser. Use "Drop Pin on Map" instead.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocating(false);
      },
      (err) => {
        setLocating(false);
        setLocationError(
          err.code === 1
            ? 'Location permission denied. Tap "Drop Pin on Map" or "Simulate Near Hub" to pick your spot.'
            : 'Unable to detect GPS location. Tap "Drop Pin on Map" to pick your spot.',
        );
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 },
    );
  }, []);

  const handleSimulateNearCity = useCallback(() => {
    if (!feed?.nodes) return;
    const nodesArr = Object.values(feed.nodes);
    const anchor = nodesArr[0];
    if (!anchor) return;
    setLocationError(null);
    setPickUserLocationMode(false);
    // Offset ~450m from the primary stop to simulate realistic street walking
    setUserLocation({ lat: anchor.lat + 0.0032, lng: anchor.lng + 0.0024 });
  }, [feed?.nodes]);

  const handleMapPickCoordinates = useCallback((lat: number, lng: number) => {
    setLocationError(null);
    setUserLocation({ lat, lng });
    setPickUserLocationMode(false);
  }, []);

  // Fetch stop arrivals whenever activeStopId or time changes
  useEffect(() => {
    if (!feed || !activeStopId || !feed.nodes[activeStopId]) return;
    let cancelled = false;
    setStopLoading(true);
    fetchStopArrivals(activeStopId, effectiveMinute)
      .then((res) => {
        if (!cancelled) {
          setStopArrivals(res);
          setExpandedBusIdx(0);
        }
      })
      .catch(() => {
        if (!cancelled) setStopArrivals(null);
      })
      .finally(() => {
        if (!cancelled) setStopLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [feed, activeStopId, effectiveMinute]);

  const itineraries: CommuterItinerary[] = useMemo(() => {
    if (!tripResult?.reachable) return [];
    const list: CommuterItinerary[] = [];
    const seen = new Set<string>();
    const pushUnique = (it?: CommuterItinerary | null) => {
      if (!it) return;
      const sig = `${it.routes_used.join('|')}::${it.path_stops.map((s) => s.id).join('>')}`;
      if (!seen.has(sig)) {
        seen.add(sig);
        list.push(it);
      }
    };
    pushUnique(tripResult.modes?.[optMode] ?? tripResult.best);
    (tripResult.alternatives || []).forEach(pushUnique);
    return list;
  }, [tripResult, optMode]);

  const activeItinerary = itineraries[selectedItinIdx] ?? tripResult?.best ?? null;

  const filteredDirectory = useMemo(() => {
    if (!feed?.routes_directory) return [];
    const q = routeSearch.trim().toLowerCase();
    if (!q) return feed.routes_directory;
    return feed.routes_directory.filter(
      (r) =>
        r.route_id.toLowerCase().includes(q) ||
        r.route_name.toLowerCase().includes(q) ||
        r.areas.some((a) => a.toLowerCase().includes(q)) ||
        r.stop_ids.some((sid) => sid.toLowerCase().includes(q)),
    );
  }, [feed?.routes_directory, routeSearch]);

  const handleMapSelectStop = useCallback(
    (stopId: string) => {
      if (tab === 'stops') {
        setActiveStopId(stopId);
        return;
      }
      if (mapPickTarget === 'origin') {
        setOriginStop(stopId);
        setMapPickTarget('destination');
      } else {
        setDestStop(stopId);
        setMapPickTarget('origin');
      }
    },
    [tab, mapPickTarget],
  );

  const cityShortTitle = feed?.city_label ? `${feed.city_label} Commuter` : 'City Transit Commuter';

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Chennai One / Tummoc style Commuter Header */}
      <header className="sticky top-0 z-30 bg-gradient-to-r from-teal-800 via-teal-700 to-emerald-700 text-white shadow-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 backdrop-blur border border-white/25 flex items-center justify-center shrink-0">
              <Bus className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-sm sm:text-base tracking-tight truncate">
                  {cityShortTitle}
                </span>
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-400/20 border border-emerald-300/30 text-[11px] font-semibold text-emerald-100">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
                  Live Bus Guide
                </span>
              </div>
              <p className="text-[11px] text-teal-100 truncate">
                Bus Timings · Area Arrivals · Average Ticket Fares
              </p>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-1 bg-black/15 p-1 rounded-xl">
            {[
              { id: 'planner' as const, label: 'Plan Journey', icon: <Navigation className="w-3.5 h-3.5" /> },
              { id: 'stops' as const, label: 'Stop Arrivals', icon: <MapPin className="w-3.5 h-3.5" /> },
              { id: 'routes' as const, label: 'All Bus Routes', icon: <Route className="w-3.5 h-3.5" /> },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                  tab === item.id ? 'bg-white text-teal-800 shadow-sm' : 'text-teal-50 hover:bg-white/10'
                }`}
              >
                {item.icon} {item.label}
              </button>
            ))}
          </nav>

          <button
            onClick={onOpenAdmin}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900/75 hover:bg-slate-900 border border-white/20 text-xs font-semibold text-white transition shrink-0"
            title="Restricted to Transit Authority / Quantum Operations Admin"
          >
            <Lock className="w-3.5 h-3.5 text-amber-300" />
            <span>Admin Portal</span>
          </button>
        </div>

        {/* Mobile Tab Strip */}
        <div className="md:hidden border-t border-white/15 px-3 py-1.5 flex gap-1">
          {[
            { id: 'planner' as const, label: 'Plan Journey' },
            { id: 'stops' as const, label: 'Stop Arrivals' },
            { id: 'routes' as const, label: 'All Routes' },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition ${
                tab === item.id ? 'bg-white text-teal-800' : 'text-teal-100 hover:bg-white/10'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {/* Travel Time & Service Band Strip */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 font-semibold text-slate-600">
              <Clock className="w-3.5 h-3.5 text-teal-600" /> Check Buses At:
            </span>
            <button
              type="button"
              onClick={() => {
                setUseLiveNow(true);
                setQueryMinute(getNowMinute());
              }}
              className={`px-2.5 py-1 rounded-full font-semibold border transition ${
                useLiveNow
                  ? 'bg-teal-600 text-white border-teal-600'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              Now ({feed?.query_clock || 'Live'})
            </button>
            {[
              { label: '08:30 AM Peak', min: 510 },
              { label: '01:00 PM Midday', min: 780 },
              { label: '06:00 PM Peak', min: 1080 },
              { label: '09:30 PM Night', min: 1290 },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setUseLiveNow(false);
                  setQueryMinute(preset.min);
                }}
                className={`hidden sm:inline-flex px-2.5 py-1 rounded-full font-semibold border transition ${
                  !useLiveNow && queryMinute === preset.min
                    ? 'bg-teal-600 text-white border-teal-600'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {preset.label}
              </button>
            ))}
            <input
              type="time"
              aria-label="Pick travel time"
              value={minuteToTimeInput(effectiveMinute)}
              onChange={(e) => {
                setUseLiveNow(false);
                setQueryMinute(timeInputToMinute(e.target.value));
              }}
              className="px-2 py-1 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 bg-white"
            />
          </div>

          {feed && (
            <div className="flex items-center gap-2 text-[11px]">
              <span className="px-2.5 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 font-semibold">
                {feed.band_label}
              </span>
              <span className="text-slate-500 hidden lg:inline">
                Base Fare ₹{feed.fare_config.base_fare_inr} · ₹{feed.fare_config.per_km_inr}/km
              </span>
            </div>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center justify-between gap-3">
            <span>{errorMsg}</span>
            <button
              onClick={() => loadFeed(useLiveNow ? undefined : queryMinute)}
              className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {loading && !feed && (
          <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3 shadow-sm">
            <Loader2 className="w-8 h-8 text-teal-600 animate-spin mx-auto" />
            <div className="text-sm font-bold text-slate-800">Loading City Bus Timings &amp; Fare Guide…</div>
            <p className="text-xs text-slate-500">Fetching live stop arrivals and average ticket costs</p>
          </div>
        )}

        {/* ================= TAB 1: PLAN JOURNEY (TUMMOC / CHENNAI ONE) ================= */}
        {tab === 'planner' && feed && (
          <div className="space-y-5">
            {/* Nearest Bus Stop & Google Maps First-Mile Bar (Tummoc / Chennai One style) */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700 shrink-0">
                    <Compass className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-xs sm:text-sm font-extrabold text-slate-900">
                      Find Nearest Bus Stop &amp; Walk via Google Maps
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Detect your GPS location (or drop a pin on the map) to walk to the nearest bus stop and board on time
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleUseMyGpsLocation}
                    disabled={locating}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-bold transition"
                  >
                    {locating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LocateFixed className="w-3.5 h-3.5" />}
                    Use My GPS
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickUserLocationMode((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition ${
                      pickUserLocationMode
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-300'
                    }`}
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    {pickUserLocationMode ? 'Click Anywhere on Map…' : 'Drop Pin on Map'}
                  </button>
                  <button
                    type="button"
                    onClick={handleSimulateNearCity}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold transition"
                  >
                    <Footprints className="w-3.5 h-3.5" />
                    Demo Near City Stop
                  </button>
                  {userLocation && (
                    <button
                      type="button"
                      onClick={() => {
                        setUserLocation(null);
                        setNearestRes(null);
                        setLocationError(null);
                      }}
                      className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {locationError && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-semibold">
                  {locationError}
                </div>
              )}

              {nearestRes?.nearest_stop && (
                <div className="rounded-xl bg-gradient-to-r from-teal-50 via-emerald-50 to-blue-50 border border-teal-200 p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full bg-teal-700 text-white text-[10px] font-extrabold uppercase">
                        Nearest Bus Stop
                      </span>
                      <span className="text-xs sm:text-sm font-extrabold text-slate-900">
                        {nearestRes.nearest_stop.stop_name} ({nearestRes.nearest_stop.stop_id})
                      </span>
                      <span className="text-xs font-bold text-teal-800">
                        · {nearestRes.nearest_stop.walk_dist_m} m away (~{nearestRes.nearest_stop.walk_min} min walk)
                      </span>
                    </div>
                    {nearestRes.far_from_city && (
                      <div className="text-[11px] font-semibold text-amber-800">
                        Note: Your GPS is {nearestRes.nearest_stop.straight_km} km from {feed.city_label}. Use &ldquo;Drop Pin on Map&rdquo; or &ldquo;Demo Near City Stop&rdquo; to test local walking directions.
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-700">
                      <span className="font-semibold">Catch after walking (at {nearestRes.nearest_stop.reach_stop_clock}):</span>
                      {nearestRes.nearest_stop.next_buses.length > 0 ? (
                        nearestRes.nearest_stop.next_buses.slice(0, 3).map((nb, i) => (
                          <span key={`${nb.route_id}-${i}`} className="px-2 py-0.5 rounded-md bg-white border border-teal-200 font-bold text-teal-900">
                            Bus {nb.route_id} ({nb.next_arrival_clock} · ₹{nb.avg_ticket_inr})
                          </span>
                        ))
                      ) : (
                        <span>Routes: {nearestRes.nearest_stop.routes_serving.join(', ')}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={nearestRes.nearest_stop.google_maps_walk_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Walk to Stop (Google Maps)
                    </a>
                    <button
                      type="button"
                      onClick={() => setOriginStop(nearestRes.nearest_stop!.stop_id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold transition"
                    >
                      Board From Here
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveStopId(nearestRes.nearest_stop!.stop_id);
                        setTab('stops');
                      }}
                      className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold transition"
                    >
                      All Buses Here
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left / Trip Planner & Results */}
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h1 className="text-base font-extrabold text-slate-900">Where do you want to go?</h1>
                    <p className="text-xs text-slate-500">Find buses, stop reaching times &amp; average ticket cost</p>
                  </div>
                  {tripLoading && <Loader2 className="w-4 h-4 animate-spin text-teal-600" />}
                </div>

                <div className="space-y-2.5">
                  <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
                    <label className="block min-w-0">
                      <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                        <MapPin className="w-3 h-3" /> Boarding Stop
                      </span>
                      <select
                        value={originStop}
                        onChange={(e) => setOriginStop(e.target.value)}
                        className="mt-1 w-full px-2.5 py-2 border border-slate-300 rounded-xl bg-white text-xs font-semibold text-slate-800 truncate"
                      >
                        {Object.values(feed.nodes).map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.name} ({n.id})
                          </option>
                        ))}
                      </select>
                    </label>

                    <button
                      type="button"
                      title="Swap boarding & destination stops"
                      onClick={() => {
                        setOriginStop(destStop);
                        setDestStop(originStop);
                      }}
                      className="p-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600"
                    >
                      <ArrowLeftRight className="w-4 h-4" />
                    </button>

                    <label className="block min-w-0">
                      <span className="text-[11px] font-bold text-rose-700 flex items-center gap-1">
                        <MapPin className="w-3 h-3" /> Drop Stop
                      </span>
                      <select
                        value={destStop}
                        onChange={(e) => setDestStop(e.target.value)}
                        className="mt-1 w-full px-2.5 py-2 border border-slate-300 rounded-xl bg-white text-xs font-semibold text-slate-800 truncate"
                      >
                        {Object.values(feed.nodes).map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.name} ({n.id})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'fastest', label: 'Fastest Bus' },
                        { id: 'shortest', label: 'Shortest km' },
                        { id: 'fewest_transfers', label: 'Direct / 1-Bus' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setOptMode(m.id);
                          setSelectedItinIdx(0);
                        }}
                        className={`px-2 py-2 rounded-xl text-[11px] font-bold border transition ${
                          optMode === m.id
                            ? 'bg-teal-700 text-white border-teal-700 shadow-sm'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {activeItinerary ? (
                  <div className="space-y-3.5 pt-1">
                    {/* Hero Arrival & Ticket Summary Card */}
                    <div className="rounded-2xl bg-gradient-to-br from-teal-50 via-emerald-50 to-sky-50 border border-teal-200 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {activeItinerary.routes_used.length > 0 ? (
                            activeItinerary.routes_used.map((rid, idx) => (
                              <React.Fragment key={`${rid}-${idx}`}>
                                <span className="px-2.5 py-0.5 rounded-lg bg-teal-700 text-white font-extrabold text-xs">
                                  Bus {rid}
                                </span>
                                {idx < activeItinerary.routes_used.length - 1 && (
                                  <ArrowRight className="w-3.5 h-3.5 text-teal-700" />
                                )}
                              </React.Fragment>
                            ))
                          ) : (
                            <span className="px-2.5 py-0.5 rounded-lg bg-slate-700 text-white font-bold text-xs">
                              Same Stop
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-bold text-teal-800">
                          {activeItinerary.transfers === 0 ? 'Direct Ride' : `${activeItinerary.transfers} Transfer`}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="bg-white/80 rounded-xl p-2.5 border border-teal-100">
                          <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                            <Timer className="w-3 h-3 text-teal-600" /> Timing &amp; Reach
                          </div>
                          <div className="text-base font-extrabold text-slate-900 mt-0.5">
                            {activeItinerary.departure_clock} → {activeItinerary.arrival_clock}
                          </div>
                          <div className="text-[11px] text-slate-600 font-semibold">
                            {activeItinerary.legs.length > 0
                              ? `Next bus in ${activeItinerary.next_bus_in_min}m · ${activeItinerary.estimated_ride_total_min}m ride (${activeItinerary.total_dist_km} km)`
                              : 'You are already at this stop'}
                          </div>
                        </div>

                        <div className="bg-white/80 rounded-xl p-2.5 border border-teal-100">
                          <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                            <Ticket className="w-3 h-3 text-emerald-600" /> Average Ticket Cost
                          </div>
                          <div className="text-xl font-extrabold text-emerald-700 mt-0.5 flex items-center">
                            ₹{activeItinerary.avg_ticket_inr}
                            <span className="ml-1.5 text-[11px] font-semibold text-slate-500">avg</span>
                          </div>
                          <div className="text-[11px] text-slate-600 font-semibold">
                            Ord ₹{activeItinerary.ordinary_fare_inr} · AC/Exp ₹{activeItinerary.express_fare_inr}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-teal-200/70">
                        <span className="text-[11px] font-semibold text-teal-900">
                          {tripResult?.walk_to_stop && tripResult.walk_to_stop.walk_dist_km <= 60
                            ? `Includes ${tripResult.walk_to_stop.walk_min}m walk (${tripResult.walk_to_stop.walk_dist_m} m) to ${tripResult.walk_to_stop.to_stop_name}`
                            : 'Need turn-by-turn navigation to board?'}
                        </span>
                        {activeItinerary.google_maps_transit_url && (
                          <a
                            href={activeItinerary.google_maps_transit_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold shadow-sm transition"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Open Route in Google Maps
                          </a>
                        )}
                      </div>
                    </div>

                    {/* First-Mile Walking Step if User Location is active */}
                    {tripResult?.walk_to_stop && tripResult.walk_to_stop.walk_dist_km <= 60 && (
                      <div className="p-3 rounded-xl border border-blue-200 bg-blue-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <Footprints className="w-4 h-4 text-blue-700 shrink-0" />
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">
                              Step 0: Walk {tripResult.walk_to_stop.walk_min} min ({tripResult.walk_to_stop.walk_dist_m} m) to {tripResult.walk_to_stop.to_stop_name}
                            </div>
                            <div className="text-[11px] text-slate-600">
                              Leave {tripResult.walk_to_stop.leave_clock} · Reach bus stop by {tripResult.walk_to_stop.arrive_stop_clock}
                            </div>
                          </div>
                        </div>
                        <a
                          href={tripResult.walk_to_stop.google_maps_walk_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold shrink-0"
                        >
                          <ExternalLink className="w-3 h-3" /> Walk (Google Maps)
                        </a>
                      </div>
                    )}

                    {/* Bus Legs Breakdown */}
                    {activeItinerary.legs.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-bold uppercase text-slate-500">
                          Bus Route &amp; Stop Reaching Times
                        </div>
                        {activeItinerary.legs.map((leg, idx) => (
                          <div
                            key={`${leg.route_id}-${idx}`}
                            className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="px-2 py-0.5 rounded-md bg-teal-700 text-white font-bold">
                                  {leg.route_id}
                                </span>
                                <span className="font-bold text-slate-800">{leg.route_name}</span>
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${crowdBadgeClass(leg.crowd_level)}`}
                              >
                                {leg.crowd_level}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700 bg-white rounded-lg p-2 border border-slate-100">
                              <span>
                                Board at <strong>{leg.from_name}</strong> ({leg.board_clock})
                              </span>
                              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                              <span>
                                Get off at <strong>{leg.to_name}</strong> ({leg.alight_clock})
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-500">
                              <span>
                                Every {leg.headway_min} min · {leg.dist_km} km · {leg.ride_min} min ride
                              </span>
                              <span className="font-bold text-emerald-700">
                                Avg Ticket: ₹{leg.avg_ticket_inr} ({leg.ordinary_fare_inr}–{leg.express_fare_inr})
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Stop-by-Stop Reaching Timeline */}
                    {activeItinerary.path_stops.length > 1 && (
                      <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-2">
                        <div className="text-[11px] font-bold uppercase text-slate-500">
                          Areas This Bus Passes Through
                        </div>
                        <div className="space-y-1.5">
                          {activeItinerary.path_stops.map((ps, idx) => (
                            <div key={`${ps.id}-${idx}`} className="flex items-center justify-between text-xs">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                                    idx === 0
                                      ? 'bg-emerald-600'
                                      : idx === activeItinerary.path_stops.length - 1
                                        ? 'bg-rose-600'
                                        : ps.is_transfer
                                          ? 'bg-amber-500'
                                          : 'bg-teal-500'
                                  }`}
                                />
                                <span className="font-semibold text-slate-800 truncate">{ps.name}</span>
                                {ps.is_transfer && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                                    Change Bus
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[11px] font-bold text-teal-800 shrink-0">
                                {ps.eta_clock}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Alternative Options */}
                    {itineraries.length > 1 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase text-slate-500">Other Bus Options</div>
                        <div className="flex flex-wrap gap-1.5">
                          {itineraries.map((it, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setSelectedItinIdx(idx)}
                              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition ${
                                selectedItinIdx === idx
                                  ? 'border-teal-600 bg-teal-50 text-teal-900'
                                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                              }`}
                            >
                              Bus {it.routes_used.join(' → ')} · {it.arrival_clock} · ₹{it.avg_ticket_inr}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                    {tripResult?.error || 'Select boarding and drop stops to view buses, timings, and ticket cost.'}
                  </div>
                )}
              </div>
            </div>

            {/* Right / Interactive Map */}
            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
              <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">{feed.city_label} — Live Bus Routes &amp; Stops Map</h2>
                  <p className="text-xs text-slate-500">
                    Tap any stop on the map to set{' '}
                    <button
                      type="button"
                      onClick={() => setMapPickTarget(mapPickTarget === 'origin' ? 'destination' : 'origin')}
                      className="font-bold text-teal-700 underline"
                    >
                      {mapPickTarget === 'origin' ? 'Boarding Stop (From)' : 'Drop Stop (To)'}
                    </button>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => loadFeed(useLiveNow ? undefined : queryMinute)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh
                </button>
              </div>
              <div className="flex-1 min-h-[420px]">
                <NetworkMap
                  nodes={feed.nodes}
                  routes={feed.routes}
                  routeMetrics={feed.route_metrics}
                  activeBand={feed.band_idx}
                  selectedRouteId={selectedRouteId}
                  shortestPath={activeItinerary}
                  commuterMode={true}
                  userLocation={userLocation}
                  nearestStop={nearestRes?.nearest_stop ?? null}
                  pickUserLocationMode={pickUserLocationMode}
                  onMapPickCoordinates={handleMapPickCoordinates}
                  onSelectRoute={setSelectedRouteId}
                  onSelectStop={handleMapSelectStop}
                />
              </div>
            </div>
            </div>
          </div>
        )}

        {/* ================= TAB 2: STOP ARRIVALS ("BUSES THROUGH MY AREA") ================= */}
        {tab === 'stops' && feed && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
                <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-teal-600" /> Select Your Area / Bus Stop
                </h2>
                <p className="text-xs text-slate-500">
                  See every bus passing through your stop, when it reaches, and ticket prices to each destination.
                </p>
                <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
                  {Object.values(feed.nodes).map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => setActiveStopId(n.id)}
                      className={`w-full text-left px-3 py-2.5 rounded-xl border transition flex items-center justify-between gap-2 ${
                        activeStopId === n.id
                          ? 'border-teal-600 bg-teal-50 text-teal-950 shadow-sm'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-800'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate">{n.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{n.id}</div>
                      </div>
                      <ArrowRight className={`w-4 h-4 shrink-0 ${activeStopId === n.id ? 'text-teal-700' : 'text-slate-300'}`} />
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="lg:col-span-8 space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900">
                      Buses Passing Through {stopArrivals?.stop_name || activeStopId}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {stopArrivals?.service_note || 'Checking upcoming arrivals…'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {stopArrivals?.google_maps_place_url && (
                      <a
                        href={
                          userLocation && stopArrivals.lat !== undefined && stopArrivals.lng !== undefined
                            ? `https://www.google.com/maps/dir/?api=1&origin=${userLocation.lat.toFixed(6)},${userLocation.lng.toFixed(6)}&destination=${stopArrivals.lat.toFixed(6)},${stopArrivals.lng.toFixed(6)}&travelmode=walking`
                            : stopArrivals.google_maps_place_url
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        {userLocation ? 'Walk to Stop (Google Maps)' : 'View Stop in Google Maps'}
                      </a>
                    )}
                    {stopLoading && <Loader2 className="w-4 h-4 animate-spin text-teal-600" />}
                  </div>
                </div>

                {stopArrivals && stopArrivals.buses.length > 0 ? (
                  <div className="space-y-3">
                    {stopArrivals.buses.map((b, idx) => {
                      const isExpanded = expandedBusIdx === idx;
                      return (
                        <div
                          key={`${b.route_id}-${b.direction}-${idx}`}
                          className="rounded-2xl border border-slate-200 bg-slate-50/60 overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() => setExpandedBusIdx(isExpanded ? null : idx)}
                            className="w-full text-left p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 transition"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="px-3 py-1.5 rounded-xl bg-teal-700 text-white font-extrabold text-sm shrink-0">
                                {b.route_id}
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs font-extrabold text-slate-900 truncate">
                                  Towards {b.towards_stop_name}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {b.route_name} · Every {b.headway_min} mins
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-4 shrink-0">
                              <div className="text-right">
                                <div className="text-sm font-extrabold text-teal-700">
                                  {b.next_arrival_min === 0 ? 'Arriving Now' : `In ${b.next_arrival_min} min`}
                                </div>
                                <div className="text-[11px] font-mono text-slate-600">
                                  {b.upcoming_clocks.join(' · ')}
                                </div>
                              </div>

                              <div className="text-right border-l border-slate-200 pl-3">
                                <div className="text-xs font-extrabold text-emerald-700">
                                  Avg ₹{b.avg_ticket_inr}
                                </div>
                                <div className="text-[10px] text-slate-500">{b.fare_range_label}</div>
                              </div>

                              {isExpanded ? (
                                <ChevronUp className="w-4 h-4 text-slate-400" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-slate-400" />
                              )}
                            </div>
                          </button>

                          {isExpanded && (
                            <div className="px-4 pb-4 pt-2 border-t border-slate-200/80 bg-white space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <span className="font-bold uppercase text-slate-500">
                                  Reaching Times &amp; Ticket Fares From {stopArrivals.stop_name}
                                </span>
                                <span className={`px-2 py-0.5 rounded-full font-bold border ${crowdBadgeClass(b.crowd_level)}`}>
                                  <Users className="w-3 h-3 inline mr-1" />
                                  {b.crowd_level}
                                </span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {b.stops_ahead.map((sa) => (
                                  <div
                                    key={sa.stop_id}
                                    className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <div className="font-bold text-slate-900 truncate">{sa.stop_name}</div>
                                      <div className="text-[11px] text-slate-500">
                                        {sa.dist_km} km · +{sa.ride_min} min ride
                                      </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                      <div className="font-mono font-extrabold text-teal-700">{sa.eta_clock}</div>
                                      <div className="text-[11px] font-bold text-emerald-700">
                                        Avg ₹{sa.avg_ticket_inr}
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-6 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-200">
                    No outbound buses starting from this terminal at this hour. Try selecting another area stop or time.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 3: ALL BUS ROUTES DIRECTORY ================= */}
        {tab === 'routes' && feed && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900">
                  {feed.city_label} — All Bus Routes, Areas &amp; Average Fares
                </h2>
                <p className="text-xs text-slate-500">
                  Search by bus number or area name to view areas covered, arrival schedule, and average ticket cost
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={routeSearch}
                  onChange={(e) => setRouteSearch(e.target.value)}
                  placeholder="Search bus no. or area (e.g. Guindy)…"
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold focus:outline-none focus:border-teal-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredDirectory.map((r) => {
                const open = expandedRouteDirId === r.route_id;
                return (
                  <div
                    key={r.route_id}
                    className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col"
                  >
                    <div className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <span className="px-3 py-1.5 rounded-xl bg-teal-700 text-white font-extrabold text-sm shrink-0">
                            {r.route_id}
                          </span>
                          <div className="min-w-0">
                            <h3 className="text-sm font-extrabold text-slate-900 truncate">{r.route_name}</h3>
                            <p className="text-[11px] text-slate-500">
                              {r.first_bus_clock} – {r.last_bus_clock} · Every {r.headway_min} mins
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="inline-flex items-center gap-0.5 text-sm font-extrabold text-emerald-700">
                            <IndianRupee className="w-3.5 h-3.5" />
                            {r.avg_ticket_inr} avg
                          </div>
                          <div className="text-[10px] text-slate-500">
                            ₹{r.min_fare_inr}–₹{r.max_fare_inr}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1 text-[11px]">
                        {r.areas.map((area, idx) => (
                          <React.Fragment key={`${area}-${idx}`}>
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">
                              {area}
                            </span>
                            {idx < r.areas.length - 1 && <ArrowRight className="w-3 h-3 text-slate-400" />}
                          </React.Fragment>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                        <span className="text-slate-600 font-semibold">
                          {r.total_dist_km} km · ~{r.end_to_end_min} min end-to-end
                        </span>
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${crowdBadgeClass(r.crowd_level)}`}>
                            {r.crowd_level}
                          </span>
                          <button
                            type="button"
                            onClick={() => setExpandedRouteDirId(open ? null : r.route_id)}
                            className="px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 font-bold text-[11px]"
                          >
                            {open ? 'Hide Stops' : 'Stop Timings'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOriginStop(r.stop_ids[0]);
                              setDestStop(r.stop_ids[r.stop_ids.length - 1]);
                              setSelectedRouteId(r.route_id);
                              setTab('planner');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px]"
                          >
                            Plan on Map
                          </button>
                        </div>
                      </div>
                    </div>

                    {open && (
                      <div className="bg-slate-50 border-t border-slate-200 p-4 space-y-2">
                        <div className="text-[11px] font-bold uppercase text-slate-500">
                          Next Bus Stop-by-Stop Reaching Schedule
                        </div>
                        <div className="divide-y divide-slate-200 bg-white rounded-xl border border-slate-200">
                          {r.stop_timings.map((st, idx) => (
                            <div key={`${st.stop_id}-${idx}`} className="px-3 py-2 flex items-center justify-between text-xs">
                              <div>
                                <span className="font-bold text-slate-900">{st.stop_name}</span>
                                <span className="ml-1.5 text-[11px] text-slate-400 font-mono">
                                  {st.cum_km} km · +{st.cum_min}m
                                </span>
                              </div>
                              <div className="flex items-center gap-3">
                                <span className="font-mono font-bold text-teal-700">{st.sample_arrival_clock}</span>
                                <span className="text-[11px] font-bold text-emerald-700 w-14 text-right">
                                  {idx === 0 ? 'Origin' : `Avg ₹${st.avg_ticket_from_start_inr}`}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { RouteMetric, RouteRecord, TransitNode } from '../api/client';

interface Props {
  nodes: Record<string, TransitNode>;
  routes: RouteRecord[];
  routeMetrics: Record<string, RouteMetric>;
  activeBand: number;
  selectedRouteId: string;
  depotUsed?: Record<string, number>;
  depotCaps?: Record<string, number>;
  shortestPath?: {
    reachable: boolean;
    legs: {
      route_id: string;
      stops: string[];
      dist_km: number;
      ride_min: number;
      wait_min: number;
    }[];
    path_stops: { id: string; is_transfer: boolean }[];
  } | null;
  commuterMode?: boolean;
  userLocation?: { lat: number; lng: number } | null;
  nearestStop?: {
    stop_id: string;
    stop_name: string;
    lat: number;
    lng: number;
    walk_min: number;
    walk_dist_m: number;
  } | null;
  pickUserLocationMode?: boolean;
  onMapPickCoordinates?: (lat: number, lng: number) => void;
  onSelectRoute: (routeId: string) => void;
  onSelectStop?: (stopId: string) => void;
}

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadColor(load: number): string {
  if (load > 0.85) return '#f43f5e';
  if (load < 0.55) return '#f59e0b';
  return '#10b981';
}

const LEG_COLORS = ['#0284c7', '#7c3aed', '#0d9488'];

export const NetworkMap: React.FC<Props> = ({
  nodes,
  routes,
  routeMetrics,
  activeBand,
  selectedRouteId,
  depotUsed = {},
  depotCaps = {},
  shortestPath,
  commuterMode = false,
  userLocation = null,
  nearestStop = null,
  pickUserLocationMode = false,
  onMapPickCoordinates,
  onSelectRoute,
  onSelectStop,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const highlightLayerRef = useRef<L.LayerGroup | null>(null);
  const nodeLayerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, { zoomControl: true, scrollWheelZoom: false }).setView([17.755, 83.298], 11);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Tiles &copy; Esri',
      maxZoom: 18,
    }).addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    highlightLayerRef.current = L.layerGroup().addTo(map);
    nodeLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current) return;
    const coords = Object.values(nodes).map((n) => [n.lat, n.lng] as [number, number]);
    if (coords.length > 0) {
      mapRef.current.fitBounds(coords, { padding: [26, 26], animate: true });
    }
  }, [nodes]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const container = map.getContainer();
    container.style.cursor = pickUserLocationMode ? 'crosshair' : '';
    if (!pickUserLocationMode || !onMapPickCoordinates) return;
    const handler = (e: L.LeafletMouseEvent) => {
      onMapPickCoordinates(e.latlng.lat, e.latlng.lng);
    };
    map.on('click', handler);
    return () => {
      map.off('click', handler);
      container.style.cursor = '';
    };
  }, [pickUserLocationMode, onMapPickCoordinates]);

  useEffect(() => {
    if (!routeLayerRef.current || !highlightLayerRef.current || !nodeLayerRef.current) return;
    routeLayerRef.current.clearLayers();
    highlightLayerRef.current.clearLayers();
    nodeLayerRef.current.clearLayers();

    const hasShortest = Boolean(shortestPath && shortestPath.reachable && shortestPath.legs.length > 0);

    // Map stops -> routes serving them
    const stopServingMap: Record<string, string[]> = {};
    routes.forEach((r) => {
      if (!r.active) return;
      r.stops.forEach((sid) => {
        if (!stopServingMap[sid]) stopServingMap[sid] = [];
        if (!stopServingMap[sid].includes(r.id)) stopServingMap[sid].push(r.id);
      });
    });

    routes.forEach((r) => {
      if (!r.active) return;
      const coords = r.stops
        .map((sid) => nodes[sid])
        .filter(Boolean)
        .map((n) => [n.lat, n.lng] as [number, number]);
      if (coords.length < 2) return;
      const metric = routeMetrics[r.id];
      const bStat = metric?.band_stats[activeBand];
      const lf = bStat ? bStat.load_factor : 0.7;
      const isSel = r.id === selectedRouteId;
      const avgTravel = metric?.band_avg_travel_min?.[activeBand] ?? metric?.one_way_min ?? '-';

      const poly = L.polyline(coords, {
        color: commuterMode ? (isSel ? '#0f766e' : '#0284c7') : loadColor(lf),
        weight: isSel && !hasShortest ? 7 : 4,
        opacity: hasShortest ? 0.32 : isSel ? 0.95 : commuterMode ? 0.6 : 0.75,
        dashArray: !commuterMode && lf < 0.55 ? '6 6' : undefined,
      });
      const safeId = escapeHtml(r.id);
      const safeStops = r.stops.map(escapeHtml).join(' → ');
      const hw = bStat?.headway ?? r.headways?.[activeBand] ?? '-';
      const tooltipHtml = commuterMode
        ? `<strong>Bus ${safeId}</strong> (${metric?.dist_km ?? '-'} km)<br/>Areas: ${safeStops}<br/>Every ${hw} mins · Est. Ride: ${avgTravel} min`
        : `<strong>Route ${safeId}</strong> (${metric?.dist_km ?? '-'} km)<br/>Stops: ${safeStops}<br/>Headway: ${hw} min · Avg Travel: ${avgTravel} min · Load: ${Math.round(lf * 100)}%`;
      poly.bindTooltip(tooltipHtml, { sticky: true });
      poly.on('click', () => onSelectRoute(r.id));
      poly.addTo(routeLayerRef.current!);
    });

    // Highlight active shortest-route journey legs
    const pathStopRoles: Record<string, 'origin' | 'destination' | 'transfer' | 'via'> = {};
    if (hasShortest && shortestPath) {
      shortestPath.legs.forEach((leg, idx) => {
        const legCoords = leg.stops
          .map((sid) => nodes[sid])
          .filter(Boolean)
          .map((n) => [n.lat, n.lng] as [number, number]);
        if (legCoords.length < 2) return;

        L.polyline(legCoords, {
          color: '#ffffff',
          weight: 9,
          opacity: 0.92,
        }).addTo(highlightLayerRef.current!);

        const legPoly = L.polyline(legCoords, {
          color: LEG_COLORS[idx % LEG_COLORS.length],
          weight: 5.5,
          opacity: 0.98,
        });
        const safeLegId = escapeHtml(leg.route_id);
        const safeLegStops = leg.stops.map(escapeHtml).join(' → ');
        legPoly.bindTooltip(
          `<strong>Shortest Leg ${idx + 1}: Route ${safeLegId}</strong><br/>${safeLegStops}<br/>${leg.dist_km} km · Ride ${leg.ride_min}m + Wait ${leg.wait_min}m`,
          { sticky: true },
        );
        legPoly.addTo(highlightLayerRef.current!);
      });

      shortestPath.path_stops.forEach((ps, idx) => {
        if (idx === 0) pathStopRoles[ps.id] = 'origin';
        else if (idx === shortestPath.path_stops.length - 1) pathStopRoles[ps.id] = 'destination';
        else if (ps.is_transfer) pathStopRoles[ps.id] = 'transfer';
        else pathStopRoles[ps.id] = 'via';
      });
    }

    Object.values(nodes).forEach((n) => {
      const isDepot = n.type === 'depot';
      const role = pathStopRoles[n.id];
      let fillColor = isDepot ? '#1d4ed8' : '#0f172a';
      let radius = isDepot ? 8 : 5.5;
      let color = '#ffffff';
      let weight = 2;

      if (role === 'origin') {
        fillColor = '#16a34a';
        radius = 10;
        weight = 3;
      } else if (role === 'destination') {
        fillColor = '#dc2626';
        radius = 10;
        weight = 3;
      } else if (role === 'transfer') {
        fillColor = '#f59e0b';
        radius = 9;
        weight = 3;
      } else if (role === 'via') {
        fillColor = '#0284c7';
        radius = 7.5;
        weight = 2.5;
      }

      const marker = L.circleMarker([n.lat, n.lng], {
        radius,
        fillColor,
        color,
        weight,
        fillOpacity: 1,
      });

      const safeNodeId = escapeHtml(n.id);
      const safeNodeName = escapeHtml(n.name);
      const serving = stopServingMap[n.id]?.length ? stopServingMap[n.id].map(escapeHtml).join(', ') : 'No active route';
      const roleTag = role ? `<br/><em>Path Role: ${role.toUpperCase()}</em>` : '';
      const extra = commuterMode
        ? `<br/>Bus Stop / Hub`
        : isDepot
          ? `<br/>Depot · ${depotUsed[n.id] ?? 0} / ${depotCaps[n.id] ?? 0} buses`
          : `<br/>${n.type === 'terminal' ? 'Terminal' : 'Transit Hub'}`;
      marker.bindTooltip(`<strong>${safeNodeId}</strong> — ${safeNodeName}`, { direction: 'top', offset: [0, -6] });
      marker.bindPopup(`<strong>${safeNodeId}: ${safeNodeName}</strong>${extra}<br/>${commuterMode ? 'Buses' : 'Routes'}: ${serving}${roleTag}`);
      marker.on('click', () => {
        if (!pickUserLocationMode) onSelectStop?.(n.id);
      });
      marker.addTo(nodeLayerRef.current!);
    });

    if (userLocation) {
      if (nearestStop && nearestStop.walk_dist_m <= 75000) {
        const walkLine = L.polyline(
          [
            [userLocation.lat, userLocation.lng],
            [nearestStop.lat, nearestStop.lng],
          ],
          {
            color: '#0d9488',
            weight: 4,
            dashArray: '6 8',
            opacity: 0.95,
          },
        );
        walkLine.bindTooltip(
          `Walk ~${nearestStop.walk_min} min (${nearestStop.walk_dist_m} m) to ${escapeHtml(nearestStop.stop_name)}`,
          { sticky: true },
        );
        walkLine.addTo(highlightLayerRef.current!);
      }

      const userHalo = L.circleMarker([userLocation.lat, userLocation.lng], {
        radius: 13,
        fillColor: '#3b82f6',
        color: '#2563eb',
        weight: 1.5,
        fillOpacity: 0.22,
      });
      userHalo.addTo(nodeLayerRef.current!);

      const userMarker = L.circleMarker([userLocation.lat, userLocation.lng], {
        radius: 7,
        fillColor: '#2563eb',
        color: '#ffffff',
        weight: 3,
        fillOpacity: 1,
      });
      userMarker.bindTooltip('<strong>Your Location</strong>', { direction: 'top', offset: [0, -6] });
      userMarker.addTo(nodeLayerRef.current!);
    }
  }, [nodes, routes, routeMetrics, activeBand, selectedRouteId, depotUsed, depotCaps, shortestPath, commuterMode, userLocation, nearestStop, pickUserLocationMode, onSelectRoute, onSelectStop]);

  return <div ref={containerRef} style={{ height: 420 }} className="w-full rounded-b-2xl bg-slate-100" />;
};

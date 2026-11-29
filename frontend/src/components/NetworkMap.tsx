import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { RouteMetric, RouteRecord, TransitNode } from '../api/client';

interface Props {
  nodes: Record<string, TransitNode>;
  routes: RouteRecord[];
  routeMetrics: Record<string, RouteMetric>;
  activeBand: number;
  selectedRouteId: string;
  depotUsed: Record<string, number>;
  depotCaps: Record<string, number>;
  onSelectRoute: (routeId: string) => void;
}

function loadColor(load: number): string {
  if (load > 0.85) return '#f43f5e';
  if (load < 0.55) return '#f59e0b';
  return '#10b981';
}

export const NetworkMap: React.FC<Props> = ({
  nodes,
  routes,
  routeMetrics,
  activeBand,
  selectedRouteId,
  depotUsed,
  depotCaps,
  onSelectRoute,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const nodeLayerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, { zoomControl: true, scrollWheelZoom: false }).setView([17.755, 83.298], 11);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Tiles &copy; Esri',
      maxZoom: 18,
    }).addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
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
    if (!routeLayerRef.current || !nodeLayerRef.current) return;
    routeLayerRef.current.clearLayers();
    nodeLayerRef.current.clearLayers();

    routes.forEach((r) => {
      if (!r.active) return;
      const coords = r.stops
        .map((sid) => nodes[sid])
        .filter(Boolean)
        .map((n) => [n.lat, n.lng] as [number, number]);
      if (coords.length < 2) return;
      const bStat = routeMetrics[r.id]?.band_stats[activeBand];
      const lf = bStat ? bStat.load_factor : 0.7;
      const isSel = r.id === selectedRouteId;

      const poly = L.polyline(coords, {
        color: loadColor(lf),
        weight: isSel ? 7 : 4.5,
        opacity: isSel ? 0.95 : 0.75,
        dashArray: lf < 0.55 ? '6 6' : undefined,
      });
      poly.bindTooltip(
        `<strong>Route ${r.id}</strong><br/>Headway: ${bStat?.headway ?? '-'} min · Load: ${Math.round(lf * 100)}%`,
        { sticky: true },
      );
      poly.on('click', () => onSelectRoute(r.id));
      poly.addTo(routeLayerRef.current!);
    });

    Object.values(nodes).forEach((n) => {
      const isDepot = n.type === 'depot';
      const marker = L.circleMarker([n.lat, n.lng], {
        radius: isDepot ? 8 : 5.5,
        fillColor: isDepot ? '#1d4ed8' : '#0f172a',
        color: '#ffffff',
        weight: 2,
        fillOpacity: 1,
      });
      const extra = isDepot
        ? `<br/>APSRTC Depot · ${depotUsed[n.id] ?? 0} / ${depotCaps[n.id] ?? 0} buses`
        : '<br/>Transit Hub';
      marker.bindPopup(`<strong>${n.name}</strong>${extra}`);
      marker.addTo(nodeLayerRef.current!);
    });
  }, [nodes, routes, routeMetrics, activeBand, selectedRouteId, depotUsed, depotCaps, onSelectRoute]);

  return <div ref={containerRef} style={{ height: 420 }} className="w-full rounded-b-2xl bg-slate-100" />;
};

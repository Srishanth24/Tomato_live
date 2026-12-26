import { useEffect, useId, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Point } from '../api';

export function DeliveryMap({
  point,
  onPick,
  className = ''
}: {
  point: Point | null;
  onPick?: (point: Point) => void;
  className?: string;
}) {
  const node = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.CircleMarker | null>(null);
  const initialPoint = useRef(point);
  const pick = useRef(onPick);
  const [tilesUnavailable, setTilesUnavailable] = useState(false);
  pick.current = onPick;
  const label = useId();
  useEffect(() => {
    if (!node.current) return;
    const first = initialPoint.current;
    const instance = L.map(node.current, { scrollWheelZoom: false }).setView(
      first ? [first.latitude, first.longitude] : [17.385, 78.4867],
      13
    );
    map.current = instance;
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    });
    tiles.on('tileerror', () => setTilesUnavailable(true));
    tiles.on('tileload', () => setTilesUnavailable(false));
    tiles.addTo(instance);
    instance.on('click', (e) =>
      pick.current?.({
        latitude: Number(e.latlng.lat.toFixed(6)),
        longitude: Number(L.Util.wrapNum(e.latlng.lng, [-180, 180], true).toFixed(6))
      })
    );
    const resize = new ResizeObserver(() => instance.invalidateSize());
    resize.observe(node.current);
    return () => {
      resize.disconnect();
      instance.remove();
      map.current = null;
      marker.current = null;
    };
    // The separate position effect updates an existing map.
  }, []);
  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    if (!point) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    const position: L.LatLngExpression = [point.latitude, point.longitude];
    const firstFix = !marker.current;
    if (marker.current) marker.current.setLatLng(position);
    else
      marker.current = L.circleMarker(position, {
        radius: 9,
        color: '#fff',
        weight: 3,
        fillColor: '#c82926',
        fillOpacity: 1
      }).addTo(instance);
    // Keep nearby updates in the same viewport so the rider visibly moves.
    if (firstFix || pick.current || !instance.getBounds().pad(-0.15).contains(position)) {
      instance.panTo(position, { animate: false });
    }
  }, [point]);
  return (
    <div className={'map ' + className}>
      <div
        id={label}
        ref={node}
        className="leaflet-host"
        aria-label={
          onPick ? 'Delivery location map. Coordinate fields are available below.' : 'Rider location map'
        }
      />
      {tilesUnavailable && (
        <div className="map-tile-notice" role="status">
          Map tiles unavailable. {point ? 'Coordinates are still available.' : 'Waiting for a position.'}
        </div>
      )}
    </div>
  );
}

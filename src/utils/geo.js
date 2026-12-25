const radians = (degrees) => (degrees * Math.PI) / 180;
export function distanceKm(a, b) {
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function estimateEtaMinutes({
  order,
  riderLocation,
  restaurant,
  speedKmh,
  prepMinutes,
  deliveryMinutes,
  now = Date.now()
}) {
  const seen = Date.parse(riderLocation?.timestamp);
  if (
    order.deliveryLatitude == null ||
    order.deliveryLongitude == null ||
    !['ACCEPTED', 'READY', 'PICKED_UP'].includes(order.status)
  )
    return null;
  const readyAt = order.estimatedReadyAt ? new Date(order.estimatedReadyAt).getTime() : NaN;
  const remainingPrep = Number.isFinite(readyAt) ? Math.max(0, (readyAt - now) / 60_000) : prepMinutes;
  if (!riderLocation || !Number.isFinite(seen) || seen > now || now - seen > 60_000) {
    if (riderLocation || order.status !== 'ACCEPTED' || !Number.isFinite(readyAt) || !restaurant) return null;
    const deliveryDistance = distanceKm(restaurant, {
      latitude: order.deliveryLatitude,
      longitude: order.deliveryLongitude
    });
    return Math.max(1, Math.ceil(remainingPrep + (deliveryDistance / speedKmh) * 60 + deliveryMinutes));
  }
  const destination =
    order.status === 'PICKED_UP'
      ? order.deliveryLatitude == null
        ? null
        : { latitude: order.deliveryLatitude, longitude: order.deliveryLongitude }
      : restaurant;
  if (!destination) return null;
  let distance = distanceKm(riderLocation, destination);
  let overhead = deliveryMinutes;
  if (order.status !== 'PICKED_UP') {
    if (order.deliveryLatitude != null)
      distance += distanceKm(restaurant, {
        latitude: order.deliveryLatitude,
        longitude: order.deliveryLongitude
      });
    if (order.status === 'ACCEPTED') overhead += remainingPrep;
  }
  return Math.max(1, Math.ceil((distance / speedKmh) * 60 + overhead));
}

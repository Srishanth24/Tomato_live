const radians = degrees => degrees * Math.PI / 180;
export function distanceKm(a, b) {
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function estimateEtaMinutes({ order, riderLocation, restaurant, speedKmh, prepMinutes, deliveryMinutes, now = Date.now() }) {
  const seen = Date.parse(riderLocation?.timestamp);
  if (!riderLocation || !Number.isFinite(seen) || seen > now || now - seen > 60_000 ||
      order.deliveryLatitude == null || order.deliveryLongitude == null || !['ACCEPTED', 'READY', 'PICKED_UP'].includes(order.status)) return null;
  const destination = order.status === 'PICKED_UP'
    ? (order.deliveryLatitude == null ? null : { latitude: order.deliveryLatitude, longitude: order.deliveryLongitude })
    : restaurant;
  if (!destination) return null;
  let distance = distanceKm(riderLocation, destination);
  let overhead = deliveryMinutes;
  if (order.status !== 'PICKED_UP') {
    if (order.deliveryLatitude != null) distance += distanceKm(restaurant, { latitude: order.deliveryLatitude, longitude: order.deliveryLongitude });
    if (order.status === 'ACCEPTED') overhead += prepMinutes;
  }
  return Math.max(1, Math.ceil(distance / speedKmh * 60 + overhead));
}

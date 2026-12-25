import type { OrderInput, Point } from './api';
export function pointOf(lat: string, lng: string): Point | null {
  const latitude = Number(lat),
    longitude = Number(lng);
  return lat.trim() &&
    lng.trim() &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 85.05112878 &&
    Math.abs(longitude) <= 180
    ? { latitude, longitude }
    : null;
}
export function orderInput(restaurant: string, amount: string, lat: string, lng: string): OrderInput {
  const restaurantId = restaurant.trim(),
    total = Number(amount);
  if (!restaurantId || restaurantId.length > 100)
    throw new Error('Enter a restaurant ID of up to 100 characters.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount.trim()) || !Number.isFinite(total) || total <= 0 || total > 1000000)
    throw new Error('Enter a total from 0.01 to 1,000,000 with up to two decimal places.');
  const point = pointOf(lat, lng);
  if (!point) throw new Error('Select a valid delivery location.');
  return { restaurantId, total, deliveryLatitude: point.latitude, deliveryLongitude: point.longitude };
}
type Intent = { payload: string; key: string };
export function submissionIntent(
  input: OrderInput,
  previous: Intent | null,
  makeKey: () => string = () => crypto.randomUUID()
): Intent {
  const payload = JSON.stringify(input);
  return previous?.payload === payload ? previous : { payload, key: makeKey() };
}

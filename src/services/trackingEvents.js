import { httpRedis, orderChannel } from '../config/redis.js';

let published = 0;
export async function publishOrderEvent(orderId, event) {
  const result = await httpRedis.publish(orderChannel(orderId), JSON.stringify(event));
  published++;
  return result;
}

export const trackingPublishCount = () => published;

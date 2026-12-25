import { trackingService } from '../services/trackingService.js';
export const trackOrder = async (req, res, next) => {
  try {
    await trackingService.subscribe(req.params.id, req.user.id, req, res);
  } catch (error) {
    next(error);
  }
};

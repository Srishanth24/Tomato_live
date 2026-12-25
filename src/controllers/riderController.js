import { locationService } from '../services/locationService.js';
import { dispatchService } from '../services/dispatchService.js';
import { locationSchema, availabilitySchema } from '../validators/schemas.js';

export const updateLocation = async (req, res) => {
  const { latitude, longitude } = locationSchema.parse(req.body);
  res.json({
    success: true,
    data: await locationService.update(req.params.id, req.user.id, latitude, longitude)
  });
};

export const updateAvailability = async (req, res) => {
  const { isAvailable } = availabilitySchema.parse(req.body);
  res.json({
    success: true,
    data: await locationService.setAvailability(req.params.id, req.user.id, isAvailable)
  });
};

export const getOffers = async (req, res) =>
  res.json(await dispatchService.listOffers(req.params.id, req.user.id));
export const getMyOffers = async (req, res) =>
  res.json({ success: true, data: await dispatchService.myOffers(req.user.id) });
export const acceptOffer = async (req, res) =>
  res.json({
    success: true,
    data: await dispatchService.acceptOffer(req.params.id, req.user.id, req.params.offerId)
  });
export const rejectOffer = async (req, res) =>
  res.json({
    success: true,
    data: await dispatchService.rejectOffer(req.params.id, req.user.id, req.params.offerId)
  });

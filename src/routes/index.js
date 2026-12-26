import { Router } from 'express';
import {
  login,
  logout,
  logoutAll,
  refresh,
  register,
  requireSessionHeader,
  signup
} from '../controllers/authController.js';
import { createOrder, listOrders, updateStatus } from '../controllers/orderController.js';
import { webhook } from '../controllers/paymentController.js';
import { authenticate, allowRoles } from '../middleware/auth.js';
import {
  updateLocation,
  updateAvailability,
  getMyOffers,
  getOffers,
  acceptOffer,
  rejectOffer
} from '../controllers/riderController.js';
import { trackOrder } from '../controllers/trackingController.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { env } from '../config/env.js';
import { askSupport } from '../controllers/supportController.js';
import { getOrder } from '../controllers/orderController.js';
import { evalActorsGate, createActors } from '../controllers/evalController.js';
import {
  demoAvailability,
  demoGate,
  demoRateProbe,
  payDemoOrder,
  requireDemoCustomer,
  startDemo
} from '../controllers/demoController.js';
import {
  archiveMenuItem,
  createMenuItem,
  getRestaurant,
  listMenu,
  listOwnedMenu,
  listRestaurants,
  updateMenuItem
} from '../controllers/catalogController.js';
import {
  adminOverview,
  getMe,
  provisionProfile,
  restaurantOrders,
  retryDispatch,
  riderOrders,
  riderTransition,
  updatePreparation
} from '../controllers/workspaceController.js';
const router = Router();
const actorLimit = rateLimit({
  name: 'eval-actors',
  max: env.RATE_LIMIT_EVAL_MAX,
  windowMs: env.RATE_LIMIT_EVAL_WINDOW_SECONDS * 1000
});
const registrationLimit = rateLimit({
  name: 'register',
  max: env.RATE_LIMIT_REGISTER_MAX,
  windowMs: 60 * 60_000
});
router.post('/auth/register', registrationLimit, register);
router.post('/auth/signup', registrationLimit, signup);
router.post(
  '/auth/login',
  rateLimit({ name: 'login', max: env.RATE_LIMIT_LOGIN_MAX, windowMs: 15 * 60_000 }),
  login
);
router.post(
  '/auth/refresh',
  requireSessionHeader,
  rateLimit({ name: 'refresh', max: env.RATE_LIMIT_REFRESH_MAX, windowMs: 60_000 }),
  refresh
);
router.post('/auth/logout', requireSessionHeader, logout);
router.post('/auth/logout-all', requireSessionHeader, authenticate, logoutAll);
router.get('/auth/me', authenticate, getMe);
router.get('/restaurants/me/orders', authenticate, allowRoles('RESTAURANT'), restaurantOrders);
router.get('/riders/me/orders', authenticate, allowRoles('RIDER'), riderOrders);
router.get('/riders/me/offers', authenticate, allowRoles('RIDER'), getMyOffers);
router.post('/riders/me/orders/:id/status', authenticate, allowRoles('RIDER'), riderTransition);
router.post('/admin/profiles', authenticate, allowRoles('ADMIN'), provisionProfile);
router.get('/admin/overview', authenticate, allowRoles('ADMIN'), adminOverview);
router.post('/admin/orders/:id/retry-dispatch', authenticate, allowRoles('ADMIN'), retryDispatch);
router.get('/restaurants', listRestaurants);
router.get('/restaurants/:id', getRestaurant);
router.get('/restaurants/:id/menu', listMenu);
router.get('/restaurants/:id/menu/manage', authenticate, allowRoles('RESTAURANT'), listOwnedMenu);
router.post('/restaurants/:id/menu', authenticate, allowRoles('RESTAURANT'), createMenuItem);
router.patch('/restaurants/:id/menu/:itemId', authenticate, allowRoles('RESTAURANT'), updateMenuItem);
router.delete('/restaurants/:id/menu/:itemId', authenticate, allowRoles('RESTAURANT'), archiveMenuItem);
router.post('/orders', authenticate, allowRoles('CUSTOMER'), createOrder);
router.get('/orders', authenticate, allowRoles('CUSTOMER'), listOrders);
router.get('/orders/:id', authenticate, allowRoles('CUSTOMER'), getOrder);
router.get('/orders/:id/track', authenticate, allowRoles('CUSTOMER'), trackOrder);
router.post('/orders/:id/status', authenticate, allowRoles('CUSTOMER', 'RESTAURANT'), updateStatus);
router.put('/orders/:id/preparation', authenticate, allowRoles('RESTAURANT'), updatePreparation);
router.post('/payments/webhook', webhook);
router.post(
  '/riders/:id/location',
  authenticate,
  allowRoles('RIDER'),
  rateLimit({
    name: 'location',
    max: env.RATE_LIMIT_LOCATION_MAX,
    windowMs: 60_000,
    key: (req) => req.user.id
  }),
  updateLocation
);
router.put('/riders/:id/availability', authenticate, allowRoles('RIDER'), updateAvailability);
router.get('/riders/:id/offers', authenticate, allowRoles('RIDER'), getOffers);
router.post('/riders/:id/offers/:offerId/accept', authenticate, allowRoles('RIDER'), acceptOffer);
router.post('/riders/:id/offers/:offerId/reject', authenticate, allowRoles('RIDER'), rejectOffer);
router.post(
  '/support/ask',
  authenticate,
  allowRoles('CUSTOMER'),
  rateLimit({
    name: 'support',
    max: env.RATE_LIMIT_SUPPORT_MAX,
    windowMs: 60_000,
    key: (req) => req.user.id
  }),
  askSupport
);
router.post('/eval/actors', evalActorsGate, actorLimit, createActors);
router.get('/demo', demoAvailability);
router.post('/demo/session', demoGate, actorLimit, startDemo);
router.get(
  '/demo/rate-limit',
  demoGate,
  authenticate,
  allowRoles('CUSTOMER'),
  requireDemoCustomer,
  rateLimit({ name: 'demo-probe', max: 2, windowMs: 60_000, key: (req) => req.user.id }),
  demoRateProbe
);
router.post(
  '/demo/orders/:id/payment',
  demoGate,
  authenticate,
  allowRoles('CUSTOMER'),
  rateLimit({ name: 'demo-payment', max: 6, windowMs: 60_000, key: (req) => req.user.id }),
  payDemoOrder
);
export default router;

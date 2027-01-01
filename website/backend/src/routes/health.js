import { Router } from 'express';
import { live, ready } from '../controllers/healthController.js';

export function healthRoutes() {
  const router = Router();
  router.get('/', live);
  router.get('/live', live);
  router.get('/ready', ready);
  return router;
}

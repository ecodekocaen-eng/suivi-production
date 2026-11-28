// Routes publiques (sans compte) de la page de validation client OBJETRAMA.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { asyncHandler } from '../utils/asyncHandler.js';
import * as c from '../controllers/validationObjetrama.controller.js';

const router = Router();
const limite = rateLimit({ windowMs: 15 * 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false });
const limiteDecision = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Trop de tentatives. Réessayez dans quelques minutes.' } });
router.use(limite);
router.get('/:jeton', asyncHandler(c.voir));
router.get('/:jeton/pieces/:i', asyncHandler(c.piece));
router.post('/:jeton/decision', limiteDecision, asyncHandler(c.decider));
export default router;

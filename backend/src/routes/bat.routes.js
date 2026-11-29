// BAT client MY SUBLI (tous clients) : écran admin dans la commande + page publique par lien secret.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireAdmin } from '../middleware/role.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import * as c from '../controllers/bat.controller.js';

const router = Router();
router.use(requireAuth, requireAdmin);
router.get('/pennylane/clients', asyncHandler(c.clientsPennylane));
router.get('/:commandeId', asyncHandler(c.lire_));
router.put('/:commandeId', asyncHandler(c.enregistrer));
router.post('/:commandeId/pieces/lien', asyncHandler(c.lienPiece));
router.post('/:commandeId/pieces/confirmer', asyncHandler(c.confirmerPiece));
router.get('/:commandeId/pieces/:i', asyncHandler(c.voirPiece));
router.post('/:commandeId/lien', asyncHandler(c.creerLien));
router.post('/:commandeId/production', asyncHandler(c.production));
router.get('/:commandeId/ar/apercu', asyncHandler(c.apercuAR));
router.post('/:commandeId/ar', asyncHandler(c.creerAR));
export default router;

export const batPublicRoutes = Router();
batPublicRoutes.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false }));
batPublicRoutes.get('/:jeton', asyncHandler(c.publicVoir));
batPublicRoutes.get('/:jeton/pieces/:i', asyncHandler(c.publicPiece));
batPublicRoutes.post('/:jeton/decision', rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Trop de tentatives. Réessayez dans quelques minutes.' } }), asyncHandler(c.publicDecider));

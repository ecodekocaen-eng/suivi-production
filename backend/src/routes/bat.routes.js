// Onglet « BAT clients » MY SUBLI (ADMIN) + page publique de validation par lien secret.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireAdmin } from '../middleware/role.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import * as c from '../controllers/bat.controller.js';

const router = Router();
router.use(requireAuth, requireAdmin);
router.get('/pennylane/clients', asyncHandler(c.clientsPennylane));
router.post('/pennylane/sync', asyncHandler(c.syncClientsPennylane));
router.get('/', asyncHandler(c.lister));
router.post('/', asyncHandler(c.creer));
router.get('/:id', asyncHandler(c.lire_));
router.put('/:id', asyncHandler(c.enregistrer));
router.delete('/:id', asyncHandler(c.supprimer));
router.post('/:id/pieces/lien', asyncHandler(c.lienPiece));
router.post('/:id/pieces/confirmer', asyncHandler(c.confirmerPiece));
router.get('/:id/pieces/:i', asyncHandler(c.voirPiece));
router.post('/:id/lien', asyncHandler(c.creerLien));
router.post('/:id/production', asyncHandler(c.production));
router.get('/:id/ar/apercu', asyncHandler(c.apercuAR));
router.post('/:id/ar', asyncHandler(c.creerAR));
export default router;

export const batPublicRoutes = Router();
batPublicRoutes.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false }));
batPublicRoutes.get('/:jeton', asyncHandler(c.publicVoir));
batPublicRoutes.get('/:jeton/pieces/:i', asyncHandler(c.publicPiece));
batPublicRoutes.post('/:jeton/decision', rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Trop de tentatives. Réessayez dans quelques minutes.' } }), asyncHandler(c.publicDecider));

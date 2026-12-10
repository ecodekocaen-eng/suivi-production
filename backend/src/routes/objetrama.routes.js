// ─────────────────────────────────────────────────────────────
//  OBJETRAMA : réception depuis l'outil du Mac (jeton dédié) + écran ADMIN.
// ─────────────────────────────────────────────────────────────
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireAdmin } from '../middleware/role.middleware.js';
import { requireAgentObjetrama } from '../middleware/agent.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import * as c from '../controllers/objetrama.controller.js';
import { creerLien } from '../controllers/validationObjetrama.controller.js';
import { nettoyerGabarit } from '../controllers/gabarit.controller.js';

export const agentObjetramaRoutes = Router();
agentObjetramaRoutes.use(requireAgentObjetrama);
agentObjetramaRoutes.post('/commandes', asyncHandler(c.recevoir));
agentObjetramaRoutes.post('/commandes/:numero/pieces/lien', asyncHandler(c.lienPiece));
agentObjetramaRoutes.get('/a-refaire', asyncHandler(c.aRefaire));
agentObjetramaRoutes.post('/commandes/:numero/refait', asyncHandler(c.refait));
agentObjetramaRoutes.post('/commandes/:numero/pieces/confirmer', asyncHandler(c.confirmerPiece));

const router = Router();
router.use(requireAuth, requireAdmin);
router.get('/', asyncHandler(c.lister));
router.post('/archiver', asyncHandler(c.archiver));
router.post('/maintenance/gabarit', asyncHandler(nettoyerGabarit));
router.get('/:id/apercu', asyncHandler(c.apercu));
router.post('/:id/ar', asyncHandler(c.creer));
router.get('/:id/pieces/:i', asyncHandler(c.voirPiece));
router.post('/:id/lien', asyncHandler(creerLien));
router.post('/:id/commande', asyncHandler(c.creerCommande));
router.patch('/:id', asyncHandler(c.modifier));
router.post('/:id/remplacement/lien', asyncHandler(c.lienRemplacement));
router.post('/:id/remplacement', asyncHandler(c.remplacer));
router.post('/:id/pieces/lien', asyncHandler(c.lienPieceAdmin));
router.post('/:id/pieces/confirmer', asyncHandler(c.confirmerPieceAdmin));
export default router;

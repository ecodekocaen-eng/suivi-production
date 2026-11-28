// ─────────────────────────────────────────────────────────────
//  Pennylane (ADMIN) : lecture de l'existant pour reproduire les AR de commande
//  (devis) POP FRANCE / modèle MY SUBLI, puis création des brouillons.
// ─────────────────────────────────────────────────────────────
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireAdmin } from '../middleware/role.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import * as c from '../controllers/pennylane.controller.js';

const router = Router();
router.use(requireAuth, requireAdmin);

router.get('/etat', asyncHandler(c.etat));
// Exploration en lecture seule : clients, modèles, derniers devis d'un client.
router.get('/exploration', asyncHandler(c.exploration));

export default router;

// Aperçu neutre public (/api/public/apercu/:jeton) + création du lien depuis les pages de validation.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { asyncHandler } from '../utils/asyncHandler.js';
import * as c from '../controllers/apercu.controller.js';

const limite = () => rateLimit({ windowMs: 15 * 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false });
export const apercuRoutes = Router();
apercuRoutes.use(limite());
apercuRoutes.get('/:jeton', asyncHandler(c.voir));
apercuRoutes.get('/:jeton/pieces/:i', asyncHandler(c.piece));

export const lienNeutreBat = Router();
lienNeutreBat.use(limite());
lienNeutreBat.post('/:jeton/neutre', asyncHandler(c.creerBat));
export const lienNeutreObjetrama = Router();
lienNeutreObjetrama.use(limite());
lienNeutreObjetrama.post('/:jeton/neutre', asyncHandler(c.creerObjetrama));

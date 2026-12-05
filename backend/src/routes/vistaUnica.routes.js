/**
 * Vista única del Taller (28-nov-2026): lo que necesita la pantalla de Inicio por perfil. Solo lectura.
 *
 * Con PLANTA_VISTA_UNICA apagada TODO /api/vista-unica responde 404 (como si no existiera), antes de pedir sesión, y no
 * lee nada. Encendida, pide la sesión de siempre (verificarToken); si la bandera no incluye el rol de quien pide, también
 * 404: para ese rol el Taller sigue como hoy.
 *
 *   GET /yo        { activo: true, arranque, perfil, entrada }   la pantalla pregunta una vez por sesión si Inicio existe para
 *                  ella y por dónde entra (entrada: '/produccion' para administración y almacén; null, la de siempre)
 *   GET /resumen   { perfil, arranque, cifras, avisos, incompleto, generado }   los números clave (ver vistaUnica.service.js)
 *
 * Errores { success: false, message } en español.
 */
import express from 'express';
import { verificarToken } from '../middleware/auth.middleware.js';
import { vistaUnicaEncendida, vistaUnicaPara, arranqueEnInicio, entradaDe, armarResumen, normalizarRol, fuentesPorOmision } from '../services/vistaUnica.service.js';

export const PREFIJO_VISTA_UNICA = '/api/vista-unica';

const NO_EXISTE = { success: false, message: 'No existe' };

export const crearRutasVistaUnica = ({ verificarSesion = verificarToken, fuentes = fuentesPorOmision, env = process.env } = {}) => {
    const router = express.Router();

    // Apagada: 404 para todos, sin pedir sesión (así una sesión vencida no cierra nada por esta ruta)
    router.use((req, res, next) => (vistaUnicaEncendida(env) ? next() : res.status(404).json(NO_EXISTE)));
    router.use(verificarSesion);
    // Encendida para otros roles: para este, como si no existiera
    router.use((req, res, next) => (vistaUnicaPara(req.usuario?.rol, env) ? next() : res.status(404).json(NO_EXISTE)));

    router.get('/yo', (req, res) => {
        res.json({
            success: true,
            data: {
                activo: true,
                arranque: arranqueEnInicio(req.usuario.rol, env),
                perfil: normalizarRol(req.usuario.rol),
                // Administración y almacén entran por Producción (null = la entrada de siempre)
                entrada: entradaDe(req.usuario.rol, env)
            }
        });
    });

    router.get('/resumen', async (req, res) => {
        try {
            res.json({ success: true, data: await armarResumen({ usuario: req.usuario, fuentes, env }) });
        } catch (e) {
            console.error('[vista-unica] resumen:', e.message);
            res.status(500).json({ success: false, message: 'No se pudo armar el resumen de Inicio' });
        }
    });

    router.use((req, res) => res.status(404).json(NO_EXISTE));
    return router;
};

export default crearRutasVistaUnica;

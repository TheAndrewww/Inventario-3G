/**
 * «Descargar producciones» del tablero (23-dic-2026, TALLER_DESCARGAR_PRODUCCION). Se monta dentro de /api/produccion, ANTES
 * de que esas rutas pidan sesión: apagada, responde 404 a todos sin pedir nada (como «Subir producción»).
 *
 *   GET  /api/produccion/descargas/estado                      { activo: true, puedeDescargar, maxObras }
 *   GET  /api/produccion/descargas/obras?desde=&hasta=         { obras: [...] }, también las cerradas
 *   POST /api/produccion/descargas   { ids, areas[, parte, partes] }   el ZIP, conforme se va leyendo
 *
 * La lista y el ZIP son solo de administración (los demás, 403). Una descarga a la vez en el servidor (409).
 */
import express from 'express';
import { pipeline } from 'node:stream/promises';
import { verificarToken } from '../middleware/auth.middleware.js';
import { ProduccionProyecto } from '../models/index.js';
import { obraIdsDeProyectos } from '../services/obraId.service.js';
import { escribirZip } from '../utils/zip.js';
import {
    descargarProduccionEncendida, ROLES_DESCARGAN, MAX_OBRAS, ErrorDescarga,
    validarRango, validarPedido, obrasDelRango, sePuedeDescargar, fechaDeObra, entradasDelZip
} from '../services/descargarProduccion.service.js';

/** Sin mandar ni recibir nada en este tiempo, se corta: quien lo pidió se quedó sin red y nadie más podría descargar. */
const MS_SIN_MOVIMIENTO = 5 * 60 * 1000;

export const crearRutasDescargarProduccion = ({
    verificarSesion = verificarToken,
    buscarObras = (where = {}) => ProduccionProyecto.findAll({ where: { activo: true, ...where } }),
    idsDeObras = obraIdsDeProyectos,
    entradas = entradasDelZip,
    env = process.env
} = {}) => {
    const router = express.Router();
    let ocupado = false;

    const encendida = (req, res, next) => (descargarProduccionEncendida(env) ? next() : res.status(404).json({ success: false, message: 'No existe' }));
    const soloAdministracion = (req, res, next) => (ROLES_DESCARGAN.includes(req.usuario?.rol)
        ? next()
        : res.status(403).json({ success: false, message: 'Solo administración descarga producciones.' }));
    const responder = (res, error, texto) => {
        if (error instanceof ErrorDescarga) return res.status(error.status).json({ success: false, message: error.message });
        console.error('❌ Descargar producciones:', error);
        return res.status(500).json({ success: false, message: texto });
    };

    router.get('/descargas/estado', encendida, verificarSesion, (req, res) => {
        res.json({ success: true, data: { activo: true, puedeDescargar: ROLES_DESCARGAN.includes(req.usuario?.rol), maxObras: MAX_OBRAS } });
    });

    router.get('/descargas/obras', encendida, verificarSesion, soloAdministracion, async (req, res) => {
        try {
            const rango = validarRango(req.query);
            const proyectos = await buscarObras();
            const obras = obrasDelRango(proyectos, rango, await idsDeObras(proyectos.map((p) => p.id)), env);
            res.json({ success: true, data: { obras } });
        } catch (error) {
            responder(res, error, 'No se pudieron leer las obras');
        }
    });

    router.post('/descargas', encendida, verificarSesion, soloAdministracion, async (req, res) => {
        let mia = false;
        const liberar = () => { if (mia) { mia = false; ocupado = false; } };
        // Quien cancela libera el turno en ese momento, sin esperar la lectura de Drive que iba a la mitad
        res.once('close', liberar);
        try {
            const { ids, areas, parte, partes } = validarPedido(req.body ?? {});
            if (ocupado) throw new ErrorDescarga(409, 'Ya se está preparando otra descarga. Espera a que termine.');
            ocupado = mia = true;
            const proyectos = (await buscarObras({ id: ids })).filter(sePuedeDescargar)
                .sort((a, b) => String(fechaDeObra(a)).localeCompare(String(fechaDeObra(b))) || a.nombre.localeCompare(b.nombre, 'es'));
            if (!proyectos.length) throw new ErrorDescarga(404, 'Esas obras ya no están en Planta.');
            const obraIds = await idsDeObras(proyectos.map((p) => p.id));

            const cuenta = {};
            res.status(200).set({
                'Content-Type': 'application/zip',
                'Content-Disposition': 'attachment; filename="producciones-3g.zip"',
                'Cache-Control': 'no-store'
            });
            res.setTimeout(MS_SIN_MOVIMIENTO, () => res.destroy());
            res.flushHeaders();
            await pipeline(escribirZip(entradas({ proyectos, areas, obraIds, parte, partes, cuenta, cancelado: () => res.destroyed })), res);
            console.log(`🗜️ Descargar producciones: ${cuenta.pdf} PDF de ${cuenta.obras} obras (${(cuenta.bytes / 1048576).toFixed(1)} MB)`
                + ` por ${req.usuario?.nombre || req.usuario?.id}${cuenta.faltaron ? ` · ${cuenta.faltaron} sin poder leer` : ''}`);
        } catch (error) {
            // A medio ZIP ya no se puede responder un error: se corta, y el navegador lo marca como descarga fallida
            if (!res.headersSent) responder(res, error, 'No se pudo preparar la descarga');
            else if (!res.destroyed) { console.error('❌ Descargar producciones, a medio ZIP:', error); res.destroy(); }
        } finally {
            liberar();
        }
    });

    return router;
};

export default crearRutasDescargarProduccion;

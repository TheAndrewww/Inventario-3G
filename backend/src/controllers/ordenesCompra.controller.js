// 11-dic-2026 · Compras puede dejar guardada su cantidad y ver la propuesta del barrido.
import { conCorreccionTaller, propuestasDeCompras, quitarPropuesta } from '../services/correccionesTaller.service.js';
import { respetarEdicionesManuales } from '../config/correccionesTaller.js';
import {
  OrdenCompra,
  DetalleOrdenCompra,
  SolicitudCompra,
  Articulo,
  Usuario,
  Proveedor,
  Categoria,
  Ubicacion,
  Movimiento,
  DetalleMovimiento,
  TipoHerramientaRenta,
  ArticuloProveedor,
  AvisoWhatsApp
} from '../models/index.js';
import { Op } from 'sequelize';
import { sequelize } from '../config/database.js';
import { notificarPorRol, crearNotificacion } from './notificaciones.controller.js';
import { isoMexico } from '../utils/revisarConfig.js';

/**
 * Costo con el que se valúa una partida de la orden.
 *
 * El precio de un mismo artículo cambia según a quién se le compre, así que manda el costo
 * pactado con ESE proveedor (`articulos_proveedores`, que se mantiene solo con cada factura
 * que llega) y solo si no hay se usa el del catálogo general. Antes se usaba siempre el del
 * catálogo, que está vacío: de ahí que las órdenes salgan en $0.
 */
export const costoDePartida = async (articulo, proveedorId, transaction = undefined) => {
  if (proveedorId && articulo?.id) {
    const rel = await ArticuloProveedor.findOne({
      where: { articulo_id: articulo.id, proveedor_id: proveedorId },
      transaction
    });
    const delProveedor = parseFloat(rel?.costo_unitario) || 0;
    if (delProveedor > 0) return delProveedor;
  }
  return parseFloat(articulo?.costo_unitario) || 0;
};

import admin from '../config/firebase-admin.js'; // Importar Firebase Admin
import { enviarEmailAprobacion, enviarEmailEstadoOrden, enviarEmailOrdenCancelada, verificarTokenAprobacion, huellaOrden } from '../services/email.service.js';
import { pedirAutorizacionOrden } from '../services/whatsapp.service.js';
import { programarBarridoCompras, consumoDiarioPorArticulo, stockProyectado, siguienteTicket } from '../services/barridoCompras.service.js';
import { migrarArticuloIndividual } from '../utils/autoMigrate.js';
import { religarSolicitudes } from '../services/solicitudesDeOrden.service.js';

// ── B6 · PLA-21: importes de las órdenes según el rol ────────────────────────────────────────────────────────────
// Bandera OC_OCULTA_IMPORTES: apagada (por omisión) todos reciben los importes, como hoy. Encendida (decisión D-7):
//   · administración y compras: todo, con el mismo JSON de hoy (fijo: son quienes editan y aprueban las órdenes);
//   · almacén: solo en Recepción (la lista que pide esa pantalla con ?pantalla=recepcion), como hoy;
//   · diseño, ventas, encargado, operador y cualquier rol nuevo: sin importes.
// Lo de almacén y los demás roles se cambia sin tocar código con OC_IMPORTES_ROLES ("rol=todo|recepcion|nada",
// separados por coma, encima de "almacen=recepcion"; un nivel que no existe se ignora). Sin importes = los montos van
// en null y la respuesta lleva importesOcultos:true; lo demás (artículos, cantidades, proveedor, fechas) sale igual,
// así que el PDF de la orden no cambia. No rehace los roles de Planta (E6 no está aprobada).
const IMPORTES_SIEMPRE = new Set(['administrador', 'compras']);
const NIVELES_IMPORTES = new Set(['todo', 'recepcion', 'nada']);
const sinAcentos = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
export const ocultaImportesEncendida = () => String(process.env.OC_OCULTA_IMPORTES ?? '').trim() === '1';
export const nivelImportes = (rol) => {
  if (IMPORTES_SIEMPRE.has(rol)) return 'todo';
  const niveles = new Map([['almacen', 'recepcion']]);
  for (const par of String(process.env.OC_IMPORTES_ROLES ?? '').split(',')) {
    const [r, n] = par.split('=').map(sinAcentos);
    if (r && NIVELES_IMPORTES.has(n)) niveles.set(r, n);
  }
  return niveles.get(sinAcentos(rol)) || 'nada';
};
// ¿Esta lectura lleva importes? `pantalla` solo cuenta en la lista (Recepción la pide con ?pantalla=recepcion).
export const veImportes = (usuario, pantalla) => {
  if (!ocultaImportesEncendida()) return true;
  const nivel = nivelImportes(usuario?.rol);
  return nivel === 'todo' || (nivel === 'recepcion' && pantalla === 'recepcion');
};
const vaciarCampos = (obj, campos) => {
  if (obj && typeof obj === 'object') for (const c of campos) if (c in obj) obj[c] = null;
  return obj;
};
// Copia de la orden tal como saldría en el JSON, con los montos en null (no agrega campos que no venían).
export const ordenSinImportes = (orden) => {
  if (!orden) return orden;
  const o = JSON.parse(JSON.stringify(orden));
  vaciarCampos(o, ['total_estimado']);
  for (const d of Array.isArray(o.detalles) ? o.detalles : []) {
    vaciarCampos(d, ['costo_unitario', 'subtotal']);
    vaciarCampos(d?.articulo, ['costo_unitario']);
  }
  o.importesOcultos = true;
  return o;
};

/**
 * Crear una nueva orden de compra
 * - Diseñadores, Almacenistas, Compras y Administradores pueden crear órdenes de compra
 * - Las órdenes de compra NO validan stock, ya que son para traer inventario desde proveedores
 * - Se crea en estado 'pendiente_aprobacion' hasta que un administrador la apruebe
 */
/**
 * Un SKU desactivado que se pide en una Orden de Compra se REACTIVA solo (regla del
 * dueño, 3-dic-2026): si se compra, es que se vuelve a usar. Antes la orden se
 * rechazaba con «no existen o están inactivos». Va en la misma transacción que la
 * orden: si la orden falla, el SKU se queda como estaba.
 */
export const reactivarArticulosDeOrden = async (articuloIds, transaction) => {
  const ids = [...new Set((articuloIds || []).map(id => parseInt(id)).filter(Boolean))];
  if (ids.length === 0) return [];
  const apagados = await Articulo.findAll({ where: { id: ids, activo: false }, attributes: ['id', 'nombre'], transaction });
  if (apagados.length === 0) return [];
  // Activación explícita: el hook beforeUpdate la respeta aunque stock_minimo sea 0
  await Articulo.update({ activo: true }, { where: { id: apagados.map(a => a.id) }, transaction });
  console.log(`♻️ Orden de compra reactivó ${apagados.length} SKU(s): ${apagados.map(a => `${a.id} ${a.nombre}`).join(' | ')}`);
  return apagados.map(a => ({ id: a.id, nombre: a.nombre }));
};

export const crearOrdenCompra = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { articulos, proveedor_id, observaciones, fecha_llegada_estimada, consolidar_ordenes } = req.body;
    const usuario_id = req.usuario.id;
    const usuario_rol = req.usuario.rol;

    // Validar que el usuario tiene permisos (diseñador, almacen, compras, admin)
    if (!['diseñador', 'almacen', 'compras', 'administrador'].includes(usuario_rol)) {
      await transaction.rollback();
      return res.status(403).json({
        success: false,
        message: 'No tiene permisos para crear órdenes de compra'
      });
    }

    // Validaciones
    if (!articulos || !Array.isArray(articulos) || articulos.length === 0) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Debe proporcionar al menos un artículo para la orden'
      });
    }

    // Generar ticket_id único
    const fecha = new Date();
    const ddmmyy = fecha.toISOString().slice(2, 10).replace(/-/g, '').match(/.{2}/g).reverse().join('');
    const hhmm = fecha.toTimeString().slice(0, 5).replace(':', '');

    // Obtener contador del día
    const inicioDelDia = new Date(fecha.setHours(0, 0, 0, 0));
    const finDelDia = new Date(fecha.setHours(23, 59, 59, 999));

    const contadorHoy = await OrdenCompra.count({
      where: {
        created_at: {
          [Op.between]: [inicioDelDia, finDelDia]
        }
      }
    });

    const nn = String(contadorHoy + 1).padStart(2, '0');
    const ticket_id = `OC-${ddmmyy}-${hhmm}-${nn}`;

    // Validar que los artículos existen
    const articuloIds = articulos.map(a => a.articulo_id);
    const articulosDB = await Articulo.findAll({
      where: { id: articuloIds },
      transaction
    });

    if (articulosDB.length !== new Set(articuloIds.map(Number)).size) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Uno o más artículos no existen'
      });
    }
    // Los desactivados se reactivan al pedirlos
    await reactivarArticulosDeOrden(articuloIds, transaction);

    // Crear mapa de artículos por ID
    const articulosMap = {};
    articulosDB.forEach(art => {
      articulosMap[art.id] = art;
    });

    // NOTA: Las órdenes de compra NO validan stock porque son para traer inventario
    // desde proveedores externos. A diferencia de los pedidos, aquí NO se verifica
    // disponibilidad de stock actual.

    // Crear la orden de compra
    // Si es administrador, enviar directamente; si no, dejar en pendiente de aprobación
    const estadoInicial = usuario_rol === 'administrador' ? 'enviada' : 'pendiente_aprobacion';

    const ordenCompra = await OrdenCompra.create({
      ticket_id,
      proveedor_id: proveedor_id || null,
      usuario_creador_id: usuario_id,
      estado: estadoInicial,
      total_estimado: 0,
      observaciones: observaciones || null,
      fecha_llegada_estimada: fecha_llegada_estimada || null,
      // Si es admin, marcar como enviada directamente (sin aprobación)
      ...(usuario_rol === 'administrador' && {
        aprobado_por_id: usuario_id,
        fecha_aprobacion: new Date(),
        fecha_envio: new Date()
      })
    }, { transaction });

    // Calcular total estimado
    let totalEstimado = 0;

    // Crear detalles de la orden
    const detalles = [];
    for (const item of articulos) {
      const articulo = articulosMap[item.articulo_id];
      const cantidad = parseFloat(item.cantidad);
      const costo = item.costo_unitario ? parseFloat(item.costo_unitario) : await costoDePartida(articulo, ordenCompra.proveedor_id, transaction);
      const subtotal = cantidad * costo;

      totalEstimado += subtotal;

      detalles.push({
        orden_compra_id: ordenCompra.id,
        articulo_id: item.articulo_id,
        cantidad_solicitada: cantidad,
        cantidad_recibida: 0,
        costo_unitario: costo,
        subtotal: subtotal,
        observaciones: item.observaciones || null
      });
    }

    await DetalleOrdenCompra.bulkCreate(detalles, { transaction });

    // Actualizar total estimado de la orden
    ordenCompra.total_estimado = totalEstimado;
    await ordenCompra.save({ transaction });

    // Cancelar solicitudes pendientes que tengan los mismos artículos de esta orden
    const articulos_ids = articulos.map(a => parseInt(a.articulo_id));
    await cancelarSolicitudesPorOrdenCreada(articulos_ids, ordenCompra.id, ticket_id, transaction);

    // CONSOLIDACIÓN: Si el admin especificó órdenes a consolidar, eliminar artículos duplicados
    if (consolidar_ordenes && Array.isArray(consolidar_ordenes) && consolidar_ordenes.length > 0) {
      console.log(`🔄 Consolidando artículos de ${consolidar_ordenes.length} órdenes anteriores...`);

      // Crear set de articulo_ids de la nueva orden
      const articulosNuevos = new Set(articulos.map(a => a.articulo_id));

      for (const ordenIdAntigua of consolidar_ordenes) {
        // Eliminar detalles de artículos que están en la nueva orden
        await DetalleOrdenCompra.destroy({
          where: {
            orden_compra_id: ordenIdAntigua,
            articulo_id: { [Op.in]: Array.from(articulosNuevos) }
          },
          transaction
        });

        // Verificar si la orden antigua quedó sin detalles
        const detallesRestantes = await DetalleOrdenCompra.count({
          where: { orden_compra_id: ordenIdAntigua },
          transaction
        });

        // Si no quedan detalles, eliminar la orden completa
        if (detallesRestantes === 0) {
          await OrdenCompra.destroy({
            where: { id: ordenIdAntigua },
            transaction
          });
          console.log(`   ✅ Orden ${ordenIdAntigua} eliminada (sin artículos restantes)`);
        } else {
          console.log(`   ℹ️  Orden ${ordenIdAntigua} mantiene ${detallesRestantes} artículo(s)`);
        }
      }
    }

    await transaction.commit();

    // Obtener la orden completa con sus relaciones
    const ordenCompleta = await OrdenCompra.findByPk(ordenCompra.id, {
      include: [
        {
          model: Usuario,
          as: 'creador',
          attributes: ['id', 'nombre', 'email', 'rol']
        },
        {
          model: Proveedor,
          as: 'proveedor',
          attributes: ['id', 'nombre', 'contacto', 'telefono', 'email']
        },
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [
            {
              model: Articulo,
              as: 'articulo',
              include: [
                { model: Categoria, as: 'categoria' },
                { model: Ubicacion, as: 'ubicacion' }
              ]
            }
          ]
        }
      ]
    });

    // Notificar a admins solo si no es administrador el creador (necesita aprobación)
    if (usuario_rol !== 'administrador') {
      try {
        await notificarPorRol({
          roles: ['administrador'],
          tipo: 'orden_compra_creada',
          titulo: '🔔 Orden de compra pendiente de aprobación',
          mensaje: `${req.usuario.nombre} creó la orden ${ticket_id} por $${totalEstimado.toFixed(2)} y requiere tu aprobación`,
          url: `/ordenes-compra`,
          datos_adicionales: {
            orden_id: ordenCompra.id,
            ticket_id: ticket_id,
            creador: req.usuario.nombre,
            total: totalEstimado
          }
        });
      } catch (notifError) {
        console.error('Error al enviar notificación:', notifError);
      }

      // Enviar email de aprobación a admins (fire-and-forget, no bloquear respuesta)
      enviarEmailAprobacion(ordenCompleta).catch(e => console.error('Error al enviar email:', e.message));
      // Y al grupo de Compras, para que la autoricen con una reacción sin esperar al correo
      pedirAutorizacionOrden(ordenCompleta).catch(e => console.error('Error al encolar autorización:', e.message));
    } else {
      console.log(`✅ Orden ${ticket_id} creada por administrador - enviada directamente (sin aprobación)`);

      // Enviar email con PDF a usuarios de compras (fire-and-forget)
      enviarEmailEstadoOrden(ordenCompleta, 'aprobada', null, req.usuario.nombre).catch(e => {
        console.error('❌ [crearOrdenCompra] Error al enviar email a compras:', e.message);
        console.error('   Stack:', e.stack);
      });
    }

    res.status(201).json({
      success: true,
      message: 'Orden de compra creada exitosamente',
      data: {
        orden: ordenCompleta
      }
    });

  } catch (error) {
    // Solo hacer rollback si la transacción aún no fue commiteada
    if (transaction && !transaction.finished) {
      await transaction.rollback();
    }
    console.error('Error al crear orden de compra:', error);
    res.status(500).json({
      success: false,
      message: 'Error al crear la orden de compra',
      error: error.message
    });
  }
};

/**
 * Listar todas las órdenes de compra
 */
export const listarOrdenesCompra = async (req, res) => {
  try {
    // Ejecutar limpieza de órdenes viejas antes de listar
    // D6 · PLA-18: con CANCELACION_PROGRAMADA la limpieza ya no corre al abrir la lista (corre a las 8:15, con aviso).
    if (!cancelacionProgramadaEncendida()) await anularOrdenesViejas();

    const {
      estado,
      proveedor_id,
      fecha_inicio,
      fecha_fin,
      page = 1,
      limit = 50
    } = req.query;

    const offset = (parseInt(page) - 1) * parseInt(limit);

    // Construir filtros
    const where = {};

    if (estado) where.estado = estado;
    if (proveedor_id) where.proveedor_id = parseInt(proveedor_id);
    if (fecha_inicio || fecha_fin) {
      where.created_at = {};
      if (fecha_inicio) where.created_at[Op.gte] = new Date(fecha_inicio);
      if (fecha_fin) where.created_at[Op.lte] = new Date(fecha_fin);
    }

    const { count, rows: ordenes } = await OrdenCompra.findAndCountAll({
      where,
      include: [
        {
          model: Usuario,
          as: 'creador',
          attributes: ['id', 'nombre', 'email', 'rol']
        },
        {
          model: Proveedor,
          as: 'proveedor',
          attributes: ['id', 'nombre']
        },
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [
            {
              model: Articulo,
              as: 'articulo',
              attributes: ['id', 'codigo_ean13', 'nombre', 'unidad']
            }
          ]
        }
      ],
      order: [['created_at', 'DESC']],
      limit: parseInt(limit),
      offset
    });

    // B6 · PLA-21: sin importes para quien no debe verlos (con la bandera apagada, siempre `true`: el JSON de hoy)
    const conImportes = veImportes(req.usuario, req.query.pantalla);

    res.status(200).json({
      success: true,
      data: {
        ordenes: conImportes ? ordenes : ordenes.map(ordenSinImportes),
        paginacion: {
          total: count,
          pagina_actual: parseInt(page),
          total_paginas: Math.ceil(count / parseInt(limit)),
          por_pagina: parseInt(limit)
        },
        ...(conImportes ? {} : { importesOcultos: true })
      }
    });

  } catch (error) {
    console.error('Error al listar órdenes de compra:', error);
    res.status(500).json({
      success: false,
      message: 'Error al obtener la lista de órdenes de compra',
      error: error.message
    });
  }
};

/**
 * Obtener una orden de compra por ID
 */
export const obtenerOrdenCompra = async (req, res) => {
  try {
    const { id } = req.params;

    const orden = await OrdenCompra.findByPk(id, {
      include: [
        {
          model: Usuario,
          as: 'creador',
          attributes: ['id', 'nombre', 'email', 'rol', 'puesto']
        },
        {
          model: Proveedor,
          as: 'proveedor'
        },
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [
            {
              model: Articulo,
              as: 'articulo',
              include: [
                { model: Categoria, as: 'categoria' },
                { model: Ubicacion, as: 'ubicacion' }
              ]
            }
          ]
        },
        {
          model: SolicitudCompra,
          as: 'solicitudes_origen',
          include: [
            {
              model: Articulo,
              as: 'articulo',
              attributes: ['id', 'nombre', 'unidad']
            }
          ]
        }
      ]
    });

    if (!orden) {
      return res.status(404).json({
        success: false,
        message: 'Orden de compra no encontrada'
      });
    }

    // B6 · PLA-21: el detalle no es Recepción (almacén lo recibe sin importes con la bandera encendida)
    res.status(200).json({
      success: true,
      data: veImportes(req.usuario) ? { orden } : { orden: ordenSinImportes(orden), importesOcultos: true }
    });

  } catch (error) {
    console.error('Error al obtener orden de compra:', error);
    res.status(500).json({
      success: false,
      message: 'Error al obtener la orden de compra',
      error: error.message
    });
  }
};

/**
 * Función auxiliar: Cancelar solicitudes obsoletas (stock_actual >= stock_minimo)
 * Se ejecuta automáticamente antes de listar solicitudes y cuando se actualiza stock
 */
export const cancelarSolicitudesObsoletas = async (articulo_id = null, transaction = null) => {
  try {
    console.log('🔄 Verificando solicitudes obsoletas...');

    // Construir condición WHERE
    const where = {
      estado: 'pendiente'
    };

    // Si se especifica un artículo, solo revisar ese
    if (articulo_id) {
      where.articulo_id = articulo_id;
    }

    // Buscar solicitudes pendientes
    const solicitudes = await SolicitudCompra.findAll({
      where,
      include: [
        {
          model: Articulo,
          as: 'articulo',
          attributes: ['id', 'nombre', 'stock_actual', 'stock_minimo', 'unidad']
        }
      ],
      transaction
    });

    let canceladas = 0;

    // El barrido pide con el stock PROYECTADO (consumo de los próximos días):
    // una solicitud solo sobra si aun descontando ese consumo se cumple el mínimo.
    let consumo = new Map();
    try {
      consumo = await consumoDiarioPorArticulo(solicitudes.map(s => s.articulo_id));
    } catch (e) {
      console.log('⚠️ No se pudo calcular el consumo para las obsoletas:', e.message);
    }

    for (const solicitud of solicitudes) {
      const articulo = solicitud.articulo;

      // Verificar si el stock proyectado ya está por encima o igual al mínimo
      if (articulo && stockProyectado(articulo.stock_actual, consumo.get(articulo.id)) >= parseFloat(articulo.stock_minimo)) {
        // Cancelar automáticamente esta solicitud
        await solicitud.update({
          estado: 'cancelada',
          observaciones: `[Cancelada automáticamente] El stock actual (${articulo.stock_actual} ${articulo.unidad}) ya cumple con el mínimo requerido (${articulo.stock_minimo} ${articulo.unidad}). Solicitud ya no necesaria.`
        }, { transaction });

        console.log(`   ✅ Solicitud ${solicitud.ticket_id} cancelada: ${articulo.nombre} tiene ${articulo.stock_actual} >= ${articulo.stock_minimo}`);
        canceladas++;
      }
    }

    if (canceladas > 0) {
      console.log(`✅ Se cancelaron ${canceladas} solicitud(es) obsoleta(s)`);
    } else {
      console.log('✓ No hay solicitudes obsoletas que cancelar');
    }

    return canceladas;
  } catch (error) {
    console.error('❌ Error al cancelar solicitudes obsoletas:', error.message);
    return 0;
  }
};

/**
 * Función auxiliar: Cancelar solicitudes pendientes cuando se crea una orden con esos artículos
 * Se ejecuta automáticamente al crear órdenes de compra
 */
export const cancelarSolicitudesPorOrdenCreada = async (articulos_ids, orden_compra_id, orden_ticket_id, transaction = null) => {
  try {
    if (!articulos_ids || articulos_ids.length === 0) {
      return 0;
    }

    console.log(`🔄 [cancelarSolicitudesPorOrdenCreada] Verificando solicitudes pendientes para orden ${orden_ticket_id}`);
    console.log(`   Artículo IDs a buscar: [${articulos_ids.join(', ')}]`);

    // Buscar solicitudes pendientes para estos artículos
    const solicitudes = await SolicitudCompra.findAll({
      where: {
        articulo_id: { [Op.in]: articulos_ids },
        estado: 'pendiente'
      },
      include: [
        {
          model: Articulo,
          as: 'articulo',
          attributes: ['id', 'nombre', 'unidad']
        }
      ],
      transaction
    });

    console.log(`   📋 Solicitudes pendientes encontradas: ${solicitudes.length}`);

    let canceladas = 0;

    for (const solicitud of solicitudes) {
      // Cancelar la solicitud y asociarla con la orden de compra
      await solicitud.update({
        estado: 'cancelada',
        orden_compra_id: orden_compra_id,
        observaciones: `[Cancelada automáticamente] Ya existe orden de compra ${orden_ticket_id} que incluye este artículo. La solicitud fue atendida mediante la orden.`
      }, { transaction });

      console.log(`   ✅ Solicitud ${solicitud.ticket_id} cancelada: ${solicitud.articulo?.nombre} ya está en orden ${orden_ticket_id}`);
      canceladas++;
    }

    if (canceladas > 0) {
      console.log(`✅ [cancelarSolicitudesPorOrdenCreada] Se cancelaron ${canceladas} solicitud(es) porque ya están en la orden ${orden_ticket_id}`);
    } else {
      console.log(`ℹ️  [cancelarSolicitudesPorOrdenCreada] No hay solicitudes pendientes para los artículos de la orden ${orden_ticket_id}`);
      console.log(`   (Buscando solicitudes con estado='pendiente' y articulo_id en [${articulos_ids.join(', ')}])`);
    }

    return canceladas;
  } catch (error) {
    console.error('❌ Error al cancelar solicitudes por orden creada:', error.message);
    return 0;
  }
};

/**
 * Anula UNA orden por antigüedad y regresa sus solicitudes a pendiente. Lo usan la regla de siempre (al abrir la lista)
 * y la cancelación programada (D6 · PLA-18): mismo texto, mismas solicitudes revertidas.
 * @returns {Promise<boolean>} true si se anuló
 */
const anularOrdenPorAntiguedad = async (orden, diasTranscurridos) => {
  const transaction = await sequelize.transaction();

  try {
    // Anular la orden
    await orden.update({
      estado: 'cancelada',
      observaciones: `${orden.observaciones || ''}\n\n[Anulada automáticamente] Orden con más de 3 días (${diasTranscurridos} días) sin aprobación. Las solicitudes fueron revertidas a pendiente.`.trim()
    }, { transaction });

    // Revertir solicitudes asociadas a pendiente
    if (orden.solicitudes_origen && orden.solicitudes_origen.length > 0) {
      await SolicitudCompra.update(
        {
          estado: 'pendiente',
          orden_compra_id: null,
          observaciones: `[Revertida automáticamente] La orden ${orden.ticket_id} fue anulada por antigüedad (${diasTranscurridos} días sin aprobación).`
        },
        {
          where: {
            orden_compra_id: orden.id,
            estado: { [Op.in]: ['en_orden', 'cancelada'] }
          },
          transaction
        }
      );

      console.log(`   ✅ Orden ${orden.ticket_id} anulada (${diasTranscurridos} días) - ${orden.solicitudes_origen.length} solicitud(es) revertida(s)`);
    } else {
      console.log(`   ✅ Orden ${orden.ticket_id} anulada (${diasTranscurridos} días) - sin solicitudes asociadas`);
    }

    await transaction.commit();
    return true;
  } catch (error) {
    await transaction.rollback();
    console.error(`   ❌ Error al anular orden ${orden.ticket_id}:`, error.message);
    return false;
  }
};

/**
 * Función auxiliar: Anular órdenes viejas (más de 3 días) en estado pendiente_aprobacion o rechazada
 * Revierte los artículos a solicitudes pendientes automáticamente
 */
export const anularOrdenesViejas = async () => {
  try {
    console.log('🔄 [anularOrdenesViejas] Buscando órdenes viejas para anular...');

    // Calcular fecha límite (hace 3 días)
    const fechaLimite = new Date();
    fechaLimite.setDate(fechaLimite.getDate() - 3);

    // Buscar órdenes pendientes o rechazadas con más de 3 días
    const ordenesViejas = await OrdenCompra.findAll({
      where: {
        estado: { [Op.in]: ['pendiente_aprobacion', 'rechazada'] },
        fecha_creacion: { [Op.lt]: fechaLimite }
      },
      include: [
        {
          model: SolicitudCompra,
          as: 'solicitudes_origen',
          attributes: ['id', 'ticket_id', 'articulo_id', 'cantidad_solicitada']
        },
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [{
            model: Articulo,
            as: 'articulo',
            attributes: ['id', 'nombre']
          }]
        }
      ]
    });

    if (ordenesViejas.length === 0) {
      console.log('   ✓ No hay órdenes viejas para anular');
      return 0;
    }

    console.log(`   📋 Encontradas ${ordenesViejas.length} orden(es) vieja(s) (más de 3 días en pendiente/rechazada)`);

    let anuladas = 0;

    for (const orden of ordenesViejas) {
      const diasTranscurridos = Math.floor((new Date() - new Date(orden.fecha_creacion)) / (1000 * 60 * 60 * 24));
      if (await anularOrdenPorAntiguedad(orden, diasTranscurridos)) anuladas++;
    }

    if (anuladas > 0) {
      console.log(`✅ [anularOrdenesViejas] Se anularon ${anuladas} orden(es) vieja(s)`);
    }

    return anuladas;
  } catch (error) {
    console.error('❌ [anularOrdenesViejas] Error:', error.message);
    return 0;
  }
};

// ── D6 · PLA-18: cancelación programada de las órdenes viejas ────────────────────────────────────────────────────
// Bandera CANCELACION_PROGRAMADA (apagada por omisión = como hoy: anularOrdenesViejas() corre al abrir la lista de
// órdenes y la de solicitudes). Encendida: las listas ya no cancelan nada y la regla corre en una tarea a las 8:15 de
// lunes a sábado (cronJobs.js). La regla es la misma: pendiente de aprobación o rechazada con más de 3 días. Lo que
// cambia es que nadie se entera tarde: un día antes se avisa en el grupo Compras (WhatsApp, por la cola de siempre) y
// una orden solo se cancela si ya se avisó en una corrida anterior (así ni la primera corrida cancela sin aviso).
// La regla usa la fecha de alta de la orden (created_at). OJO: la de siempre pregunta por `fecha_creacion`, una
// columna que el modelo no tiene; en una base sin esa columna la consulta falla y hoy no cancela nada (ver el ensayo).
export const ESTADOS_CANCELABLES = ['pendiente_aprobacion', 'rechazada'];
const DIAS_CANCELACION = 3;
const DIA_MS = 24 * 60 * 60 * 1000;
const HORA_CANCELACION = { h: 8, m: 15 }; // la misma de cronJobs.js (cancelacionProgramadaDiaria)
export const cancelacionProgramadaEncendida = () =>
  ['1', 'true', 'si', 'sí', 'on'].includes(String(process.env.CANCELACION_PROGRAMADA ?? '').trim().toLowerCase());

const fechaMX = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(d);
const fechaLargaMX = (d) => new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', day: 'numeric', month: 'long' }).format(d);

/** La siguiente corrida de la tarea (8:15 de México, lunes a sábado) después de `ahora`. */
export const siguienteCorridaCancelacion = (ahora = new Date()) => {
  for (let i = 0; i <= 8; i++) {
    const dia = fechaMX(new Date(ahora.getTime() + i * DIA_MS));
    // México no tiene horario de verano desde 2022: UTC-6 todo el año.
    const t = new Date(`${dia}T${String(HORA_CANCELACION.h).padStart(2, '0')}:${String(HORA_CANCELACION.m).padStart(2, '0')}:00-06:00`);
    if (t > ahora && t.getUTCDay() !== 0) return t;
  }
  return null;
};

const fichaOrden = (o, ahora) => ({
  folio: o.ticket_id,
  estado: o.estado,
  proveedor: o.proveedor?.nombre || null,
  creada: o.created_at ? isoMexico(new Date(o.created_at)) : null,
  dias: o.created_at ? Math.floor((ahora - new Date(o.created_at)) / DIA_MS) : null,
  avisada: o.cancelacion_avisada_at ? isoMexico(new Date(o.cancelacion_avisada_at)) : null
});

/**
 * La tarea de las 8:15. Con `ensayo` no escribe nada: dice qué cancelaría y a cuáles avisaría ahora (para revisarlo
 * contra datos reales antes de encender la bandera).
 * @returns {{ ensayo, ahora, siguienteCorrida, seCancelan: [], seAvisan: [], esperan: [], aviso: string|null }}
 */
export const cancelacionProgramadaOrdenes = async ({ ensayo = false, ahora = new Date() } = {}) => {
  const limite = new Date(ahora.getTime() - DIAS_CANCELACION * DIA_MS);
  const siguiente = siguienteCorridaCancelacion(ahora);
  const limiteManana = siguiente ? new Date(siguiente.getTime() - DIAS_CANCELACION * DIA_MS) : limite;

  const ordenes = await OrdenCompra.findAll({
    where: { estado: { [Op.in]: ESTADOS_CANCELABLES }, created_at: { [Op.lt]: limiteManana } },
    include: [
      { model: SolicitudCompra, as: 'solicitudes_origen', attributes: ['id', 'ticket_id', 'articulo_id', 'cantidad_solicitada'] },
      { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'], required: false }
    ],
    order: [['created_at', 'ASC'], ['id', 'ASC']]
  });
  // La marca del aviso vive en una columna que no está en el modelo (el JSON de las órdenes no cambia).
  const avisadas = new Map();
  if (ordenes.length) {
    const [filas] = await sequelize.query(
      'SELECT id, cancelacion_avisada_at FROM ordenes_compra WHERE id IN (:ids)',
      { replacements: { ids: ordenes.map((o) => o.id) } }
    );
    for (const f of filas) if (f.cancelacion_avisada_at) avisadas.set(f.id, new Date(f.cancelacion_avisada_at));
  }
  for (const o of ordenes) o.cancelacion_avisada_at = avisadas.get(o.id) || null;

  const seCancelan = []; const seAvisan = []; const esperan = [];
  for (const o of ordenes) {
    const vencida = new Date(o.created_at) < limite;
    // El aviso vale si la orden no se movió después (si se editó o se volvió a pedir, se avisa otra vez).
    const marca = avisadas.get(o.id);
    const avisada = marca && !(o.updated_at && new Date(o.updated_at) > marca) ? marca : null;
    // Se cancela solo si ya se avisó en una corrida anterior (al menos 12 h antes).
    if (vencida && avisada && ahora - avisada >= 12 * 60 * 60 * 1000) seCancelan.push(o);
    else if (!avisada) seAvisan.push(o);
    else esperan.push(o);
  }

  const manana = siguiente && fechaMX(siguiente) === fechaMX(new Date(ahora.getTime() + DIA_MS));
  const hoy = siguiente && fechaMX(siguiente) === fechaMX(ahora); // solo si se corre a mano antes de las 8:15
  const cuando = !siguiente ? 'En la siguiente corrida' : hoy ? 'Hoy' : manana ? 'Mañana' : `El ${new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', weekday: 'long' }).format(siguiente)}`;
  const aviso = seAvisan.length ? [
    `⏰ *Órdenes de compra que se cancelan ${cuando.toLowerCase()}*`,
    `${cuando} a las 8:15 se cancelan solas si nadie las autoriza, y su material regresa a Solicitudes de compra:`,
    '',
    ...seAvisan.map((o) => `• ${o.ticket_id} · ${o.proveedor?.nombre || 'Sin proveedor'} · ${o.estado === 'rechazada' ? 'rechazada' : 'por autorizar'} desde el ${fechaLargaMX(new Date(o.created_at))}`)
  ].join('\n') : null;

  const resultado = {
    ensayo, ahora: isoMexico(ahora), siguienteCorrida: siguiente ? isoMexico(siguiente) : null,
    seCancelan: seCancelan.map((o) => fichaOrden(o, ahora)),
    seAvisan: seAvisan.map((o) => fichaOrden(o, ahora)),
    esperan: esperan.map((o) => fichaOrden(o, ahora)),
    aviso
  };
  if (ensayo) return resultado;

  let canceladas = 0;
  for (const o of seCancelan) {
    if (await anularOrdenPorAntiguedad(o, Math.floor((ahora - new Date(o.created_at)) / DIA_MS))) canceladas++;
  }
  let encoladas = 0;
  if (aviso) {
    const { enviarWhatsApp } = await import('../services/whatsapp.service.js');
    // Solo cuenta como avisada si el aviso sí quedó en la cola de Compras (sin puente o con error, se avisa mañana).
    if (await enviarWhatsApp(aviso, 'compras')) {
      await sequelize.query('UPDATE ordenes_compra SET cancelacion_avisada_at = :ahora WHERE id IN (:ids)', {
        replacements: { ahora, ids: seAvisan.map((o) => o.id) }
      });
      encoladas = seAvisan.length;
    } else {
      console.warn('[cancelacion-programada] el aviso a Compras no se encoló: esas órdenes no se cancelan hasta avisar');
    }
  }
  console.log(`[cancelacion-programada] ${canceladas} orden(es) cancelada(s), ${encoladas} avisada(s) para la siguiente corrida`);
  return { ...resultado, canceladas };
};

/**
 * Ensayo (solo lectura) para Dirección: qué haría hoy la tarea y qué hace la regla de siempre en esta base.
 */
export const ensayoCancelacionProgramada = async ({ ahora = new Date() } = {}) => {
  const plan = await cancelacionProgramadaOrdenes({ ensayo: true, ahora });
  const [col] = await sequelize.query(
    "SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_name = 'ordenes_compra' AND column_name = 'fecha_creacion'"
  );
  const reglaFunciona = (col[0]?.n || 0) > 0;
  const limite = new Date(ahora.getTime() - DIAS_CANCELACION * DIA_MS);
  const vencidas = await OrdenCompra.findAll({
    where: { estado: { [Op.in]: ESTADOS_CANCELABLES }, created_at: { [Op.lt]: limite } },
    include: [{ model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'], required: false }],
    order: [['created_at', 'ASC'], ['id', 'ASC']]
  });
  return {
    ...plan,
    bandera: { CANCELACION_PROGRAMADA: cancelacionProgramadaEncendida() },
    criterio: `Pendiente de aprobación o rechazada con más de ${DIAS_CANCELACION} días; se cancela en la corrida de las 8:15 (lunes a sábado) después de avisar en Compras en una corrida anterior.`,
    reglaDeHoy: {
      funciona: reglaFunciona,
      nota: reglaFunciona
        ? 'La regla de siempre (al abrir la lista) encuentra su columna: hoy cancela las órdenes vencidas en cuanto alguien abre Órdenes o Solicitudes.'
        : 'La regla de siempre pregunta por la columna fecha_creacion, que esta base no tiene: la consulta falla y hoy no cancela nada. Al encender CANCELACION_PROGRAMADA se empiezan a cancelar las órdenes vencidas (después del aviso).',
      vencidasHoy: vencidas.map((o) => fichaOrden(o, ahora))
    }
  };
};

/**
 * Función auxiliar: Cancelar solicitudes pendientes que ya tienen órdenes de compra existentes
 * Revisa todas las solicitudes pendientes y las cancela si ya existe una orden con ese artículo
 */
export const cancelarSolicitudesConOrdenesExistentes = async () => {
  try {
    console.log('🔄 [cancelarSolicitudesConOrdenesExistentes] Buscando solicitudes pendientes con órdenes existentes...');

    // Buscar todas las solicitudes pendientes
    const solicitudesPendientes = await SolicitudCompra.findAll({
      where: { estado: 'pendiente' },
      include: [
        {
          model: Articulo,
          as: 'articulo',
          attributes: ['id', 'nombre', 'unidad']
        }
      ]
    });

    if (solicitudesPendientes.length === 0) {
      console.log('   ✓ No hay solicitudes pendientes para revisar');
      return 0;
    }

    console.log(`   📋 Revisando ${solicitudesPendientes.length} solicitud(es) pendiente(s)...`);

    let canceladas = 0;

    for (const solicitud of solicitudesPendientes) {
      // Buscar si existe alguna orden de compra ACTIVA (aún sin recibir) con este artículo.
      // Solo las órdenes en proceso bloquean una nueva solicitud; las órdenes ya
      // recibidas son compras del pasado y NO deben impedir reponer stock otra vez.
      const ordenExistente = await OrdenCompra.findOne({
        where: {
          estado: {
            [Op.in]: ['pendiente_aprobacion', 'borrador', 'enviada', 'parcial']
          }
        },
        include: [
          {
            model: DetalleOrdenCompra,
            as: 'detalles',
            where: {
              articulo_id: solicitud.articulo_id
            },
            required: true
          }
        ]
      });

      if (ordenExistente) {
        await solicitud.update({
          estado: 'cancelada',
          orden_compra_id: ordenExistente.id,
          observaciones: `[Cancelada automáticamente] Ya existe orden de compra ${ordenExistente.ticket_id} que incluye este artículo. La solicitud fue atendida mediante la orden.`
        });

        console.log(`   ✅ Solicitud ${solicitud.ticket_id} cancelada: ${solicitud.articulo?.nombre} ya está en orden ${ordenExistente.ticket_id}`);
        canceladas++;
      }
    }

    if (canceladas > 0) {
      console.log(`✅ [cancelarSolicitudesConOrdenesExistentes] Se cancelaron ${canceladas} solicitud(es) que ya tenían órdenes existentes`);
    } else {
      console.log(`   ✓ No hay solicitudes pendientes con órdenes existentes`);
    }

    return canceladas;
  } catch (error) {
    console.error('❌ [cancelarSolicitudesConOrdenesExistentes] Error:', error.message);
    return 0;
  }
};

/**
 * Función auxiliar: Cerrar solicitudes 'en_orden' cuya orden ya fue recibida.
 * Auto-corrige datos históricos: antes estas solicitudes quedaban en 'en_orden'
 * para siempre, lo que ocultaba su artículo del listado de bajo stock.
 */
export const completarSolicitudesDeOrdenesRecibidas = async () => {
  try {
    const solicitudesEnOrden = await SolicitudCompra.findAll({
      where: { estado: 'en_orden' },
      include: [{ model: OrdenCompra, as: 'ordenCompra', attributes: ['id', 'estado'], required: true }]
    });

    const idsACompletar = solicitudesEnOrden
      .filter(sol => sol.ordenCompra && sol.ordenCompra.estado === 'recibida')
      .map(sol => sol.id);

    if (idsACompletar.length === 0) return 0;

    await SolicitudCompra.update(
      { estado: 'completada' },
      { where: { id: idsACompletar } }
    );
    console.log(`✅ [completarSolicitudesDeOrdenesRecibidas] ${idsACompletar.length} solicitud(es) cerradas (orden ya recibida)`);
    return idsACompletar.length;
  } catch (error) {
    console.error('❌ [completarSolicitudesDeOrdenesRecibidas] Error:', error.message);
    return 0;
  }
};

/**
 * Listar todas las solicitudes de compra
 * - Ejecuta limpieza automática de solicitudes obsoletas antes de listar
 */
export const listarSolicitudesCompra = async (req, res) => {
  try {
    // Ejecutar limpieza de órdenes viejas (esto también revierte sus solicitudes)
    // D6 · PLA-18: con CANCELACION_PROGRAMADA ya no corre al abrir la lista (error 4): corre a las 8:15, con aviso.
    if (!cancelacionProgramadaEncendida()) await anularOrdenesViejas();

    // Ejecutar limpieza de solicitudes obsoletas antes de listar
    await cancelarSolicitudesObsoletas();

    // Cerrar solicitudes cuyas órdenes ya fueron recibidas (en_orden -> completada)
    await completarSolicitudesDeOrdenesRecibidas();

    // Ejecutar limpieza de solicitudes que ya tienen órdenes existentes
    await cancelarSolicitudesConOrdenesExistentes();

    const {
      estado,
      prioridad,
      articulo_id,
      page = 1,
      limit = 50
    } = req.query;

    const offset = (parseInt(page) - 1) * parseInt(limit);

    // Construir filtros
    const where = {};

    if (estado) where.estado = estado;
    if (prioridad) where.prioridad = prioridad;
    if (articulo_id) where.articulo_id = parseInt(articulo_id);

    const { count, rows: solicitudes } = await SolicitudCompra.findAndCountAll({
      where,
      include: [
        {
          model: Articulo,
          as: 'articulo',
          include: [
            { model: Categoria, as: 'categoria' },
            { model: Proveedor, as: 'proveedor' },
            {
              model: Proveedor,
              as: 'proveedores',
              through: { attributes: ['es_preferido', 'costo_unitario'] },
              required: false
            },
            {
              model: TipoHerramientaRenta,
              as: 'tipo_herramienta_migrado',
              required: false,
              include: [
                {
                  model: Proveedor,
                  as: 'proveedor',
                  required: false
                }
              ]
            }
          ]
        },
        {
          model: Usuario,
          as: 'solicitante',
          attributes: ['id', 'nombre', 'email', 'rol']
        },
        {
          model: Movimiento,
          as: 'pedidoOrigen',
          attributes: ['id', 'ticket_id', 'tipo']
        },
        {
          model: OrdenCompra,
          as: 'ordenCompra',
          attributes: ['id', 'ticket_id', 'estado']
        }
      ],
      order: [
        ['prioridad', 'DESC'],
        ['created_at', 'DESC']
      ],
      limit: parseInt(limit),
      offset
    });

    // 11-dic-2026 · Las propuestas aparecen junto a la solicitud que se conserva.
    const conCorrecciones = respetarEdicionesManuales();
    const propuestas = conCorrecciones ? await propuestasDeCompras(solicitudes.map(s => s.id)) : null;
    res.status(200).json({
      success: true,
      data: {
        solicitudes: propuestas ? solicitudes.map(s => ({
          ...s.toJSON(), propuestaBarrido: propuestas.get(s.id) ?? null
        })) : solicitudes,
        ...(conCorrecciones ? { guardarCantidadManual: true } : {}),
        paginacion: {
          total: count,
          pagina_actual: parseInt(page),
          total_paginas: Math.ceil(count / parseInt(limit)),
          por_pagina: parseInt(limit)
        }
      }
    });

  } catch (error) {
    console.error('Error al listar solicitudes de compra:', error);
    res.status(500).json({
      success: false,
      message: 'Error al obtener la lista de solicitudes de compra',
      error: error.message
    });
  }
};

// 11-dic-2026 · Guardar una edición explícita mientras la solicitud sigue pendiente.
export const guardarCantidadSolicitud = async (req, res) => {
  if (!respetarEdicionesManuales()) return res.status(404).json({ success: false, message: 'Ruta no disponible.' });
  const id = Number(req.params.id);
  const texto = String(req.body?.cantidad ?? '');
  const cantidad = Number(texto);
  if (!Number.isSafeInteger(id) || id < 1 || !/^\d{1,8}(?:\.\d{1,2})?$/.test(texto) || cantidad <= 0) {
    return res.status(400).json({ success: false, message: 'Escribe una cantidad mayor a cero, con hasta dos decimales.' });
  }
  try {
    const guardada = await conCorreccionTaller('cantidad', id, async (registro, transaction) => {
      const solicitud = await SolicitudCompra.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (solicitud?.estado !== 'pendiente') return false;
      const anterior = Number(solicitud.cantidad_solicitada);
      if (anterior !== cantidad) {
        await solicitud.update({ cantidad_solicitada: cantidad }, { transaction });
        registro.manual = { quien: req.usuario.id, fecha: new Date().toISOString(), anterior, cantidad };
        quitarPropuesta(registro, 'barrido');
      }
      return true;
    });
    if (!guardada) return res.status(409).json({ success: false, message: 'La solicitud ya no está pendiente.' });
    return res.json({ success: true, data: { cantidad } });
  } catch (error) {
    console.error('Error al guardar la cantidad solicitada:', error.message);
    return res.status(500).json({ success: false, message: 'No se pudo guardar la cantidad solicitada.' });
  }
};

/**
 * Enviar orden de compra al proveedor (cambiar estado a "enviada")
 */
export const enviarOrdenCompra = async (req, res) => {
  try {
    const { id } = req.params;

    const orden = await OrdenCompra.findByPk(id);

    if (!orden) {
      return res.status(404).json({
        success: false,
        message: 'Orden de compra no encontrada'
      });
    }

    // Nota: Las órdenes ahora van directamente de pendiente_aprobacion a enviada al aprobar
    // Esta función se mantiene por compatibilidad pero ya no se usa en el flujo normal
    if (orden.estado === 'pendiente_aprobacion') {
      return res.status(400).json({
        success: false,
        message: 'La orden debe ser aprobada primero. Las órdenes aprobadas se marcan automáticamente como enviadas.'
      });
    }

    // Permitir "reenviar" órdenes que ya están enviadas (actualizar fecha de envío)
    orden.fecha_envio = new Date();
    await orden.save();

    res.status(200).json({
      success: true,
      message: 'Orden de compra enviada al proveedor',
      data: { orden }
    });

  } catch (error) {
    console.error('Error al enviar orden de compra:', error);
    res.status(500).json({
      success: false,
      message: 'Error al enviar la orden de compra',
      error: error.message
    });
  }
};

/**
 * Actualizar estado de una orden de compra
 */
export const actualizarEstadoOrden = async (req, res) => {
  try {
    const { id } = req.params;
    const { estado } = req.body;

    const estadosValidos = ['pendiente_aprobacion', 'borrador', 'enviada', 'parcial', 'recibida', 'cancelada', 'rechazada'];

    if (!estadosValidos.includes(estado)) {
      return res.status(400).json({
        success: false,
        message: 'Estado inválido'
      });
    }

    const orden = await OrdenCompra.findByPk(id);

    if (!orden) {
      return res.status(404).json({
        success: false,
        message: 'Orden de compra no encontrada'
      });
    }

    const estadoAnterior = orden.estado;
    orden.estado = estado;

    if (estado === 'recibida') {
      orden.fecha_recepcion = new Date();
    }

    await orden.save();

    // Notificar al creador de la orden sobre el cambio de estado
    try {
      await notificarPorRol({
        roles: ['compras', 'administrador', 'almacen'],
        tipo: 'orden_estado_cambiado',
        titulo: 'Orden de compra actualizada',
        mensaje: `La orden ${orden.ticket_id} cambió de ${estadoAnterior} a ${estado}`,
        url: `/ordenes-compra`,
        datos_adicionales: {
          orden_id: orden.id,
          ticket_id: orden.ticket_id,
          estado_anterior: estadoAnterior,
          estado_nuevo: estado
        }
      });
    } catch (notifError) {
      console.error('Error al enviar notificación:', notifError);
    }

    res.status(200).json({
      success: true,
      message: 'Estado de orden actualizado',
      data: { orden }
    });

  } catch (error) {
    console.error('Error al actualizar estado de orden:', error);
    res.status(500).json({
      success: false,
      message: 'Error al actualizar el estado',
      error: error.message
    });
  }
};

/**
 * Actualizar una orden de compra existente
 * - Se pueden actualizar órdenes en estado 'pendiente_aprobacion' o 'rechazada'
 * - Si se edita una orden rechazada, vuelve a estado 'pendiente_aprobacion' y se envía email al admin
 * - Permite actualizar proveedor, observaciones, fecha estimada y artículos
 * - Recalcula el total estimado
 */
export const actualizarOrdenCompra = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { id } = req.params;
    const { articulos, proveedor_id, observaciones, fecha_llegada_estimada } = req.body;
    const usuario_rol = req.usuario.rol;

    // Validar permisos
    if (!['compras', 'almacen', 'administrador'].includes(usuario_rol)) {
      await transaction.rollback();
      return res.status(403).json({
        success: false,
        message: 'No tiene permisos para actualizar órdenes de compra'
      });
    }

    // Buscar la orden
    const orden = await OrdenCompra.findByPk(id, {
      include: [
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [{ model: Articulo, as: 'articulo' }]
        }
      ]
    });

    if (!orden) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Orden de compra no encontrada'
      });
    }

    // Verificar que la orden está en estado 'pendiente_aprobacion' o 'rechazada'
    const estadoAnterior = orden.estado;
    if (!['pendiente_aprobacion', 'rechazada'].includes(orden.estado)) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Solo se pueden editar órdenes pendientes de aprobación o rechazadas. Una vez aprobadas y enviadas, las órdenes no pueden modificarse.'
      });
    }

    // Validaciones de artículos si se proporcionan
    if (articulos && Array.isArray(articulos) && articulos.length > 0) {
      // Validar que los artículos existen
      const articuloIds = articulos.map(a => a.articulo_id);
      const articulosDB = await Articulo.findAll({
        where: { id: articuloIds },
        transaction
      });

      if (articulosDB.length !== new Set(articuloIds.map(Number)).size) {
        await transaction.rollback();
        return res.status(400).json({
          success: false,
          message: 'Uno o más artículos no existen'
        });
      }
      // Los desactivados se reactivan al pedirlos
      await reactivarArticulosDeOrden(articuloIds, transaction);

      // Crear mapa de artículos por ID
      const articulosMap = {};
      articulosDB.forEach(art => {
        articulosMap[art.id] = art;
      });

      // Eliminar detalles existentes
      await DetalleOrdenCompra.destroy({
        where: { orden_compra_id: id },
        transaction
      });

      // Crear nuevos detalles
      let total_estimado = 0;

      for (const item of articulos) {
        const articulo = articulosMap[item.articulo_id];
        const cantidad = parseFloat(item.cantidad);
        const costo_unitario = parseFloat(item.costo_unitario) || await costoDePartida(articulo, orden.proveedor_id, transaction);
        const subtotal = cantidad * costo_unitario;

        await DetalleOrdenCompra.create({
          orden_compra_id: orden.id,
          articulo_id: item.articulo_id,
          cantidad_solicitada: cantidad,
          costo_unitario: costo_unitario,
          subtotal: subtotal,
          cantidad_recibida: 0
        }, { transaction });

        total_estimado += subtotal;
      }

      // Actualizar total estimado
      orden.total_estimado = total_estimado;
    }

    // Actualizar campos de la orden
    if (proveedor_id !== undefined) {
      orden.proveedor_id = proveedor_id;
    }

    if (observaciones !== undefined) {
      orden.observaciones = observaciones;
    }

    if (fecha_llegada_estimada !== undefined) {
      orden.fecha_llegada_estimada = fecha_llegada_estimada;
    }

    // Si la orden estaba rechazada, cambiarla a pendiente_aprobacion y limpiar datos de rechazo
    if (estadoAnterior === 'rechazada') {
      orden.estado = 'pendiente_aprobacion';
      orden.motivo_rechazo = null;
      orden.aprobado_por_id = null;
      orden.fecha_aprobacion = null;
      // 19-dic-2026 · El rechazo soltó sus solicitudes: vuelven a su orden para que no se pidan dos veces.
      const enOrden = await DetalleOrdenCompra.findAll({ where: { orden_compra_id: orden.id }, attributes: ['articulo_id'], transaction });
      await religarSolicitudes({ orden, articulos: enOrden.map((d) => d.articulo_id), transaction });
    }

    await orden.save({ transaction });

    // Commit de la transacción
    await transaction.commit();

    // Obtener la orden actualizada con todas las relaciones
    const ordenActualizada = await OrdenCompra.findByPk(id, {
      include: [
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [
            {
              model: Articulo,
              as: 'articulo',
              include: [
                { model: Categoria, as: 'categoria' },
                { model: Ubicacion, as: 'ubicacion' }
              ]
            }
          ]
        },
        { model: Proveedor, as: 'proveedor' },
        { model: Usuario, as: 'creador', attributes: ['id', 'nombre', 'email'] }
      ]
    });

    // Enviar email de aprobación al admin siempre que se actualice una orden pendiente o rechazada
    // (para que los administradores puedan aprobar/rechazar desde el email)
    try {
      await enviarEmailAprobacion(ordenActualizada);
      // A9 · PLA-06: el mensaje nuevo reemplaza a los anteriores de esta orden (una palomita vieja ya no aprueba)
      pedirAutorizacionOrden(ordenActualizada)
        .then((encolado) => encolado && marcarAvisosReemplazados(ordenActualizada.id))
        .catch(e => console.error('Error al encolar autorización:', e.message));
      console.log(`📧 Email de aprobación enviado para orden ${ordenActualizada.ticket_id} (actualizada desde estado: ${estadoAnterior})`);
    } catch (emailError) {
      console.error('❌ Error al enviar email de aprobación:', emailError);
      // No fallar la operación si el email falla
    }

    res.status(200).json({
      success: true,
      message: estadoAnterior === 'rechazada'
        ? 'Orden de compra actualizada y enviada a aprobación exitosamente'
        : 'Orden de compra actualizada exitosamente',
      data: { orden: ordenActualizada }
    });

  } catch (error) {
    await transaction.rollback();
    console.error('Error al actualizar orden de compra:', error);
    res.status(500).json({
      success: false,
      message: 'Error al actualizar la orden de compra',
      error: error.message
    });
  }
};

/**
 * Crear orden de compra desde solicitudes pendientes
 * - Toma solicitudes seleccionadas y crea una orden
 * - Actualiza el estado de las solicitudes a 'en_orden'
 * - Vincula las solicitudes con la orden creada
 */
export const crearOrdenDesdeSolicitudes = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { solicitudes_ids, proveedor_id, observaciones, cantidades_custom, fecha_llegada_estimada, articulos_extra, herramientas_ids } = req.body;
    const usuario_id = req.usuario.id;
    const usuario_rol = req.usuario.rol;
    const extras = Array.isArray(articulos_extra) ? articulos_extra : [];

    // Validaciones
    if (!solicitudes_ids || !Array.isArray(solicitudes_ids) || solicitudes_ids.length === 0) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Debe proporcionar al menos una solicitud para crear la orden'
      });
    }

    // Obtener las solicitudes con sus artículos
    const solicitudes = await SolicitudCompra.findAll({
      where: {
        id: solicitudes_ids,
        estado: 'pendiente' // Solo solicitudes pendientes
      },
      include: [
        {
          model: Articulo,
          as: 'articulo',
          include: [
            { model: Categoria, as: 'categoria' },
            { model: Proveedor, as: 'proveedor' }
          ]
        }
      ],
      transaction
    });

    if (solicitudes.length === 0) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'No se encontraron solicitudes pendientes con los IDs proporcionados'
      });
    }

    if (solicitudes.length !== solicitudes_ids.length) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Algunas solicitudes no están disponibles o ya fueron procesadas'
      });
    }

    // Artículos agregados a mano desde el buscador del modal: solo se aceptan los que
    // surte el MISMO proveedor de la orden (relación articulos_proveedores o FK legacy).
    const articulosExtra = [];
    if (extras.length > 0) {
      if (!proveedor_id) {
        await transaction.rollback();
        return res.status(400).json({
          success: false,
          message: 'Selecciona el proveedor antes de agregar productos a la orden'
        });
      }

      const idsExtra = extras.map(e => parseInt(e.articulo_id));
      const articulosDB = await Articulo.findAll({
        where: { id: idsExtra },
        include: [{ model: Proveedor, as: 'proveedores', attributes: ['id'], through: { attributes: [] }, required: false }],
        transaction
      });
      const porId = new Map(articulosDB.map(a => [a.id, a]));

      for (const extra of extras) {
        const articulo = porId.get(parseInt(extra.articulo_id));
        const cantidad = parseFloat(extra.cantidad);
        if (!articulo) {
          await transaction.rollback();
          return res.status(400).json({
            success: false,
            message: `El artículo ${extra.articulo_id} no existe`
          });
        }
        const delProveedor = articulo.proveedor_id === parseInt(proveedor_id) ||
          (articulo.proveedores || []).some(p => p.id === parseInt(proveedor_id));
        if (!delProveedor) {
          await transaction.rollback();
          return res.status(400).json({
            success: false,
            message: `"${articulo.nombre}" no es de este proveedor`
          });
        }
        if (!(cantidad > 0)) {
          await transaction.rollback();
          return res.status(400).json({
            success: false,
            message: `La cantidad de "${articulo.nombre}" debe ser mayor a 0`
          });
        }
        articulosExtra.push({ articulo, cantidad });
      }
    }

    // Los SKUs desactivados (de las solicitudes o agregados a mano) se reactivan al pedirlos
    await reactivarArticulosDeOrden([
      ...solicitudes.map(s => s.articulo_id),
      ...articulosExtra.map(e => e.articulo.id)
    ], transaction);

    // Generar ticket_id único para la orden
    const fecha = new Date();
    const ddmmyy = fecha.toISOString().slice(2, 10).replace(/-/g, '').match(/.{2}/g).reverse().join('');
    const hhmm = fecha.toTimeString().slice(0, 5).replace(':', '');

    const inicioDelDia = new Date(fecha.setHours(0, 0, 0, 0));
    const finDelDia = new Date(fecha.setHours(23, 59, 59, 999));

    const contadorHoy = await OrdenCompra.count({
      where: {
        created_at: {
          [Op.between]: [inicioDelDia, finDelDia]
        }
      },
      transaction
    });

    const nn = String(contadorHoy + 1).padStart(2, '0');
    const ticket_id = `OC-${ddmmyy}-${hhmm}-${nn}`;

    // Calcular total estimado y preparar detalles
    let totalEstimado = 0;
    const detalles = [];
    const articulosMap = new Map();

    for (const solicitud of solicitudes) {
      const articulo = solicitud.articulo;
      const cantidadOriginal = parseFloat(solicitud.cantidad_solicitada);
      const costo = await costoDePartida(articulo, proveedor_id || null);

      // Si ya existe el artículo en la orden
      if (articulosMap.has(articulo.id)) {
        const itemExistente = articulosMap.get(articulo.id);

        // Si hay cantidad personalizada, NO sumar (ya se usó la cantidad custom)
        if (!cantidades_custom || !cantidades_custom[articulo.id]) {
          // Solo sumar si NO hay cantidad personalizada
          itemExistente.cantidad += cantidadOriginal;
          itemExistente.subtotal = itemExistente.cantidad * costo;
        }

        // Agregar ticket_id a observaciones
        itemExistente.observaciones += `, ${solicitud.ticket_id}`;
      } else {
        // Primera vez que vemos este artículo
        const cantidad = cantidades_custom && cantidades_custom[articulo.id]
          ? parseFloat(cantidades_custom[articulo.id])
          : cantidadOriginal;

        const subtotal = cantidad * costo;

        articulosMap.set(articulo.id, {
          articulo_id: articulo.id,
          cantidad,
          costo_unitario: costo,
          subtotal,
          observaciones: `Desde solicitud(es): ${solicitud.ticket_id}`
        });
      }
    }

    // Partidas agregadas desde el buscador (si el artículo ya venía por solicitud, se suma)
    for (const { articulo, cantidad } of articulosExtra) {
      const costo = await costoDePartida(articulo, proveedor_id, transaction);
      if (articulosMap.has(articulo.id)) {
        const itemExistente = articulosMap.get(articulo.id);
        itemExistente.cantidad += cantidad;
        itemExistente.subtotal = itemExistente.cantidad * itemExistente.costo_unitario;
      } else {
        articulosMap.set(articulo.id, {
          articulo_id: articulo.id,
          cantidad,
          costo_unitario: costo,
          subtotal: cantidad * costo,
          observaciones: 'Agregado al crear la orden'
        });
      }
    }

    // Calcular total estimado
    for (const [_, detalle] of articulosMap) {
      totalEstimado += detalle.subtotal;
    }

    // Crear la orden de compra
    // Si es administrador, enviar directamente; si no, dejar en pendiente de aprobación
    const estadoInicial = usuario_rol === 'administrador' ? 'enviada' : 'pendiente_aprobacion';

    const ordenCompra = await OrdenCompra.create({
      ticket_id,
      proveedor_id: proveedor_id || null,
      usuario_creador_id: usuario_id,
      estado: estadoInicial,
      total_estimado: totalEstimado,
      observaciones: observaciones || `Orden creada desde ${solicitudes.length} solicitud(es) pendiente(s)`,
      fecha_llegada_estimada: fecha_llegada_estimada || null,
      // Si es admin, marcar como enviada directamente (sin aprobación)
      ...(usuario_rol === 'administrador' && {
        aprobado_por_id: usuario_id,
        fecha_aprobacion: new Date(),
        fecha_envio: new Date()
      })
    }, { transaction });

    // Crear detalles de la orden
    for (const [articulo_id, detalle] of articulosMap) {
      detalles.push({
        orden_compra_id: ordenCompra.id,
        articulo_id: detalle.articulo_id,
        cantidad_solicitada: detalle.cantidad,
        cantidad_recibida: 0,
        costo_unitario: detalle.costo_unitario,
        subtotal: detalle.subtotal,
        observaciones: detalle.observaciones
      });
    }

    await DetalleOrdenCompra.bulkCreate(detalles, { transaction });

    // Actualizar estado de las solicitudes a 'en_orden' y vincular con la orden
    await SolicitudCompra.update(
      {
        estado: 'en_orden',
        orden_compra_id: ordenCompra.id
      },
      {
        where: { id: solicitudes_ids },
        transaction
      }
    );

    // Cancelar OTRAS solicitudes pendientes que tengan los mismos artículos (pero que NO se usaron para esta orden)
    const articulos_ids = Array.from(articulosMap.keys());
    await cancelarSolicitudesPorOrdenCreada(articulos_ids, ordenCompra.id, ticket_id, transaction);

    // Casilla "Herramienta" del modal: da de alta el artículo como herramienta en el
    // inventario, igual que al editarlo. Solo se aceptan artículos de esta orden.
    const idsHerramienta = (Array.isArray(herramientas_ids) ? herramientas_ids : [])
      .map(id => parseInt(id))
      .filter(id => articulosMap.has(id));
    let nuevasHerramientas = [];
    if (idsHerramienta.length > 0) {
      nuevasHerramientas = await Articulo.findAll({
        where: { id: idsHerramienta, es_herramienta: false },
        attributes: ['id'],
        transaction
      });
      if (nuevasHerramientas.length > 0) {
        await Articulo.update(
          { es_herramienta: true },
          { where: { id: nuevasHerramientas.map(a => a.id) }, transaction }
        );
      }
    }

    await transaction.commit();

    // Crear el tipo de herramienta y sus unidades (mismo camino que al editar el artículo)
    for (const { id } of nuevasHerramientas) {
      try {
        const resultado = await migrarArticuloIndividual(id);
        console.log(`✅ [crearOrdenDesdeSolicitudes] Artículo ${id} marcado como herramienta: ${resultado.tipo?.prefijo_codigo}`);
      } catch (e) {
        console.error(`⚠️ [crearOrdenDesdeSolicitudes] No se pudo migrar el artículo ${id} a herramienta:`, e.message);
      }
    }

    // Obtener la orden completa con sus relaciones
    const ordenCompleta = await OrdenCompra.findByPk(ordenCompra.id, {
      include: [
        {
          model: Usuario,
          as: 'creador',
          attributes: ['id', 'nombre', 'email', 'rol']
        },
        {
          model: Proveedor,
          as: 'proveedor',
          attributes: ['id', 'nombre', 'contacto', 'telefono', 'email']
        },
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [
            {
              model: Articulo,
              as: 'articulo',
              include: [
                { model: Categoria, as: 'categoria' },
                { model: Ubicacion, as: 'ubicacion' }
              ]
            }
          ]
        },
        {
          model: SolicitudCompra,
          as: 'solicitudes_origen',
          include: [
            {
              model: Articulo,
              as: 'articulo',
              attributes: ['id', 'nombre', 'unidad']
            }
          ]
        }
      ]
    });

    // Notificar a admins solo si no es administrador el creador (necesita aprobación)
    if (usuario_rol !== 'administrador') {
      try {
        await notificarPorRol({
          roles: ['administrador'],
          tipo: 'orden_compra_creada',
          titulo: '🔔 Orden de compra pendiente de aprobación',
          mensaje: `${req.usuario.nombre} creó la orden ${ticket_id} por $${totalEstimado.toFixed(2)} desde ${solicitudes.length} solicitud(es) y requiere tu aprobación`,
          url: '/ordenes-compra',
          datos_adicionales: {
            orden_id: ordenCompra.id,
            ticket_id: ticket_id,
            creador: req.usuario.nombre,
            total: totalEstimado
          }
        });
      } catch (notifError) {
        console.error('Error al enviar notificación:', notifError);
      }

      // Enviar email de aprobación a admins (fire-and-forget)
      enviarEmailAprobacion(ordenCompleta).catch(e => console.error('Error al enviar email:', e.message));
      // Y al grupo de Compras, para autorizarla con una reacción
      pedirAutorizacionOrden(ordenCompleta).catch(e => console.error('Error al encolar autorización:', e.message));
    } else {
      console.log(`✅ Orden ${ticket_id} creada por administrador desde solicitudes - enviada directamente (sin aprobación)`);

      // Enviar email con PDF a usuarios de compras (fire-and-forget)
      enviarEmailEstadoOrden(ordenCompleta, 'aprobada', null, req.usuario.nombre).catch(e => {
        console.error('❌ [crearOrdenDesdeSolicitudes] Error al enviar email a compras:', e.message);
        console.error('   Stack:', e.stack);
      });
    }

    res.status(201).json({
      success: true,
      message: `Orden de compra creada exitosamente desde ${solicitudes.length} solicitud(es)`,
      data: {
        orden: ordenCompleta,
        solicitudes_procesadas: solicitudes.length
      }
    });

  } catch (error) {
    // Solo hacer rollback si la transacción aún no fue commiteada
    if (transaction && !transaction.finished) {
      await transaction.rollback();
    }
    console.error('Error al crear orden desde solicitudes:', error);
    res.status(500).json({
      success: false,
      message: 'Error al crear la orden de compra desde solicitudes',
      error: error.message
    });
  }
};

// Obtener estadísticas generales de órdenes de compra
export const obtenerEstadisticas = async (req, res) => {
  try {
    // Contar solicitudes pendientes
    const solicitudesPendientes = await SolicitudCompra.count({
      where: { estado: 'pendiente' }
    });

    // Contar órdenes en borrador
    const ordenesBorrador = await OrdenCompra.count({
      where: { estado: 'borrador' }
    });

    // Contar órdenes enviadas (esperando entrega)
    const ordenesEnviadas = await OrdenCompra.count({
      where: { estado: 'enviada' }
    });

    // Calcular total estimado de órdenes del mes actual
    const inicioMes = new Date();
    inicioMes.setDate(1);
    inicioMes.setHours(0, 0, 0, 0);

    const finMes = new Date();
    finMes.setMonth(finMes.getMonth() + 1);
    finMes.setDate(0);
    finMes.setHours(23, 59, 59, 999);

    const ordenesMes = await OrdenCompra.findAll({
      where: {
        created_at: {
          [Op.between]: [inicioMes, finMes]
        },
        estado: {
          [Op.notIn]: ['rechazada', 'cancelada']
        }
      },
      attributes: ['total_estimado']
    });

    const totalEstimadoMes = ordenesMes.reduce((sum, orden) => {
      return sum + parseFloat(orden.total_estimado || 0);
    }, 0);

    // Obtener distribución de solicitudes por prioridad
    const solicitudesPorPrioridad = await SolicitudCompra.findAll({
      where: { estado: 'pendiente' },
      attributes: [
        'prioridad',
        [sequelize.fn('COUNT', sequelize.col('id')), 'total']
      ],
      group: ['prioridad']
    });

    const distribucionPrioridad = {
      urgente: 0,
      alta: 0,
      media: 0,
      baja: 0
    };

    solicitudesPorPrioridad.forEach(item => {
      const prioridad = item.prioridad || 'media';
      distribucionPrioridad[prioridad] = parseInt(item.dataValues.total);
    });

    // Obtener órdenes recientes (últimas 5) - solo activas
    const ordenesRecientes = await OrdenCompra.findAll({
      where: {
        estado: {
          [Op.notIn]: ['rechazada', 'cancelada']
        }
      },
      limit: 5,
      order: [['created_at', 'DESC']],
      include: [
        {
          model: Usuario,
          as: 'creador',
          attributes: ['nombre', 'rol']
        },
        {
          model: Proveedor,
          as: 'proveedor',
          attributes: ['nombre']
        }
      ],
      attributes: ['id', 'ticket_id', 'estado', 'total_estimado', 'created_at']
    });

    // B6 · PLA-21: los conteos salen igual; el total del mes y los de las órdenes recientes, vacíos si no los ve
    const conImportes = veImportes(req.usuario);

    res.status(200).json({
      success: true,
      data: {
        resumen: {
          solicitudesPendientes,
          ordenesBorrador,
          ordenesEnviadas,
          totalEstimadoMes: conImportes ? totalEstimadoMes : null
        },
        distribucionPrioridad,
        ordenesRecientes: conImportes ? ordenesRecientes : ordenesRecientes.map(ordenSinImportes),
        ...(conImportes ? {} : { importesOcultos: true })
      }
    });
  } catch (error) {
    console.error('Error al obtener estadísticas:', error);
    res.status(500).json({
      success: false,
      message: 'Error al obtener las estadísticas',
      error: error.message
    });
  }
};

/**
 * Obtener historial de trazabilidad de una orden de compra
 * Muestra: solicitudes → pedidos origen → usuarios involucrados
 */
export const obtenerHistorialTrazabilidad = async (req, res) => {
  try {
    const { id } = req.params;

    // Obtener la orden de compra con todas sus relaciones
    const orden = await OrdenCompra.findByPk(id, {
      include: [
        {
          model: Usuario,
          as: 'creador',
          attributes: ['id', 'nombre', 'email', 'rol']
        },
        {
          model: Proveedor,
          as: 'proveedor',
          attributes: ['id', 'nombre', 'contacto', 'telefono', 'email']
        },
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [
            {
              model: Articulo,
              as: 'articulo',
              attributes: ['id', 'nombre', 'codigo_ean13', 'unidad', 'stock_actual', 'stock_minimo']
            }
          ]
        },
        {
          model: SolicitudCompra,
          as: 'solicitudes_origen',
          include: [
            {
              model: Articulo,
              as: 'articulo',
              attributes: ['id', 'nombre', 'unidad']
            },
            {
              model: Usuario,
              as: 'solicitante',
              attributes: ['id', 'nombre', 'rol']
            },
            {
              model: Movimiento,
              as: 'pedidoOrigen',
              include: [
                {
                  model: Usuario,
                  as: 'usuario',
                  attributes: ['id', 'nombre', 'rol']
                },
                {
                  model: Usuario,
                  as: 'aprobadoPor',
                  attributes: ['id', 'nombre', 'rol']
                }
              ]
            }
          ]
        }
      ]
    });

    if (!orden) {
      return res.status(404).json({
        success: false,
        message: 'Orden de compra no encontrada'
      });
    }

    // Construir timeline de eventos
    const timeline = [];

    // 1. Eventos de pedidos origen (si existen)
    const pedidosUnicos = new Map();
    orden.solicitudes_origen?.forEach(solicitud => {
      if (solicitud.pedidoOrigen && !pedidosUnicos.has(solicitud.pedidoOrigen.id)) {
        pedidosUnicos.set(solicitud.pedidoOrigen.id, solicitud.pedidoOrigen);

        timeline.push({
          tipo: 'pedido_creado',
          fecha: solicitud.pedidoOrigen.created_at,
          titulo: `Pedido ${solicitud.pedidoOrigen.ticket_id} creado`,
          descripcion: `${solicitud.pedidoOrigen.usuario.nombre} creó un pedido que generó necesidad de compra`,
          usuario: solicitud.pedidoOrigen.usuario,
          datos: {
            pedido_id: solicitud.pedidoOrigen.id,
            ticket_id: solicitud.pedidoOrigen.ticket_id,
            proyecto: solicitud.pedidoOrigen.proyecto,
            estado: solicitud.pedidoOrigen.estado
          }
        });

        // Si el pedido fue aprobado
        if (solicitud.pedidoOrigen.aprobadoPor) {
          timeline.push({
            tipo: 'pedido_aprobado',
            fecha: solicitud.pedidoOrigen.fecha_aprobacion,
            titulo: `Pedido ${solicitud.pedidoOrigen.ticket_id} aprobado`,
            descripcion: `${solicitud.pedidoOrigen.aprobadoPor.nombre} aprobó el pedido`,
            usuario: solicitud.pedidoOrigen.aprobadoPor,
            datos: {
              pedido_id: solicitud.pedidoOrigen.id,
              ticket_id: solicitud.pedidoOrigen.ticket_id
            }
          });
        }
      }
    });

    // 2. Eventos de solicitudes de compra
    orden.solicitudes_origen?.forEach(solicitud => {
      timeline.push({
        tipo: 'solicitud_creada',
        fecha: solicitud.created_at,
        titulo: `Solicitud ${solicitud.ticket_id} creada`,
        descripcion: `Se solicitó compra de ${solicitud.cantidad_solicitada} ${solicitud.articulo.unidad} de ${solicitud.articulo.nombre}`,
        usuario: solicitud.solicitante,
        datos: {
          solicitud_id: solicitud.id,
          ticket_id: solicitud.ticket_id,
          articulo: solicitud.articulo.nombre,
          cantidad: solicitud.cantidad_solicitada,
          prioridad: solicitud.prioridad,
          motivo: solicitud.motivo
        }
      });
    });

    // 3. Evento de creación de orden de compra
    timeline.push({
      tipo: 'orden_creada',
      fecha: orden.created_at,
      titulo: `Orden de compra ${orden.ticket_id} creada`,
      descripcion: `${orden.creador.nombre} creó la orden de compra para ${orden.proveedor.nombre}`,
      usuario: orden.creador,
      datos: {
        orden_id: orden.id,
        ticket_id: orden.ticket_id,
        proveedor: orden.proveedor.nombre,
        total_estimado: orden.total_estimado,
        articulos_count: orden.detalles.length
      }
    });

    // 4. Evento de envío (si existe)
    if (orden.fecha_envio) {
      timeline.push({
        tipo: 'orden_enviada',
        fecha: orden.fecha_envio,
        titulo: `Orden enviada al proveedor`,
        descripcion: `La orden fue enviada a ${orden.proveedor.nombre}`,
        usuario: null,
        datos: {
          orden_id: orden.id,
          ticket_id: orden.ticket_id
        }
      });
    }

    // 5. Evento de recepción (si existe)
    if (orden.fecha_recepcion) {
      timeline.push({
        tipo: 'orden_recibida',
        fecha: orden.fecha_recepcion,
        titulo: `Orden recibida`,
        descripcion: `Se recibieron los artículos de la orden`,
        usuario: null,
        datos: {
          orden_id: orden.id,
          ticket_id: orden.ticket_id
        }
      });
    }

    // Ordenar timeline por fecha (más antiguo primero)
    timeline.sort((a, b) => new Date(a.fecha) - new Date(b.fecha));

    // Construir árbol de dependencias
    const arbolDependencias = {
      orden: {
        id: orden.id,
        ticket_id: orden.ticket_id,
        estado: orden.estado,
        total_estimado: orden.total_estimado,
        proveedor: orden.proveedor.nombre
      },
      solicitudes: orden.solicitudes_origen?.map(sol => ({
        id: sol.id,
        ticket_id: sol.ticket_id,
        articulo: sol.articulo.nombre,
        cantidad: sol.cantidad_solicitada,
        prioridad: sol.prioridad,
        pedido_origen: sol.pedidoOrigen ? {
          id: sol.pedidoOrigen.id,
          ticket_id: sol.pedidoOrigen.ticket_id,
          proyecto: sol.pedidoOrigen.proyecto,
          usuario: sol.pedidoOrigen.usuario.nombre
        } : null
      })) || []
    };

    // B6 · PLA-21: la trazabilidad es la otra pestaña del mismo detalle; sin importes para quien no los ve
    const conImportes = veImportes(req.usuario);
    if (!conImportes) {
      for (const ev of timeline) {
        if (ev.datos && 'total_estimado' in ev.datos) ev.datos = { ...ev.datos, total_estimado: null };
      }
      arbolDependencias.orden.total_estimado = null;
    }
    const ordenHistorial = {
      id: orden.id,
      ticket_id: orden.ticket_id,
      estado: orden.estado,
      total_estimado: orden.total_estimado,
      observaciones: orden.observaciones,
      fecha_envio: orden.fecha_envio,
      fecha_recepcion: orden.fecha_recepcion,
      created_at: orden.created_at,
      creador: orden.creador,
      proveedor: orden.proveedor,
      detalles: orden.detalles
    };

    res.status(200).json({
      success: true,
      data: {
        orden: conImportes ? ordenHistorial : ordenSinImportes(ordenHistorial),
        timeline,
        arbolDependencias,
        estadisticas: {
          total_solicitudes: orden.solicitudes_origen?.length || 0,
          total_pedidos_origen: pedidosUnicos.size,
          total_articulos: orden.detalles.length,
          usuarios_involucrados: [...new Set([
            orden.creador.id,
            ...orden.solicitudes_origen?.map(s => s.solicitante.id) || [],
            ...Array.from(pedidosUnicos.values()).map(p => p.usuario.id)
          ])].length
        },
        ...(conImportes ? {} : { importesOcultos: true })
      }
    });

  } catch (error) {
    console.error('Error al obtener historial de trazabilidad:', error);
    res.status(500).json({
      success: false,
      message: 'Error al obtener el historial de trazabilidad',
      error: error.message
    });
  }
};

/**
 * Anular una orden de compra completamente
 * - Revierte el stock si la orden fue recibida (parcial o totalmente)
 * - Cambia el estado de las solicitudes vinculadas de 'en_orden' a 'pendiente'
 * - Marca la orden como 'cancelada'
 * - Notifica a los usuarios involucrados
 * - Solo accesible para: compras, almacén, administrador
 */
export const anularOrdenCompra = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { id } = req.params;
    const { motivo } = req.body;
    const usuario_anulador = req.usuario;

    // Validar que el motivo sea proporcionado
    if (!motivo || motivo.trim().length < 10) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Debe proporcionar un motivo de anulación de al menos 10 caracteres'
      });
    }

    // Validar permisos (solo compras, almacén, administrador)
    if (!['compras', 'almacen', 'administrador'].includes(usuario_anulador.rol)) {
      await transaction.rollback();
      return res.status(403).json({
        success: false,
        message: 'No tiene permisos para anular órdenes de compra'
      });
    }

    // Obtener la orden con todas sus relaciones
    const orden = await OrdenCompra.findByPk(id, {
      include: [
        {
          model: Usuario,
          as: 'creador',
          attributes: ['id', 'nombre', 'email', 'rol']
        },
        {
          model: Proveedor,
          as: 'proveedor',
          attributes: ['id', 'nombre']
        },
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [
            {
              model: Articulo,
              as: 'articulo'
            }
          ]
        },
        {
          model: SolicitudCompra,
          as: 'solicitudes_origen'
        }
      ],
      transaction
    });

    if (!orden) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Orden de compra no encontrada'
      });
    }

    // Validar que la orden pueda ser anulada
    if (orden.estado === 'cancelada') {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Esta orden ya está cancelada'
      });
    }

    // Inicializar reporte de reversiones
    const reversiones = {
      stock_revertido: [],
      solicitudes_reactivadas: [],
      movimientos_creados: []
    };

    // 1. REVERTIR STOCK si la orden fue recibida (parcial o totalmente)
    if (orden.estado === 'recibida' || orden.estado === 'parcial') {
      const articulosConStock = orden.detalles.filter(detalle =>
        parseFloat(detalle.cantidad_recibida) > 0
      );

      if (articulosConStock.length > 0) {
        // Crear movimiento de ajuste de salida para revertir el stock
        const fecha = new Date();
        const ddmmyy = fecha.toISOString().slice(2, 10).replace(/-/g, '').match(/.{2}/g).reverse().join('');
        const hhmm = fecha.toTimeString().slice(0, 5).replace(':', '');

        const inicioDelDia = new Date(fecha.setHours(0, 0, 0, 0));
        const finDelDia = new Date(fecha.setHours(23, 59, 59, 999));

        const contadorHoy = await Movimiento.count({
          where: {
            created_at: {
              [Op.between]: [inicioDelDia, finDelDia]
            }
          },
          transaction
        });

        const nn = String(contadorHoy + 1).padStart(2, '0');
        const ticket_id_movimiento = `MOV-${ddmmyy}-${hhmm}-${nn}`;

        // Crear movimiento de ajuste
        const movimiento = await Movimiento.create({
          ticket_id: ticket_id_movimiento,
          tipo: 'ajuste_salida',
          usuario_id: usuario_anulador.id,
          estado: 'completado',
          observaciones: `Reversión de orden de compra ${orden.ticket_id} anulada. Motivo: ${motivo}`
        }, { transaction });

        // Revertir stock de cada artículo
        for (const detalle of articulosConStock) {
          const articulo = detalle.articulo;
          const cantidadRecibida = parseFloat(detalle.cantidad_recibida);
          const stockAntes = parseFloat(articulo.stock_actual);
          const stockDespues = stockAntes - cantidadRecibida;

          // Actualizar stock del artículo
          await articulo.update({
            stock_actual: stockDespues
          }, { transaction });

          reversiones.stock_revertido.push({
            articulo_id: articulo.id,
            nombre: articulo.nombre,
            cantidad_revertida: cantidadRecibida,
            stock_antes: stockAntes,
            stock_despues: stockDespues
          });
        }

        reversiones.movimientos_creados.push({
          ticket_id: ticket_id_movimiento,
          tipo: 'ajuste_salida',
          articulos_afectados: articulosConStock.length
        });
      }
    }

    // 2. REACTIVAR SOLICITUDES DE COMPRA vinculadas
    if (orden.solicitudes_origen && orden.solicitudes_origen.length > 0) {
      const solicitudesIds = orden.solicitudes_origen.map(s => s.id);

      // Cambiar estado de solicitudes de 'en_orden' a 'pendiente'
      await SolicitudCompra.update(
        {
          estado: 'pendiente',
          orden_compra_id: null,
          // La marca evita que el aviso de Compras las anuncie como material nuevo: es el
          // mismo que ya se vio en la orden que se acaba de cancelar.
          observaciones: `[Revertida automáticamente] La orden ${orden.ticket_id} fue cancelada. Solicitud vuelve a estado pendiente.`
        },
        {
          where: {
            id: solicitudesIds,
            estado: 'en_orden'
          },
          transaction
        }
      );

      reversiones.solicitudes_reactivadas = orden.solicitudes_origen.map(sol => ({
        ticket_id: sol.ticket_id,
        articulo: sol.articulo?.nombre || 'N/A',
        cantidad: sol.cantidad_solicitada,
        estado_anterior: 'en_orden'
      }));
    }

    // 3. MARCAR ORDEN COMO CANCELADA
    await orden.update({
      estado: 'cancelada',
      observaciones: orden.observaciones
        ? `${orden.observaciones}\n\n[ANULADA] ${new Date().toLocaleString('es-MX')}: ${motivo}`
        : `[ANULADA] ${new Date().toLocaleString('es-MX')}: ${motivo}`
    }, { transaction });

    await transaction.commit();

    // 4. NOTIFICAR a usuarios relevantes
    try {
      // Notificar al creador de la orden
      await notificarPorRol({
        roles: ['compras', 'administrador'],
        tipo: 'orden_anulada',
        titulo: 'Orden de compra anulada',
        mensaje: `${usuario_anulador.nombre} anuló la orden ${orden.ticket_id}. Motivo: ${motivo}`,
        url: `/ordenes-compra`,
        datos_adicionales: {
          orden_id: orden.id,
          ticket_id: orden.ticket_id,
          anulado_por: usuario_anulador.nombre,
          motivo,
          stock_revertido: reversiones.stock_revertido.length,
          solicitudes_reactivadas: reversiones.solicitudes_reactivadas.length
        }
      });
    } catch (notifError) {
      console.error('Error al enviar notificación:', notifError);
      // No fallar la anulación si falla la notificación
    }

    // 5. ENVIAR EMAIL A ADMINISTRADORES si el usuario NO es administrador
    if (usuario_anulador.rol !== 'administrador') {
      try {
        console.log(`📧 Enviando notificación de cancelación a administradores (cancelado por ${usuario_anulador.rol})`);
        await enviarEmailOrdenCancelada(
          orden,
          motivo,
          usuario_anulador.nombre,
          usuario_anulador.rol
        );
      } catch (emailError) {
        console.error('❌ Error al enviar email de cancelación:', emailError.message);
        console.error('   Stack:', emailError.stack);
        // No fallar la anulación si falla el email
      }
    } else {
      console.log(`ℹ️ No se envía email de cancelación (usuario es administrador)`);
    }

    res.status(200).json({
      success: true,
      message: `Orden de compra ${orden.ticket_id} anulada exitosamente`,
      data: {
        orden: {
          id: orden.id,
          ticket_id: orden.ticket_id,
          estado: 'cancelada'
        },
        reversiones
      }
    });

  } catch (error) {
    await transaction.rollback();
    console.error('Error al anular orden de compra:', error);
    res.status(500).json({
      success: false,
      message: 'Error al anular la orden de compra',
      error: error.message
    });
  }
};

/**
 * Cancelar una solicitud de compra
 * - Cambia el estado de la solicitud a 'cancelada'
 * - Solo se pueden cancelar solicitudes en estado 'pendiente'
 * - Accesible para: compras, almacén, diseñador (propio), administrador
 */
export const cancelarSolicitudCompra = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { id } = req.params;
    const { motivo } = req.body;
    const usuario_cancelador = req.usuario;

    // Validar que el motivo sea proporcionado
    if (!motivo || motivo.trim().length < 10) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Debe proporcionar un motivo de cancelación de al menos 10 caracteres'
      });
    }

    // Obtener la solicitud
    const solicitud = await SolicitudCompra.findByPk(id, {
      include: [
        {
          model: Articulo,
          as: 'articulo',
          attributes: ['id', 'nombre', 'unidad']
        },
        {
          model: Usuario,
          as: 'solicitante',
          attributes: ['id', 'nombre', 'rol']
        }
      ],
      transaction
    });

    if (!solicitud) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Solicitud de compra no encontrada'
      });
    }

    // Validar que la solicitud pueda ser cancelada
    if (solicitud.estado !== 'pendiente') {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: `No se puede cancelar una solicitud en estado '${solicitud.estado}'. Solo se pueden cancelar solicitudes pendientes.`
      });
    }

    // Validar permisos
    const esPropio = solicitud.usuario_solicitante_id === usuario_cancelador.id;
    const tienePermisoRol = ['compras', 'almacen', 'administrador'].includes(usuario_cancelador.rol);

    if (!esPropio && !tienePermisoRol) {
      await transaction.rollback();
      return res.status(403).json({
        success: false,
        message: 'No tiene permisos para cancelar esta solicitud'
      });
    }

    // Cancelar la solicitud
    await solicitud.update({
      estado: 'cancelada',
      motivo: solicitud.motivo
        ? `${solicitud.motivo}\n\n[CANCELADA] ${new Date().toLocaleString('es-MX')}: ${motivo}`
        : `[CANCELADA] ${new Date().toLocaleString('es-MX')}: ${motivo}`
    }, { transaction });

    await transaction.commit();

    // Notificar a usuarios relevantes
    try {
      await notificarPorRol({
        roles: ['compras', 'administrador'],
        tipo: 'solicitud_cancelada',
        titulo: 'Solicitud de compra cancelada',
        mensaje: `${usuario_cancelador.nombre} canceló la solicitud ${solicitud.ticket_id} de ${solicitud.articulo.nombre}. Motivo: ${motivo}`,
        url: `/ordenes-compra`,
        datos_adicionales: {
          solicitud_id: solicitud.id,
          ticket_id: solicitud.ticket_id,
          cancelado_por: usuario_cancelador.nombre,
          articulo: solicitud.articulo.nombre,
          cantidad: solicitud.cantidad_solicitada,
          motivo
        }
      });
    } catch (notifError) {
      console.error('Error al enviar notificación:', notifError);
    }

    res.status(200).json({
      success: true,
      message: `Solicitud de compra ${solicitud.ticket_id} cancelada exitosamente`,
      data: {
        solicitud: {
          id: solicitud.id,
          ticket_id: solicitud.ticket_id,
          estado: 'cancelada',
          articulo: solicitud.articulo.nombre,
          cantidad: solicitud.cantidad_solicitada
        }
      }
    });

  } catch (error) {
    await transaction.rollback();
    console.error('Error al cancelar solicitud de compra:', error);
    res.status(500).json({
      success: false,
      message: 'Error al cancelar la solicitud de compra',
      error: error.message
    });
  }
};

/**
 * Crear solicitud de compra manual
 * - Permite a usuarios crear solicitudes de compra manualmente para cualquier artículo
 */
export const crearSolicitudCompraManual = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { articulo_id, cantidad_solicitada, prioridad, motivo } = req.body;
    const usuario_id = req.usuario.id;
    const usuario_rol = req.usuario.rol;

    // Validar permisos (compras, almacen, administrador, diseñador)
    if (!['compras', 'almacen', 'administrador', 'diseñador'].includes(usuario_rol)) {
      await transaction.rollback();
      return res.status(403).json({
        success: false,
        message: 'No tiene permisos para crear solicitudes de compra'
      });
    }

    // Validaciones
    if (!articulo_id || !cantidad_solicitada) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Debe proporcionar el artículo y la cantidad solicitada'
      });
    }

    if (parseFloat(cantidad_solicitada) <= 0) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'La cantidad solicitada debe ser mayor a 0'
      });
    }

    // Verificar que el artículo existe
    const articulo = await Articulo.findByPk(articulo_id, { transaction });
    if (!articulo) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Artículo no encontrado'
      });
    }

    // Generar ticket_id para la solicitud
    const fechaSolicitud = new Date();
    const ddmmyySC = fechaSolicitud.toISOString().slice(2, 10).replace(/-/g, '').match(/.{2}/g).reverse().join('');
    const hhmmSC = fechaSolicitud.toTimeString().slice(0, 5).replace(':', '');

    const inicioDelDia = new Date(fechaSolicitud.setHours(0, 0, 0, 0));
    const finDelDia = new Date(fechaSolicitud.setHours(23, 59, 59, 999));

    const contadorHoy = await SolicitudCompra.count({
      where: {
        created_at: {
          [Op.between]: [inicioDelDia, finDelDia]
        }
      },
      transaction
    });

    const nnSC = String(contadorHoy + 1).padStart(2, '0');
    const ticket_id_solicitud = `SC-${ddmmyySC}-${hhmmSC}-${nnSC}`;

    // Crear la solicitud
    const solicitud = await SolicitudCompra.create({
      ticket_id: ticket_id_solicitud,
      articulo_id: articulo_id,
      cantidad_solicitada: parseFloat(cantidad_solicitada),
      motivo: motivo || `Solicitud manual de ${cantidad_solicitada} ${articulo.unidad}`,
      prioridad: prioridad || 'media',
      estado: 'pendiente',
      usuario_solicitante_id: usuario_id,
      pedido_origen_id: null,
      orden_compra_id: null
    }, { transaction });

    // Recargar solicitud con relaciones ANTES del commit
    const solicitudCompleta = await SolicitudCompra.findByPk(solicitud.id, {
      include: [
        {
          model: Articulo,
          as: 'articulo',
          include: [
            { model: Categoria, as: 'categoria', required: false },
            { model: Ubicacion, as: 'ubicacion', required: false },
            { model: Proveedor, as: 'proveedor', required: false },
            {
              model: TipoHerramientaRenta,
              as: 'tipo_herramienta_migrado',
              required: false,
              include: [
                {
                  model: Proveedor,
                  as: 'proveedor',
                  required: false
                }
              ]
            }
          ]
        },
        {
          model: Usuario,
          as: 'solicitante',
          attributes: ['id', 'nombre', 'email', 'rol']
        }
      ],
      transaction
    });

    // Commit de la transacción
    await transaction.commit();

    programarBarridoCompras({ usuarioId: req.usuario.id });

    // Notificar al rol de compras (no crítico, si falla no afecta la creación)
    try {
      await notificarPorRol(
        'compras',
        'nueva_solicitud_compra',
        `Nueva solicitud de compra: ${solicitud.ticket_id}`,
        `Se ha creado una solicitud manual para ${cantidad_solicitada} ${articulo.unidad} de ${articulo.nombre}`,
        `/solicitudes-compra`
      );
    } catch (notifError) {
      console.error('Error al enviar notificación (no crítico):', notifError);
    }

    res.status(201).json({
      success: true,
      message: 'Solicitud de compra creada exitosamente',
      data: {
        solicitud: solicitudCompleta
      }
    });

  } catch (error) {
    await transaction.rollback();
    console.error('Error al crear solicitud de compra manual:', error);
    res.status(500).json({
      success: false,
      message: 'Error al crear la solicitud de compra',
      error: error.message
    });
  }
};

/**
 * Recibir mercancía de una orden de compra
 * - Crea un movimiento tipo 'entrada_orden_compra'
 * - Actualiza cantidad_recibida en DetalleOrdenCompra
 * - Actualiza stock de artículos
 * - Actualiza estado de la orden (parcial/recibida)
 * - Permite recepciones parciales múltiples
 */
export const recibirMercancia = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { id } = req.params;
    const { articulos, observaciones_generales, fecha_recepcion, origen } = req.body;
    const usuario_id = req.usuario.id;

    // Validaciones
    if (!articulos || !Array.isArray(articulos) || articulos.length === 0) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Debe proporcionar al menos un artículo para recibir'
      });
    }

    // 12-dic: una recepción a la vez por orden (doble clic, o el botón y la llamada de Carla juntos): la segunda espera y
    // lee lo que ya quedó recibido, en vez de sumar dos veces al stock.
    await OrdenCompra.findByPk(id, { attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE });

    // Obtener la orden con sus detalles
    const orden = await OrdenCompra.findByPk(id, {
      include: [
        {
          model: Usuario,
          as: 'creador',
          attributes: ['id', 'nombre', 'email', 'rol']
        },
        {
          model: Proveedor,
          as: 'proveedor',
          attributes: ['id', 'nombre']
        },
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [
            {
              model: Articulo,
              as: 'articulo',
              include: [
                { model: Categoria, as: 'categoria' },
                { model: Ubicacion, as: 'ubicacion' }
              ]
            }
          ]
        }
      ],
      transaction
    });

    if (!orden) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Orden de compra no encontrada'
      });
    }

    // Validar que la orden esté en un estado válido para recibir
    if (!['enviada', 'parcial'].includes(orden.estado)) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: `No se puede recibir mercancía de una orden en estado '${orden.estado}'. Solo se pueden recibir órdenes en estado 'enviada' o 'parcial'`
      });
    }

    // Validar que todos los detalles existen y que las cantidades son válidas
    const detallesMap = {};
    orden.detalles.forEach(det => {
      detallesMap[det.id] = det;
    });

    const articulosRecibidos = [];
    const errores = [];

    for (const item of articulos) {
      const detalle = detallesMap[item.detalle_id];

      if (!detalle) {
        errores.push(`Detalle ${item.detalle_id} no encontrado en la orden`);
        continue;
      }

      const cantidadRecibida = parseFloat(item.cantidad_recibida);
      const cantidadYaRecibida = parseFloat(detalle.cantidad_recibida) || 0;
      const cantidadSolicitada = parseFloat(detalle.cantidad_solicitada);
      const cantidadPendiente = cantidadSolicitada - cantidadYaRecibida;

      if (cantidadRecibida <= 0) {
        errores.push(`${detalle.articulo.nombre}: La cantidad debe ser mayor a 0`);
        continue;
      }

      if (cantidadRecibida > cantidadPendiente) {
        errores.push(`${detalle.articulo.nombre}: Se intenta recibir ${cantidadRecibida} pero solo quedan ${cantidadPendiente} pendientes`);
        continue;
      }

      articulosRecibidos.push({
        detalle,
        cantidad_recibida: cantidadRecibida,
        observaciones: item.observaciones || null
      });
    }

    if (errores.length > 0) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Errores de validación',
        errores
      });
    }

    if (articulosRecibidos.length === 0) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'No hay artículos válidos para recibir'
      });
    }

    // Generar ticket_id para el movimiento
    const fecha = fecha_recepcion ? new Date(fecha_recepcion) : new Date();
    const ddmmyy = fecha.toISOString().slice(2, 10).replace(/-/g, '').match(/.{2}/g).reverse().join('');
    const hhmm = fecha.toTimeString().slice(0, 5).replace(':', '');

    const inicioDelDia = new Date(fecha.setHours(0, 0, 0, 0));
    const finDelDia = new Date(fecha.setHours(23, 59, 59, 999));

    const contadorHoy = await Movimiento.count({
      where: {
        created_at: {
          [Op.between]: [inicioDelDia, finDelDia]
        }
      },
      transaction
    });

    // 18-dic-2026: con una fecha pasada el contador de ese día ya no crece; si el folio existe, se toma el siguiente.
    let consecutivo = contadorHoy + 1;
    const folioMov = () => `MOV-${ddmmyy}-${hhmm}-${String(consecutivo).padStart(2, '0')}`;
    while (await Movimiento.count({ where: { ticket_id: folioMov() }, transaction })) consecutivo++;
    const ticket_id = folioMov();

    // Crear movimiento de entrada
    const movimiento = await Movimiento.create({
      ticket_id,
      tipo: 'entrada_orden_compra',
      usuario_id: usuario_id,
      orden_compra_id: orden.id,
      estado: 'completado',
      observaciones: observaciones_generales || `Recepción de mercancía de orden ${orden.ticket_id}`,
      fecha_hora: fecha_recepcion || new Date()
    }, { transaction });

    // Procesar cada artículo recibido
    let totalPiezas = 0;
    const detallesMovimiento = [];
    const actualizacionesStock = [];

    for (const item of articulosRecibidos) {
      const detalle = item.detalle;
      const articulo = detalle.articulo;
      const cantidad = item.cantidad_recibida;

      // Actualizar cantidad_recibida en DetalleOrdenCompra
      const nuevaCantidadRecibida = parseFloat(detalle.cantidad_recibida) + cantidad;
      await detalle.update({
        cantidad_recibida: nuevaCantidadRecibida
      }, { transaction });

      // Actualizar stock del artículo
      const stockAntes = parseFloat(articulo.stock_actual);
      const stockDespues = stockAntes + cantidad;

      await articulo.update({
        stock_actual: stockDespues
      }, { transaction });

      // Validar y cancelar solicitudes obsoletas para este artículo
      await cancelarSolicitudesObsoletas(articulo.id, transaction);

      // Crear detalle del movimiento
      detallesMovimiento.push({
        movimiento_id: movimiento.id,
        articulo_id: articulo.id,
        cantidad: cantidad,
        stock_antes: stockAntes,
        stock_despues: stockDespues,
        observaciones: item.observaciones
      });

      actualizacionesStock.push({
        articulo_id: articulo.id,
        nombre: articulo.nombre,
        cantidad_recibida: cantidad,
        stock_antes: stockAntes,
        stock_despues: stockDespues,
        cantidad_total_recibida: nuevaCantidadRecibida,
        cantidad_solicitada: parseFloat(detalle.cantidad_solicitada),
        completo: nuevaCantidadRecibida >= parseFloat(detalle.cantidad_solicitada)
      });

      totalPiezas += cantidad;
    }

    // Crear detalles del movimiento
    await DetalleMovimiento.bulkCreate(detallesMovimiento, { transaction });

    // Actualizar total_piezas en el movimiento
    await movimiento.update({ total_piezas: totalPiezas }, { transaction });

    // Determinar nuevo estado de la orden
    const todosLosDetalles = await DetalleOrdenCompra.findAll({
      where: { orden_compra_id: orden.id },
      transaction
    });

    let todosCompletos = true;
    let algunoRecibido = false;

    for (const det of todosLosDetalles) {
      const recibida = parseFloat(det.cantidad_recibida) || 0;
      const solicitada = parseFloat(det.cantidad_solicitada);

      if (recibida > 0) algunoRecibido = true;
      if (recibida < solicitada) todosCompletos = false;
    }

    let nuevoEstado = orden.estado;
    let fechaRecepcionFinal = orden.fecha_recepcion;

    if (todosCompletos) {
      nuevoEstado = 'recibida';
      fechaRecepcionFinal = fecha_recepcion || new Date();
    } else if (algunoRecibido) {
      nuevoEstado = 'parcial';
    }

    // La ventana de conteo (7 días para contar pieza por pieza y reclamar
    // faltantes) solo aplica a la recepción por foto de factura: ahí se da por
    // buena la factura sin contar. En la recepción manual el almacén ya contó
    // al palomear cada artículo, así que no se deja nada pendiente de contar.
    const VENTANA_CONTEO_DIAS = 7;
    let conteoHasta = orden.conteo_hasta;
    if (!conteoHasta && origen === 'factura') {
      conteoHasta = new Date();
      conteoHasta.setDate(conteoHasta.getDate() + VENTANA_CONTEO_DIAS);
    }

    // Actualizar estado de la orden
    await orden.update({
      estado: nuevoEstado,
      fecha_recepcion: fechaRecepcionFinal,
      conteo_hasta: conteoHasta
    }, { transaction });

    // Si la orden quedó totalmente recibida, cerrar el ciclo de sus solicitudes:
    // pasan de 'en_orden' a 'completada' para que el artículo vuelva a poder
    // solicitarse/aparecer en bajo stock si más adelante baja de nuevo.
    if (nuevoEstado === 'recibida') {
      await SolicitudCompra.update(
        { estado: 'completada' },
        { where: { orden_compra_id: orden.id, estado: 'en_orden' }, transaction }
      );
    }

    await transaction.commit();

    // Recargar orden con relaciones actualizadas
    const ordenActualizada = await OrdenCompra.findByPk(orden.id, {
      include: [
        {
          model: Usuario,
          as: 'creador'
        },
        {
          model: Proveedor,
          as: 'proveedor'
        },
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [
            {
              model: Articulo,
              as: 'articulo'
            }
          ]
        }
      ]
    });

    // Calcular progreso
    const articulosCompletos = actualizacionesStock.filter(a => a.completo).length;
    const articulosPendientes = actualizacionesStock.filter(a => !a.completo).length;
    const porcentajeTotal = Math.round(
      (actualizacionesStock.reduce((sum, a) => sum + a.cantidad_total_recibida, 0) /
        actualizacionesStock.reduce((sum, a) => sum + a.cantidad_solicitada, 0)) * 100
    );

    // Notificar a usuarios relevantes
    try {
      const mensaje = nuevoEstado === 'recibida'
        ? `Se completó la recepción de la orden ${orden.ticket_id}`
        : `Se recibió mercancía parcial de la orden ${orden.ticket_id} (${porcentajeTotal}% completo)`;

      await notificarPorRol({
        roles: ['compras', 'almacen', 'administrador'],
        tipo: nuevoEstado === 'recibida' ? 'orden_recibida_completa' : 'orden_recibida_parcial',
        titulo: nuevoEstado === 'recibida' ? 'Orden completada' : 'Recepción parcial',
        mensaje,
        url: `/ordenes-compra`,
        datos_adicionales: {
          orden_id: orden.id,
          ticket_id: orden.ticket_id,
          movimiento_id: movimiento.id,
          movimiento_ticket_id: movimiento.ticket_id,
          estado_nuevo: nuevoEstado,
          articulos_recibidos: articulosRecibidos.length,
          progreso: porcentajeTotal
        }
      });
    } catch (notifError) {
      console.error('Error al enviar notificación:', notifError);
    }

    // C4 paso 3 · PLA-16 (LLEGADA_CON_DATOS): la llegada queda en la historia de la orden, con el folio de la factura y
    // la foto (que subió la lectura de la factura). Apagada, nada de esto pasa.
    let conDatos = false;
    let fotosFactura = [];
    try {
      const { llegadaConDatos } = await import('../models/OrdenSeguimiento.js');
      conDatos = llegadaConDatos();
      if (conDatos) {
        const { anotarLlegadaPlanta, RE_FOTO } = await import('../routes/sistemas/ordenes.js');
        fotosFactura = (Array.isArray(req.body?.fotos_factura) ? req.body.fotos_factura : []).filter(u => typeof u === 'string' && RE_FOTO.test(u)).slice(0, 5);
        await anotarLlegadaPlanta({ orden, folioFactura: req.body?.folio_factura || null, fotos: fotosFactura, movimiento: movimiento.ticket_id });
      }
    } catch (historiaError) {
      console.error('No se pudo anotar la llegada en la historia de la orden:', historiaError.message);
    }

    // Aviso al grupo de Requisiciones (almacén) por WhatsApp (si el bot está configurado)
    try {
      const { avisarLlegoMaterial } = await import('../services/whatsapp.service.js');
      await avisarLlegoMaterial({
        ...(conDatos ? { ordenId: orden.id, fotos: fotosFactura } : {}),
        proveedor: orden.proveedor?.nombre,
        ticketOrden: orden.ticket_id,
        folioFactura: req.body?.folio_factura || null,
        articulos: articulosRecibidos.length,
        sinIdentificar: parseInt(req.body?.renglones_sin_identificar) || 0,
        // Qué llegó, no nada más cuántos renglones
        detalle: articulosRecibidos.map(item => ({
          nombre: item.detalle.articulo.nombre,
          cantidad: item.cantidad_recibida,
          unidad: item.detalle.articulo.unidad
        })),
        // La leyenda de los 7 días solo aplica si esta recepción dejó ventana de conteo
        ventanaConteo: !!conteoHasta
      });
    } catch (waError) {
      console.error('Error al avisar por WhatsApp:', waError.message);
    }

    res.status(200).json({
      success: true,
      message: nuevoEstado === 'recibida'
        ? 'Orden recibida completamente'
        : `Recepción parcial registrada (${porcentajeTotal}% completo)`,
      data: {
        orden: ordenActualizada,
        movimiento: {
          id: movimiento.id,
          ticket_id: movimiento.ticket_id,
          fecha_hora: movimiento.fecha_hora
        },
        articulos_recibidos: actualizacionesStock,
        estado_nuevo: nuevoEstado,
        progreso: {
          articulos_completos: articulosCompletos,
          articulos_pendientes: articulosPendientes,
          porcentaje_total: porcentajeTotal
        }
      }
    });

  } catch (error) {
    await transaction.rollback();
    console.error('Error al recibir mercancía:', error);
    res.status(500).json({
      success: false,
      message: 'Error al recibir la mercancía',
      error: error.message
    });
  }
};

// 23-dic-2026 · Reusar el historial con las columnas de cada lector, sin mandar usuarios al Conector.
export const recepcionesDeOrden = (id, seleccion) => Movimiento.findAll({
  where: { orden_compra_id: id, tipo: 'entrada_orden_compra' },
  ...seleccion,
  order: [['fecha_hora', 'ASC']]
});

/**
 * Obtener historial de recepciones de una orden de compra
 */
export const obtenerHistorialRecepciones = async (req, res) => {
  try {
    const { id } = req.params;

    // Verificar que la orden existe
    const orden = await OrdenCompra.findByPk(id);

    if (!orden) {
      return res.status(404).json({
        success: false,
        message: 'Orden de compra no encontrada'
      });
    }

    // Obtener todos los movimientos de tipo entrada_orden_compra para esta orden
    const recepciones = await recepcionesDeOrden(id, {
      include: [
        {
          model: Usuario,
          as: 'usuario',
          attributes: ['id', 'nombre', 'email', 'rol']
        },
        {
          model: DetalleMovimiento,
          as: 'detalles',
          include: [
            {
              model: Articulo,
              as: 'articulo',
              attributes: ['id', 'nombre', 'unidad']
            }
          ]
        }
      ]
    });

    // Construir resumen
    const resumen = {
      total_recepciones: recepciones.length,
      primera_recepcion: recepciones.length > 0 ? recepciones[0].fecha_hora : null,
      ultima_recepcion: recepciones.length > 0 ? recepciones[recepciones.length - 1].fecha_hora : null
    };

    res.status(200).json({
      success: true,
      data: {
        recepciones,
        resumen
      }
    });

  } catch (error) {
    console.error('Error al obtener historial de recepciones:', error);
    res.status(500).json({
      success: false,
      message: 'Error al obtener el historial de recepciones',
      error: error.message
    });
  }
};

/**
 * Obtener progreso de recepción de una orden de compra
 */
export const obtenerProgresoRecepcion = async (req, res) => {
  try {
    const { id } = req.params;

    const orden = await OrdenCompra.findByPk(id, {
      include: [
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [
            {
              model: Articulo,
              as: 'articulo',
              attributes: ['id', 'nombre', 'unidad']
            }
          ]
        }
      ]
    });

    if (!orden) {
      return res.status(404).json({
        success: false,
        message: 'Orden de compra no encontrada'
      });
    }

    // Calcular progreso por artículo
    const articulos = orden.detalles.map(detalle => {
      const cantidadSolicitada = parseFloat(detalle.cantidad_solicitada);
      const cantidadRecibida = parseFloat(detalle.cantidad_recibida) || 0;
      const pendiente = cantidadSolicitada - cantidadRecibida;
      const porcentaje = Math.round((cantidadRecibida / cantidadSolicitada) * 100);
      const completo = cantidadRecibida >= cantidadSolicitada;

      return {
        detalle_id: detalle.id,
        articulo_id: detalle.articulo.id,
        articulo: detalle.articulo.nombre,
        unidad: detalle.articulo.unidad,
        cantidad_solicitada: cantidadSolicitada,
        cantidad_recibida: cantidadRecibida,
        pendiente,
        porcentaje,
        completo
      };
    });

    // Calcular resumen general
    const totalArticulos = articulos.length;
    const articulosCompletos = articulos.filter(a => a.completo).length;
    const articulosPendientes = totalArticulos - articulosCompletos;
    const porcentajeTotal = Math.round(
      (articulos.reduce((sum, a) => sum + a.cantidad_recibida, 0) /
        articulos.reduce((sum, a) => sum + a.cantidad_solicitada, 0)) * 100
    );

    res.status(200).json({
      success: true,
      data: {
        orden_id: orden.id,
        ticket_id: orden.ticket_id,
        estado: orden.estado,
        articulos,
        resumen: {
          total_articulos: totalArticulos,
          articulos_completos: articulosCompletos,
          articulos_pendientes: articulosPendientes,
          porcentaje_total: porcentajeTotal
        }
      }
    });

  } catch (error) {
    console.error('Error al obtener progreso de recepción:', error);
    res.status(500).json({
      success: false,
      message: 'Error al obtener el progreso de recepción',
      error: error.message
    });
  }
};

/**
 * Completar orden manualmente
 * - Para casos donde no llegará toda la mercancía
 * - Cambia estado a 'recibida' aunque no esté 100% completado
 */
// Por qué no llegó un SKU al cerrar una orden incompleta (se le reporta al proveedor)
export const MOTIVOS_FALTANTE = {
  incompleto: 'Llegó incompleto (el proveedor no surtió todo)',
  calidad: 'Se regresó por calidad',
  danado: 'Llegó dañado',
  equivocado: 'Llegó otro producto / equivocado',
  otro: 'Otro'
};

/**
 * Cerrar una orden aunque no haya llegado todo.
 *
 * Almacén primero registra lo que sí llegó (POST /recibir) y luego cierra aquí con el
 * motivo de cada SKU que quedó corto. El reporte se guarda en `cierre_incompleto` para
 * reclamarle al proveedor, y lo que faltó vuelve a Solicitudes para la siguiente orden.
 *
 * Body: { faltantes: { [detalle_id]: 'incompleto'|'calidad'|... }, comentario }
 *   (compatibilidad: { motivo } de texto libre, como antes)
 */
export const completarOrdenManualmente = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { id } = req.params;
    const { motivo, faltantes: motivosPorDetalle = {}, comentario } = req.body;
    const comentarioLimpio = (comentario || motivo || '').trim();

    const orden = await OrdenCompra.findByPk(id, {
      include: [
        { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'] },
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [{ model: Articulo, as: 'articulo', attributes: ['id', 'nombre', 'unidad', 'activo', 'proveedor_id'] }]
        }
      ],
      transaction
    });

    if (!orden) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Orden de compra no encontrada' });
    }
    if (orden.estado === 'recibida') {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Esta orden ya está completada' });
    }
    if (!['enviada', 'parcial'].includes(orden.estado)) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: `No se puede cerrar una orden en estado '${orden.estado}'` });
    }

    // Lo que quedó corto, renglón por renglón
    const faltantes = orden.detalles
      .map(det => {
        const solicitado = parseFloat(det.cantidad_solicitada) || 0;
        const recibido = parseFloat(det.cantidad_recibida) || 0;
        const tipo = motivosPorDetalle[det.id] || (motivo ? 'otro' : null);
        return {
          detalle_id: det.id,
          articulo_id: det.articulo_id,
          nombre: det.articulo?.nombre,
          unidad: det.articulo?.unidad,
          solicitado,
          recibido,
          faltante: Math.max(0, solicitado - recibido),
          motivo: tipo,
          motivo_texto: MOTIVOS_FALTANTE[tipo] || null
        };
      })
      .filter(f => f.faltante > 0);

    const sinMotivo = faltantes.filter(f => !MOTIVOS_FALTANTE[f.motivo]);
    if (sinMotivo.length > 0) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: `Falta decir por qué no llegó: ${sinMotivo.map(f => f.nombre).join(', ')}`
      });
    }
    if (faltantes.some(f => f.motivo === 'otro') && comentarioLimpio.length < 5) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Si el motivo es "Otro", explica qué pasó en el comentario' });
    }

    const fecha = new Date();
    const cierre = {
      fecha: fecha.toISOString(),
      cerrado_por: req.usuario.nombre,
      cerrado_por_id: req.usuario.id,
      comentario: comentarioLimpio || null,
      faltantes: faltantes.map(({ detalle_id, ...f }) => f)
    };

    const resumen = faltantes.length > 0
      ? faltantes.map(f => `${f.nombre}: llegaron ${f.recibido} de ${f.solicitado} ${f.unidad || ''} (${f.motivo_texto})`).join('; ')
      : 'Sin faltantes';
    const nota = `[CERRADA INCOMPLETA] ${fecha.toLocaleString('es-MX')} por ${req.usuario.nombre}: ${resumen}${comentarioLimpio ? `. ${comentarioLimpio}` : ''}`;

    await orden.update({
      estado: 'recibida',
      fecha_recepcion: fecha,
      cierre_incompleto: cierre,
      observaciones: orden.observaciones ? `${orden.observaciones}\n\n${nota}` : nota
    }, { transaction });

    // Cerrar el ciclo de las solicitudes de esta orden (en_orden -> completada)
    await SolicitudCompra.update(
      { estado: 'completada' },
      { where: { orden_compra_id: orden.id, estado: 'en_orden' }, transaction }
    );

    // Lo que faltó vuelve a Solicitudes para armar la siguiente orden. Si el artículo
    // ya tiene una pendiente (p. ej. del barrido) no se duplica.
    const solicitudesNuevas = [];
    for (const f of faltantes) {
      const pendiente = await SolicitudCompra.findOne({
        where: { articulo_id: f.articulo_id, estado: 'pendiente' },
        transaction
      });
      if (pendiente) continue;
      const sol = await SolicitudCompra.create({
        ticket_id: await siguienteTicket(transaction),
        articulo_id: f.articulo_id,
        cantidad_solicitada: f.faltante,
        motivo: `[Faltante ${orden.ticket_id}] ${f.motivo_texto}. Llegaron ${f.recibido} de ${f.solicitado}.`,
        usuario_solicitante_id: req.usuario.id,
        proveedor_id: orden.proveedor_id || null,
        prioridad: 'alta',
        estado: 'pendiente'
      }, { transaction });
      solicitudesNuevas.push(sol.ticket_id);
    }

    await transaction.commit();

    if (solicitudesNuevas.length > 0) programarBarridoCompras({ usuarioId: req.usuario.id });

    try {
      await notificarPorRol({
        roles: ['compras', 'administrador'],
        tipo: 'orden_completada_manual',
        titulo: `Orden ${orden.ticket_id} cerrada incompleta`,
        mensaje: `${req.usuario.nombre} cerró la orden de ${orden.proveedor?.nombre || 'sin proveedor'}. ${resumen}`,
        url: '/ordenes-compra',
        datos_adicionales: {
          orden_id: orden.id,
          ticket_id: orden.ticket_id,
          completado_por: req.usuario.nombre,
          cierre_incompleto: cierre
        }
      });
    } catch (notifError) {
      console.error('Error al enviar notificación:', notifError);
    }

    res.status(200).json({
      success: true,
      message: solicitudesNuevas.length > 0
        ? `Orden cerrada. Lo que faltó quedó en Solicitudes (${solicitudesNuevas.length}) para la siguiente orden`
        : 'Orden cerrada',
      data: { orden, cierre_incompleto: cierre, solicitudes_creadas: solicitudesNuevas }
    });
  } catch (error) {
    if (transaction && !transaction.finished) await transaction.rollback();
    console.error('Error al completar orden:', error);
    res.status(500).json({
      success: false,
      message: 'Error al cerrar la orden',
      error: error.message
    });
  }
};

/**
 * Generar solicitudes de compra para artículos con stock bajo
 * - Busca artículos activos con stock_actual < stock_minimo
 * - Verifica que no tengan solicitudes pendientes
 * - Crea solicitudes automáticamente
 */
export const generarSolicitudesStockBajo = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    console.log('🔍 Buscando artículos con stock bajo...');

    // Buscar artículos con stock por debajo del mínimo
    const articulosBajos = await Articulo.findAll({
      where: {
        activo: true,
        // stock_minimo = 0 → SKU sin reposición, no se compra por stock bajo
        stock_minimo: { [Op.gt]: 0 },
        stock_actual: {
          [Op.lt]: sequelize.col('stock_minimo')
        }
      },
      attributes: ['id', 'nombre', 'codigo_ean13', 'unidad', 'stock_actual', 'stock_minimo', 'stock_maximo'],
      transaction
    });

    console.log(`📦 Encontrados ${articulosBajos.length} artículos con stock bajo`);

    if (articulosBajos.length === 0) {
      await transaction.rollback();
      return res.status(200).json({
        success: true,
        message: 'No hay artículos con stock bajo',
        data: { solicitudes_creadas: [] }
      });
    }

    // Obtener solicitudes pendientes existentes
    const solicitudesPendientes = await SolicitudCompra.findAll({
      where: { estado: 'pendiente' },
      attributes: ['articulo_id'],
      transaction
    });

    const articulosConSolicitud = new Set(solicitudesPendientes.map(s => s.articulo_id));

    // Filtrar artículos que NO tienen solicitud pendiente
    const articulosSinSolicitud = articulosBajos.filter(a => !articulosConSolicitud.has(a.id));

    console.log(`✅ ${articulosSinSolicitud.length} artículos sin solicitud pendiente`);

    if (articulosSinSolicitud.length === 0) {
      await transaction.rollback();
      return res.status(200).json({
        success: true,
        message: 'Todos los artículos con stock bajo ya tienen solicitudes pendientes',
        data: { solicitudes_creadas: [] }
      });
    }

    // Generar ticket_id base
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yy = String(now.getFullYear()).slice(-2);
    const hh = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');
    const ddmmyy = `${dd}${mm}${yy}`;
    const hhmm = `${hh}${min}`;

    // Obtener contador de solicitudes del día
    const contadorBase = await SolicitudCompra.count({
      where: {
        created_at: {
          [Op.gte]: new Date(now.getFullYear(), now.getMonth(), now.getDate())
        }
      },
      transaction
    });

    const solicitudesCreadas = [];
    let contador = 0;

    // Crear solicitudes para cada artículo
    for (const articulo of articulosSinSolicitud) {
      contador++;
      const nn = String(contadorBase + contador).padStart(2, '0');
      const ticket_id = `SC-${ddmmyy}-${hhmm}-${nn}`;

      // Calcular cantidad a solicitar (hasta el stock máximo o mínimo + 50%)
      const stockMaximo = articulo.stock_maximo || (articulo.stock_minimo * 3);
      const cantidadAReponer = Math.max(stockMaximo - parseFloat(articulo.stock_actual), parseFloat(articulo.stock_minimo));

      // Determinar prioridad según qué tan bajo esté el stock
      const stockActual = parseFloat(articulo.stock_actual);
      const stockMinimo = parseFloat(articulo.stock_minimo);
      let prioridad = 'media';

      if (stockActual <= 0) {
        prioridad = 'urgente';
      } else if (stockActual < (stockMinimo * 0.5)) {
        prioridad = 'alta';
      }

      const solicitud = await SolicitudCompra.create({
        ticket_id,
        articulo_id: articulo.id,
        cantidad_solicitada: Math.ceil(cantidadAReponer),
        prioridad,
        motivo: `Stock bajo detectado automáticamente. Stock actual: ${stockActual} ${articulo.unidad}, mínimo: ${stockMinimo} ${articulo.unidad}`,
        estado: 'pendiente',
        usuario_solicitante_id: req.usuario.id,
        fecha_solicitud: now
      }, { transaction });

      console.log(`  ✅ Solicitud ${ticket_id} creada para ${articulo.nombre} (${cantidadAReponer} ${articulo.unidad})`);

      solicitudesCreadas.push({
        ticket_id: solicitud.ticket_id,
        articulo: articulo.nombre,
        cantidad: solicitud.cantidad_solicitada,
        prioridad: solicitud.prioridad
      });
    }

    await transaction.commit();

    console.log(`✨ ${solicitudesCreadas.length} solicitudes de compra generadas automáticamente`);
    programarBarridoCompras({ usuarioId: req.usuario.id });

    res.status(201).json({
      success: true,
      message: `Se generaron ${solicitudesCreadas.length} solicitudes de compra automáticamente`,
      data: { solicitudes_creadas: solicitudesCreadas }
    });

  } catch (error) {
    await transaction.rollback();
    console.error('Error al generar solicitudes:', error);
    res.status(500).json({
      success: false,
      message: 'Error al generar solicitudes de compra',
      error: error.message
    });
  }
};

/**
 * Aprobar una orden de compra (solo administradores)
 */
export const aprobarOrden = async (req, res) => {
  try {
    const { id } = req.params;

    const orden = await OrdenCompra.findByPk(id, {
      include: [
        { model: Usuario, as: 'creador', attributes: ['id', 'nombre', 'email'] },
        { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'] },
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [{
            model: Articulo,
            as: 'articulo',
            include: [{ model: Categoria, as: 'categoria' }]
          }]
        }
      ]
    });

    if (!orden) {
      return res.status(404).json({ success: false, message: 'Orden no encontrada' });
    }

    if (orden.estado !== 'pendiente_aprobacion') {
      return res.status(400).json({
        success: false,
        message: `No se puede aprobar una orden con estado "${orden.estado}". Solo se pueden aprobar órdenes pendientes de aprobación.`
      });
    }

    await orden.update({
      estado: 'enviada',
      motivo_rechazo: null,
      aprobado_por_id: req.usuario.id,
      fecha_aprobacion: new Date(),
      fecha_envio: new Date()
    });

    // Notificar al creador de la orden
    try {
      await crearNotificacion({
        usuario_id: orden.usuario_creador_id,
        tipo: 'orden_estado_cambiado',
        titulo: '✅ Orden de compra aprobada',
        mensaje: `${req.usuario.nombre} aprobó tu orden ${orden.ticket_id}. Ya está lista para enviar al proveedor.`,
        url: '/ordenes-compra',
        datos_adicionales: {
          orden_id: orden.id,
          ticket_id: orden.ticket_id,
          aprobado_por: req.usuario.nombre
        }
      });
    } catch (notifError) {
      console.error('Error al notificar aprobación:', notifError);
    }

    // Enviar email a usuarios de compras (fire-and-forget)
    enviarEmailEstadoOrden(orden, 'aprobada', null, req.usuario.nombre).catch(e => {
      console.error('❌ [aprobarOrden] Error al enviar email:', e.message);
      console.error('   Stack:', e.stack);
    });

    // Almacén se entera de lo que va a llegar (sin importes): es quien lo va a recibir.
    import('../services/whatsapp.service.js')
      .then(({ avisarRequisicionesOrdenAprobada }) => avisarRequisicionesOrdenAprobada(orden))
      .catch(e => console.error('Error al avisar a Requisiciones:', e.message));

    res.json({
      success: true,
      message: `Orden ${orden.ticket_id} aprobada exitosamente`,
      data: { orden }
    });

  } catch (error) {
    console.error('Error al aprobar orden:', error);
    res.status(500).json({
      success: false,
      message: 'Error al aprobar la orden',
      error: error.message
    });
  }
};

/**
 * Rechazar una orden de compra (solo administradores)
 */
export const rechazarOrden = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { id } = req.params;
    const { motivo } = req.body;

    if (!motivo || motivo.trim() === '') {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Se requiere un motivo de rechazo'
      });
    }

    const orden = await OrdenCompra.findByPk(id, {
      include: [
        { model: Usuario, as: 'creador', attributes: ['id', 'nombre', 'email'] },
        { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'] }
      ],
      transaction
    });

    if (!orden) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Orden no encontrada' });
    }

    if (orden.estado !== 'pendiente_aprobacion') {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: `No se puede rechazar una orden con estado "${orden.estado}". Solo se pueden rechazar órdenes pendientes de aprobación.`
      });
    }

    await orden.update({
      estado: 'rechazada',
      motivo_rechazo: motivo.trim(),
      aprobado_por_id: req.usuario.id,
      fecha_aprobacion: new Date()
    }, { transaction });

    // Revertir solicitudes asociadas a esta orden (canceladas o en_orden) a pendiente
    const solicitudesRevertidas = await SolicitudCompra.update(
      {
        estado: 'pendiente',
        orden_compra_id: null,
        observaciones: `[Revertida automáticamente] La orden ${orden.ticket_id} fue rechazada. Solicitud vuelve a estado pendiente.`
      },
      {
        where: {
          orden_compra_id: id,
          estado: { [Op.in]: ['cancelada', 'en_orden'] }
        },
        transaction
      }
    );

    if (solicitudesRevertidas[0] > 0) {
      console.log(`✅ ${solicitudesRevertidas[0]} solicitud(es) revertidas a pendiente por rechazo de orden ${orden.ticket_id}`);
    }

    await transaction.commit();

    // Notificar al creador de la orden
    try {
      await crearNotificacion({
        usuario_id: orden.usuario_creador_id,
        tipo: 'orden_estado_cambiado',
        titulo: '❌ Orden de compra rechazada',
        mensaje: `${req.usuario.nombre} rechazó tu orden ${orden.ticket_id}. Motivo: ${motivo.trim()}`,
        url: '/ordenes-compra',
        datos_adicionales: {
          orden_id: orden.id,
          ticket_id: orden.ticket_id,
          rechazado_por: req.usuario.nombre,
          motivo: motivo.trim()
        }
      });
    } catch (notifError) {
      console.error('Error al notificar rechazo:', notifError);
    }

    // Enviar email al creador (fire-and-forget)
    enviarEmailEstadoOrden(orden, 'rechazada', motivo.trim(), req.usuario.nombre).catch(e => {
      console.error('❌ [rechazarOrden] Error al enviar email:', e.message);
      console.error('   Stack:', e.stack);
    });

    res.json({
      success: true,
      message: `Orden ${orden.ticket_id} rechazada`,
      data: {
        orden,
        solicitudes_revertidas: solicitudesRevertidas[0]
      }
    });

  } catch (error) {
    await transaction.rollback();
    console.error('Error al rechazar orden:', error);
    res.status(500).json({
      success: false,
      message: 'Error al rechazar la orden',
      error: error.message
    });
  }
};

/**
 * A9 · PLA-06 · Correo de órdenes en dos pasos.
 *
 * GET  /api/ordenes-compra/aprobar-email?token=…  → ya NO aprueba: muestra el resumen y el botón «Aprobar» (un revisor
 *      automático de enlaces que abre la liga ya no aprueba nada).
 * POST /api/ordenes-compra/aprobar-email (token)  → aprueba como antes, si la orden no cambió desde el correo.
 * Con OC_CORREO_PIDE_SESION=1 (decisión N5, llega con Cuentas 3G) el correo solo muestra el resumen y manda a aprobar
 * desde Planta con sesión de administración.
 */
const correoPideSesion = () => String(process.env.OC_CORREO_PIDE_SESION ?? '').trim() === '1';

const cargarOrdenDelCorreo = (ordenId) => OrdenCompra.findByPk(ordenId, {
  include: [
    { model: Usuario, as: 'creador', attributes: ['id', 'nombre', 'email'] },
    { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'] },
    {
      model: DetalleOrdenCompra,
      as: 'detalles',
      include: [{
        model: Articulo,
        as: 'articulo',
        include: [{ model: Categoria, as: 'categoria' }]
      }]
    }
  ]
});

/**
 * ¿La liga del correo todavía corresponde a la orden como está? La nueva trae la huella; la vieja (sin huella) solo
 * vale si la orden no se editó después de mandar el correo (5 s de margen: el correo sale justo después de guardar).
 */
const ligaDelCorreoVigente = (decoded, orden) => {
  if (decoded.huella) return decoded.huella === huellaOrden(orden);
  const editada = orden.updated_at ? new Date(orden.updated_at).getTime() : 0;
  return editada <= (Number(decoded.iat) + 5) * 1000;
};

/** Revisa la liga y la orden. Devuelve { orden, decoded } o { pagina, status } para contestar. */
const revisarLigaDeAprobacion = async (token) => {
  if (!token) return { pagina: paginaResultado('Error', 'Token no proporcionado', false), status: 400 };

  const decoded = verificarTokenAprobacion(token);
  if (!decoded || decoded.accion !== 'aprobar') {
    return { pagina: paginaResultado('Error', 'El enlace ha expirado o es inválido. Ingresa al sistema para aprobar la orden.', false), status: 400 };
  }

  const orden = await cargarOrdenDelCorreo(decoded.orden_id);
  if (!orden) return { pagina: paginaResultado('Error', 'Orden no encontrada', false), status: 404 };

  if (orden.estado !== 'pendiente_aprobacion') {
    return { pagina: paginaResultado('Ya procesada', `La orden ${orden.ticket_id} ya fue ${orden.estado === 'enviada' ? 'aprobada y enviada' : orden.estado}.`, orden.estado === 'enviada'), status: 200 };
  }

  if (!ligaDelCorreoVigente(decoded, orden)) {
    return {
      pagina: paginaResultado('La orden cambió', `La orden ${orden.ticket_id} cambió después de este correo (proveedor, artículos, cantidades o precios), así que este enlace ya no la aprueba. Usa el correo más reciente de esa orden o apruébala en Planta › Compras › Órdenes de compra.`, false),
      status: 409
    };
  }
  return { orden, decoded };
};

/**
 * Aprobar orden de compra por email: primer paso (GET). Muestra el resumen y el botón «Aprobar»; no cambia nada.
 */
export const aprobarPorEmail = async (req, res) => {
  try {
    const r = await revisarLigaDeAprobacion(req.query.token);
    if (r.pagina) return enviarHTML(res, r.pagina, r.status);
    return enviarHTML(res, paginaConfirmarAprobacion(r.orden, req.query.token, { pideSesion: correoPideSesion() }));
  } catch (error) {
    console.error('Error al mostrar la aprobación por email:', error);
    return enviarHTML(res, paginaResultado('Error', 'Ocurrió un error al cargar la orden.', false), 500);
  }
};

/**
 * Aprobar orden de compra por email: segundo paso (POST del botón «Aprobar»). Aprueba como antes si la orden no cambió.
 */
export const confirmarAprobacionPorEmail = async (req, res) => {
  try {
    if (correoPideSesion()) {
      return enviarHTML(res, paginaResultado('Aprueba desde Planta', 'Por seguridad, las órdenes ya se aprueban desde Planta con tu sesión: Compras › Órdenes de compra.', false), 403);
    }

    const r = await revisarLigaDeAprobacion(req.body?.token);
    if (r.pagina) return enviarHTML(res, r.pagina, r.status);
    const { orden, decoded } = r;
    // Firma: a qué buzón se mandó el correo (las ligas viejas no lo traen)
    const firma = decoded.para ? `Administrador (por correo a ${decoded.para})` : 'Administrador (por email)';

    await orden.update({
      estado: 'enviada',
      motivo_rechazo: null,
      fecha_aprobacion: new Date(),
      fecha_envio: new Date()
    });

    // Notificar al creador
    try {
      await crearNotificacion({
        usuario_id: orden.usuario_creador_id,
        tipo: 'orden_estado_cambiado',
        titulo: '✅ Orden de compra aprobada',
        mensaje: `Tu orden ${orden.ticket_id} ha sido aprobada por email. Ya está lista para enviar al proveedor.`,
        url: '/ordenes-compra'
      });
    } catch (e) { /* ignore */ }

    enviarEmailEstadoOrden(orden, 'aprobada', null, firma).catch(e => {
      console.error('❌ [aprobarPorEmail] Error al enviar email:', e.message);
      console.error('   Stack:', e.stack);
    });

    return enviarHTML(res, paginaResultado('✅ Orden Aprobada y Enviada', `La orden ${orden.ticket_id} ha sido aprobada y enviada al proveedor exitosamente.`, true));

  } catch (error) {
    console.error('Error al aprobar por email:', error);
    return enviarHTML(res, paginaResultado('Error', 'Ocurrió un error al procesar la aprobación.', false), 500);
  }
};

/**
 * Eliminar orden de compra (solo rechazadas o canceladas)
 * - Compras, Almacén y Administradores pueden eliminar
 * - Solo se pueden eliminar órdenes que NO han afectado inventario
 */
export const eliminarOrden = async (req, res) => {
  const transaction = await sequelize.transaction();

  try {
    const { id } = req.params;

    const orden = await OrdenCompra.findByPk(id, {
      include: [
        { model: DetalleOrdenCompra, as: 'detalles' },
        { model: SolicitudCompra, as: 'solicitudes_origen' }
      ],
      transaction
    });

    if (!orden) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Orden no encontrada'
      });
    }

    // Solo se pueden eliminar órdenes rechazadas o canceladas
    if (!['rechazada', 'cancelada'].includes(orden.estado)) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: `No se puede eliminar una orden con estado "${orden.estado}". Solo se pueden eliminar órdenes rechazadas o canceladas.`
      });
    }

    // Verificar que no haya recepciones asociadas
    const recepciones = await Movimiento.count({
      where: { orden_compra_id: id },
      transaction
    });

    if (recepciones > 0) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'No se puede eliminar una orden que tiene recepciones de mercancía. Use la función de anular en su lugar.'
      });
    }

    const ticket_id = orden.ticket_id;

    // Revertir TODAS las solicitudes vinculadas (canceladas o en_orden) a pendiente
    const solicitudesRevertidas = await SolicitudCompra.update(
      {
        orden_compra_id: null,
        estado: 'pendiente',
        observaciones: `[Revertida automáticamente] La orden ${ticket_id} fue eliminada. Solicitud vuelve a estado pendiente.`
      },
      {
        where: {
          orden_compra_id: id,
          estado: { [Op.in]: ['cancelada', 'en_orden'] }
        },
        transaction
      }
    );

    if (solicitudesRevertidas[0] > 0) {
      console.log(`✅ ${solicitudesRevertidas[0]} solicitud(es) revertidas a pendiente por eliminación de orden ${ticket_id}`);
    }

    // Eliminar detalles primero (cascade debería hacerlo, pero por seguridad)
    await DetalleOrdenCompra.destroy({
      where: { orden_compra_id: id },
      transaction
    });

    // Eliminar la orden
    await orden.destroy({ transaction });

    await transaction.commit();

    res.json({
      success: true,
      message: `Orden ${ticket_id} eliminada exitosamente`,
      data: {
        solicitudes_revertidas: solicitudesRevertidas[0]
      }
    });

  } catch (error) {
    await transaction.rollback();
    console.error('Error al eliminar orden:', error);
    res.status(500).json({
      success: false,
      message: 'Error al eliminar la orden',
      error: error.message
    });
  }
};

/**
 * Reabrir orden rechazada
 * - Solo administradores y compras pueden reabrir
 * - La orden vuelve a estado pendiente_aprobacion para pasar nuevamente por el proceso de aprobación
 */
export const reabrirOrden = async (req, res) => {
  try {
    const { id } = req.params;

    const orden = await OrdenCompra.findByPk(id, {
      include: [
        { model: Usuario, as: 'creador', attributes: ['id', 'nombre'] },
        { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'] }
      ]
    });

    if (!orden) {
      return res.status(404).json({
        success: false,
        message: 'Orden no encontrada'
      });
    }

    if (orden.estado !== 'rechazada') {
      return res.status(400).json({
        success: false,
        message: `No se puede reabrir una orden con estado "${orden.estado}". Solo se pueden reabrir órdenes rechazadas.`
      });
    }

    await orden.update({
      estado: 'pendiente_aprobacion',
      motivo_rechazo: null,
      aprobado_por_id: null,
      fecha_aprobacion: null
    });

    // Notificar al creador
    try {
      await crearNotificacion({
        usuario_id: orden.usuario_creador_id,
        tipo: 'orden_estado_cambiado',
        titulo: '🔄 Orden reabierta',
        mensaje: `${req.usuario.nombre} reabrió tu orden ${orden.ticket_id}. Vuelve a estar pendiente de aprobación.`,
        url: '/ordenes-compra',
        datos_adicionales: {
          orden_id: orden.id,
          ticket_id: orden.ticket_id,
          reabierto_por: req.usuario.nombre
        }
      });
    } catch (notifError) {
      console.error('Error al notificar reapertura:', notifError);
    }

    res.json({
      success: true,
      message: `Orden ${orden.ticket_id} reabierta. Ahora está pendiente de aprobación`,
      data: { orden }
    });

  } catch (error) {
    console.error('Error al reabrir orden:', error);
    res.status(500).json({
      success: false,
      message: 'Error al reabrir la orden',
      error: error.message
    });
  }
};

/**
 * Mostrar formulario para rechazar orden por email
 */
export const mostrarFormularioRechazo = async (req, res) => {
  try {
    const { token } = req.query;

    if (!token) {
      return enviarHTML(res, paginaResultado('Error', 'Token no proporcionado', false), 400);
    }

    const decoded = verificarTokenAprobacion(token);
    if (!decoded || decoded.accion !== 'rechazar') {
      return enviarHTML(res, paginaResultado('Error', 'El enlace ha expirado o es inválido. Ingresa al sistema para rechazar la orden.', false));
    }

    const orden = await OrdenCompra.findByPk(decoded.orden_id, {
      include: [
        { model: Usuario, as: 'creador', attributes: ['id', 'nombre'] },
        { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'] }
      ]
    });

    if (!orden) {
      return enviarHTML(res, paginaResultado('Error', 'Orden no encontrada', false), 404);
    }

    if (orden.estado !== 'pendiente_aprobacion') {
      return enviarHTML(res, paginaResultado('Ya procesada', `La orden ${orden.ticket_id} ya fue ${orden.estado}.`, false));
    }

    // Mostrar formulario
    return enviarHTML(res, paginaFormularioRechazo(orden, token));

  } catch (error) {
    console.error('Error al mostrar formulario de rechazo:', error);
    return enviarHTML(res, paginaResultado('Error', 'Error al cargar el formulario. Intenta nuevamente.', false), 500);
  }
};

/**
 * Procesar rechazo de orden por email
 */
export const rechazarPorEmail = async (req, res) => {
  try {
    const { token, motivo } = req.body;

    if (!token) {
      return enviarHTML(res, paginaResultado('Error', 'Token no proporcionado', false), 400);
    }

    if (!motivo || motivo.trim() === '') {
      return enviarHTML(res, paginaResultado('Error', 'Debes proporcionar un motivo de rechazo', false), 400);
    }

    const decoded = verificarTokenAprobacion(token);
    if (!decoded || decoded.accion !== 'rechazar') {
      return enviarHTML(res, paginaResultado('Error', 'El enlace ha expirado o es inválido. Ingresa al sistema para rechazar la orden.', false));
    }

    const orden = await OrdenCompra.findByPk(decoded.orden_id, {
      include: [
        { model: Usuario, as: 'creador', attributes: ['id', 'nombre', 'email'] },
        { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'] }
      ]
    });

    if (!orden) {
      return enviarHTML(res, paginaResultado('Error', 'Orden no encontrada', false), 404);
    }

    if (orden.estado !== 'pendiente_aprobacion') {
      return enviarHTML(res, paginaResultado('Ya procesada', `La orden ${orden.ticket_id} ya fue ${orden.estado}.`, false));
    }

    await orden.update({
      estado: 'rechazada',
      motivo_rechazo: motivo.trim(),
      fecha_aprobacion: new Date()
    });

    // Notificar al creador
    try {
      await crearNotificacion({
        usuario_id: orden.usuario_creador_id,
        tipo: 'orden_estado_cambiado',
        titulo: '❌ Orden de compra rechazada',
        mensaje: `Tu orden ${orden.ticket_id} ha sido rechazada por email. Motivo: ${motivo.trim()}`,
        url: '/ordenes-compra'
      });
    } catch (e) { /* ignore */ }

    enviarEmailEstadoOrden(orden, 'rechazada', motivo.trim(), 'Administrador (por email)').catch(e => {
      console.error('❌ [rechazarPorEmail] Error al enviar email:', e.message);
      console.error('   Stack:', e.stack);
    });

    return enviarHTML(res, paginaResultado('❌ Orden Rechazada', `La orden ${orden.ticket_id} ha sido rechazada. El creador fue notificado.`, false));

  } catch (error) {
    console.error('Error al rechazar por email:', error);
    return enviarHTML(res, paginaResultado('Error', 'Error al procesar el rechazo. Intenta nuevamente.', false), 500);
  }
};

/**
 * A9 · PLA-06: al volver a pedir la autorización por WhatsApp, los avisos anteriores de la orden quedan
 * «reemplazados» por el más nuevo. Una palomita sobre uno de ellos ya no aprueba (ver /:id/decision).
 */
export const marcarAvisosReemplazados = async (ordenId) => {
  try {
    const avisos = await AvisoWhatsApp.findAll({
      where: { tipo: 'aprobacion_orden', referencia_id: ordenId },
      attributes: ['id', 'reemplazado_por_id'],
      order: [['id', 'DESC']]
    });
    const [nuevo, ...anteriores] = avisos;
    const ids = anteriores.filter(a => !a.reemplazado_por_id).map(a => a.id);
    if (nuevo && ids.length) {
      await AvisoWhatsApp.update({ reemplazado_por_id: nuevo.id }, { where: { id: ids } });
      console.log(`🔁 Orden ${ordenId}: ${ids.length} aviso(s) de autorización reemplazado(s) por el ${nuevo.id}`);
    }
    return ids.length;
  } catch (error) {
    console.error('⚠️ No se pudieron marcar los avisos reemplazados:', error.message);
    return 0;
  }
};

const escHTML = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pesos = (v) => `$${(Number.parseFloat(v) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Página del primer paso del correo: resumen de la orden y el botón «Aprobar» (A9 · PLA-06)
function paginaConfirmarAprobacion(orden, token, { pideSesion = false } = {}) {
  const renglones = (orden.detalles || []).map(d => `
            <tr>
                <td style="padding:10px 8px 10px 0;border-bottom:1px solid #e5e7eb;color:#111827;">${escHTML(d.articulo?.nombre || 'Sin nombre')}<br><span style="font-size:13px;color:#6b7280;">${pesos(d.costo_unitario)} c/u</span></td>
                <td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;text-align:right;white-space:nowrap;color:#374151;">${(Number.parseFloat(d.cantidad_solicitada) || 0).toLocaleString('es-MX')} ${escHTML(d.articulo?.unidad || '')}</td>
                <td style="padding:10px 0 10px 8px;border-bottom:1px solid #e5e7eb;text-align:right;white-space:nowrap;font-weight:600;color:#111827;">${pesos(d.subtotal)}</td>
            </tr>`).join('');
  const frontend = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
  const accion = pideSesion
    ? `<div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:16px;color:#1e3a8a;font-size:15px;line-height:1.5;">
            Por seguridad, esta orden se aprueba desde Planta con tu sesión: <strong>Compras › Órdenes de compra</strong>.
            ${frontend ? `<br><a href="${escHTML(frontend)}/ordenes-compra" style="color:#1d4ed8;font-weight:600;">Abrir Planta</a>` : ''}
        </div>`
    : `<form method="POST" action="/api/ordenes-compra/aprobar-email" style="margin:0;" onsubmit="this.querySelector('button').disabled=true">
            <input type="hidden" name="token" value="${escHTML(token)}">
            <button type="submit" style="width:100%;background:#059669;color:white;border:none;padding:16px;border-radius:10px;font-size:17px;font-weight:700;cursor:pointer;">
                ✅ Aprobar
            </button>
        </form>
        <p style="font-size:13px;color:#6b7280;margin:14px 0 0;text-align:center;line-height:1.5;">
            Al aprobar, la orden pasa a «Enviada» y se avisa a Compras. Si no la quieres aprobar, cierra esta página; para rechazarla usa el botón «Rechazar» del correo.
        </p>`;
  return `
<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="robots" content="noindex">
    <title>Aprobar orden ${escHTML(orden.ticket_id)} - 3G Inventario</title>
</head>
<body style="margin:0;padding:20px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;box-sizing:border-box;">
    <div style="max-width:560px;width:100%;padding:24px;background:white;border-radius:16px;box-shadow:0 4px 20px rgba(0,0,0,0.1);box-sizing:border-box;">
        <p style="margin:0 0 4px;font-size:13px;color:#6b7280;text-transform:uppercase;letter-spacing:.04em;font-weight:600;">Orden de compra por aprobar</p>
        <h1 style="font-size:26px;color:#111827;margin:0 0 16px;font-weight:700;">${escHTML(orden.ticket_id)}</h1>
        <table style="width:100%;margin-bottom:16px;font-size:15px;">
            <tr><td style="padding:4px 0;color:#6b7280;width:40%;">Proveedor</td><td style="padding:4px 0;color:#111827;font-weight:600;">${escHTML(orden.proveedor?.nombre || 'Sin proveedor')}</td></tr>
            <tr><td style="padding:4px 0;color:#6b7280;">La pidió</td><td style="padding:4px 0;color:#111827;">${escHTML(orden.creador?.nombre || 'N/A')}</td></tr>
            ${orden.observaciones ? `<tr><td style="padding:4px 0;color:#6b7280;vertical-align:top;">Observaciones</td><td style="padding:4px 0;color:#111827;">${escHTML(orden.observaciones)}</td></tr>` : ''}
        </table>
        <div style="overflow-x:auto;margin-bottom:20px;">
            <table style="width:100%;border-collapse:collapse;font-size:15px;">
                <thead>
                    <tr style="border-bottom:2px solid #e5e7eb;">
                        <th style="padding:8px 8px 8px 0;text-align:left;color:#6b7280;font-size:13px;">Artículo</th>
                        <th style="padding:8px;text-align:right;color:#6b7280;font-size:13px;">Cantidad</th>
                        <th style="padding:8px 0 8px 8px;text-align:right;color:#6b7280;font-size:13px;">Subtotal</th>
                    </tr>
                </thead>
                <tbody>${renglones}</tbody>
                <tfoot>
                    <tr><td colspan="2" style="padding:12px 8px 12px 0;text-align:right;font-weight:700;color:#374151;">Total</td><td style="padding:12px 0 12px 8px;text-align:right;font-weight:700;font-size:18px;color:#059669;white-space:nowrap;">${pesos(orden.total_estimado)}</td></tr>
                </tfoot>
            </table>
        </div>
        ${accion}
    </div>
</body>
</html>`;
}

// Helper para enviar HTML
function enviarHTML(res, html, statusCode = 200) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(statusCode).send(html);
}

// Página HTML de resultado para approve-by-email
function paginaResultado(titulo, mensaje, exito) {
  const color = exito ? '#059669' : '#dc2626';
  return `
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${titulo} - 3G Inventario</title>
    <style>
        @keyframes fadeIn {
            from { opacity: 0; transform: translateY(20px); }
            to { opacity: 1; transform: translateY(0); }
        }
        @keyframes bounce {
            0%, 100% { transform: scale(1); }
            50% { transform: scale(1.1); }
        }
        .container {
            animation: fadeIn 0.5s ease-out;
        }
        .icon {
            animation: bounce 0.6s ease-out;
        }
    </style>
</head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;">
    <div class="container" style="max-width:420px;text-align:center;padding:40px;background:white;border-radius:16px;box-shadow:0 4px 20px rgba(0,0,0,0.1);">
        <div class="icon" style="font-size:72px;margin-bottom:16px;">${exito ? '✅' : '❌'}</div>
        <h1 style="font-size:26px;color:#111827;margin:0 0 12px;font-weight:700;">${titulo}</h1>
        <p style="font-size:15px;color:#6b7280;margin:0 0 28px;line-height:1.6;">${mensaje}</p>
        <button
           onclick="window.close(); setTimeout(() => alert('Puede cerrar esta pestaña manualmente'), 100);"
           style="display:inline-block;background:${color};color:white;border:none;padding:14px 28px;border-radius:10px;font-weight:600;font-size:15px;transition:transform 0.2s;cursor:pointer;"
           onmouseover="this.style.transform='scale(1.05)'"
           onmouseout="this.style.transform='scale(1)'">
            Cerrar
        </button>
        <p style="font-size:13px;color:#9ca3af;margin:16px 0 0;">Puede cerrar esta ventana manualmente</p>
    </div>
</body>
</html>`;
}

// Página HTML de formulario para rechazar orden
function paginaFormularioRechazo(orden, token) {
  const backendUrl = process.env.BACKEND_URL || 'https://inventario-3g-production.up.railway.app';
  return `
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Rechazar Orden ${orden.ticket_id} - 3G Inventario</title>
    <style>
        @keyframes fadeIn {
            from { opacity: 0; transform: translateY(20px); }
            to { opacity: 1; transform: translateY(0); }
        }
        .container {
            animation: fadeIn 0.5s ease-out;
        }
        textarea:focus {
            outline: none;
            border-color: #dc2626;
        }
    </style>
</head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px;">
    <div class="container" style="max-width:520px;width:100%;padding:40px;background:white;border-radius:16px;box-shadow:0 4px 20px rgba(0,0,0,0.1);">
        <div style="font-size:56px;text-align:center;margin-bottom:16px;">❌</div>
        <h1 style="font-size:26px;color:#111827;margin:0 0 12px;text-align:center;font-weight:700;">Rechazar Orden</h1>
        <div style="background:#fef2f2;border:1px solid #fca5a5;border-radius:10px;padding:16px;margin-bottom:24px;">
            <p style="font-size:15px;color:#7f1d1d;margin:0;text-align:center;">
                <strong>Orden:</strong> ${orden.ticket_id}<br>
                <strong>Proveedor:</strong> ${orden.proveedor?.nombre || 'N/A'}<br>
                <strong>Total:</strong> $${parseFloat(orden.total_estimado || 0).toFixed(2)}
            </p>
        </div>

        <form method="POST" action="${backendUrl}/api/ordenes-compra/rechazar-email" style="width:100%;">
            <input type="hidden" name="token" value="${token}">

            <label style="display:block;font-size:15px;font-weight:600;color:#374151;margin-bottom:10px;">
                Motivo del rechazo <span style="color:#dc2626;">*</span>
            </label>
            <textarea
                name="motivo"
                required
                rows="5"
                placeholder="Explica detalladamente por qué se rechaza esta orden..."
                style="width:100%;padding:14px;border:2px solid #d1d5db;border-radius:10px;font-size:15px;font-family:inherit;resize:vertical;box-sizing:border-box;transition:border-color 0.2s;"
            ></textarea>

            <button
                type="submit"
                style="width:100%;margin-top:20px;background:#dc2626;color:white;border:none;padding:16px;border-radius:10px;font-size:16px;font-weight:600;cursor:pointer;transition:all 0.2s;"
                onmouseover="this.style.background='#b91c1c';this.style.transform='scale(1.02)'"
                onmouseout="this.style.background='#dc2626';this.style.transform='scale(1)'"
            >
                Confirmar Rechazo
            </button>
        </form>

        <p style="font-size:13px;color:#9ca3af;margin:20px 0 0;text-align:center;">
            El creador de la orden será notificado inmediatamente por email.
        </p>
    </div>
</body>
</html>`;
}

/**
 * GET /api/ordenes-compra/articulos-pendientes/:proveedor_id
 * Obtener artículos de órdenes pendientes/rechazadas, solicitudes pendientes y stock bajo
 * de un proveedor específico para consolidar órdenes
 * - Ejecuta limpieza automática de solicitudes obsoletas antes de retornar
 */
export const obtenerArticulosPendientesPorProveedor = async (req, res) => {
  try {
    // Ejecutar limpieza de solicitudes obsoletas antes de obtener artículos
    await cancelarSolicitudesObsoletas();

    const { proveedor_id } = req.params;

    // ========================================
    // 1. ARTÍCULOS EN ÓRDENES PENDIENTES/RECHAZADAS
    // ========================================
    const ordenes = await OrdenCompra.findAll({
      where: {
        proveedor_id: proveedor_id,
        estado: {
          [Op.in]: ['pendiente_aprobacion', 'rechazada']
        }
      },
      include: [
        {
          model: DetalleOrdenCompra,
          as: 'detalles',
          include: [
            {
              model: Articulo,
              as: 'articulo',
              include: [
                { model: Categoria, as: 'categoria' },
                { model: Ubicacion, as: 'ubicacion' }
              ]
            }
          ]
        },
        {
          model: Usuario,
          as: 'creador',
          attributes: ['id', 'nombre']
        }
      ],
      order: [['created_at', 'DESC']]
    });

    // Agrupar artículos por articulo_id
    const articulosOrdenesMap = new Map();

    ordenes.forEach(orden => {
      orden.detalles.forEach(detalle => {
        const articuloId = detalle.articulo_id;

        if (!articulosOrdenesMap.has(articuloId)) {
          articulosOrdenesMap.set(articuloId, {
            articulo_id: articuloId,
            articulo: detalle.articulo,
            ordenes: []
          });
        }

        articulosOrdenesMap.get(articuloId).ordenes.push({
          orden_id: orden.id,
          orden_ticket: orden.ticket_id,
          orden_estado: orden.estado,
          cantidad_solicitada: detalle.cantidad_solicitada,
          costo_unitario: detalle.costo_unitario,
          subtotal: detalle.subtotal,
          creador: orden.creador?.nombre
        });
      });
    });

    const articulosOrdenes = Array.from(articulosOrdenesMap.values()).map(item => ({
      ...item,
      cantidad_total: item.ordenes.reduce((sum, o) => sum + parseFloat(o.cantidad_solicitada), 0),
      ordenes_count: item.ordenes.length
    }));

    // ========================================
    // 2. ARTÍCULOS CON SOLICITUDES PENDIENTES
    // ========================================
    const solicitudes = await SolicitudCompra.findAll({
      where: {
        proveedor_id: proveedor_id,
        estado: 'pendiente'
      },
      include: [
        {
          model: Articulo,
          as: 'articulo',
          include: [
            { model: Categoria, as: 'categoria' },
            { model: Ubicacion, as: 'ubicacion' }
          ]
        },
        {
          model: Usuario,
          as: 'solicitante',
          attributes: ['id', 'nombre']
        }
      ],
      order: [['created_at', 'DESC']]
    });

    // Agrupar solicitudes por articulo_id
    const articulosSolicitudesMap = new Map();

    solicitudes.forEach(solicitud => {
      const articuloId = solicitud.articulo_id;

      if (!articulosSolicitudesMap.has(articuloId)) {
        articulosSolicitudesMap.set(articuloId, {
          articulo_id: articuloId,
          articulo: solicitud.articulo,
          solicitudes: []
        });
      }

      articulosSolicitudesMap.get(articuloId).solicitudes.push({
        solicitud_id: solicitud.id,
        solicitud_ticket: solicitud.ticket_id,
        cantidad_solicitada: solicitud.cantidad_solicitada,
        prioridad: solicitud.prioridad,
        motivo: solicitud.motivo,
        solicitante: solicitud.solicitante?.nombre,
        created_at: solicitud.created_at
      });
    });

    const articulosSolicitudes = Array.from(articulosSolicitudesMap.values()).map(item => ({
      ...item,
      cantidad_total: item.solicitudes.reduce((sum, s) => sum + parseFloat(s.cantidad_solicitada), 0),
      solicitudes_count: item.solicitudes.length
    }));

    // ========================================
    // 3. ARTÍCULOS BAJO STOCK MÍNIMO
    // ========================================
    const articulosBajoStock = await Articulo.findAll({
      where: {
        proveedor_id: proveedor_id,
        activo: true,
        // stock_minimo = 0 → SKU sin reposición, no se sugiere comprar
        stock_minimo: { [Op.gt]: 0 },
        stock_actual: {
          [Op.lt]: sequelize.col('stock_minimo')
        }
      },
      include: [
        { model: Categoria, as: 'categoria' },
        { model: Ubicacion, as: 'ubicacion' }
      ],
      order: [
        [sequelize.literal('(stock_minimo - stock_actual)'), 'DESC']
      ]
    });

    // Solicitudes ya incluidas en una orden de compra (en_orden) de este proveedor
    const solicitudesEnOrden = await SolicitudCompra.findAll({
      where: { proveedor_id: proveedor_id, estado: 'en_orden' },
      attributes: ['articulo_id']
    });

    // IDs de artículos que YA están en una orden o en una solicitud pendiente/en orden
    // de este proveedor: se excluyen del listado de bajo stock para NO duplicar
    // la compra (ya están siendo gestionados).
    const idsYaGestionados = new Set([
      ...articulosOrdenes.map(item => item.articulo_id),
      ...articulosSolicitudes.map(item => item.articulo_id),
      ...solicitudesEnOrden.map(sol => sol.articulo_id)
    ]);

    const articulosStockBajo = articulosBajoStock
      .filter(articulo => !idsYaGestionados.has(articulo.id))
      .map(articulo => ({
        articulo_id: articulo.id,
        articulo: articulo,
        stock_actual: parseFloat(articulo.stock_actual),
        stock_minimo: parseFloat(articulo.stock_minimo),
        faltante: parseFloat(articulo.stock_minimo) - parseFloat(articulo.stock_actual),
        cantidad_sugerida: parseFloat(articulo.stock_maximo || articulo.stock_minimo) - parseFloat(articulo.stock_actual)
      }));

    // ========================================
    // RESPUESTA CONSOLIDADA
    // ========================================
    res.json({
      success: true,
      data: {
        articulos_ordenes: articulosOrdenes,
        articulos_solicitudes: articulosSolicitudes,
        articulos_bajo_stock: articulosStockBajo,
        total_ordenes: ordenes.length,
        total_solicitudes: solicitudes.length,
        total_bajo_stock: articulosStockBajo.length
      }
    });

  } catch (error) {
    console.error('Error al obtener artículos pendientes por proveedor:', error);
    res.status(500).json({
      success: false,
      message: 'Error al obtener artículos pendientes',
      error: error.message
    });
  }
};

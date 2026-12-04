import cron from 'node-cron';
import { OrdenCompra, Usuario, Proveedor } from '../models/index.js';
import { Op } from 'sequelize';
import { crearNotificacion } from '../controllers/notificaciones.controller.js';
import { iniciarJobAnuncios } from '../jobs/generarAnunciosDiarios.js';
import { iniciarJobSincronizacion } from '../jobs/sincronizarDrive.job.js';
import { iniciarJobSincronizacionSheets } from '../jobs/sincronizarSheets.job.js';
// 27-oct: reintentos del ticket de cada orden de salida a la carpeta de Drive del proyecto
import { iniciarReintentosTicketsDrive } from '../services/ticketDrive.service.js';
// 28-oct: reintentos del reporte de calidad de cada obra avalada a Drive (solo con PANEL_CALIDAD)
import { iniciarReintentosReportesCalidad } from '../services/calidadReporte.service.js';
// D3 · PLA-13: la hora de cada tarea que manda avisos sale de la agenda (la misma que publica /agenda) y cada tarea
// anota cuándo corrió. Las expresiones no cambian.
import { cronDe, anotarCorrida } from './agendaPlanta.js';
// C4 paso 2 · PLA-16: con VENCIDAS_USA_JULIA, la fecha estimada de Julia si es más nueva que la de la orden
import { vencidasUsaJulia, fechaLlegadaEfectiva } from '../models/OrdenSeguimiento.js';

/**
 * Verificar órdenes de compra vencidas y enviar notificaciones
 * Se ejecuta todos los días a las 9:00 AM y a las 2:00 PM
 *
 * C4 paso 2 · PLA-16 (VENCIDAS_USA_JULIA, apagada = como hoy): la fecha que decide si una orden ya venció es la de
 * Julia (orden_seguimiento, la manda Finanzas con FIN-10) cuando es más nueva que la de la orden, o si la orden no
 * tiene. Con la orden pagada tarde, Julia la recorre y ya no sale «vencida» antes de tiempo. El texto no cambia.
 */
export const revisarOrdenesVencidas = async () => {
    try {
      console.log('🔍 Verificando órdenes de compra vencidas...');

      const hoy = new Date();
      hoy.setHours(0, 0, 0, 0);

      const include = [
        {
          model: Proveedor,
          as: 'proveedor',
          attributes: ['id', 'nombre', 'telefono', 'email']
        },
        {
          model: Usuario,
          as: 'creador',
          attributes: ['id', 'nombre', 'email']
        }
      ];

      // [{ orden, fecha, deJulia }]: la fecha con la que se cuenta el retraso
      let ordenesVencidas;
      if (!vencidasUsaJulia()) {
        // Buscar órdenes que:
        // 1. Estén en estado 'enviada' (esperando entrega)
        // 2. Tengan fecha_llegada_estimada menor o igual a hoy
        // 3. No hayan sido recibidas (fecha_recepcion es null)
        const ordenes = await OrdenCompra.findAll({
          where: {
            estado: 'enviada',
            fecha_llegada_estimada: {
              [Op.lte]: hoy
            },
            fecha_recepcion: null
          },
          include
        });
        ordenesVencidas = ordenes.map(orden => ({ orden, fecha: orden.fecha_llegada_estimada, deJulia: false }));
      } else {
        const candidatas = await OrdenCompra.findAll({
          where: { estado: 'enviada', fecha_recepcion: null },
          include
        });
        const { default: OrdenSeguimiento } = await import('../models/OrdenSeguimiento.js');
        const deJulia = await OrdenSeguimiento.fechasEstimadasJulia(candidatas.map(o => o.id));
        ordenesVencidas = candidatas
          .map(orden => ({ orden, ...(fechaLlegadaEfectiva(orden.fecha_llegada_estimada, deJulia.get(orden.id)) || { fecha: null }) }))
          .filter(v => v.fecha && new Date(v.fecha) <= hoy);
      }

      console.log(`📦 Se encontraron ${ordenesVencidas.length} órdenes vencidas`);

      // Crear notificaciones para usuarios de compras y administradores
      const usuariosCompras = await Usuario.findAll({
        where: {
          rol: {
            [Op.in]: ['compras', 'administrador']
          },
          activo: true
        }
      });

      for (const { orden, fecha, deJulia } of ordenesVencidas) {
        const diasRetraso = Math.floor(
          (hoy - new Date(fecha)) / (1000 * 60 * 60 * 24)
        );

        const mensaje = diasRetraso === 0
          ? `La orden de compra ${orden.ticket_id} del proveedor ${orden.proveedor?.nombre || 'Sin proveedor'} debió llegar hoy.`
          : `La orden de compra ${orden.ticket_id} del proveedor ${orden.proveedor?.nombre || 'Sin proveedor'} tiene un retraso de ${diasRetraso} día(s).`;

        // Crear notificación para cada usuario de compras/admin
        for (const usuario of usuariosCompras) {
          await crearNotificacion({
            usuario_id: usuario.id,
            tipo: 'orden_vencida',
            titulo: '⚠️ Orden de Compra Vencida',
            mensaje,
            datos: {
              orden_id: orden.id,
              ticket_id: orden.ticket_id,
              proveedor: orden.proveedor?.nombre,
              dias_retraso: diasRetraso,
              fecha_llegada_estimada: orden.fecha_llegada_estimada,
              ...(deJulia ? { fecha_estimada_julia: fecha } : {})
            }
          });
        }

        console.log(`📧 Notificaciones enviadas para orden ${orden.ticket_id}`);
      }

      if (ordenesVencidas.length > 0) {
        console.log('✅ Verificación de órdenes vencidas completada');
      } else {
        console.log('✅ No hay órdenes vencidas');
      }

    } catch (error) {
      console.error('❌ Error al verificar órdenes vencidas:', error);
    }
};

export const verificarOrdenesVencidas = () => {
  // Ejecutar todos los días a las 9:00 AM y 2:00 PM
  cron.schedule('0 9,14 * * *', revisarOrdenesVencidas, { timezone: 'America/Mexico_City' }); // D6 · PLA-03: hora de México (el servidor corre en UTC)

  console.log('⏰ Cron job iniciado: Verificación de órdenes vencidas (9:00 AM y 2:00 PM)');
};

/**
 * Cierra las ventanas de conteo que ya cumplieron sus 7 días.
 * Se cierra con lo que haya: si almacén no contó, queda lo que decía la factura.
 * Se ejecuta todos los días a las 8:00 AM.
 */
export const cerrarVentanasDeConteo = () => {
  cron.schedule(cronDe('pla-cierre-conteos'), async () => {
    anotarCorrida('pla-cierre-conteos');
    try {
      const vencidas = await OrdenCompra.findAll({
        where: {
          conteo_cerrado: false,
          conteo_hasta: { [Op.ne]: null, [Op.lte]: new Date() }
        },
        include: [{ model: Proveedor, as: 'proveedor', attributes: ['nombre'], required: false }]
      });

      if (vencidas.length === 0) return;

      console.log(`🔒 Cerrando ${vencidas.length} ventana(s) de conteo vencida(s)...`);

      const { notificarPorRol } = await import('../controllers/notificaciones.controller.js');
      const { enviarWhatsApp } = await import('../services/whatsapp.service.js');

      for (const orden of vencidas) {
        await orden.update({ conteo_cerrado: true });

        const mensaje = `Se cerró la ventana de reclamo de la orden ${orden.ticket_id}` +
          `${orden.proveedor?.nombre ? ` (${orden.proveedor.nombre})` : ''} sin conteo registrado. ` +
          `Quedaron las cantidades de la factura.`;

        try {
          await notificarPorRol({
            roles: ['compras', 'administrador'],
            tipo: 'orden_recibida_parcial',
            titulo: 'Ventana de reclamo cerrada',
            mensaje,
            url: '/ordenes-compra',
            datos_adicionales: { orden_id: orden.id, ticket_id: orden.ticket_id, cierre_automatico: true }
          });
          // A Requisiciones: los avisos del inventario son de almacén. En Compras solo
          // se publica la orden por autorizar.
          await enviarWhatsApp(`⏰ ${mensaje}`, 'requisiciones');
        } catch (avisoError) {
          console.error(`Error al avisar el cierre de ${orden.ticket_id}:`, avisoError.message);
        }
      }

      console.log('✅ Ventanas de conteo vencidas cerradas');
    } catch (error) {
      console.error('❌ Error al cerrar ventanas de conteo:', error);
    }
  }, { timezone: 'America/Mexico_City' }); // D6 · PLA-03: 8:00 de México, ya no de madrugada

  console.log('⏰ Cron job iniciado: Cierre de ventanas de conteo (8:00 AM)');
};

const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

const formatoDia = (fecha) =>
  `${fecha.getUTCDate()} de ${['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
    'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][fecha.getUTCMonth()]}`;

/**
 * Corte semanal de los conteos cíclicos: los sábados a las 9:00 AM avisa si se
 * cumplieron los conteos de lunes a viernes. Sábado y domingo no cuentan.
 *
 * Un día se da por cumplido cuando se contaron todos los artículos asignados.
 * Se mide con los renglones realmente capturados (ConteoArticulo) y no con el
 * estado del conteo, porque al abrir el conteo de un día nuevo el sistema marca
 * como "completado" lo que quedó pendiente de días anteriores.
 */
export const reportarConteosCiclicosSemana = () => {
  cron.schedule(cronDe('pla-corte-conteos'), async () => {
    anotarCorrida('pla-corte-conteos');
    try {
      const { ConteoCiclico, ConteoArticulo } = await import('../models/index.js');
      const { avisarConteosCiclicosSemana } = await import('../services/whatsapp.service.js');

      // Corre el sábado: lunes = hoy - 5, viernes = hoy - 1
      const hoy = new Date();
      const dias = [];

      for (let atras = 5; atras >= 1; atras--) {
        const fecha = new Date(Date.UTC(
          hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate() - atras
        ));
        const fechaISO = fecha.toISOString().split('T')[0];

        const conteos = await ConteoCiclico.findAll({ where: { fecha: fechaISO } });
        const asignados = conteos.reduce((suma, c) => suma + (c.total_asignados || 0), 0);
        const contados = conteos.length === 0 ? 0 : await ConteoArticulo.count({
          where: { conteo_ciclico_id: { [Op.in]: conteos.map(c => c.id) } }
        });

        dias.push({
          fecha,
          nombre: DIAS_SEMANA[fecha.getUTCDay()],
          abierto: conteos.length > 0,
          asignados,
          contados,
          cumplio: conteos.length > 0 && asignados > 0 && contados >= asignados
        });
      }

      const periodo = `${formatoDia(dias[0].fecha)} al ${formatoDia(dias[dias.length - 1].fecha)}`;
      await avisarConteosCiclicosSemana({ periodo, dias });

      const faltaron = dias.filter(d => !d.cumplio).map(d => d.nombre);
      console.log(faltaron.length === 0
        ? '✅ Conteos cíclicos de la semana: completos'
        : `⚠️ Conteos cíclicos sin cumplir: ${faltaron.join(', ')}`);
    } catch (error) {
      console.error('❌ Error al reportar los conteos cíclicos de la semana:', error);
    }
  }, { timezone: 'America/Mexico_City' });

  console.log('⏰ Cron job iniciado: Reporte semanal de conteos cíclicos (sábados 9:00 AM)');
};

/**
 * Iniciar todos los cron jobs
 */
/**
 * Barrido diario de compras: stock mínimo + salidas previstas. Solo avisa al
 * grupo de Compras si encontró algo nuevo. Además del disparo por solicitud.
 */
export const barridoComprasDiario = () => {
  cron.schedule(cronDe('pla-barrido-0830'), async () => {
    anotarCorrida('pla-barrido-0830');
    const { barridoComprasProgramado } = await import('../services/barridoCompras.service.js');
    await barridoComprasProgramado();
  }, { timezone: 'America/Mexico_City' });
  console.log('⏰ Cron job iniciado: Barrido de compras (8:30 AM lun-sáb)');
};

/**
 * D6 · PLA-18 · Resumen de órdenes por autorizar a las 8:00, lunes a sábado. Solo sale con OC_CORREO_MODO=resumen
 * (por omisión «aprobar»: un correo por orden, como hoy) y solo si hay órdenes por autorizar.
 */
export const resumenCorreoOrdenes = () => {
  cron.schedule(cronDe('pla-resumen-ordenes-0800'), async () => {
    try {
      const { modoCorreoOrdenes, enviarResumenOrdenesPorAutorizar } = await import('../services/email.service.js');
      if (modoCorreoOrdenes() !== 'resumen') return;
      anotarCorrida('pla-resumen-ordenes-0800');
      const { cancelacionProgramadaEncendida, cancelacionProgramadaOrdenes, siguienteCorridaCancelacion } = await import('../controllers/ordenesCompra.controller.js');
      // Las que la tarea de las 8:15 cancelaría hoy (ensayo con la hora de esa corrida), para marcarlas en el resumen.
      const plan = cancelacionProgramadaEncendida()
        ? await cancelacionProgramadaOrdenes({ ensayo: true, ahora: siguienteCorridaCancelacion(new Date()) || new Date() })
        : null;
      await enviarResumenOrdenesPorAutorizar({ seCancelanHoy: (plan?.seCancelan || []).map(o => o.folio) });
    } catch (error) {
      console.error('❌ Error en el resumen de órdenes por autorizar:', error.message);
    }
  }, { timezone: 'America/Mexico_City' });
  console.log('⏰ Cron job iniciado: Resumen de órdenes por autorizar (8:00 lun-sáb, con OC_CORREO_MODO=resumen)');
};

/**
 * D6 · PLA-18 · Cancelación programada de las órdenes viejas a las 8:15, lunes a sábado. Solo con
 * CANCELACION_PROGRAMADA (por omisión apagada: la regla corre al abrir las listas, como hoy). Avisa en Compras un día
 * antes y solo cancela lo ya avisado (ver cancelacionProgramadaOrdenes en ordenesCompra.controller.js).
 */
export const cancelacionProgramadaDiaria = () => {
  cron.schedule(cronDe('pla-cancelacion-0815'), async () => {
    try {
      const { cancelacionProgramadaEncendida, cancelacionProgramadaOrdenes } = await import('../controllers/ordenesCompra.controller.js');
      if (!cancelacionProgramadaEncendida()) return;
      anotarCorrida('pla-cancelacion-0815');
      await cancelacionProgramadaOrdenes();
    } catch (error) {
      console.error('❌ Error en la cancelación programada de órdenes:', error.message);
    }
  }, { timezone: 'America/Mexico_City' });
  console.log('⏰ Cron job iniciado: Cancelación programada de órdenes viejas (8:15 lun-sáb, con CANCELACION_PROGRAMADA)');
};

export const iniciarCronJobs = () => {
  verificarOrdenesVencidas();
  barridoComprasDiario();
  resumenCorreoOrdenes();
  cancelacionProgramadaDiaria();
  cerrarVentanasDeConteo();
  reportarConteosCiclicosSemana();
  iniciarJobAnuncios();
  iniciarJobSincronizacion();
  iniciarJobSincronizacionSheets();
  iniciarReintentosTicketsDrive();
  iniciarReintentosReportesCalidad();
  // Frente 03: obras de 2027 desde los pedidos de Operación (con TALLER_OBRAS_DESDE_OPERACION; apagada no corre nada)
  import('../services/obrasOperacion.service.js')
    .then(({ iniciarObrasOperacion }) => iniciarObrasOperacion())
    .catch((e) => console.error('⚠️ No se pudieron iniciar las obras desde Operación:', e.message));
  // 6-nov-2026 (revisión, punto 9): recordatorios de pedidos, tickets atorados y resumen diario (con PLANTA_SEGUIMIENTO)
  import('../services/seguimientoPlanta.service.js')
    .then(({ iniciarSeguimientoPlanta }) => iniciarSeguimientoPlanta())
    .catch((e) => console.error('⚠️ No se pudo iniciar el seguimiento de Planta:', e.message));
  console.log('✅ Todos los cron jobs han sido iniciados');
};

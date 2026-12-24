// 23-dic-2026 · Tickets de salida en miniatura para el panel de Dirección.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { ticketsRecientes, paginaTicket } from '../src/services/ticketsOficina.service.js';

const pdf = () => new Promise((ok) => {
    const d = new PDFDocument({ size: [227, 900] }), partes = [];
    d.on('data', (x) => partes.push(x)); d.on('end', () => ok(Buffer.concat(partes)));
    d.text('TICKET PED-1'); d.end();
});

test('los de una obra son los de ese nombre; sin obra, los recientes', async () => {
    const filas = [
        { id: 1, folio: 'PED-1', proyecto: 'CAFFENIO CONSTITUYENTES | ING. GUILLERMO ORTIZ', fecha: new Date('2026-12-20T10:00:00Z'), estado: 'entregado', piezas: '12', renglones: 3 },
        { id: 2, folio: 'PED-2', proyecto: 'CAFFENIO OTRA', fecha: new Date('2026-12-19T10:00:00Z'), estado: 'pendiente', piezas: 4, renglones: 1 },
    ];
    const db = { query: async () => filas };
    const r = await ticketsRecientes({ proyecto: 'Caffenio Constituyentes | Ing. Guillermo Ortiz' }, db);
    assert.deepEqual(r.tickets.map((t) => t.folio), ['PED-1']);
    assert.equal(r.tickets[0].piezas, 12);
    assert.equal((await ticketsRecientes({}, db)).tickets.length, 2);
});

test('un ticket con el nombre escrito distinto sale si su PDF está en la carpeta de la obra', async () => {
    const filas = [{ id: 5155, folio: 'PED-051226-0340-01', proyecto: 'VILLASANTE & FREYMAN / JOSE IVAN MARTINEZ GOMEZ', fecha: new Date('2026-12-05T10:00:00Z'), estado: 'pendiente', piezas: 4, renglones: 1 },
        { id: 9, folio: 'PED-051226-0340-02', proyecto: 'OTRA OBRA', fecha: new Date('2026-12-05T10:00:00Z'), estado: 'pendiente', piezas: 4, renglones: 1 }];
    const db = { query: async (sql) => (/archivos_ticket/.test(sql) ? [{ archivos_ticket: [{ nombre: 'Ticket-PED-051226-0340-01.pdf' }] }] : filas) };
    const r = await ticketsRecientes({ proyecto: 'VILLASANTE & FREYMAN | IVAN MARTINEZ' }, db);
    assert.deepEqual(r.tickets.map((t) => t.id), [5155]);
});

test('Almacén no ve cotizaciones ni pedidos en la carpeta de producción', async () => {
    const { esExcluido } = await import('../src/services/driveProduccion.service.js');
    for (const n of ['COT SR JOEL ARREDONDO.pdf', 'CAFFENIO_COTIZACION.pdf', 'OTRO 2026-12-21 4FE112.pdf', 'PEDIDO_CAF-1005.pdf', 'X_PEDIDO.pdf']) assert.equal(esExcluido(n), true, n);
    for (const n of ['Toldos.pdf', 'Herrería.pdf', 'Ticket-PED-051226-0340-01.pdf', 'COTA GENERAL.pdf', 'Membrana Tensilada.pdf']) assert.equal(esExcluido(n), false, n);
});

test('la miniatura es la parte de arriba del ticket; la vista, completo', async () => {
    const s = { cargar: async (id) => (id === 7 ? { ticket_id: 'PED-1' } : null), generar: pdf };
    const mini = await paginaTicket({ id: 7, modo: 'miniatura' }, s);
    const m = await sharp(mini.datos).metadata();
    assert.equal(m.format, 'jpeg'); assert.equal(m.width, 360); assert.equal(m.height, 480);
    const vista = await sharp((await paginaTicket({ id: 7, modo: 'vista' }, s)).datos).metadata();
    assert.equal(vista.width, 900); assert.ok(vista.height > 3000);
    assert.equal(await paginaTicket({ id: 8, modo: 'miniatura' }, s), null);
});

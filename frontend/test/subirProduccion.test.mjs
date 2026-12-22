// «Subir producción» en la ventana de la obra (TALLER_SUBIR_PRODUCCION, 3-dic-2026). Apagada, la ventana es la de siempre:
// sin botón, los mismos grupos y la misma carga. Encendida: solo administración y diseño ven el botón; almacén ve lo
// reemplazado aparte. También la lógica pura (reglasSubida.js): nombres, qué se avisa antes de subir y el resumen.
// La ventana se pinta de verdad (esbuild + react-dom/server) con el servidor y la carpeta de mentira.
// Correr: `npm test` desde frontend/ (sin red ni navegador).
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    areaSugerida,
  nombreEnCarpeta, limpiarNombre, revisarArchivos, puedeSubir, opcionesReemplazo, marcarAnteriores, resumenSubida,
  GRUPO_ANTERIORES, ROLES_SUBEN, ROLES_VEN_CARPETA, cuentaComo, noPasaPorProduccion,
} from '../src/rediseno2/produccion/reglasSubida.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const pdf = (name, size = 1000) => ({ name, type: 'application/pdf', size });

describe('nombres en la carpeta (los mismos que arma el servidor)', () => {
  it('el área va al frente y no se repite', () => {
    assert.equal(nombreEnCarpeta('herreria', 'Herrería.pdf'), 'HERRERÍA - Herrería.pdf');
    assert.equal(nombreEnCarpeta('herreria', 'Herrería - base.pdf'), 'HERRERÍA - base.pdf');
    assert.equal(nombreEnCarpeta('herreria', 'Herreri\u0301a - ajuste.pdf'), 'HERRERÍA - ajuste.pdf');
    assert.equal(nombreEnCarpeta('manufactura', 'Membrana Tensilada.pdf'), 'MANUFACTURA - Membrana Tensilada.pdf');
    assert.equal(nombreEnCarpeta('manufactura', 'Mantenimientos..pdf'), 'MANUFACTURA - Mantenimientos.pdf');
    assert.equal(nombreEnCarpeta('manufactura', 'C:\\fakepath\\Toldos.pdf'), 'MANUFACTURA - Toldos.pdf');
    assert.equal(nombreEnCarpeta('manufactura', '.pdf'), 'MANUFACTURA - Producción.pdf');
    assert.equal(nombreEnCarpeta(null, 'a.pdf'), null);
    assert.ok(limpiarNombre('x'.repeat(300)).length <= 150);
  });
});

describe('qué se avisa antes de subir', () => {
  it('no PDF, de más de 25 MB, Manufactura que dice «herrería» o «reporte diario»', () => {
    const [noPdf, grande, herr, reporte, bien] = revisarArchivos('manufactura', [
      { name: 'foto.jpg', type: 'image/jpeg', size: 10 }, pdf('Plano.pdf', 26 * 1024 * 1024), pdf('Herreria . ajuste.pdf'),
      pdf('REPORTE DIARIO.pdf'), pdf('Lona.pdf'),
    ]);
    assert.equal(noPdf.problema, 'No es PDF');
    assert.match(grande.problema, /25 MB/);
    assert.match(herr.problema, /Elige Herrería/);
    assert.match(reporte.problema, /reporte diario/);
    assert.equal(bien.problema, null);
    assert.equal(bien.nombreEnCarpeta, 'MANUFACTURA - Lona.pdf');
  });
  it('en Herrería cualquier PDF vale; sin área todavía no hay nombre', () => {
    const [h] = revisarArchivos('herreria', [pdf('Herrería.pdf')]);
    assert.equal(h.problema, null);
    const [sin] = revisarArchivos(null, [pdf('a.pdf')]);
    assert.equal(sin.nombreEnCarpeta, null);
  });
  it('el botón dice por qué no se puede', () => {
    const ok = revisarArchivos('herreria', [pdf('a.pdf')]);
    assert.deepEqual(puedeSubir({ area: 'herreria', revisados: ok }), { listo: true, motivo: null });
    assert.match(puedeSubir({ area: null, revisados: ok }).motivo, /Elige el área/);
    assert.match(puedeSubir({ area: 'herreria', revisados: [] }).motivo, /Suelta/);
    assert.match(puedeSubir({ area: 'herreria', revisados: ok, subiendo: true }).motivo, /Subiendo/);
    assert.match(puedeSubir({ area: 'herreria', revisados: ok, sinCarpeta: true }).motivo, /carpeta/);
    assert.match(puedeSubir({ area: 'herreria', revisados: Array(11).fill(ok[0]) }).motivo, /Hasta 10/);
    assert.match(puedeSubir({ area: 'manufactura', revisados: revisarArchivos('manufactura', [pdf('Herrería.pdf')]) }).motivo, /corrige/);
  });
  it('suben administración y diseño; almacén solo ve', () => {
    assert.deepEqual(ROLES_SUBEN, ['administrador', 'diseñador']);
    assert.ok(ROLES_VEN_CARPETA.includes('almacen'));
  });
});

describe('«reemplaza a…» y ANTERIORES', () => {
  const archivos = [
    { id: 'h1', nombre: 'HERRERÍA - Plano.pdf', tipo: 'pdf', categoria: 'herreria', subcarpeta: null },
    { id: 'm1', nombre: 'Membrana.pdf', tipo: 'pdf', categoria: 'manufactura', subcarpeta: null },
    { id: 'f1', nombre: 'foto.jpg', tipo: 'imagen', categoria: 'manufactura', subcarpeta: null },
    { id: 'v1', nombre: 'HERRERÍA - Viejo.pdf', tipo: 'pdf', categoria: 'herreria', subcarpeta: 'ANTERIORES' },
    { id: 's1', nombre: 'Otro.pdf', tipo: 'pdf', categoria: 'manufactura', subcarpeta: 'PLANOS' },
  ];
  it('solo los PDF sueltos de la carpeta del área elegida', () => {
    assert.deepEqual(opcionesReemplazo(archivos, 'herreria'), [{ valor: 'h1', texto: 'HERRERÍA - Plano.pdf' }]);
    assert.deepEqual(opcionesReemplazo(archivos, 'manufactura'), [{ valor: 'm1', texto: 'Membrana.pdf' }]);
    assert.deepEqual(opcionesReemplazo(archivos, null), []);
  });
  it('no ofrece lo que el taller no cuenta como producción: avance y check de la tableta, reporte diario, calidad', () => {
    const deLaCarpeta = [
      { id: 'm1', nombre: 'Membrana.pdf', tipo: 'pdf', categoria: 'manufactura', subcarpeta: null },
      { id: 'a1', nombre: 'AVANCE DIA 2 - OBRA DE PRUEBA.pdf', tipo: 'pdf', categoria: 'manufactura', subcarpeta: null },
      { id: 'a2', nombre: 'AVANCE - OBRA DE PRUEBA.pdf', tipo: 'pdf', categoria: 'manufactura', subcarpeta: null },
      { id: 'c1', nombre: 'CHECK DE INSTALACION - OBRA DE PRUEBA.pdf', tipo: 'pdf', categoria: 'manufactura', subcarpeta: null },
      { id: 'r1', nombre: 'Reporte_Diario 3.pdf', tipo: 'pdf', categoria: 'manufactura', subcarpeta: null },
      { id: 'q1', nombre: 'CALIDAD - OBRA DE PRUEBA - 2026-12-01.pdf', tipo: 'pdf', categoria: 'manufactura', subcarpeta: null },
    ];
    assert.deepEqual(opcionesReemplazo(deLaCarpeta, 'manufactura'), [{ valor: 'm1', texto: 'Membrana.pdf' }]);
    assert.equal(cuentaComo('MANUFACTURA - Lona.pdf'), 'manufactura');
    assert.equal(cuentaComo('Herrería base.pdf'), 'herreria');
    assert.equal(cuentaComo('Ticket-12.pdf'), 'ticket');
    assert.equal(cuentaComo('CHECK DE GARANTIA - X.pdf'), 'ignorado');
  });
  it('lo de ANTERIORES va a su grupo; lo demás no cambia (y sin ANTERIORES regresa lo mismo)', () => {
    const datos = { carpeta: { id: 'c' }, archivos };
    const marcados = marcarAnteriores(datos);
    assert.equal(marcados.archivos.find((a) => a.id === 'v1').categoria, 'anterior');
    assert.equal(marcados.archivos.find((a) => a.id === 's1').categoria, 'manufactura');
    assert.equal(datos.archivos.find((a) => a.id === 'v1').categoria, 'herreria', 'no toca lo original');
    const sin = { carpeta: { id: 'c' }, archivos: archivos.filter((a) => a.id !== 'v1') };
    assert.equal(marcarAnteriores(sin), sin);
    assert.equal(marcarAnteriores(null), null);
    assert.equal(GRUPO_ANTERIORES.clave, 'anterior');
  });
});

describe('resumen de la subida', () => {
  it('todo bien: verde, con el nombre, lo movido y el aviso', () => {
    const r = resumenSubida({ area: 'herreria', subidos: [{ nombre: 'HERRERÍA - A.pdf' }], movidos: [{ nombre: 'HERRERÍA - V.pdf' }], avisado: true, sincronizado: true, notas: [] });
    assert.equal(r.tono, 'ok');
    assert.equal(r.titulo, 'Se subió 1 PDF de Herrería');
    assert.deepEqual(r.detalles, ['Quedó como «HERRERÍA - A.pdf».', '«HERRERÍA - V.pdf» pasó a ANTERIORES (no se borró).', 'Se avisó al grupo de Producción.']);
  });
  it('a medias o sin revisar: ámbar con el motivo', () => {
    const r = resumenSubida({ area: 'manufactura', subidos: [{ nombre: 'A' }, { nombre: 'B' }], fallidos: [{ nombre: 'C.pdf', motivo: 'Drive caído' }], sincronizado: false, notas: ['Lo verá en la siguiente revisión'] });
    assert.equal(r.tono, 'aviso');
    assert.equal(r.titulo, 'Se subieron 2 PDF de Manufactura');
    assert.ok(r.detalles.includes('Lo verá en la siguiente revisión'));
    assert.ok(r.detalles.includes('No subió «C.pdf»: Drive caído'));
  });
});

// ---------- La ventana de la obra, pintada ----------

// Lo que la ventana pide afuera se cambia por piezas de mentira: el estado de la bandera (globalThis.__subida), la carpeta
// genérica (anota sus props y pinta solo lo «extra»), la hoja de calidad y las peticiones.
const STUBS = {
  useSubirProduccion: 'export const useSubirProduccion = () => globalThis.__subida;',
  CarpetaProyectoModal: `import { createElement as h } from 'react';
    export const Dato = () => null;
    export default function C(p) { globalThis.__props = p; return h('div', { 'data-grupos': (p.grupos || []).map((g) => g.clave).join(',') }, p.extra); }`,
  SeccionCalidadObra: `import { createElement as h } from 'react'; export function SeccionCalidadObra() { return h('section', null, 'calidad'); }`,
  'produccion.service': 'export const obtenerCarpetaProduccion = async (id) => ({ data: globalThis.__carpeta });',
  'subirProduccion.service': 'export const subirProduccion = async () => ({}); export const estadoSubirProduccion = async () => ({});',
};

let pintar;
let pintarSubir;
before(async () => {
  const { build } = createRequire(join(RAIZ, 'package.json'))('esbuild');
  const resultado = await build({
    stdin: {
      contents: `import { renderToStaticMarkup } from 'react-dom/server';
        import { createElement } from 'react';
        import Modal from './src/components/produccion/ProyectoCarpetaModal.jsx';
        import { SubirProduccion } from './src/rediseno2/produccion/SubirProduccion.jsx';
        export const pintar = (p) => renderToStaticMarkup(createElement(Modal, p));
        export const pintarSubir = (p) => renderToStaticMarkup(createElement(SubirProduccion, p));`,
      resolveDir: RAIZ, loader: 'jsx',
    },
    bundle: true, write: false, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent',
    loader: { '.js': 'jsx', '.css': 'empty', '.png': 'empty', '.svg': 'empty' },
    define: { 'import.meta.env': '{}' },
    banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(${JSON.stringify(join(RAIZ, 'package.json'))});` },
    plugins: [{
      name: 'piezas-de-mentira',
      setup(b) {
        b.onResolve({ filter: /(useSubirProduccion|CarpetaProyectoModal|SeccionCalidadObra|produccion\.service|subirProduccion\.service)$/ }, (a) => {
          if (a.path.startsWith('./src/')) return undefined; // la ventana misma, de verdad
          return { path: Object.keys(STUBS).find((k) => a.path.endsWith(k)), namespace: 'mentira' };
        });
        b.onLoad({ filter: /.*/, namespace: 'mentira' }, (a) => ({ contents: STUBS[a.path], loader: 'jsx', resolveDir: RAIZ }));
      },
    }],
  });
  const codigo = resultado.outputFiles[0].text;
  ({ pintar, pintarSubir } = await import(`data:text/javascript;base64,${Buffer.from(codigo).toString('base64')}`));
});

const abrir = (subida) => {
  globalThis.__subida = subida;
  globalThis.__props = null;
  return pintar({ isOpen: true, onClose() {}, proyecto: { id: 5, nombre: 'OBRA DE PRUEBA' } });
};
const CARPETA_CON_ANTERIORES = {
  carpeta: { id: 'c' },
  archivos: [
    { id: 'h1', nombre: 'HERRERÍA - Plano.pdf', tipo: 'pdf', categoria: 'herreria', subcarpeta: null },
    { id: 'v1', nombre: 'HERRERÍA - Viejo.pdf', tipo: 'pdf', categoria: 'herreria', subcarpeta: 'ANTERIORES' },
  ],
};

describe('la ventana de la obra con la bandera APAGADA queda como hoy', () => {
  it('sin botón ni sección nueva: solo la hoja de calidad, los 3 grupos de siempre y sin onDatos', () => {
    for (const subida of [{ activo: false, puedeSubir: false, cargando: true }, { activo: false, puedeSubir: false, cargando: false }]) {
      const html = abrir(subida);
      assert.equal(html, '<div data-grupos="manufactura,herreria,ticket"><section>calidad</section></div>');
      assert.ok(!html.includes('Subir'));
      assert.equal(globalThis.__props.onDatos, null);
      assert.deepEqual(globalThis.__props.grupos.map((g) => g.clave), ['manufactura', 'herreria', 'ticket']);
      assert.equal(globalThis.__props.subtitulo, 'Producción');
    }
  });
  it('la carga es la de siempre: lo de ANTERIORES no se separa', async () => {
    abrir({ activo: false, puedeSubir: false });
    globalThis.__carpeta = CARPETA_CON_ANTERIORES;
    const datos = await globalThis.__props.cargar();
    assert.equal(datos, CARPETA_CON_ANTERIORES);
    assert.equal(datos.archivos[1].categoria, 'herreria');
  });
});

describe('la ventana de la obra con la bandera ENCENDIDA', () => {
  it('administración y diseño: «Subir producción» arriba de la hoja de calidad; el botón pide el área primero', () => {
    const html = abrir({ activo: true, puedeSubir: true, maxMB: 25, maxArchivos: 10 });
    assert.ok(html.includes('<h3 class="r2-seccion-cajon-titulo">Subir producción</h3>'));
    assert.ok(html.indexOf('Subir producción') < html.indexOf('calidad'));
    assert.match(html, /Manufactura<\/span>/);
    assert.match(html, /Herrería<\/span>/);
    assert.match(html, /<button[^>]*disabled=""[^>]*title="Elige el área: Manufactura o Herrería"/);
    assert.match(html, /accept="application\/pdf,\.pdf"/);
    assert.match(html, /Hasta 10 PDF de 25 MB cada uno/);
    assert.equal(typeof globalThis.__props.onDatos, 'function');
    assert.deepEqual(globalThis.__props.grupos.map((g) => g.clave), ['manufactura', 'herreria', 'ticket', 'anterior']);
  });
  it('almacén (Charly): sin botón, pero lo reemplazado sale aparte', async () => {
    const html = abrir({ activo: true, puedeSubir: false });
    assert.equal(html, '<div data-grupos="manufactura,herreria,ticket,anterior"><section>calidad</section></div>');
    globalThis.__carpeta = CARPETA_CON_ANTERIORES;
    const datos = await globalThis.__props.cargar();
    assert.equal(datos.archivos.find((a) => a.id === 'v1').categoria, 'anterior');
    assert.equal(datos.archivos.find((a) => a.id === 'h1').categoria, 'herreria');
  });
  it('obra sin carpeta: lo dice y no hay botón', () => {
    const html = pintarSubir({ proyectoId: 5, sinCarpeta: true });
    assert.match(html, /todavía no tiene carpeta de PRODUCCIÓN/);
    assert.ok(!html.includes('r2-boton--principal'));
  });
  it('obra que no pasa por producción (MTO/GTIA sin extensivo, MTO PREMIUM): lo dice así, no «sin carpeta», y no hay botón', () => {
    const html = pintarSubir({ proyectoId: 5, sinCarpeta: true, sinProduccion: true });
    assert.match(html, /no pasa por producción/);
    assert.ok(!html.includes('todavía no tiene carpeta'));
    assert.ok(!html.includes('r2-boton--principal'));
    // Si sí tiene carpeta (p. ej. ya se le subió un ticket), la zona para subir sale como en cualquier obra
    assert.match(pintarSubir({ proyectoId: 5, sinCarpeta: false, sinProduccion: true }), /Suelta aquí los PDF/);
    assert.equal(noPasaPorProduccion({ tipo_proyecto: 'MTO', es_extensivo: false }), true);
    assert.equal(noPasaPorProduccion({ tipo_proyecto: 'gtia', es_extensivo: null }), true);
    assert.equal(noPasaPorProduccion({ tipo_proyecto: 'GTIA', es_extensivo: true }), false);
    assert.equal(noPasaPorProduccion({ tipo_proyecto: 'A', es_premium: true }), true);
    assert.equal(noPasaPorProduccion({ tipo_proyecto: 'B' }), false);
    assert.equal(noPasaPorProduccion({ tipo_proyecto: null }), false);
    assert.equal(noPasaPorProduccion(null), false);
  });
  it('después de subir: el resumen arriba (verde) y el botón listo para otra subida', () => {
    const html = pintarSubir({
      proyectoId: 5,
      resultado: { area: 'herreria', subidos: [{ nombre: 'HERRERÍA - A.pdf' }], movidos: [], avisado: true, sincronizado: true, notas: [] },
    });
    assert.match(html, /role="status"/);
    assert.match(html, /Se subió 1 PDF de Herrería/);
    assert.match(html, /Se avisó al grupo de Producción/);
    assert.match(html, /r2-tono--ok/);
  });
});

// 22-dic-2026 · Lo que llega de la Orden de diseño de Dirección trae el área elegida si todos los nombres son de una.
describe('área sugerida de los archivos que llegan del panel', () => {
    it('elige por el nombre, y nada si se mezclan o no hay', () => {
        const f = (name) => ({ name });
        assert.equal(areaSugerida([f('Herrería-RGPV.pdf'), f('HERRERIA 2.pdf')]), 'herreria');
        assert.equal(areaSugerida([f('Membrana Tensilada.pdf'), f('Toldos.pdf')]), 'manufactura');
        assert.equal(areaSugerida([f('Herrería.pdf'), f('Toldos.pdf')]), null);
        assert.equal(areaSugerida([f('Ticket-PED-1.pdf')]), null);
        assert.equal(areaSugerida([]), null);
    });
});

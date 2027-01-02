// N.º 38 (junta del 5-dic-2026) · los planos de las obras de 2027 guardados en B2 (TALLER_PRODUCCION_B2).
// La lista de la terminal es pública: no trae ligas. Cada plano de B2 se pide al servidor con el código de la pantalla y se
// enseña desde la memoria de la tableta (blob), que no vence: el plano abierto nunca se recarga solo. Si la pantalla no
// enseña PDF dentro de la página (Chrome en Android), se abre aparte. Los de Drive quedan como hoy.
// Correr: `npm test` desde frontend/ (sin red ni navegador).
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcionesReemplazo } from '../src/rediseno2/produccion/reglasSubida.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
let P;
let pintarVisor;
before(async () => {
  const { build } = createRequire(join(RAIZ, 'package.json'))('esbuild');
  const empaquetar = async (opciones) => {
    const r = await build({
      bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent', jsx: 'automatic',
      loader: { '.js': 'jsx', '.css': 'empty' }, define: { 'import.meta.env': '{}' },
      banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(${JSON.stringify(join(RAIZ, 'package.json'))});` },
      ...opciones,
    });
    return import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString('base64')}`);
  };
  P = await empaquetar({ entryPoints: [join(RAIZ, 'src/rediseno2/piso/obrasPiso.js')] });
  ({ pintarVisor } = await empaquetar({
    stdin: {
      contents: `import { renderToStaticMarkup } from 'react-dom/server';
        import { createElement } from 'react';
        import { VisorPlano } from './src/rediseno2/fundacion/piso/Terminal.jsx';
        export const pintarVisor = (p) => renderToStaticMarkup(createElement(VisorPlano, { alCerrar() {}, ...p }));`,
      resolveDir: RAIZ, loader: 'jsx',
    },
  }));
});

const ID_B2 = 'b2_1_0123456789abcdef01234567';
const DRIVE = { id: 'abc', nombre: 'OBRA - PATRONES.pdf', link: 'https://drive.google.com/file/d/abc/view?usp=drivesdk' };
const B2 = { id: ID_B2, nombre: 'HERRERÍA - Base.pdf', link: null, almacen: 'b2', clave: 'HERRERÍA - Base.pdf' };

describe('ligaPlano', () => {
  it('Drive: la de siempre (view → preview, o la de su id)', () => {
    assert.equal(P.ligaPlano(DRIVE), 'https://drive.google.com/file/d/abc/preview?usp=drivesdk');
    assert.equal(P.ligaPlano({ id: 'abc' }), 'https://drive.google.com/file/d/abc/preview');
    assert.equal(P.ligaPlano(null), 'https://drive.google.com/file/d/undefined/preview');
  });
  it('B2: ninguna liga (la lista es pública; el plano se pide al servidor con el código), nunca una de Drive con un id de B2', () => {
    assert.equal(P.ligaPlano(B2), null);
    assert.equal(P.ligaPlano({ ...B2, link: 'https://s3.example.com/x.pdf?X-Amz-Signature=abc' }), null);
  });
  it('ya no hay renovación de ligas que pueda atorarse', () => {
    assert.equal(P.msParaRenovarPlanos, undefined);
  });
});

describe('planoParaVisor', () => {
  const op = { nombreObra: 'OBRA', nombreArea: 'Herrería' };
  it('Drive: lo mismo de hoy ({ id, nombre, src }, sin nada más)', () => {
    assert.deepEqual(P.planoParaVisor(DRIVE, 0, op), { id: 'abc', nombre: P.nombreCortoPlano(DRIVE.nombre, 'OBRA', 'Herrería'), src: P.ligaPlano(DRIVE) });
    assert.deepEqual(Object.keys(P.planoParaVisor({ nombre: 'x.pdf' }, 3, op)), ['id', 'nombre', 'src']);
    assert.equal(P.planoParaVisor({ nombre: 'x.pdf' }, 3, op).id, 'plano-3');
  });
  it('B2 mientras llega: sin src y «Abriendo el plano…»; si no se pudo, por qué', () => {
    const v = P.planoParaVisor(B2, 0, op);
    assert.equal(v.src, null);
    assert.equal(v.aviso, P.TEXTO_ABRIENDO_PLANO);
    const e = P.planoParaVisor(B2, 0, { ...op, cargados: { [ID_B2]: { error: 'No se pudo' } } });
    assert.deepEqual([e.src, e.aviso], [null, 'No se pudo']);
  });
  it('B2 ya bajado: la copia de la pantalla (blob) como src, que no cambia mientras el visor siga abierto', () => {
    const cargados = { [ID_B2]: { src: 'blob:http://localhost/1' } };
    const v = P.planoParaVisor(B2, 0, { ...op, cargados });
    assert.deepEqual([v.src, v.aparte, v.soloAparte, v.aviso], ['blob:http://localhost/1', true, false, null]);
    assert.equal(P.planoParaVisor(B2, 0, { ...op, cargados }).src, v.src, 'la misma fuente en cada vuelta: el iframe no se recarga');
    const fuera = P.planoParaVisor(B2, 0, { ...op, cargados, pdfDentro: false });
    assert.deepEqual([fuera.soloAparte, fuera.aviso], [true, P.TEXTO_PLANO_APARTE]);
  });
  it('¿la pantalla enseña PDF dentro de la página? Solo pdfViewerEnabled === false dice que no', () => {
    assert.equal(P.ensenaPdfDentro({ pdfViewerEnabled: false }), false);
    assert.equal(P.ensenaPdfDentro({ pdfViewerEnabled: true }), true);
    assert.equal(P.ensenaPdfDentro({}), true);
    assert.equal(P.ensenaPdfDentro(undefined), true);
  });
  it('por qué no se abrió un plano de B2, en palabras', () => {
    assert.match(P.motivoPlano({ response: { status: 403 } }), /código nuevo de su área/);
    assert.match(P.motivoPlano({ response: { status: 404 } }), /se reemplazó o ya no está/);
    assert.match(P.motivoPlano(new Error('Network Error')), /internet/);
  });
  it('obra sin planos: las de 2027 (B2) ya no dicen «en Drive»; las demás, lo de hoy', () => {
    assert.equal(P.textoSinPlanos({ lista: [], almacen: 'b2' }), 'Esta obra todavía no tiene planos.');
    assert.equal(P.textoSinPlanos({ lista: [], almacen: null }), 'Esta obra no tiene planos en Drive.');
    assert.equal(P.textoSinPlanos({ lista: [] }), 'Esta obra no tiene planos en Drive.');
  });
});

describe('el visor del plano', () => {
  // 2-ene-2027 · El botón solo se ofrece cuando el visor puede pedir el plano de nuevo.
  it('muestra Reintentar en lugar de una página vacía al fallar la lectura', () => {
    const plano = { id: ID_B2, nombre: 'Base', src: null, aviso: 'No se pudo abrir el plano.' };
    assert.doesNotMatch(pintarVisor({ planos: [plano], elegido: ID_B2 }), /Reintentar/);
    const html = pintarVisor({ planos: [{ ...plano, reintentar() {} }], elegido: ID_B2 });
    assert.match(html, /<button[^>]*>.*Reintentar/);
    assert.doesNotMatch(html, /<iframe/);
  });
  it('Drive: el de hoy (un iframe con la liga de Drive, sin «Abrir aparte»)', () => {
    const html = pintarVisor({ planos: [{ id: 'abc', nombre: 'Patrones', src: 'https://drive.google.com/file/d/abc/preview' }], elegido: 'abc' });
    assert.match(html, /<iframe class="r2-visor-plano-marco" src="https:\/\/drive\.google\.com\/file\/d\/abc\/preview" title="Patrones" allow="autoplay"><\/iframe>/);
    assert.ok(!html.includes('Abrir aparte'));
    assert.ok(!html.includes('r2-visor-plano-aviso'));
  });
  it('B2 mientras llega: el aviso, sin iframe en blanco', () => {
    const html = pintarVisor({ planos: [{ id: ID_B2, nombre: 'Base', src: null, aviso: 'Abriendo el plano…' }], elegido: ID_B2 });
    assert.ok(!html.includes('<iframe'));
    assert.match(html, /role="status"><p>Abriendo el plano…<\/p><\/div>/);
  });
  it('B2 bajado: el iframe con la copia de la pantalla y «Abrir aparte»', () => {
    const html = pintarVisor({ planos: [{ id: ID_B2, nombre: 'Base', src: 'blob:x', aparte: true, soloAparte: false }], elegido: ID_B2 });
    assert.match(html, /<iframe class="r2-visor-plano-marco" src="blob:x"/);
    assert.match(html, /<a class="r2-boton-piso r2-boton-piso--contorno" href="blob:x" target="_blank" rel="noopener noreferrer">.*Abrir aparte/);
  });
  it('B2 en una pantalla que no enseña PDF dentro (Android): el aviso y «Abrir el plano», sin iframe', () => {
    const html = pintarVisor({ planos: [{ id: ID_B2, nombre: 'Base', src: 'blob:x', aparte: true, soloAparte: true, aviso: P.TEXTO_PLANO_APARTE }], elegido: ID_B2 });
    assert.ok(!html.includes('<iframe'));
    assert.match(html, /<a class="r2-boton-piso r2-boton-piso--principal" href="blob:x" download="Base\.pdf">.*Abrir el plano/);
    assert.ok(!html.includes('Abrir aparte'));
  });
});

describe('«reemplaza a…» en una obra de 2027 con carpeta de Drive ligada', () => {
  it('lo de Drive (almacen: drive) no se ofrece; lo de B2 sí; las obras de 2026 (sin almacen) como hoy', () => {
    const archivos = [
      { id: 'driveId000001', nombre: 'HERRERÍA - De Drive.pdf', tipo: 'pdf', categoria: 'herreria', almacen: 'drive' },
      { id: ID_B2, nombre: 'HERRERÍA - Base.pdf', tipo: 'pdf', categoria: 'herreria', almacen: 'b2' },
      { id: 'driveId000002', nombre: 'HERRERÍA - De 2026.pdf', tipo: 'pdf', categoria: 'herreria' },
    ];
    assert.deepEqual(opcionesReemplazo(archivos, 'herreria').map((o) => o.valor), [ID_B2, 'driveId000002']);
  });
});

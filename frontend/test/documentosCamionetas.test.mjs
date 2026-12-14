// 12-dic-2026 · Renderizar la lista con datos ficticios y con el estado que entrega el servidor.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const empaquetar = async (ruta, celular = false) => {
  const { outputFiles } = await build({
    stdin: {
      contents: `import { createElement } from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import { MemoryRouter } from 'react-router-dom';
        import VistaEquipos from '${ruta}';
        export const pintar = (props) => renderToStaticMarkup(
          createElement(MemoryRouter, null, createElement(VistaEquipos, props))
        );`,
      resolveDir: raiz,
    },
    bundle: true, write: false, platform: 'node', format: 'esm', jsx: 'automatic',
    loader: { '.css': 'empty', '.js': 'jsx' },
    define: { 'import.meta.env': '{}' },
    banner: { js: `import { createRequire } from 'node:module';
      const require = createRequire(${JSON.stringify(raiz + '/package.json')});` },
    plugins: [{
      name: 'vista-de-prueba-sin-navegador',
      setup(b) {
        // 12-dic-2026 · La lista no necesita las notificaciones del navegador.
        b.onLoad({ filter: /(?:push|fcm)-notifications\.service\.js$/ }, () => ({ contents: 'export default {};' }));
        // En servidor se pinta el contenido del cajón sin crear un portal en el navegador.
        if (ruta.includes('DocumentosCamioneta')) {
          b.onLoad({ filter: /Cajon\.jsx$/ }, async ({ path }) => {
            const { readFile } = await import('node:fs/promises');
            const contenido = await readFile(path, 'utf8');
            return { loader: 'jsx', contents: contenido.replace('return createPortal(', 'return ((contenido) => contenido)(')
              .replace('document.body,', 'null,') };
          });
          b.onLoad({ filter: /camionetas\.service\.js$/ }, () => ({ contents: 'export default {};' }));
        }
        if (celular) b.onLoad({ filter: /useDiseno3G\.js$/ }, () => ({
          contents: `export const useAnchoR2 = () => 'celular';
            export const useEsCelular = () => true;
            export const useTemaR2 = () => 'claro';
            export const leerTemaR2 = useTemaR2;`,
        }));
      },
    }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
};

const ruta = './src/rediseno2/gestion/VistaEquipos.jsx';
const { pintar } = await empaquetar(ruta);
const { pintar: pintarCelular } = await empaquetar(ruta, true);
const equipo = { id: 11, nombre: 'Equipo de prueba', tipo_camioneta: 'general' };
const base = { camionetas: [equipo], encargados: [], ubicaciones: [], abrirInventario() {}, formData: {} };
const avisosDocumentos = { [equipo.id]: { vencido: 1, por_vencer: 2 } };

// 12-dic-2026 · Sin ficha se conservan las acciones de hoy en ambos anchos.
test('apagada: no aparece Documentos ni se muestran avisos', () => {
  for (const vista of [pintar, pintarCelular]) {
    const normal = vista(base);
    assert.equal(vista({ ...base, avisosDocumentos }), normal);
    assert.match(normal, /Equipos/);
    assert.match(normal, /ver su inventario/);
    assert.match(normal, /Nuevo equipo/);
    assert.doesNotMatch(normal, /Documentos|vencido|por vencer/);
  }
  assert.match(pintar(base), /Inventario.*Mínimos.*Checklist/);
});

// 12-dic-2026 · Con ficha el renglón avisa sin esperar a abrirla, también en celular.
test('encendida: agrega Documentos y marca ambos vencimientos', () => {
  const props = { ...base, avisosDocumentos, abrirDocumentos() {} };
  assert.match(pintar(props), />Documentos</);
  for (const vista of [pintar, pintarCelular]) {
    const html = vista(props);
    assert.match(html, /g3-estado--mal">1 vencido</);
    assert.match(html, /g3-estado--aviso">2 por vencer</);
    assert.doesNotMatch(vista({ ...props, avisosDocumentos: {} }), /por vencer|vencido/);
  }
});

test('Compras solo ve el formulario de carga sin licencias, historial ni opción de reemplazo', async () => {
  const { pintar: ficha } = await empaquetar('./src/components/camionetas/DocumentosCamioneta.jsx');
  const props = { camioneta: equipo, alCerrar() {}, alActualizar() {} };
  const configuracion = { soloCarga: true, puedeEditar: false, maxMB: 25, almacenConfigurado: true };
  const html = ficha({ ...props, configuracion });
  assert.match(html, /Subir documento/);
  assert.match(html, /Póliza de seguro/);
  assert.doesNotMatch(html, /Licencia de chofer|Reemplaza|Historial|Documentos actuales|Cargando documentos/);
  const sinAlmacen = ficha({ ...props, configuracion: { ...configuracion, almacenConfigurado: false } });
  assert.match(sinAlmacen, /no está configurado/);
  assert.doesNotMatch(sinAlmacen, /Subir documento/);
});

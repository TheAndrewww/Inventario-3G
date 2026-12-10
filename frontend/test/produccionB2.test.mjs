// N.º 38 (junta del 5-dic-2026) · los planos de las obras de 2027 guardados en B2 (TALLER_PRODUCCION_B2). La terminal los
// abre con la liga firmada que manda el servidor (tal cual, no es de Drive) y la vuelve a pedir un minuto antes de que
// venza. Sin planos de B2 (todo de Drive, como hoy) la liga es la de siempre y no se vuelve a pedir nada.
// Correr: `npm test` desde frontend/ (sin red ni navegador).
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
let ligaPlano;
let msParaRenovarPlanos;
before(async () => {
  const { build } = createRequire(join(RAIZ, 'package.json'))('esbuild');
  const r = await build({
    entryPoints: [join(RAIZ, 'src/rediseno2/piso/obrasPiso.js')],
    bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
    loader: { '.js': 'jsx', '.css': 'empty' }, define: { 'import.meta.env': '{}' },
  });
  ({ ligaPlano, msParaRenovarPlanos } = await import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString('base64')}`));
});

const FIRMADA = 'https://s3.example-004.backblazeb2.com/bucket/taller/produccion/OPE_1/HERRER%C3%8DA%20-%20view.pdf?X-Amz-Signature=abc';

describe('ligaPlano', () => {
  it('Drive: la de siempre (view → preview, o la de su id)', () => {
    assert.equal(ligaPlano({ id: 'abc', link: 'https://drive.google.com/file/d/abc/view?usp=drivesdk' }), 'https://drive.google.com/file/d/abc/preview?usp=drivesdk');
    assert.equal(ligaPlano({ id: 'abc' }), 'https://drive.google.com/file/d/abc/preview');
    assert.equal(ligaPlano(null), 'https://drive.google.com/file/d/undefined/preview');
  });
  it('B2: la liga firmada tal cual (aunque el nombre diga «/view»); sin liga, vacía (nunca una de Drive con un id de B2)', () => {
    assert.equal(ligaPlano({ id: 'b2_1_0123456789abcdef01234567', almacen: 'b2', link: FIRMADA }), FIRMADA);
    assert.equal(ligaPlano({ id: 'b2_1_0123456789abcdef01234567', almacen: 'b2', link: null }), '');
  });
});

describe('msParaRenovarPlanos', () => {
  const ahora = Date.parse('2027-01-11T16:00:00.000Z');
  it('sin planos de B2 (Drive, vacío o sin respuesta): null = no se vuelve a pedir nada (como hoy)', () => {
    assert.equal(msParaRenovarPlanos(null, ahora), null);
    assert.equal(msParaRenovarPlanos({ archivos: { manufactura: [], herreria: [] } }, ahora), null);
    assert.equal(msParaRenovarPlanos({ archivos: { manufactura: [{ id: 'abc', link: 'https://drive.google.com/x/view' }] } }, ahora), null);
  });
  it('con planos de B2: un minuto antes del primer vencimiento, nunca menos de 30 s', () => {
    const datos = { archivos: {
      manufactura: [{ almacen: 'b2', vence: '2027-01-11T16:15:00.000Z' }],
      herreria: [{ almacen: 'b2', vence: '2027-01-11T16:10:00.000Z' }, { id: 'abc', link: 'https://drive.google.com/x/view' }],
    } };
    assert.equal(msParaRenovarPlanos(datos, ahora), 9 * 60 * 1000);
    assert.equal(msParaRenovarPlanos({ archivos: { herreria: [{ almacen: 'b2', vence: '2027-01-11T16:00:10.000Z' }] } }, ahora), 30 * 1000);
    assert.equal(msParaRenovarPlanos({ archivos: { herreria: [{ almacen: 'b2', vence: 'no es fecha' }] } }, ahora), null);
  });
});

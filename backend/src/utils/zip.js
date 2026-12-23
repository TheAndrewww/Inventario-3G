/**
 * 23-dic-2026 · Escritor mínimo de ZIP, para «Descargar producciones». Evita sumar una dependencia: los PDF ya vienen
 * comprimidos, así que se guardan tal cual (método 0) y el ZIP sale por partes, sin armarlo completo en memoria.
 *
 *   for await (const trozo of escribirZip(entradas)) …     o     pipeline(escribirZip(entradas), res)
 *
 * entradas: iterable (async o no) de { nombre, datos: Buffer, fecha?: Date }. `nombre` lleva las carpetas con «/».
 * Sin ZIP64: hasta 65 534 archivos y menos de 4 GB; si se pasa, lanza (quien lo usa pone topes mucho más bajos).
 */
import zlib from 'node:zlib';

const TABLA = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});
/** CRC-32 en JavaScript: solo para un Node anterior a zlib.crc32 (20.15 / 22.2). */
export const crcConTabla = (datos) => {
    let c = 0xffffffff;
    for (const b of datos) c = TABLA[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
};
const crc32 = typeof zlib.crc32 === 'function' ? (datos) => zlib.crc32(datos) >>> 0 : crcConTabla;

const UTF8 = 0x0800; // los nombres van en UTF-8 («Herrería»)
const VERSION = 20;
const MAX_32 = 0xffffffff;
const MAX_ENTRADAS = 0xfffe;

/** Fecha y hora de DOS (el ZIP no guarda zona): la hora del centro de México, sin horario de verano desde 2022. */
export const fechaDos = (fecha) => {
    const ms = fecha instanceof Date ? fecha.getTime() : NaN;
    const f = new Date((Number.isFinite(ms) ? ms : Date.now()) - 6 * 3600 * 1000);
    if (f.getUTCFullYear() < 1980) return { hora: 0, dia: (1 << 5) | 1 };
    return {
        hora: (f.getUTCHours() << 11) | (f.getUTCMinutes() << 5) | (f.getUTCSeconds() >> 1),
        dia: ((f.getUTCFullYear() - 1980) << 9) | ((f.getUTCMonth() + 1) << 5) | f.getUTCDate()
    };
};

export async function* escribirZip(entradas) {
    const central = [];
    let desde = 0;
    for await (const { nombre, datos, fecha } of entradas) {
        const n = Buffer.from(nombre, 'utf8');
        const { hora, dia } = fechaDos(fecha);
        if (central.length >= MAX_ENTRADAS || desde + datos.length + n.length + 30 > MAX_32) throw new Error('El ZIP es demasiado grande.');

        // Lo que comparten la cabecera local y la del directorio: versión, banderas, método 0, fecha, CRC y tamaños
        const comun = Buffer.alloc(26);
        comun.writeUInt16LE(VERSION, 0);
        comun.writeUInt16LE(UTF8, 2);
        comun.writeUInt16LE(0, 4);
        comun.writeUInt16LE(hora, 6);
        comun.writeUInt16LE(dia, 8);
        comun.writeUInt32LE(crc32(datos), 10);
        comun.writeUInt32LE(datos.length, 14);
        comun.writeUInt32LE(datos.length, 18);
        comun.writeUInt16LE(n.length, 22);
        comun.writeUInt16LE(0, 24);

        yield Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), comun, n]);
        if (datos.length) yield datos;

        const resto = Buffer.alloc(14); // comentario, disco, atributos y dónde empieza
        resto.writeUInt32LE(desde, 10);
        central.push(Buffer.concat([Buffer.from('PK\x01\x02', 'latin1'), Buffer.from([VERSION, 0]), comun, resto, n]));
        desde += 30 + n.length + datos.length;
    }
    const directorio = Buffer.concat(central);
    if (desde + directorio.length > MAX_32) throw new Error('El ZIP es demasiado grande.');
    const fin = Buffer.alloc(22);
    fin.write('PK\x05\x06', 0, 'latin1');
    fin.writeUInt16LE(central.length, 8);
    fin.writeUInt16LE(central.length, 10);
    fin.writeUInt32LE(directorio.length, 12);
    fin.writeUInt32LE(desde, 16);
    yield Buffer.concat([directorio, fin]);
}

export default escribirZip;

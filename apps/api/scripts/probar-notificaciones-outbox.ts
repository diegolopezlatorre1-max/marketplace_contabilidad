import 'dotenv/config';
import { parseArgs } from 'node:util';
import {
  createPool,
  opcionesPoolDesdeEntorno,
} from '../src/infrastructure/persistence/postgres/pool';
import { PgOutboxPublisher } from '../src/infrastructure/persistence/postgres/PgOutboxPublisher';

/**
 * Prueba del envío a Notificaciones SIN token de ADMIN: escribe un evento de prueba
 * `contabilidad.pago-vendedor.registrado` directo en el outbox de la BD de DATABASE_URL
 * (apps/api/.env = BD de producción) y espera a que el relay de Render lo entregue.
 * No crea ventas ni pagos: solo una fila en contabilidad.outbox, marcada como prueba.
 *
 *   npm run probar:notificaciones -w @contabilidad/api
 *   npm run probar:notificaciones -w @contabilidad/api -- --vendedor V-001 --valor 50000 --espera 90
 *
 * Con token de ADMIN, la prueba por la API completa es scripts/probar-notificaciones.sh.
 */
const { values } = parseArgs({
  options: {
    vendedor: { type: 'string', default: 'V-001' },
    valor: { type: 'string', default: '135000' },
    orden: { type: 'string', default: 'ORD-PRUEBA-001' },
    // Segundos máximos de espera al relay (el servicio de Render puede estar dormido).
    espera: { type: 'string', default: '60' },
  },
});

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Falta DATABASE_URL en apps/api/.env');
console.log(`BD: ${new URL(url).hostname}`);

const pool = createPool(url, opcionesPoolDesdeEntorno());
const s = Date.now();
const correlationId = `prueba-notif-${s}`;
const valor = Number(values.valor).toFixed(2);
const ahora = new Date().toISOString();
const periodo = `${ahora.slice(0, 7)}-${Number(ahora.slice(8, 10)) <= 15 ? 'Q1' : 'Q2'}`;

try {
  await new PgOutboxPublisher(pool).publicar({
    tipo: 'contabilidad.pago-vendedor.registrado',
    correlationId,
    payload: {
      version: 2,
      pagoId: `prueba-${s}`,
      vendedorId: values.vendedor,
      fecha: ahora,
      valor,
      moneda: 'COP',
      saldoAFavorAplicado: '0.00',
      referencia: `PRUEBA-NOTIF-${s}`,
      ordenes: [values.orden],
      cuentas: [
        {
          periodo,
          valorAplicado: valor,
          saldoAnterior: valor,
          saldoNuevo: '0.00',
          estado: 'PAGADO',
          ordenes: [values.orden],
        },
      ],
    },
  });
  console.log(`Evento en el outbox (correlationId ${correlationId}); esperando al relay...`);

  const limite = Date.now() + Number(values.espera) * 1000;
  let fila: Record<string, unknown> | undefined;
  while (Date.now() < limite) {
    await new Promise((r) => setTimeout(r, 5000));
    const { rows } = await pool.query(
      `SELECT event_id, estado, intentos, ultimo_error, publicado_en
         FROM contabilidad.outbox WHERE correlation_id = $1`,
      [correlationId],
    );
    fila = rows[0];
    if (fila && (fila.estado !== 'PENDIENTE' || Number(fila.intentos) > 0)) break;
  }

  console.log(JSON.stringify(fila, null, 2));
  if (fila?.estado === 'PUBLICADO') {
    console.log(`OK: Notificaciones lo recibió (2xx). eventId ${String(fila.event_id)}`);
  } else if (fila && Number(fila.intentos) > 0) {
    console.log(
      `FALLÓ: ${String(fila.ultimo_error)}. El relay reintentará; revisar OUTBOX_* en Render.`,
    );
    process.exitCode = 1;
  } else {
    console.log(
      'SIN ENVÍO: el relay no lo tomó. ¿Render está activo y OUTBOX_DESTINOS configurado?',
    );
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}

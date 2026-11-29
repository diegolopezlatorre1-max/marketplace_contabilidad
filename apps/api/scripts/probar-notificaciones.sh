#!/usr/bin/env bash
# Prueba de punta a punta: Contabilidad (Render) -> outbox -> Notificaciones.
# Uso (Git Bash, desde la raíz del repo):
#   API_KEY=... TOKEN_ADMIN=... VENDEDOR=... bash apps/api/scripts/probar-notificaciones.sh
# Crea una venta y un pago reales en Render y envía un evento real a Notificaciones.
set -euo pipefail
BASE=${BASE:-https://marketplace-contabilidad-api.onrender.com/api/contabilidad}
: "${API_KEY:?falta API_KEY (clave de servicio, p. ej. la de Órdenes)}"
: "${TOKEN_ADMIN:?falta TOKEN_ADMIN (access token de Supabase del admin)}"
: "${VENDEDOR:?falta VENDEDOR (vendedorId que Notificaciones tenga configurado)}"

S=$(date +%s)
ORDEN="ORD-CLI-N-$S"
AHORA=$(date -u +%Y-%m-%dT%H:%M:%SZ)
ENTREGA=$(date -u -d '4 days ago' +%Y-%m-%dT%H:%M:%SZ)
outbox() { curl -s "$BASE/health" | node -e 'const h=JSON.parse(require("fs").readFileSync(0));console.log(h.outbox.pendientes, h.outbox.deadLetter)'; }
paso() { echo; echo "== $1"; }

paso "1. Orden $ORDEN para $VENDEDOR"
curl -s -w '  HTTP %{http_code}\n' -X POST "$BASE/eventos/orden-confirmada" \
  -H "x-api-key: $API_KEY" -H 'content-type: application/json' -d @- <<EOF
{"eventId":"evt-cli-notif-$S","version":1,"tipo":"orden.confirmada","ocurridoEn":"$AHORA",
 "numeroOrden":"$ORDEN","fecha":"$AHORA","estado":"CONFIRMADA","moneda":"COP",
 "lineas":[{"vendedorId":"$VENDEDOR","valorBruto":"100000.00"}]}
EOF

paso "2. Entrega hace 4 días (escrow LIBERADO)"
curl -s -w '  HTTP %{http_code}\n' -X POST "$BASE/escrow/marcar-entrega/$ORDEN" \
  -H "x-api-key: $API_KEY" -H 'content-type: application/json' -d "{\"fechaEntrega\":\"$ENTREGA\"}"

paso "3. Outbox antes del pago (pendientes deadLetter)"
read -r P0 D0 < <(outbox); echo "$P0 $D0"

paso "4. Pago de 10.000 al vendedor (genera el evento)"
curl -s -w '  HTTP %{http_code}\n' -X POST "$BASE/pagos-vendedor" \
  -H "authorization: Bearer $TOKEN_ADMIN" -H 'content-type: application/json' \
  -d "{\"vendedorId\":\"$VENDEDOR\",\"valor\":\"10000.00\",\"referencia\":\"TRF-CLI-N-$S\",\"soporte\":\"Prueba CLI Notificaciones\"}"

paso "5. Espero 10 s y reviso el outbox"
sleep 10
read -r P1 D1 < <(outbox); echo "$P1 $D1"
if [ "$P1" = "$P0" ] && [ "$D1" = "$D0" ]; then
  echo "OK: el evento salió hacia Notificaciones (respondió 2xx)."
else
  echo "REVISAR: pendientes $P0 -> $P1, dead-letter $D0 -> $D1. Ver logs de Render."
fi

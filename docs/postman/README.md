# Pruebas de la API con Postman

Colección: [`contabilidad.postman_collection.json`](contabilidad.postman_collection.json)
(formato Postman v2.1). Recorre la API en orden de demo y verifica cada respuesta.

## Antes de empezar

```bash
npm run db:migrate && npm run db:seed   # esquema y comisión global del 10 %
npm run dev:api                         # API en http://localhost:3000 (AUTH_MODE=mock)
```

## Opción 1: Postman

1. *Import* → arrastre `docs/postman/contabilidad.postman_collection.json`.
2. Abra la colección → *Run collection* → *Run*. Ejecútela **completa y en orden**, porque
   cada carpeta usa datos que guardan las anteriores.
3. Para probar un request suelto, ejecute antes los que lo preceden en su carpeta.

Variables de la colección (pestaña *Variables*):

| Variable | Valor | Uso |
|----------|-------|-----|
| `baseUrl` | `http://localhost:3000/api/contabilidad` | URL base |
| `tokenAdmin` | `mock-admin` | Operaciones contables, comisiones y auditoría (rol ADMIN) |
| `tokenVendedor` | `mock-vendedor` | Consulta de su propio estado y pagos (rol VENDEDOR, vendedor V-1) |
| `tokenComprador` | `mock-comprador` | Sin acceso a funciones contables (rol COMPRADOR) |
| `tokenSistema` | `mock-sistema` | Eventos de Órdenes y Pagos (servicio) |

## Opción 2: terminal (Newman)

Sin instalar nada en el repositorio:

```bash
npx newman run docs/postman/contabilidad.postman_collection.json
```

## Contra el servicio desplegado (Render)

1. *Import* → `docs/postman/render.postman_environment.json` y selecciónelo como entorno.
2. Complete sus variables (son secretas: no las guarde en Git):

| Variable | Valor |
|----------|-------|
| `baseUrl` | `https://marketplace-contabilidad-api.onrender.com/api/contabilidad` |
| `apiKeyServicio` | Clave de un módulo en `SERVICE_API_KEYS` (p. ej. la de Órdenes) |
| `tokenAdmin`, `tokenVendedor`, `tokenComprador` | Access tokens de Supabase de cada usuario de prueba (`npm run probar:auth` los muestra) |

Con `apiKeyServicio` definido, las peticiones de los módulos envían `x-api-key` en lugar de
`Bearer mock-sistema` (script de la colección). En local, la colección sigue funcionando sin ella.

> La colección **crea datos** (órdenes, pagos, ajustes, una vigencia de comisión). Contra
> producción úsela solo si se acepta dejar esos registros de prueba. Las verificaciones que
> dependen de los usuarios mock (por ejemplo, el filtro de auditoría `usuario=u-admin` o los
> nombres que devuelve `/me`) fallarán con usuarios reales; eso no indica un error del servicio.

## Probar la autenticación con Supabase

```bash
# En apps/api/.env: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY y
#   PRUEBA_USUARIOS=admin@...:<clave>,vendedor@...:<clave>,comprador@...:<clave>
npm run probar:auth
npm run probar:auth -- --token <access_token>          # sin publishable key
npm run probar:auth -- --api http://localhost:3000/api/contabilidad   # además llama a GET /me
```

Inicia sesión con cada usuario, verifica el token con el JWKS del proyecto (como hace
`AUTH_MODE=jwks`) y muestra el rol detectado. No necesita base de datos.

## Prueba manual con Notificaciones

La carpeta **13** envía un evento real a Notificaciones (Equipo 3) a través del outbox de
Contabilidad en Render; Postman no llama a Notificaciones directamente.

1. Seleccione el entorno **render** con `apiKeyServicio` y `tokenAdmin`.
2. En `vendedorNotificaciones` ponga un vendedor que Notificaciones tenga configurado (pídalo al
   Equipo 3). Vacío, se usa un vendedor nuevo y Notificaciones responde `202` sin notificar.
3. Ejecute la carpeta 13 completa, en orden (Run folder). El último paso espera 10 s.
4. Si "El evento del pago ya salió del outbox" falla, Notificaciones no respondió `2xx`: el relay
   reintenta (hasta 8 veces) y el detalle está en los logs de Render.

`outbox.pendientes` en `/health` cuenta también los eventos sin destino (venta, escrow), que se
quedan pendientes; por eso la carpeta compara el valor justo antes y después del pago, no contra
cero. Cada pasada deja una venta y un pago reales en la base de datos de Render: avise al Equipo 3
antes de probar.

Sin Postman, la misma prueba está en `apps/api/scripts/probar-notificaciones.sh` (Git Bash):

```bash
API_KEY=... TOKEN_ADMIN=... VENDEDOR=... bash apps/api/scripts/probar-notificaciones.sh
```

## Qué prueba

| Carpeta | Casos |
|---------|-------|
| 1. Sistema | `/health` sin token; `/me` con cada rol; sin token → 401 |
| 2. HU-CON-09 Comisión | consulta del % vigente; vendedor → 403; % inválido → 400; vigencia solapada → 409; administrador → 200 (la anterior se cierra el día previo) |
| 3. HU-CON-01 Registrar venta | orden multi-vendedor → 201 PROCESADO; reenvío → YA_PROCESADO; misma orden con otro eventId → 409 ORDEN_DUPLICADA; orden PENDIENTE → IGNORADO; evento inválido → 400; administrador → 403 |
| 4. Consultas | `/ventas` (una sola venta por vendedor, comisión con el % vigente, bruto = comisión + neto); `/periodos`; `/cuentas-por-pagar` (saldo = neto); filtro inválido → 400 |
| 5. HU-CON-04 Conciliación | pago exacto con su orden → CONCILIADO automático; reenvío → YA_PROCESADO; misma referencia → 409; pago de 95.000 sin órdenes → bandeja SIN_CONCILIAR; conciliar contra una orden de 100.000 → PENDIENTE (−5.000); conciliar dos veces → 409; pago inexistente → 404; detalle y lista de pendientes; importar CSV (1 importado, 1 duplicado) |
| 6. HU-CON-06 Ajustes | devolución parcial de 30.000 → 201 (reverso con el % original); exceso → 422 AJUSTE_EXCEDE_SALDO; cancelación del resto → 201; venta inexistente → 404; historial suma el bruto; evento `orden.cancelada` → 201 y reenvío → YA_PROCESADO; saldo del vendedor 2 en 0; orden nueva con evento `orden.devuelta` parcial → 201, reenvío → YA_PROCESADO, devolución mayor a lo pendiente → 422 AJUSTE_EXCEDE_SALDO, sin `valorDevuelto` → 400 |
| 7. HU-CON-05 Reporte | reporte de hoy (hora de Colombia) del vendedor 1: ventas 100.000 − ajustes 100.000 = 0 y control cuadra; rango invertido → 400; rango mayor a 366 días → 400 |
| 8. HU-CON-10 Pagos a vendedores | orden nueva de 100.000; pago sin entrega → 422 SALDO_RETENIDO_ESCROW; Órdenes marca la entrega (hace 4 días) → LIBERADO; pago parcial de 40.000 → 201 PARCIAL; misma referencia → 409 REFERENCIA_DUPLICADA; pago mayor al saldo → 422 PAGO_EXCEDE_SALDO; vendedor → 403; pago del resto → 201 PAGADO; historial con 2 pagos; la cuenta queda PAGADO con saldo 0 |
| 9. HU-CON-07 Estado por vendedor | orden nueva de 100.000, entrega marcada hace 4 días y pago de 40.000; estado: vendido, comisión con el % vigente, pagado 40.000, pendiente = neto − pagado, regla de control cuadra y quincena PARCIAL; quincena inválida → 400; sistema → 403 |
| 10. HU-CON-11 Auditoría | el pago de la carpeta 9 aparece auditado por el administrador con los valores antes (cuenta PENDIENTE) y después (PARCIAL); filtro por usuario y día de hoy; comprador → 403; entidad inválida → 400 |
| 11. HU-CON-08 Exportar a Excel | mes en curso → 200 con tipo .xlsx, nombre `contabilidad_<desde>_<hasta>.xlsx` y contenido ZIP; administrador con filtro de vendedor → 200; rango invertido → 400; sistema → 403 |
| 12. Escrow | orden nueva; sin registro → 404; Órdenes marca la entrega → RETENIDO 72 h; repetir → SIN_CAMBIOS; pago durante la retención → 422 SALDO_RETENIDO_ESCROW; bloquear por PQR → BLOQUEADO; desbloquear como sistema → 403; sin motivo → 400; el administrador desbloquea → vuelve a RETENIDO |
| 13. Prueba con Notificaciones | orden nueva para `vendedorNotificaciones`; entrega hace 4 días → LIBERADO; outbox antes del pago; pago de 10.000 → 201 (genera `contabilidad.pago-vendedor.registrado`); tras 10 s, el outbox tiene los mismos pendientes que antes del pago (el evento salió) y ningún dead-letter nuevo. Solo con el entorno **render**; en local se omiten las comprobaciones del outbox |

La retención de 72 h se libera sola; para poder pagar, las carpetas 8 y 9 registran la entrega 4 días
atrás.

Cada ejecución crea una orden nueva, con vendedores `V-PM-<marca de tiempo>`, así que se
puede repetir las veces que haga falta.

**Comisión:** para no cambiar el % de la base de desarrollo, el paso "Configurar como
administrador" registra **el mismo porcentaje vigente** en la siguiente fecha válida (hoy
o el día después del inicio de la vigencia actual). El % no cambia, pero cada ejecución
agrega una vigencia al historial. Para probar un cambio real (por ejemplo al 12 %),
edite el cuerpo de ese request.

## Alternativa: colección generada del contrato

Postman también puede generar una colección a partir del contrato OpenAPI que publica
la API: *Import* → *Link* → `http://localhost:3000/openapi.json`.
Trae todos los endpoints y ejemplos, pero sin tokens por rol ni verificaciones. Cambie
`baseUrl` a `http://localhost:3000/api/contabilidad`.

La documentación interactiva (Swagger) está en
`http://localhost:3000/docs`, y en la interfaz web, en el menú
"Documentación API".

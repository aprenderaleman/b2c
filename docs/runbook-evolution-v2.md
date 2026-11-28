# Runbook — Migración Evolution v1.8 → v2.3.8 (plan A, sin plan B)

Estado: **F0 pausa activa** desde 2026-11-28 13:40 Berlín. Ningún WhatsApp
automático sale hasta cerrar F3. Los pendientes se trabajan a mano desde
`/admin` → panel "WA pendientes manuales".

## Por qué

La instancia V6 corre en Evolution v1.8.7 (Baileys de 2024). Desde la
migración LID de WhatsApp (2025) deja mensajes intermitentes en
"Esperando el mensaje" / un solo ✓. No hay parche en v1: la solución es
Evolution v2.3.8 (Baileys actual), desplegado en paralelo, con el **mismo
número V6** vinculado como segundo dispositivo.

Reglas que no se negocian:

- Un solo número emisor (V6). Los números de control son solo receptores
  (móvil personal de Gelfis, Sheila). **Nunca el de Sina.**
- Ningún reintento automático de envíos. Los acks se registran, no
  disparan reenvíos.
- v1 sigue arriba e intacto hasta que v2 pase la matriz F3.

## Qué hay ya en el código (inerte hasta activarlo)

| Pieza | Dónde | Cómo se activa |
|---|---|---|
| Adaptador de versión/URL | `web/lib/evolution-api.ts`, `agents/whatsapp_service.py` | `system_config.evolution_api_url` y `evolution_api_version` (fallback: env). |
| Receptor de acks | `web/app/api/webhooks/evolution/route.ts` | env `EVOLUTION_WEBHOOK_TOKEN` en Vercel (503 sin ella). |
| Servicio v2 en compose | `whatsapp/docker-compose.vps.yml` → `evolution2_api` | `docker compose up -d evolution2_api`. |
| Diag v2 | `/api/admin/wa/evo-diag?mode=v2-check&base=https://evolution2.…&v=2` | CRON_SECRET. |

## F1 — Levantar v2 en paralelo (Gelfis, en el VPS)

### 1. DNS

Crear registro **A** `evolution2.aprender-aleman.de` → IP pública del VPS
(la misma que `evolution.aprender-aleman.de`). Esperar a que resuelva:

```powershell
nslookup evolution2.aprender-aleman.de
```

### 2. Variables en `/opt/b2c/.env`

Añadir (el token: 32+ caracteres aleatorios, el mismo irá a Vercel):

```bash
EVOLUTION2_DOMAIN=evolution2.aprender-aleman.de
EVOLUTION_WEBHOOK_TOKEN=<pegar aquí: openssl rand -hex 24>
```

`EVOLUTION_API_KEY` y `EVOLUTION_DB_PASSWORD` ya existen y se reutilizan
(v2 usa la misma API key → Vercel no cambia de clave).

### 3. Pull del repo y arranque

```bash
cd /opt/b2c && git pull
docker compose -f whatsapp/docker-compose.vps.yml pull evolution2_api
docker compose -f whatsapp/docker-compose.vps.yml up -d evolution_db evolution_redis evolution2_api
docker compose -f whatsapp/docker-compose.vps.yml logs -f --tail=100 evolution2_api
```

Esperar en el log: migraciones Prisma OK y `HTTP - ON: 8080`. Si aparece
`P1000`/`password authentication failed`, revisar `EVOLUTION_DB_PASSWORD`.
Si el contenedor reinicia en bucle **antes** de servir HTTP, pegar las
últimas 60 líneas del log en el chat (ese era el síntoma del intento v2
anterior; en 2.3.x no debería ocurrir, y además el esquema `evo2` arranca
limpio).

Comprobar desde fuera:

```bash
curl -s https://evolution2.aprender-aleman.de/ 
```

Debe devolver JSON con `"version":"2.3.8"`.

### 4. Crear la instancia y vincular V6 (segundo dispositivo)

Nombre de instancia nuevo para no colisionar con la de v1:
`Aprender-Aleman-v6b`.

```bash
source /opt/b2c/.env
curl -s -X POST https://evolution2.aprender-aleman.de/instance/create \
  -H "apikey: $EVOLUTION_API_KEY" -H "Content-Type: application/json" \
  -d '{"instanceName":"Aprender-Aleman-v6b","integration":"WHATSAPP-BAILEYS","qrcode":true,
       "webhook":{"url":"http://agents.internal:8000/webhook/whatsapp","byEvents":false,"base64":false,
                  "events":["MESSAGES_UPSERT","MESSAGES_UPDATE","CONNECTION_UPDATE","QRCODE_UPDATED"]}}'
```

Luego abrir `https://evolution2.aprender-aleman.de/manager`, entrar con la
API key, abrir la instancia y escanear el QR **desde el móvil del número
V6** (WhatsApp → Dispositivos vinculados → Vincular). El móvil mostrará
dos dispositivos "Chrome": el de v1 y el de v2. Es lo esperado.

Alternativa sin QR (pairing code): `GET /instance/connect/Aprender-Aleman-v6b?number=<V6 sin +>`.

### 5. Verificación desde la plataforma

Yo lo ejecuto en cuanto me digas que la instancia está `open`:

```
GET /api/admin/wa/evo-diag?mode=v2-check&base=https://evolution2.aprender-aleman.de&v=2&instance=Aprender-Aleman-v6b
```

### 6. Token en Vercel (manual, Gelfis)

Variable `EVOLUTION_WEBHOOK_TOKEN` = el mismo valor del `.env` del VPS,
entornos Production + Preview, y redeploy. Sin ella el receptor de acks
devuelve 503 y la prueba F3 no puede medir entregas.

## F3 — Matriz de pruebas (solo receptores del equipo)

Receptores permitidos: móvil personal de Gelfis, Sheila. Cada envío de
prueba sale por `evo-diag?mode=send-text&confirm=1&base=…&v=2&instance=Aprender-Aleman-v6b&phone=…&text=…`
y queda registrado en `wa_delivery_tracking` vía webhook de acks.

Criterios para dar por buena v2 (48 h):

- ≥ 95 % de los mensajes con `DELIVERY_ACK` en < 10 min.
- 0 mensajes "Esperando el mensaje" en el móvil receptor (confirmación
  visual de Gelfis/Sheila).
- Entrante de prueba (respuesta desde el móvil de control) llega a
  `agents` y Stiv la procesa (webhook por instancia OK).
- Sin reconexiones de la instancia (`connectionState` = `open` estable;
  `CONNECTION_UPDATE` sin `close`).


### Canario automático (desde 2026-11-28 20:30)

Cron `wa-v2-canary` (08/12/16/20 Berlín) envía un mensaje corto a
`system_config.wa_v2_canary_numbers` por v6b y marca `stuck_at` + crea
notificación admin si un envío previo no tiene `DELIVERY_ACK` en 10 min.
Apagar: `wa_v2_canary_enabled=false`. Filas: `wa_delivery_tracking.kind='f3_canary'`.

## F4 — Cutover (lo hago yo; sin redeploy)

```sql
-- 1) Apuntar TODO el envío (Vercel + agents) a v2
INSERT INTO system_config(key,value) VALUES
  ('evolution_api_url','https://evolution2.aprender-aleman.de'),
  ('evolution_api_version','2')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
UPDATE system_config SET value='Aprender-Aleman-v6b' WHERE key IN ('active_whatsapp_instance','wa_setter_instance');
-- 2) Reactivación gradual (F4): quitar pausa, caps 10/día → rampa
UPDATE system_config SET value='false' WHERE key='wa_auto_paused';
UPDATE system_config SET value='off'   WHERE key='whatsapp_disabled';
UPDATE system_config SET value='10'    WHERE key IN ('wa_setter_daily_cap','wa_daily_send_cap');
UPDATE system_config SET value='2'     WHERE key='wa_hourly_send_cap';
UPDATE system_config SET value=now()::text WHERE key='wa_warmup_started_at';
```

Nota: para `agents` dentro del VPS la URL pública pasa por Traefik con el
hairpin fix (`extra_hosts`); si prefieres ruta interna, en el compose de
`agents_webhook`/`agents_scheduler` cambiar `EVOLUTION_API_URL` a
`http://evolution2_api:8080` y añadir `EVOLUTION_API_VERSION=2`.

Después, en el VPS, apagar v1 (no borrar, por si hay que volver):

```bash
curl -s -X DELETE https://evolution.aprender-aleman.de/instance/logout/Aprender-Aleman-v6 -H "apikey: $EVOLUTION_API_KEY"
docker compose -f whatsapp/docker-compose.vps.yml stop evolution_api
```

## Rollback (mientras v1 siga arriba)

```sql
DELETE FROM system_config WHERE key IN ('evolution_api_url','evolution_api_version');
UPDATE system_config SET value='Aprender-Aleman-v6' WHERE key IN ('active_whatsapp_instance','wa_setter_instance');
```

## F5 — Endurecimiento (tras cutover)

- Idempotencia de acciones del profe (Asistió ×3 → 1 WA): clave
  `lead+action` 24 h.
- Dedup por `lead+kind` además de por texto.
- Alerta admin si en 24 h el ratio sin `DELIVERY_ACK` > 10 %.
- Quitar `evo-diag` y la pausa `wa_auto_paused` del código cuando todo
  esté estable 2 semanas.

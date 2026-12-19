-- 182 — WA de bienvenida post-conversión: el enlace apunta al login
-- (Gelfis 2026-12-20: "https://b2c.aprender-aleman.de" llevaba a la home
-- y no al inicio de sesión). Solo cambia la URL del cuerpo de 159.
-- Apply con client_encoding='UTF8'.
UPDATE message_templates
   SET body = replace(body, E'👉 https://b2c.aprender-aleman.de\n', E'👉 https://b2c.aprender-aleman.de/login\n'),
       updated_at = NOW()
 WHERE kind = 'welcome_week' AND sub_n = 1 AND channel = 'whatsapp'
   AND body LIKE E'%👉 https://b2c.aprender-aleman.de\n%';

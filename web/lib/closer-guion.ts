/**
 * Guion de la llamada de cierre (Gelfis 2026-12-12). Texto editable desde
 * la propia pantalla; se guarda en system_config.closer_guion. Archivo
 * PURO (sin BD) para poder usarlo también en el cliente.
 *
 * Formato del texto:
 *   # Título            → sección
 *   ## Objeción         → bloque desplegable (lo que sigue es su respuesta)
 *   - indicación        → nota en gris (qué hacer, no qué decir)
 *   cualquier otra línea → frase para decir
 * Comodines: [nombre], [profe], [yo] y {precios} (precios del catálogo).
 */

export const GUION_KEY = "closer_guion";
export const GUION_MAX = 20_000;

export const GUION_DEFAULT = `# 0 · Antes de marcar (30 segundos)
- Lee la nota del profe: meta, fecha límite y nivel.
- Mira qué plan le enviaron y si el bono de 48 h sigue vivo.
- Decide UN plan para ofrecer antes de llamar.

# 1 · Apertura
Hola [nombre], soy [yo], de Aprender-Aleman.de. Te llamo por tu clase de prueba con [profe]. ¿Tienes cinco minutos?
- Si no puede: «Perfecto. ¿Te llamo hoy a las 7 o a las 8?» No cuelgues sin hora.

# 2 · Diagnóstico (habla el lead, tú preguntas)
¿Qué tal te sentiste en la clase con [profe]?
¿Para qué necesitas el alemán exactamente?
¿Para cuándo lo necesitas? ¿Hay una fecha: examen, trabajo, trámite?
¿Qué has probado hasta ahora y por qué no te funcionó?
Si en seis meses sigues con el mismo nivel, ¿qué pasa?
- Anota sus palabras exactas. Las vas a repetir en el paso 3.

# 3 · Resumen y permiso
Entonces necesitas llegar a [nivel] antes de [fecha] para [motivo]. ¿Es así?
¿Te cuento cómo lo haríamos contigo?
- Espera el sí. Sin ese sí, no presentes nada.

# 4 · Un solo plan (no leas el catálogo)
Sigues con [profe], clases privadas uno a uno, y te lo explica en español.
Con [X] clases por semana llegas a [nivel] en [meses] meses, antes de tu fecha.
Además, todos los sábados tienes el Club de conversación para soltarte a hablar con otros estudiantes. Está incluido.
Entre clases practicas con SCHULE y con Hans, tu asistente de alemán, a cualquier hora.
Y va con Garantía de Nivel por escrito: si asistes y haces tus ejercicios y no alcanzas tu nivel, seguimos contigo gratis hasta que lo logres.
- {precios}
- Clases del Club incluidas: 16 hasta A2 · 24 en B1 o B2 · 32 en C1 · 48 en Fluidez Total.
- Fluidez Total: solo si empieza en el A1 o en el A2 (desde cero o A1 llega a B1; desde A2 llega a B2). Esa persona elige entre Arranque Alemania y Fluidez Total.

# 5 · Precio y silencio
Son [precio] € al mes. Sin permanencia: al terminar tu plan la suscripción se cierra sola.
- Cállate. El primero que habla después del precio, pierde. Cuenta hasta diez.

# 6 · Bono de 48 horas (solo si sigue vivo)
Si te inscribes antes del [día y hora], te llevas el Bono de Acción Rápida: una clase extra de conversación, todas tus clases grabadas y la Serie de la academia.
- Si el bono ya venció, no lo menciones ni lo extiendas.

# 7 · Cierre
¿Empezamos esta semana?
Te envío el enlace ahora mismo y me quedo contigo mientras lo abres, por si tienes alguna duda.
- Envía el enlace CON el lead al teléfono. No después de colgar.

# 8 · Objeciones
## «Es caro» / «no me alcanza»
«Te entiendo. ¿Es el total o la cuota de cada mes?»
- Si es la cuota: baja un ritmo (de Estándar a Viajero, y de Viajero a Starter). Mismo profe, misma garantía, llega un poco después.
- Si son dos o tres personas: Dúo o Trío.
- Solo si todo lo anterior es un no: Plan Club (95 €/mes, sin clases privadas ni garantía).
- Nunca descuentos. El precio no se toca.

## «Lo tengo que pensar»
«Claro. ¿Qué es lo que te falta por tener claro: el horario, el precio o si te va a funcionar?»
- Resuelve esa duda concreta y vuelve al cierre.
- Si insiste: «¿Te llamo mañana a las 6 o a las 7?» Agenda la fecha antes de colgar.

## «Lo tengo que hablar con mi pareja»
«Tiene sentido. ¿Qué crees que te va a preguntar?»
«¿Hacemos una llamada corta los tres, hoy o mañana?»

## «No tengo tiempo»
«¿Cuántas horas a la semana sí tienes? Con una o dos clases ya avanzas.»
- Las clases se agendan cuando puede, también de noche y fines de semana. Ofrece el Viajero.

## «Voy a hacer el curso de integración / otra academia»
«¿Cuántas personas hay en ese grupo? ¿Cuánto hablas tú en cada clase?»
- Aquí habla toda la clase, con un profe que le explica en español. Los dos se pueden combinar.

## «Empiezo en enero»
«Perfecto. Dejamos tu cupo y tu profe reservados hoy y tu primera clase es en enero.»
- Si el bono sigue vivo, recuérdale que vence antes.

# 9 · Antes de colgar
- Siguiente paso con fecha y hora: pago, segunda llamada o un «no» con su motivo.
- Registra la llamada ahora, con la objeción en sus palabras.
- Si no contestó: un WhatsApp corto y nueva llamada en tu próximo bloque.
`;

export type GuionLinea = { t: "di" | "haz"; x: string };
export type GuionObjecion = { titulo: string; lineas: GuionLinea[] };
export type GuionSeccion = { titulo: string; lineas: GuionLinea[]; objeciones: GuionObjecion[] };

export function parseGuion(texto: string): GuionSeccion[] {
  const out: GuionSeccion[] = [];
  let sec: GuionSeccion | null = null;
  let obj: GuionObjecion | null = null;
  for (const raw of texto.replace(/\r\n/g, "\n").split("\n")) {
    const l = raw.trim();
    if (!l) continue;
    if (l.startsWith("## ")) {
      if (!sec) { sec = { titulo: "", lineas: [], objeciones: [] }; out.push(sec); }
      obj = { titulo: l.slice(3).trim(), lineas: [] };
      sec.objeciones.push(obj);
      continue;
    }
    if (l.startsWith("# ")) {
      sec = { titulo: l.slice(2).trim(), lineas: [], objeciones: [] };
      out.push(sec); obj = null;
      continue;
    }
    if (!sec) { sec = { titulo: "", lineas: [], objeciones: [] }; out.push(sec); }
    const linea: GuionLinea = l.startsWith("- ") ? { t: "haz", x: l.slice(2).trim() } : { t: "di", x: l };
    (obj ?? sec).lineas.push(linea);
  }
  return out;
}

export function fillGuion(x: string, v: { nombre: string; profe: string; yo: string; precios: string }): string {
  return x
    .replaceAll("[nombre]", v.nombre)
    .replaceAll("[profe]", v.profe)
    .replaceAll("[yo]", v.yo)
    .replaceAll("{precios}", v.precios);
}

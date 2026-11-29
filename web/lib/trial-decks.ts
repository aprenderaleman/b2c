/**
 * Presentaciones de la clase de prueba, una por nivel (Gelfis
 * 2026-11-29: fuera Gamma). Contenido migrado 1:1 desde los decks de
 * Gamma y renderizado por components/presentacion/SlideDeck.tsx en
 * /presentacion/[nivel]. Para cambiar un texto: editar aquí y push.
 *
 * Cada diapositiva es una lista de bloques tipados; el visor decide el
 * diseño. Sin HTML libre: así todas las diapositivas se ven coherentes.
 */

export type DeckLevel = "a0" | "a1" | "a2" | "b1" | "b2" | "c1";

export type BlockBase =
  /** Párrafo normal. */
  | { k: "p"; text: string }
  /** Pares alemán → español (vocabulario, ejemplos). `big` = frase grande. */
  | { k: "pairs"; items: [string, string][]; big?: boolean }
  /** Fórmula en cajas encadenadas: PRONOMBRE + VERBO + RESTO. */
  | { k: "formula"; parts: string[] }
  /** Frase destacada (ejemplo modelo). */
  | { k: "example"; text: string; note?: string }
  /** Diálogo entre hablantes. */
  | { k: "dialog"; lines: [string, string][] }
  /** Lista simple; `ordered` numera. */
  | { k: "list"; items: string[]; ordered?: boolean }
  /** Tarjetas título + descripción (objetivos, preguntas, pasos). */
  | { k: "cards"; items: [string, string][] }
  /** Tabla (p. ej. pronombres relativos). */
  | { k: "table"; head: string[]; rows: string[][] }
  /** Tip / regla de oro (👉). */
  | { k: "tip"; text: string }
  /** Huecos para que el alumno complete (ejercicio). */
  | { k: "blanks"; items: string[] };

/** step > 0 → el bloque aparece al pulsar "siguiente" (revelado paso a
 *  paso dentro de la misma diapositiva, p. ej. la solución). */
export type Block = BlockBase & { step?: number };

export type Slide = {
  title: string;
  subtitle?: string;
  /** Etiqueta pequeña sobre el título (sección, duración…). */
  eyebrow?: string;
  /** cover = portada; end = cierre. */
  variant?: "cover" | "end";
  blocks?: Block[];
  /** Ilustración (ruta pública, p. ej. /presentaciones/a0-cover.webp). En
   *  cover/end va de fondo; en el resto, a la derecha (diseño dividido). */
  image?: string;
};

export type Deck = {
  level: DeckLevel;
  label: string;        // "A1"
  title: string;
  subtitle: string;
  /** Color de acento del nivel (mismo criterio que las tarjetas de Cursos). */
  accent: string;
  slides: Slide[];
};

const CIERRE_CTA = "Siguiente paso: tu plan personalizado con Aprender-Aleman.de";

export const TRIAL_DECKS: Record<DeckLevel, Deck> = {
  // ─────────────────────────── A0 ───────────────────────────
  a0: {
    level: "a0",
    accent: "#2DD4BF",
    label: "A0",
    title: "Deine erste Vorstellung",
    subtitle: "Tu primera presentación en alemán",
    slides: [
      { variant: "cover", title: "Deine erste Vorstellung", subtitle: "Tu primera presentación en alemán", eyebrow: "Clase de prueba · A0", image: "/presentaciones/a0-cover.webp" },
      {
        title: "Die Personalpronomen",
        subtitle: "Los pronombres",
        blocks: [{
          k: "pairs", items: [
            ["ich", "yo"], ["du", "tú (informal)"], ["er / sie / es", "él / ella / ello"],
            ["wir", "nosotros"], ["ihr", "vosotros"], ["sie / Sie", "ellos / usted"],
          ],
        }],
      },
      {
        title: "Für heute: ich, du, Sie",
        subtitle: "Hoy nos centramos en tres",
        blocks: [
          { k: "cards", items: [["ich (yo)", "para hablar de ti"], ["du (tú)", "informal"], ["Sie (usted)", "formal"]] },
          { k: "tip", text: "Con estos ya puedes presentarte." },
        ],
      },
      {
        title: "Die Verben",
        subtitle: "Los verbos para presentarte — con ich y du",
        blocks: [{
          k: "cards", items: [
            ["heißen (llamarse)", "ich heiße · du heißt"],
            ["kommen (venir)", "ich komme · du kommst"],
            ["wohnen (vivir)", "ich wohne · du wohnst"],
            ["sprechen (hablar)", "ich spreche · du sprichst"],
          ],
        }],
      },
      {
        title: "Beispiele mit ich",
        subtitle: "Ejemplos con «yo»",
        blocks: [{
          k: "pairs", big: true, items: [
            ["Ich heiße Juan.", "Me llamo Juan."],
            ["Ich komme aus Spanien.", "Soy de España."],
            ["Ich wohne in Madrid.", "Vivo en Madrid."],
            ["Ich spreche Spanisch.", "Hablo español."],
          ],
        }],
      },
      {
        title: "Und mit du?",
        subtitle: "¿Y con «tú»?",
        blocks: [
          { k: "pairs", big: true, items: [
            ["Wie heißt du?", "¿Cómo te llamas?"],
            ["Woher kommst du?", "¿De dónde eres?"],
            ["Wo wohnst du?", "¿Dónde vives?"],
          ] },
          { k: "tip", text: "Con du preguntas a un amigo." },
        ],
      },
      {
        title: "du oder Sie?",
        image: "/presentaciones/a0-dusie.webp",
        subtitle: "La gran diferencia",
        blocks: [
          { k: "cards", items: [["du", "amigos, familia, gente joven"], ["Sie", "trabajo, desconocidos, formal"]] },
          { k: "tip", text: "Regla de oro: en la duda, Sie. Nunca queda mal." },
        ],
      },
      {
        title: "Beispiele mit Sie",
        subtitle: "Formal",
        blocks: [
          { k: "pairs", big: true, items: [
            ["Wie heißen Sie?", "¿Cómo se llama usted?"],
            ["Woher kommen Sie?", "¿De dónde es usted?"],
            ["Sprechen Sie Englisch?", "¿Habla usted inglés?"],
          ] },
          { k: "tip", text: "Mismo verbo, cambia la terminación: du kommst → Sie kommen." },
        ],
      },
      {
        title: "Ein Gespräch",
        image: "/presentaciones/a0-gespraech.webp",
        subtitle: "Una conversación",
        blocks: [{
          k: "dialog", lines: [
            ["A", "Hallo! Wie heißt du?"],
            ["B", "Hallo! Ich heiße Juan. Und du?"],
            ["A", "Ich heiße Anna. Woher kommst du?"],
            ["B", "Ich komme aus Spanien. Und du?"],
            ["A", "Ich komme aus Deutschland."],
            ["B", "Sprichst du Englisch?"],
            ["A", "Ja, ein bisschen!"],
          ],
        }],
      },
      {
        title: "Jetzt du!",
        subtitle: "¡Ahora tú! 🎤",
        blocks: [
          { k: "p", text: "Preséntate uniendo lo aprendido:" },
          { k: "example", text: "Hallo! Ich heiße ___. Ich komme aus ___. Ich wohne in ___." },
          { k: "p", text: "El profe responde y te pregunta." },
        ],
      },
      {
        variant: "end",
        image: "/presentaciones/a0-end.webp",
        title: "Geschafft! 🎉",
        subtitle: "¡Lo lograste!",
        blocks: [
          { k: "list", items: ["Los pronombres", "Tus primeros verbos", "du vs. Sie", "Tu primera conversación"] },
          { k: "tip", text: CIERRE_CTA },
        ],
      },
    ],
  },

  // ─────────────────────────── A1 ───────────────────────────
  a1: {
    level: "a1",
    accent: "#34D399",
    label: "A1",
    title: "Deine ersten Sätze",
    subtitle: "«Ich lerne Deutsch» · «Wir wohnen in Berlin»",
    slides: [
      { variant: "cover", title: "Deine ersten Sätze", subtitle: "«Ich lerne Deutsch» · «Wir wohnen in Berlin»", eyebrow: "Clase de prueba · A1", image: "/presentaciones/a1-cover.webp" },
      {
        title: "Die Formel",
        subtitle: "La fórmula",
        blocks: [
          { k: "formula", parts: ["Pronombre", "Verbo", "Resto"] },
          { k: "example", text: "Ich + wohne + in Madrid." },
          { k: "tip", text: "El verbo va SIEMPRE en 2ª posición." },
        ],
      },
      {
        title: "Baustein 1: die Pronomen",
        subtitle: "Los pronombres",
        blocks: [
          { k: "pairs", items: [
            ["ich", "yo"], ["du", "tú"], ["er / sie / es", "él / ella"],
            ["wir", "nosotros"], ["ihr", "vosotros"], ["sie / Sie", "ellos / usted"],
          ] },
          { k: "tip", text: "Toda frase empieza con la persona." },
        ],
      },
      {
        title: "Baustein 2: die Verben",
        subtitle: "Quita -en y añade la terminación",
        blocks: [{
          k: "pairs", items: [
            ["wohnen", "vivir"], ["kommen", "venir"], ["spielen", "jugar"],
            ["lernen", "aprender"], ["machen", "hacer"], ["trinken", "beber"],
            ["arbeiten", "trabajar"], ["kaufen", "comprar"], ["sagen", "decir"],
          ],
        }],
      },
      {
        title: "Die 6 Endungen",
        subtitle: "Las 6 terminaciones",
        blocks: [
          { k: "pairs", items: [
            ["ich", "-e"], ["du", "-st"], ["er / sie / es", "-t"],
            ["wir", "-en"], ["ihr", "-t"], ["sie / Sie", "-en"],
          ] },
          { k: "example", text: "ich mache · du machst · er macht" },
          { k: "tip", text: "Memoriza estas 6 y conjugas cientos de verbos." },
        ],
      },
      {
        title: "Baustein 3: das Prädikat",
        subtitle: "El resto de la frase — lo que completa la idea",
        blocks: [{
          k: "cards", items: [
            ["Orte", "in Madrid · aus Spanien · in Berlin"],
            ["Dinge", "Fußball · Deutsch · Kaffee"],
            ["Adjektive", "groß (grande) · klein (pequeño) · müde (cansado) · glücklich (feliz)"],
          ],
        }],
      },
      {
        title: "Sätze bauen",
        subtitle: "Construir frases",
        blocks: [{
          k: "pairs", big: true, items: [
            ["Ich wohne in Madrid.", "Vivo en Madrid."],
            ["Du kommst aus Spanien.", "Eres de España."],
            ["Er spielt Fußball.", "Él juega al fútbol."],
            ["Wir lernen Deutsch.", "Aprendemos alemán."],
            ["Sie kauft einen Kaffee.", "Ella compra un café."],
            ["Ich bin heute glücklich.", "Hoy estoy feliz."],
            ["Das Haus ist groß.", "La casa es grande."],
          ],
        }],
      },
      {
        title: "Ein Gespräch",
        image: "/presentaciones/a1-gespraech.webp",
        subtitle: "Una conversación",
        blocks: [{
          k: "dialog", lines: [
            ["A", "Hallo! Woher kommst du?"],
            ["B", "Ich komme aus Spanien. Und du?"],
            ["A", "Ich komme aus Italien. Wo wohnst du?"],
            ["B", "Ich wohne in Berlin. Ich bin heute sehr müde!"],
            ["A", "Warum?"],
            ["B", "Ich arbeite viel und ich lerne Deutsch."],
          ],
        }],
      },
      {
        title: "Jetzt du! 😁",
        image: "/presentaciones/a1-jetztdu.webp",
        subtitle: "Traduce al alemán",
        blocks: [
          { k: "list", ordered: true, items: ["Yo vengo de España.", "Tú vives en Alemania.", "Nosotros aprendemos alemán."] },
          { k: "pairs", big: true, step: 1, items: [
            ["Ich komme aus Spanien.", "✓"],
            ["Du wohnst in Deutschland.", "✓"],
            ["Wir lernen Deutsch.", "✓"],
          ] },
        ],
      },
      {
        variant: "end",
        image: "/presentaciones/a1-end.webp",
        title: "Geschafft! 🎉",
        subtitle: "¡Lo lograste!",
        blocks: [
          { k: "p", text: "Hoy aprendiste a formar frases: pronombre + verbo + resto." },
          { k: "tip", text: "Recuerda: el verbo SIEMPRE en 2ª posición." },
          { k: "p", text: CIERRE_CTA },
        ],
      },
    ],
  },

  // ─────────────────────────── A2 ───────────────────────────
  a2: {
    level: "a2",
    accent: "#38BDF8",
    label: "A2",
    title: "Das Perfekt",
    subtitle: "«Ich habe meine Hausaufgabe gemacht» 🎉",
    slides: [
      { variant: "cover", title: "Das Perfekt", subtitle: "«Ich habe meine Hausaufgabe gemacht» 🎉", eyebrow: "Clase de prueba · A2", image: "/presentaciones/a2-cover.webp" },
      {
        title: "Die Formel",
        subtitle: "El Perfekt tiene siempre dos partes",
        blocks: [
          { k: "formula", parts: ["haben / sein (posición 2)", "Partizip II (final)"] },
          { k: "example", text: "Ich lerne Deutsch → Ich habe Deutsch gelernt." },
          { k: "tip", text: "Un verbo se parte en dos." },
        ],
      },
      {
        title: "Das Partizip II",
        subtitle: "Verbos regulares: ge- + raíz + -t",
        blocks: [
          { k: "pairs", big: true, items: [["lernen", "→ gelernt"], ["machen", "→ gemacht"], ["spielen", "→ gespielt"]] },
          { k: "tip", text: "La fórmula: ge + raíz + t." },
        ],
      },
      {
        title: "Die Position",
        subtitle: "El auxiliar en 2ª posición, el participio al final",
        blocks: [
          { k: "example", text: "Ich habe gestern Fußball gespielt." },
          { k: "tip", text: "Todo lo demás va en el medio. El Partizip cierra la frase." },
        ],
      },
      {
        title: "haben oder sein?",
        image: "/presentaciones/a2-habensein.webp",
        blocks: [
          { k: "cards", items: [
            ["haben", "la mayoría de los verbos — Ich habe gegessen."],
            ["sein", "verbos de movimiento (gehen, fahren, kommen) — Ich bin gegangen."],
          ] },
          { k: "tip", text: "¿Te mueves de un sitio a otro? → sein." },
        ],
      },
      {
        title: "haben — die meisten Verben",
        blocks: [
          { k: "pairs", big: true, items: [
            ["Ich habe gearbeitet.", "He trabajado."],
            ["Ich habe einen Film gesehen.", "Vi una película."],
            ["Ich habe viel gegessen.", "Comí mucho."],
          ] },
          { k: "tip", text: "Acciones «en el sitio» → haben." },
        ],
      },
      {
        title: "sein — Bewegung",
        image: "/presentaciones/a2-sein.webp",
        blocks: [
          { k: "pairs", big: true, items: [
            ["Ich bin nach Berlin gefahren.", "Fui a Berlín."],
            ["Ich bin nach Hause gegangen.", "Fui a casa."],
            ["Ich bin früh aufgestanden.", "Me levanté temprano."],
          ] },
          { k: "tip", text: "Cambio de lugar → sein." },
        ],
      },
      {
        title: "Ein Gespräch",
        image: "/presentaciones/a2-cover.webp",
        subtitle: "Una conversación",
        blocks: [{
          k: "dialog", lines: [
            ["A", "Was hast du gestern gemacht?"],
            ["B", "Ich habe viel gearbeitet. Und du?"],
            ["A", "Ich bin ins Kino gegangen."],
            ["B", "Schön! Was hast du gesehen?"],
            ["A", "Einen Actionfilm. Danach bin ich nach Hause gegangen."],
          ],
        }],
      },
      {
        title: "Jetzt du! 🎤",
        subtitle: "Pasa estas 3 frases de presente a Perfekt",
        blocks: [
          { k: "blanks", items: ["Ich lerne Deutsch. →", "Ich mache Sport. →", "Ich fahre nach Berlin. →"] },
          { k: "pairs", big: true, step: 1, items: [
            ["Ich habe Deutsch gelernt.", "acción → haben"],
            ["Ich habe Sport gemacht.", "acción → haben"],
            ["Ich bin nach Berlin gefahren.", "movimiento → sein"],
          ] },
          { k: "tip", text: "Piensa: ¿haben o sein?" },
        ],
      },
      {
        variant: "end",
        image: "/presentaciones/a2-end.webp",
        title: "Geschafft! 🎉",
        subtitle: "¡Lo lograste!",
        blocks: [
          { k: "p", text: "Hoy formaste el Perfekt paso a paso: auxiliar + Partizip II." },
          { k: "tip", text: "Regla de oro: movimiento → sein, el resto → haben." },
          { k: "p", text: CIERRE_CTA },
        ],
      },
    ],
  },

  // ─────────────────────────── B1 ───────────────────────────
  b1: {
    level: "b1",
    accent: "#A78BFA",
    label: "B1",
    title: "Relativsätze",
    subtitle: "«Das ist das Buch, das ich lese»",
    slides: [
      { variant: "cover", title: "Relativsätze", subtitle: "«Das ist das Buch, das ich lese»", eyebrow: "Clase de prueba · B1", image: "/presentaciones/b1-cover.webp" },
      {
        title: "Was ist ein Relativsatz?",
        image: "/presentaciones/b1-relativ.webp",
        subtitle: "Una frase que da más información sobre un sustantivo",
        blocks: [
          { k: "p", text: "Der Mann ist mein Vater. + Der Mann steht dort." },
          { k: "example", text: "Der Mann, der dort steht, ist mein Vater." },
          { k: "tip", text: "Une dos ideas sobre la misma persona o cosa." },
        ],
      },
      {
        title: "Zwei Sätze werden einer",
        blocks: [
          { k: "p", text: "Das ist die Frau. + Die Frau arbeitet hier." },
          { k: "example", text: "Das ist die Frau, die hier arbeitet." },
          { k: "tip", text: "El pronombre relativo sustituye a lo repetido. El verbo va al final (como con weil)." },
        ],
      },
      {
        title: "Das Relativpronomen",
        subtitle: "Casi como los artículos",
        blocks: [
          { k: "table", head: ["", "mask.", "neutr.", "fem.", "Plural"], rows: [
            ["Nom", "der", "das", "die", "die"],
            ["Akk", "den", "das", "die", "die"],
            ["Dat", "dem", "dem", "der", "denen"],
          ] },
          { k: "tip", text: "¡Casi iguales a der/die/das! Solo cambia el Dativ plural → denen." },
        ],
      },
      {
        title: "Die goldene Regel",
        subtitle: "El pronombre relativo toma…",
        blocks: [
          { k: "cards", items: [
            ["Género / número", "del sustantivo al que se refiere"],
            ["Caso", "de su función DENTRO de la frase de relativo"],
          ] },
          { k: "tip", text: "Esta es LA clave del B1." },
        ],
      },
      {
        title: "Nominativ",
        subtitle: "El pronombre es el sujeto",
        blocks: [
          { k: "list", items: [
            "Der Film, der neu ist, ist super.",
            "Die Frau, die dort steht, ist meine Lehrerin.",
            "Das Kind, das spielt, ist glücklich.",
          ] },
          { k: "tip", text: "¿Quién hace la acción dentro? → Nominativ." },
        ],
      },
      {
        title: "Akkusativ",
        subtitle: "El pronombre es objeto directo",
        blocks: [
          { k: "list", items: [
            "Das ist der Mann, den ich kenne. (ich kenne wen? → den)",
            "Das ist das Buch, das ich lese.",
            "Das sind die Leute, die ich mag.",
          ] },
          { k: "tip", text: "Ojo: el masculino cambia → der se vuelve den." },
        ],
      },
      {
        title: "Dativ",
        subtitle: "Con verbos de Dativ",
        blocks: [
          { k: "list", items: [
            "Das ist die Frau, der ich helfe. (helfen + Dat.)",
            "Das ist der Freund, dem ich vertraue.",
            "Das sind die Kinder, denen ich helfe. (Plural → denen)",
          ] },
          { k: "tip", text: "El verbo de dentro decide el Dativ (helfen, danken, gefallen…)." },
        ],
      },
      {
        title: "Mit Präposition",
        subtitle: "La preposición va delante del pronombre",
        blocks: [
          { k: "list", items: [
            "Der Stuhl, auf dem ich sitze, ist alt.",
            "Die Stadt, in der ich wohne, ist schön.",
            "Der Freund, mit dem ich spiele, heißt Tom.",
          ] },
          { k: "tip", text: "Preposición + pronombre relativo, juntos al inicio del relativo." },
        ],
      },
      {
        title: "Ein kurzer Text",
        image: "/presentaciones/b1-text.webp",
        subtitle: "Un texto",
        blocks: [{
          k: "p",
          text: "Ich habe einen Freund, der in Berlin wohnt. Die Stadt, in der er lebt, ist sehr groß. Er hat eine Wohnung, die im Zentrum liegt. Die Leute, die dort wohnen, sind sehr nett. Das ist ein Ort, den ich bald besuchen möchte.",
        }],
      },
      {
        title: "Jetzt du! 🎤",
        subtitle: "Une cada par con un Relativsatz",
        blocks: [
          { k: "list", ordered: true, items: [
            "Das ist der Mann. Der Mann wohnt hier.",
            "Ich habe ein Buch. Ich lese das Buch.",
            "Das ist die Frau. Ich helfe der Frau.",
          ] },
          { k: "pairs", big: true, step: 1, items: [
            ["Das ist der Mann, der hier wohnt.", "Nominativ"],
            ["Ich habe ein Buch, das ich lese.", "Akkusativ"],
            ["Das ist die Frau, der ich helfe.", "Dativ (helfen)"],
          ] },
        ],
      },
      {
        variant: "end",
        image: "/presentaciones/b1-end.webp",
        title: "Geschafft! 🎉",
        subtitle: "¡Lo lograste!",
        blocks: [
          { k: "p", text: "Hoy aprendiste a describir con Relativsätze." },
          { k: "tip", text: "Regla de oro: género del sustantivo, caso de la función." },
          { k: "p", text: CIERRE_CTA },
        ],
      },
    ],
  },

  // ─────────────────────────── B2 ───────────────────────────
  b2: {
    level: "b2",
    accent: "#FBBF24",
    label: "B2",
    title: "Professionell auftreten im Vorstellungsgespräch",
    subtitle: "Probestunde Deutsch B2",
    slides: [
      { variant: "cover", title: "Professionell auftreten im Vorstellungsgespräch", subtitle: "Probestunde Deutsch B2", eyebrow: "Clase de prueba · B2", image: "/presentaciones/b2-cover.webp" },
      {
        title: "Ziele der Stunde",
        subtitle: "Was du heute kannst — in nur einer Stunde",
        blocks: [{
          k: "cards", items: [
            ["Professionell vorstellen", "Dich selbst klar und überzeugend präsentieren"],
            ["Schlüsselfragen beantworten", "Die typischen Interviewfragen souverän meistern"],
            ["Stärken & Schwächen", "Natürlich und authentisch über sich sprechen"],
            ["Konditionen verhandeln", "Mit formellem Register sicher verhandeln"],
          ],
        }],
      },
      {
        title: "Sich professionell vorstellen",
        eyebrow: "Sektion 2 · ca. 3 Min.",
        subtitle: "„Erzählen Sie etwas über sich.“ — Perfekt + Präsens + Zukunft",
        blocks: [
          { k: "cards", items: [
            ["Gegenwart", "Aktuell arbeite ich als … / Zurzeit bin ich … von Beruf."],
            ["Erfahrung", "Ich habe … Jahre Erfahrung im Bereich …"],
            ["Letzte Position", "In meiner letzten Position war ich verantwortlich für …"],
            ["Zukunft", "Jetzt suche ich eine neue Herausforderung, weil …"],
          ] },
          { k: "tip", text: "Herausforderung (reto) statt Problem — das markiert sofort das B2-Register!" },
        ],
      },
      {
        title: "Die typischen Fragen & Redemittel",
        eyebrow: "Sektion 3 · ca. 4 Min.",
        blocks: [{
          k: "cards", items: [
            ["Warum möchten Sie bei uns arbeiten?", "Ihr Unternehmen ist bekannt für … / Mich reizt besonders …"],
            ["Was sind Ihre Stärken?", "Ich bin belastbar / teamfähig / strukturiert."],
            ["Was sind Ihre Schwächen?", "Echte Schwäche + wie du sie managst: „Ich bin manchmal ungeduldig, deshalb plane ich bewusst Pufferzeiten ein.“"],
            ["Wo sehen Sie sich in fünf Jahren?", "In fünf Jahren möchte ich … / Ich sehe mich in einer Position, in der …"],
          ],
        }],
      },
      {
        title: "Konjunktiv II für Höflichkeit",
        eyebrow: "Sektion 4 · ca. 3 Min. · Mini-Grammatik",
        subtitle: "Das höfliche Register — unverzichtbar für B2",
        blocks: [{
          k: "pairs", big: true, items: [
            ["Ich würde gern …", "Me gustaría …"],
            ["Könnten Sie mir sagen, …?", "¿Podría decirme …?"],
            ["Ich hätte eine Frage zur Position.", "Tendría una pregunta sobre el puesto."],
            ["Wäre eine Homeoffice-Regelung möglich?", "¿Sería posible el teletrabajo?"],
          ],
        }],
      },
      {
        title: "Dialog: Im Vorstellungsgespräch",
        eyebrow: "Sektion 5 · ca. 4 Min.",
        subtitle: "Lies es laut und achte auf Struktur und Register",
        blocks: [{
          k: "dialog", lines: [
            ["Personalerin", "Schön, dass Sie da sind. Erzählen Sie doch etwas über sich."],
            ["Bewerber", "Gerne. Ich bin gelernter Krankenpfleger und habe fünf Jahre Erfahrung auf der Intensivstation. Zurzeit möchte ich mich beruflich verändern."],
            ["Personalerin", "Warum haben Sie sich bei uns beworben?"],
            ["Bewerber", "Ihr Klinikum ist für seine moderne Ausstattung bekannt. Mich reizt besonders die Arbeit im interdisziplinären Team."],
            ["Personalerin", "Was würden Sie als Ihre größte Stärke bezeichnen?"],
            ["Bewerber", "Ich bin sehr belastbar und behalte auch in stressigen Situationen den Überblick."],
          ],
        }],
      },
      {
        title: "Jetzt du! — Roleplay",
        image: "/presentaciones/b2-dialog.webp",
        eyebrow: "Sektion 6 · ca. 4 Min.",
        subtitle: "Der Lehrer übernimmt die Rolle der Personalerin",
        blocks: [
          { k: "cards", items: [
            ["Frage 1", "„Erzählen Sie über sich“ — Struktur Perfekt + Präsens + Zukunft"],
            ["Frage 2", "„Ihre Stärken?“ — Adjektive aus dem HR-Bereich"],
            ["Frage 3", "„Warum dieser Job?“ — Konjunktiv II beim Zurückfragen"],
          ] },
          { k: "tip", text: "Druckmoment: „Und Ihre Schwächen?“ — spontane Reaktion trainieren." },
        ],
      },
      {
        title: "Bonus: Fragen an den Arbeitgeber",
        image: "/presentaciones/b2-bonus.webp",
        eyebrow: "Sektion 7 · ca. 1 Min.",
        blocks: [
          { k: "cards", items: [
            ["Wie sieht ein typischer Arbeitstag aus?", "Zeigt Interesse am Alltag und der Unternehmenskultur."],
            ["Welche Entwicklungsmöglichkeiten gibt es?", "Signalisiert Ambitionen und langfristiges Engagement."],
            ["Wie ist das Team strukturiert?", "Zeigt Teamgeist und Interesse an der Zusammenarbeit."],
          ] },
          { k: "tip", text: "Schweiz-Tipp 🇨🇭: Höflichkeit und Konkretheit zählen; Lebenslauf meist mit Foto; Gehaltsverhandlung direkter." },
        ],
      },
      {
        variant: "end",
        image: "/presentaciones/b2-end.webp",
        title: "Geschafft! 🎉",
        subtitle: "Das hast du heute gelernt und geübt",
        blocks: [
          { k: "list", items: [
            "Professionell vorgestellt — mit der Perfekt-Präsens-Zukunft-Struktur",
            "Schlüsselfragen beantwortet — Stärken, Schwächen, Ziele",
            "Formelles Register verwendet — Konjunktiv II in echten Situationen",
          ] },
          { k: "tip", text: "Dein nächster Schritt: dein persönlicher B2-Plan mit Aprender-Aleman.de." },
        ],
      },
    ],
  },

  // ─────────────────────────── C1 ───────────────────────────
  c1: {
    level: "c1",
    accent: "#FB7185",
    label: "C1",
    title: "Dein Weg zum präzisen Deutsch",
    subtitle: "Probestunde Deutsch C1",
    slides: [
      { variant: "cover", title: "Dein Weg zum präzisen, fast muttersprachlichen Deutsch", subtitle: "Probestunde Deutsch C1", eyebrow: "Clase de prueba · C1", image: "/presentaciones/c1-cover.webp" },
      {
        title: "Ziele der Stunde",
        subtitle: "Was du heute erreichst",
        blocks: [{
          k: "cards", items: [
            ["Strukturiert argumentieren", "Über abstrakte Themen mit klarer Gedankenführung sprechen"],
            ["Gehobenes Register", "Nominalisierung und Schriftsprache souverän einsetzen"],
            ["Konnektoren meistern", "Funktionsverbgefüge und Konnektoren der Schriftsprache"],
            ["Feinschliff", "Die Nuancen, die „fließend“ von „fast nativ“ trennen"],
          ],
        }],
      },
      {
        title: "Diagnose: Freies Sprechen",
        image: "/presentaciones/c1-diagnose.webp",
        eyebrow: "Sektion 2 · ca. 3 Min.",
        subtitle: "2 Minuten ohne Unterbrechung",
        blocks: [
          { k: "cards", items: [
            ["Thema A", "Sollte künstliche Intelligenz im Bildungswesen stärker reguliert werden?"],
            ["Thema B", "Welche Rolle spielt Mehrsprachigkeit für die berufliche Integration?"],
          ] },
          { k: "tip", text: "Ziel: das echte Niveau erkennen — Struktur, Vokabular, Konjunktiv und Passiv." },
        ],
      },
      {
        title: "Register & Nominalisierung",
        eyebrow: "Sektion 3 · ca. 4 Min.",
        subtitle: "Vom umgangssprachlichen Verb zum gehobenen Substantiv",
        blocks: [{
          k: "pairs", big: true, items: [
            ["weil die Preise steigen", "→ aufgrund steigender Preise"],
            ["nachdem man das geprüft hat", "→ nach eingehender Prüfung"],
            ["Man muss das verbessern.", "→ Eine Optimierung ist erforderlich."],
          ],
        }],
      },
      {
        title: "Funktionsverbgefüge",
        subtitle: "Das untrügliche C1-Merkmal",
        blocks: [{
          k: "pairs", items: [
            ["eine Entscheidung treffen", "nicht: machen"],
            ["in Frage stellen", "cuestionar"],
            ["zur Verfügung stehen", "estar disponible"],
            ["Berücksichtigung finden", "ser tenido en cuenta"],
          ],
        }],
      },
      {
        title: "Konnektoren der Schriftsprache",
        eyebrow: "Sektion 4 · ca. 3 Min.",
        blocks: [
          { k: "pairs", items: [
            ["dennoch / gleichwohl", "no obstante"],
            ["demzufolge / folglich", "por consiguiente"],
            ["insofern, als …", "en la medida en que …"],
            ["nicht nur … sondern auch …", "no solo … sino también …"],
            ["zwar … aber …", "si bien … sin embargo …"],
          ] },
          { k: "example", text: "So überzeugend das Argument auch sein mag, …", note: "por muy convincente que sea el argumento …" },
        ],
      },
      {
        title: "Diskussion & Argumentation",
        image: "/presentaciones/c1-debatte.webp",
        eyebrow: "Sektion 5 · ca. 4 Min.",
        subtitle: "Homeoffice — Fluch oder Segen für die Arbeitswelt?",
        blocks: [{
          k: "cards", items: [
            ["01 · These vertreten", "„Ich vertrete die These, dass …“"],
            ["02 · Gegenargument entkräften", "„Dem ist entgegenzuhalten, dass …“"],
            ["03 · Nuanciert schlussfolgern", "„Letztlich hängt es davon ab, ob …“"],
          ],
        }],
      },
      {
        title: "Idiomatik & Kollokationen",
        eyebrow: "Sektion 6 · ca. 2 Min.",
        blocks: [
          { k: "pairs", items: [
            ["eine Rolle spielen", "desempeñar un papel"],
            ["Maßnahmen ergreifen", "tomar medidas"],
            ["ins Gewicht fallen", "tener peso"],
            ["auf dem Spiel stehen", "estar en juego"],
            ["den Rahmen sprengen", "exceder el marco"],
            ["etwas auf den Punkt bringen", "resumir lo esencial"],
          ] },
          { k: "tip", text: "anscheinend (por lo visto) vs. scheinbar (en apariencia, pero falso) — ¡error típico incluso en C1!" },
        ],
      },
      {
        title: "Feinschliff: Aussprache & Sprechtempo",
        eyebrow: "Sektion 7 · ca. 1 Min.",
        blocks: [{
          k: "cards", items: [
            ["Listenakzent reduzieren", "Absatz-Intonation statt Wort-Intonation"],
            ["Vokallänge", "Staat vs. Stadt · ihn vs. in"],
            ["Strategische Pausen", "Zur Strukturierung — nicht aus Unsicherheit"],
          ],
        }],
      },
      {
        variant: "end",
        image: "/presentaciones/c1-end.webp",
        title: "Geschafft! 🎉",
        subtitle: "Vom funktionalen C1 zum präzisen C1",
        blocks: [
          { k: "list", items: ["Strukturierte Argumentation", "Nominalisierung", "Konnektoren", "Idiomatik", "Aussprache"] },
          { k: "tip", text: "Dein nächster Schritt: dein C1-Plan — Goethe/telc-Vorbereitung oder berufliches Deutsch nach Maß." },
        ],
      },
    ],
  },
};

export const DECK_LEVELS: DeckLevel[] = ["a0", "a1", "a2", "b1", "b2", "c1"];

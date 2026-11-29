// Service worker: hace las llamadas a la IA. Proveedor a elegir en ajustes (solo uno a la vez):
//   - Groq   (API compatible con OpenAI)
//   - Gemini (Google AI Studio)

const DEFAULTS = {
  provider: "groq",
  groqKey: "",
  groqModel: "openai/gpt-oss-120b",
  geminiKey: "",
  geminiModel: "gemini-flash-latest",
  context: "",
  // claves antiguas (v1.2), se migran a Groq
  apiKey: "",
  model: "",
};

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "solve") {
    solve(msg.payload)
      .then(sendResponse)
      .catch((e) => sendResponse({ ok: false, error: String(e.message || e) }));
    return true; // respuesta asíncrona
  }
  if (msg.type === "openOptions") {
    chrome.runtime.openOptionsPage();
  }
});

const SYSTEM = `Eres un experto resolviendo cuestionarios de Moodle con la máxima precisión. Tu objetivo es acertar todas las preguntas.

Reglas:
- Si hay MATERIAL DE APOYO, úsalo como fuente prioritaria y fiable.
- En verdadero/falso fíjate en detalles sutiles (nombres, orden de los hechos, cantidades, quién hace qué). Una sola parte incorrecta hace la afirmación falsa.
- Si no estás seguro, elige la opción más probable según el material, el contexto y tu conocimiento. Nunca dejes una pregunta sin responder.
- Responde SOLO con un objeto JSON válido, sin texto adicional ni bloques de código.

Formato de respuesta:
{"answers":[ ... ]} con un elemento por pregunta, en el mismo orden:
- type "truefalse" o "multichoice": {"qno":"1","choice":[índices de las opciones correctas]}  (una sola si "multiple" es false)
- type "shortanswer", "numerical" o "calculated": {"qno":"1","text":"respuesta breve y exacta"}
- type "essay" (redacción): {"qno":"1","text":"respuesta completa redactada"}. Texto plano en español, sin Markdown ni listas con asteriscos; párrafos separados por una línea en blanco. Si el enunciado tiene apartados a), b), c)…, responde cada uno empezando por su letra. Extensión proporcional a lo que se pide (un párrafo corto por apartado salvo que se pida más). Si la pregunta se refiere a un texto que no aparece en el MATERIAL DE APOYO, no inventes citas textuales: responde de forma razonada y general.
- type "match": {"qno":"1","matches":[índice de opción elegido para cada elemento, en orden]}
- type "multianswer" o "gapselect": {"qno":"1","fields":[valor para cada hueco [[n]], en orden; texto si es "text", índice de opción si es "select" o "radio"]}`;

async function callGroq(s, user) {
  const key = s.groqKey || s.apiKey;
  const model = s.groqModel || s.model || DEFAULTS.groqModel;
  if (!key) return { ok: false, error: "Falta la API key de Groq. Ponla en los ajustes de la extensión." };

  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_completion_tokens: 6000, // los modelos de razonamiento gastan tokens pensando
      response_format: { type: "json_object" },
      ...(/gpt-oss/.test(model) ? { reasoning_effort: "medium" } : {}),
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user },
      ],
    }),
  });

  if (!res.ok) {
    const t = await res.text();
    const hint = res.status === 429 ? " (límite de Groq alcanzado; espera un momento y vuelve a pulsar)" : res.status === 404 ? " (modelo no disponible: elige otro en los ajustes con «Ver modelos disponibles»)" : "";
    return { ok: false, error: `Groq ${res.status}${hint}: ${t.slice(0, 300)}` };
  }
  const data = await res.json();
  return { ok: true, text: data.choices?.[0]?.message?.content || "" };
}

async function callGemini(s, user) {
  const key = s.geminiKey;
  const model = (s.geminiModel || DEFAULTS.geminiModel).replace(/^models\//, "");
  if (!key) return { ok: false, error: "Falta la API key de Gemini. Ponla en los ajustes de la extensión." };

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const base = {
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
  };
  // Menos «pensar» = respuesta mucho más rápida. Cada familia de modelos usa un ajuste distinto:
  // se prueba uno y, si el modelo lo rechaza (400), el siguiente.
  const thinkingOptions = [{ thinkingLevel: "low" }, { thinkingBudget: 1024 }, null];

  let res;
  for (const th of thinkingOptions) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 90000);
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        signal: ctrl.signal,
        body: JSON.stringify({
          ...base,
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 8000,
            responseMimeType: "application/json",
            ...(th ? { thinkingConfig: th } : {}),
          },
        }),
      });
    } catch (e) {
      return { ok: false, error: e.name === "AbortError" ? "Gemini tardó más de 90 s y se canceló. Prueba otro modelo (un Flash-Lite es más rápido)." : `No se pudo conectar con Gemini: ${e.message}` };
    } finally {
      clearTimeout(timer);
    }
    if (res.status !== 400 || th === null) break;
    const t = await res.clone().text();
    if (!/thinking/i.test(t)) break; // 400 por otra cosa (p. ej. clave inválida): no reintentar
  }

  if (!res.ok) {
    const t = await res.text();
    const hint =
      res.status === 429 ? " (límite gratuito de Gemini alcanzado; espera un momento o prueba otro modelo. Si dice «limit: 0», ese modelo no es gratis)" :
      res.status === 404 ? " (modelo no disponible: elige otro en los ajustes con «Ver modelos disponibles»)" :
      res.status === 401 || res.status === 403 ? " (clave rechazada: revisa que esté bien copiada y que Gemini esté disponible en tu región)" :
      res.status === 400 ? " (petición rechazada: revisa la clave y el modelo)" : "";
    return { ok: false, error: `Gemini ${res.status}${hint}: ${t.slice(0, 300)}` };
  }
  const data = await res.json();
  const cand = data.candidates?.[0];
  if (!cand) return { ok: false, error: "Gemini no devolvió respuesta" + (data.promptFeedback?.blockReason ? ` (bloqueada: ${data.promptFeedback.blockReason})` : ".") };
  const text = (cand.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
  return { ok: true, text };
}

async function solve({ title, questions }) {
  const s = await chrome.storage.local.get(DEFAULTS);

  const user =
    `CUESTIONARIO: ${title || "(sin título)"}\n\n` +
    (s.context.trim() ? `MATERIAL DE APOYO:\n${s.context.trim()}\n\n` : "") +
    `PREGUNTAS (JSON):\n${JSON.stringify(questions, null, 1)}`;

  const r = s.provider === "gemini" ? await callGemini(s, user) : await callGroq(s, user);
  if (!r.ok) return r;

  const m = r.text.match(/\{[\s\S]*\}/);
  if (!m) return { ok: false, error: "La respuesta no contenía JSON." };
  try {
    const parsed = JSON.parse(m[0]);
    return { ok: true, answers: parsed.answers || [] };
  } catch (e) {
    return { ok: false, error: "JSON inválido en la respuesta del modelo." };
  }
}

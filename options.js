const DEFAULTS = {
  provider: "groq",
  groqKey: "",
  groqModel: "openai/gpt-oss-120b",
  geminiKey: "",
  geminiModel: "gemini-flash-latest",
  context: "",
  trigger: "ens",
  showPanel: false,
  // claves antiguas (v1.2), se migran a Groq
  apiKey: "",
  model: "",
};
const $ = (id) => document.getElementById(id);

function showProvider() {
  const p = $("provider").value;
  $("sec-groq").style.display = p === "groq" ? "" : "none";
  $("sec-gemini").style.display = p === "gemini" ? "" : "none";
}
$("provider").addEventListener("change", showProvider);

chrome.storage.local.get(DEFAULTS).then((s) => {
  $("provider").value = s.provider;
  $("groqKey").value = s.groqKey || s.apiKey;
  $("groqModel").value = s.groqModel !== DEFAULTS.groqModel ? s.groqModel : (s.model || s.groqModel);
  $("geminiKey").value = s.geminiKey;
  $("geminiModel").value = s.geminiModel;
  $("context").value = s.context;
  $("trigger").value = s.trigger;
  $("showPanel").checked = s.showPanel;
  showProvider();
});

$("save").addEventListener("click", async () => {
  await chrome.storage.local.set({
    provider: $("provider").value,
    groqKey: $("groqKey").value.trim(),
    groqModel: $("groqModel").value.trim() || DEFAULTS.groqModel,
    geminiKey: $("geminiKey").value.trim(),
    geminiModel: $("geminiModel").value.trim().replace(/^models\//, "") || DEFAULTS.geminiModel,
    context: $("context").value,
    trigger: $("trigger").value,
    showPanel: $("showPanel").checked,
    apiKey: "",
    model: "",
  });
  $("ok").textContent = "Guardado ✓";
  setTimeout(() => ($("ok").textContent = ""), 2000);
});

function chips(out, ids, input) {
  out.innerHTML = "";
  ids.sort().forEach((id) => {
    const b = document.createElement("button");
    b.textContent = id;
    b.className = "chip";
    b.type = "button";
    b.onclick = () => ($(input).value = id);
    out.appendChild(b);
  });
}

$("listGroq").addEventListener("click", async () => {
  const key = $("groqKey").value.trim();
  const out = $("modelsGroq");
  if (!key) return (out.textContent = "Pon primero la API key de Groq.");
  out.textContent = "Consultando…";
  try {
    const r = await fetch("https://api.groq.com/openai/v1/models", { headers: { authorization: `Bearer ${key}` } });
    const j = await r.json();
    if (!r.ok) return (out.textContent = "Error: " + JSON.stringify(j));
    chips(out, j.data.map((m) => m.id).filter((id) => !/whisper|orpheus|guard|tts|embed/i.test(id)), "groqModel");
  } catch (e) {
    out.textContent = "Error: " + e.message;
  }
});

$("listGemini").addEventListener("click", async () => {
  const key = $("geminiKey").value.trim();
  const out = $("modelsGemini");
  if (!key) return (out.textContent = "Pon primero la API key de Gemini.");
  out.textContent = "Consultando…";
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": key } });
    const j = await r.json();
    if (!r.ok) return (out.textContent = "Error: " + JSON.stringify(j));
    const ids = (j.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => m.name.replace(/^models\//, ""))
      .filter((id) => /^gemini/.test(id) && !/image|tts|live|audio|embedding|robotics|veo|imagen/i.test(id));
    chips(out, ids, "geminiModel");
  } catch (e) {
    out.textContent = "Error: " + e.message;
  }
});

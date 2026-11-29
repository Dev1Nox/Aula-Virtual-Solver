// Content script: extrae las preguntas de la página del intento, las manda a
// background.js y rellena las respuestas DE UNA EN UNA: cada clic en el control
// rellena la siguiente pregunta. Nunca cambia de página ni envía nada por sí solo.

(() => {
  if (!/\/mod\/quiz\/attempt\.php/.test(location.pathname)) return;

  const txt = (n) =>
    (n?.innerText ?? n?.textContent ?? "").replace(/ /g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();

  // ---------- Disfraz (modo discreto) ----------
  // Los controles reales son iconos que ya existen en el pie de EducaMadrid:
  //   #emENS      (certificado de conformidad)  -> Responder siguiente pregunta
  //   #buzonPRCD  (plan contra las drogas)      -> Parar / reiniciar la página
  // Con trigger="drogas" solo se usa el icono de las drogas: cada clic = siguiente pregunta.
  // Mientras haya un error guardado se ocultan los controles de ayuda; al desaparecer, vuelven.
  const SEL_ENS = "#emENS";
  const SEL_DRUGS = "#buzonPRCD";
  const HELP_SELECTORS = ['button[data-action="footer-popover"]', "#emCommonFooterHelpLnk"];

  const styleEl = document.createElement("style");
  (document.head || document.documentElement).appendChild(styleEl);
  let state = { error: "", trigger: "ens", showPanel: false };
  let busy = false;   // consultando a la IA
  let queue = null;   // { solvable, answers, idx } de la página actual
  let reqId = 0;      // para descartar respuestas si se pulsa Parar

  function paint() {
    let css = "";
    if (state.error) css += `${HELP_SELECTORS.join(",")}{display:none!important}`;
    if (busy) {
      const sel = state.trigger === "drogas" ? SEL_DRUGS : `${SEL_ENS},${SEL_DRUGS}`;
      css += `${sel}{opacity:.72!important;transition:opacity .3s}`;
    }
    if (styleEl.textContent !== css) styleEl.textContent = css;
  }

  // Error persistente (sobrevive a la navegación y se sincroniza entre pestañas).
  const setError = (msg) => chrome.storage.local.set({ error: String(msg || "error") });
  const clearError = () => chrome.storage.local.set({ error: "" });

  // ---------- Panel flotante (opcional: Ajustes > «Mostrar panel») ----------
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647;display:none";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <style>
      .box{font:13px system-ui,sans-serif;background:#111827;color:#f9fafb;border-radius:10px;padding:10px 12px;width:240px;box-shadow:0 4px 16px #0006}
      .row{display:flex;gap:6px;margin-top:8px}
      button{flex:1;border:0;border-radius:6px;padding:6px 8px;font:inherit;cursor:pointer;color:#fff}
      #go{background:#16a34a} #stop{background:#dc2626} #cfg{background:#374151;flex:0 0 auto}
      #log{margin-top:6px;max-height:110px;overflow:auto;color:#d1d5db;white-space:pre-wrap}
    </style>
    <div class="box"><strong>Quiz Solver</strong>
      <div class="row"><button id="go">Siguiente</button><button id="stop">Parar</button><button id="cfg">⚙</button></div>
      <div id="log">Listo.</div>
    </div>`;
  document.body.appendChild(host);
  const $ = (id) => root.getElementById(id);
  const log = (m) => { $("log").textContent = m; console.debug("[QuizSolver]", m); };

  async function refreshState() {
    const s = await chrome.storage.local.get({ error: "", trigger: "ens", showPanel: false });
    state = s;
    host.style.display = s.showPanel ? "" : "none";
    paint();
  }
  chrome.storage.onChanged.addListener((_c, area) => { if (area === "local") refreshState(); });

  $("go").onclick = answerNext;
  $("stop").onclick = stop;
  $("cfg").onclick = () => chrome.runtime.sendMessage({ type: "openOptions" });

  // Clics en los iconos del pie. Fase de captura y síncrono: la página no los ve
  // y el enlace no se abre.
  const swallow = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const hit = (e) => {
    const t = e.target instanceof Element ? e.target : null;
    return { ens: !!t?.closest(SEL_ENS), drugs: !!t?.closest(SEL_DRUGS) };
  };
  document.addEventListener("click", (e) => {
    const { ens, drugs } = hit(e);
    if (!ens && !drugs) return;
    if (state.trigger === "drogas") {
      if (!drugs) return;                          // el certificado conserva su función normal
      swallow(e);
      answerNext();
    } else {
      swallow(e);
      ens ? answerNext() : stop();
    }
  }, true);
  // clic central / menú contextual: que tampoco abra pestañas
  document.addEventListener("auxclick", (e) => {
    const { ens, drugs } = hit(e);
    if (drugs || (ens && state.trigger !== "drogas")) swallow(e);
  }, true);

  refreshState();

  // ---------- Extracción ----------
  function optionLabel(input) {
    const lab = (input.id && document.querySelector(`label[for="${CSS.escape(input.id)}"]`)) || input.closest("label");
    if (!lab) return "";
    const c = lab.cloneNode(true);
    c.querySelectorAll(".answernumber").forEach((n) => n.remove());
    return txt(c);
  }

  function extract(que) {
    const type = [...que.classList].find((c) => c !== "que");
    const qno = que.querySelector(".qno")?.textContent.trim();
    const qtextEl = que.querySelector(".qtext");
    const base = { qno, type, text: txt(qtextEl), _el: que };

    if (type === "truefalse" || type === "multichoice") {
      const inputs = [...que.querySelectorAll('.answer input[type="radio"], .answer input[type="checkbox"]')]
        .filter((i) => i.value !== "-1");
      if (!inputs.length) return null;
      return {
        ...base,
        multiple: inputs[0].type === "checkbox",
        options: inputs.map((el, i) => ({ i, text: optionLabel(el) })),
        _inputs: inputs,
      };
    }

    if (["shortanswer", "numerical", "calculated", "calculatedsimple"].includes(type)) {
      const input = que.querySelector('.answer input[type="text"], .answer input:not([type])');
      return input ? { ...base, _input: input } : null;
    }

    if (type === "essay") {
      const ta = que.querySelector('.answer textarea');
      return ta ? { ...base, _textarea: ta } : null;
    }

    if (type === "match") {
      const rows = [...que.querySelectorAll("table.answer tr")].filter((r) => r.querySelector("select"));
      if (!rows.length) return null;
      const items = rows.map((r, n) => {
        const sel = r.querySelector("select");
        const opts = [...sel.options].filter((o) => o.value !== "0" && o.value !== "");
        return { n, text: txt(r.querySelector("td.text") || r.cells[0]), options: opts.map((o, i) => ({ i, text: txt(o) })), _sel: sel, _opts: opts };
      });
      return { ...base, items, _items: items };
    }

    if (type === "multianswer" || type === "gapselect") {
      // Sustituye cada control por un marcador [[n]] en una copia del enunciado.
      const clone = qtextEl.cloneNode(true);
      const live = [...qtextEl.querySelectorAll('input:not([type="hidden"]), select')];
      const dead = [...clone.querySelectorAll('input:not([type="hidden"]), select')];
      const fields = [];
      const seenRadios = new Set();
      live.forEach((el, k) => {
        if (el.type === "radio") {
          if (seenRadios.has(el.name)) { dead[k].remove(); return; }
          seenRadios.add(el.name);
          const group = live.filter((x) => x.type === "radio" && x.name === el.name);
          fields.push({ kind: "radio", el: group, options: group.map((g, i) => ({ i, text: optionLabel(g) })) });
        } else if (el.tagName === "SELECT") {
          const opts = [...el.options].filter((o) => o.value !== "" && o.value !== "0");
          fields.push({ kind: "select", el, opts, options: opts.map((o, i) => ({ i, text: txt(o) })) });
        } else {
          fields.push({ kind: "text", el });
        }
        dead[k].replaceWith(document.createTextNode(`[[${fields.length}]]`));
      });
      if (!fields.length) return null;
      return {
        ...base,
        text: txt(clone),
        fields: fields.map((f, n) => ({ n: n + 1, kind: f.kind, options: f.options })),
        _fields: fields,
      };
    }

    return null; // tipo no soportado (essay, drag&drop…)
  }

  const publicQ = ({ _el, _inputs, _input, _textarea, _items, _fields, items, ...rest }) => ({
    ...rest,
    ...(items ? { items: items.map(({ n, text, options }) => ({ n, text, options })) } : {}),
  });

  // ---------- Aplicar respuestas ----------
  function setValue(input, value) {
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.blur();
  }
  function setSelect(sel, opt) {
    sel.value = opt.value;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  }

  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // Redacción: el textarea real está oculto y lo gestiona un editor (TinyMCE o Atto).
  // Si solo se cambia el textarea, el editor lo pisa al enviar el formulario, así que
  // se escribe también dentro del editor.
  function setEssay(q, value) {
    const ta = q._textarea;
    const html = value
      .trim()
      .split(/\n{2,}/)
      .map((p) => `<p>${esc(p.trim()).replace(/\n/g, "<br>")}</p>`)
      .join("");

    const fire = (el, type) => {
      const E = el.ownerDocument?.defaultView?.Event || Event;
      el.dispatchEvent(new E(type, { bubbles: true }));
    };

    // TinyMCE: iframe «<id del textarea>_ifr» con el cuerpo editable
    const ifr = ta.id && document.getElementById(ta.id + "_ifr");
    const body = ifr?.contentDocument?.body;
    // Atto: div contenteditable junto al textarea
    const atto = que_atto(q);

    if (body) {
      body.innerHTML = html;
      ta.value = html;
      fire(body, "input"); fire(body, "keyup");
    } else if (atto) {
      atto.innerHTML = html;
      ta.value = html;
      fire(atto, "input"); fire(atto, "keyup");
    } else {
      ta.value = value.trim();   // textarea simple: texto plano
    }
    fire(ta, "input");
    fire(ta, "change");
  }
  const que_atto = (q) => q._el.querySelector('.editor_atto_content[contenteditable="true"]');

  function apply(q, a) {
    if (q._textarea) {
      if (a.text == null) return false;
      setEssay(q, String(a.text));
      return true;
    }
    if (q._inputs) {
      const want = new Set((a.choice || []).map(Number));
      q._inputs.forEach((el, i) => {
        if (q.multiple) { if (el.checked !== want.has(i)) el.click(); }
        else if (want.has(i) && !el.checked) el.click();
      });
      return want.size > 0;
    }
    if (q._input) {
      if (a.text == null) return false;
      setValue(q._input, String(a.text));
      return true;
    }
    if (q._items) {
      const m = a.matches || [];
      q._items.forEach((it, n) => { const opt = it._opts[Number(m[n])]; if (opt) setSelect(it._sel, opt); });
      return m.length > 0;
    }
    if (q._fields) {
      const f = a.fields || [];
      q._fields.forEach((fld, n) => {
        const v = f[n];
        if (v == null) return;
        if (fld.kind === "text") setValue(fld.el, String(v));
        else if (fld.kind === "select") { const o = fld.opts[Number(v)]; if (o) setSelect(fld.el, o); }
        else if (fld.kind === "radio") fld.el[Number(v)]?.click();
      });
      return f.length > 0;
    }
    return false;
  }

  // ---------- Flujo (una pregunta por clic) ----------
  function stop() {
    reqId++;            // descarta una consulta en curso
    busy = false;
    queue = null;       // el siguiente clic vuelve a consultar la página
    paint();
    log("Detenido.");
  }

  async function answerNext() {
    if (busy) return;

    // Primer clic en esta página: consulta a la IA por todas las preguntas y las guarda.
    if (!queue) {
      const ques = [...document.querySelectorAll("form#responseform div.que")];
      const extracted = ques.map(extract);
      const solvable = extracted.filter(Boolean);
      const skipped = extracted.length - solvable.length;
      if (!solvable.length) return log("Ninguna pregunta soportada en esta página.");

      busy = true; paint();
      log(`Consultando a la IA (${solvable.length} pregunta/s)…`);
      const myId = ++reqId;
      const title = document.querySelector("h1")?.textContent.trim() || document.title;
      const t0 = Date.now();
      const tick = setInterval(
        () => log(`Consultando a la IA (${solvable.length} pregunta/s)… ${Math.round((Date.now() - t0) / 1000)} s`),
        1000
      );
      const res = await chrome.runtime
        .sendMessage({ type: "solve", payload: { title, questions: solvable.map(publicQ) } })
        .catch((e) => ({ ok: false, error: String(e?.message || e) }));
      clearInterval(tick);
      if (myId !== reqId) return;                  // se pulsó Parar mientras tanto
      busy = false; paint();

      if (!res?.ok) {
        const msg = res?.error || "sin respuesta";
        await setError(msg);
        return log("Error: " + msg);
      }
      await clearError();
      queue = { solvable, answers: res.answers || [], idx: 0, skipped };
    }

    // Cada clic rellena UNA pregunta.
    const q = queue.solvable[queue.idx];
    if (!q) return log("Ya están todas respondidas en esta página. Pasa a la siguiente tú.");

    const a = queue.answers.find((x) => String(x.qno) === String(q.qno));
    const ok = !!a && apply(q, a);
    q._el.scrollIntoView({ block: "center", behavior: "smooth" });
    queue.idx++;

    const left = queue.solvable.length - queue.idx;
    log(
      (ok ? `Pregunta ${q.qno} respondida.` : `No he podido responder la pregunta ${q.qno}.`) +
      (left ? ` Quedan ${left} en esta página.` : " Última de la página: pasa a la siguiente tú.") +
      (!left && queue.skipped ? ` · ${queue.skipped} no soportada/s` : "")
    );
  }
})();

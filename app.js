/* Mes courses : application de planification des courses à partir de recettes. */
const L = window.Logic;
const STORE_KEY = "mes-courses-v1";

// ---------- État ----------
const DEFAULT_STATE = {
  recipes: [],
  nextNum: 1,
  selection: [],            // ids des recettes du mois
  pantry: {},               // clé ingrédient -> true (déjà au placard ce mois-ci)
  staples: ["sel", "poivre", "huile d'olive", "huile", "eau"],
  products: {},             // clé ingrédient -> terme de recherche Leclerc mémorisé
  driveDone: {},            // clé ingrédient -> true (ajouté au panier)
  settings: { geminiKey: "", geminiModel: "", msClientId: "", todoListId: "", todoListName: "", leclercUrl: "", showNums: false, shortcutName: "Courses To Do" },
  ms: null,                 // jetons Microsoft
};

let state = load();
let currentTab = "recettes";
let editing = null;         // recette en cours d'édition (brouillon)

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s) return { ...structuredClone(DEFAULT_STATE), ...s, settings: { ...DEFAULT_STATE.settings, ...(s.settings || {}) } };
  } catch (e) { /* ignore */ }
  return structuredClone(DEFAULT_STATE);
}
function save() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }

// ---------- Utilitaires UI ----------
const $view = document.getElementById("view");
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function toast(msg, ms = 2600) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
function setTab(tab) {
  currentTab = tab;
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  render();
  window.scrollTo(0, 0);
}
document.querySelectorAll(".tabs button").forEach(b => b.addEventListener("click", () => { editing = null; setTab(b.dataset.tab); }));

function selectedRecipes() {
  return state.recipes.filter(r => state.selection.includes(r.id)).sort((a, b) => a.num - b.num);
}
function currentList() {
  return L.mergeIngredients(selectedRecipes(), state.staples);
}
function toBuy() {
  return currentList().filter(i => !i.staple && !state.pantry[i.key]);
}
function labelFor(item) {
  if (!state.settings.showNums) return L.itemLabel(item);
  const base = L.itemLabel(item, false);
  return `${base} (${item.recettesNums.map(n => "#" + n).join(", ")})`;
}

function render() {
  if (editing) return renderEditor();
  ({ recettes: renderRecipes, liste: renderList, drive: renderDrive, reglages: renderSettings })[currentTab]();
}

// ---------- Onglet Recettes ----------
function renderRecipes() {
  const sel = new Set(state.selection);
  $view.innerHTML = `
    <section class="card">
      <h2>Ajouter une recette</h2>
      <label>Description (copiée de TikTok / Instagram)</label>
      <textarea id="src-text" rows="5" placeholder="Collez ici la description de la vidéo…"></textarea>
      <label>Ou la vidéo (si les ingrédients sont dits à l'oral)</label>
      <input type="file" id="src-video" accept="video/*,audio/*">
      <label>Lien de la vidéo (facultatif, pour la retrouver)</label>
      <input type="url" id="src-url" placeholder="https://www.tiktok.com/…">
      <div class="row">
        <button class="primary" id="btn-extract">✨ Extraire les ingrédients</button>
        <button id="btn-manual">Saisie manuelle</button>
      </div>
      <p class="hint" id="extract-status"></p>
    </section>

    <section class="card">
      <div class="row space">
        <h2>Mes recettes (${state.recipes.length})</h2>
        <span class="hint">${sel.size} choisie(s) pour la liste</span>
      </div>
      ${state.recipes.length === 0 ? `<p class="hint">Aucune recette pour l'instant.</p>` : ""}
      <ul class="recipes">
        ${[...state.recipes].sort((a, b) => b.num - a.num).map(r => `
          <li>
            <label class="check">
              <input type="checkbox" data-sel="${r.id}" ${sel.has(r.id) ? "checked" : ""}>
              <span><b>#${r.num}</b> ${esc(r.nom)} <small>${r.ingredients.length} ingr.</small></span>
            </label>
            <button class="icon" data-edit="${r.id}" title="Modifier">✎</button>
          </li>`).join("")}
      </ul>
      ${state.recipes.length ? `<div class="row"><button id="btn-sel-none">Tout décocher</button><button class="primary" id="btn-go-list">Voir la liste →</button></div>` : ""}
    </section>`;

  $view.querySelectorAll("[data-sel]").forEach(cb => cb.addEventListener("change", () => {
    const id = cb.dataset.sel;
    state.selection = cb.checked ? [...new Set([...state.selection, id])] : state.selection.filter(x => x !== id);
    save(); render();
  }));
  $view.querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", () => {
    editing = structuredClone(state.recipes.find(r => r.id === b.dataset.edit)); render();
  }));
  $view.querySelector("#btn-sel-none")?.addEventListener("click", () => { state.selection = []; save(); render(); });
  $view.querySelector("#btn-go-list")?.addEventListener("click", () => setTab("liste"));
  $view.querySelector("#btn-manual").addEventListener("click", () => {
    editing = { id: null, nom: "", source: $view.querySelector("#src-url").value.trim(), ingredients: [{ nom: "", quantite: "", unite: "", rayon: "Autre" }] };
    render();
  });
  $view.querySelector("#btn-extract").addEventListener("click", onExtract);
}

async function onExtract() {
  const text = $view.querySelector("#src-text").value.trim();
  const file = $view.querySelector("#src-video").files[0];
  const url = $view.querySelector("#src-url").value.trim();
  const status = $view.querySelector("#extract-status");
  const btn = $view.querySelector("#btn-extract");
  if (!text && !file) return toast("Collez une description ou choisissez une vidéo.");
  if (!state.settings.geminiKey) { toast("Ajoutez d'abord votre clé Gemini dans Réglages."); return setTab("reglages"); }
  btn.disabled = true;
  try {
    const data = await extractRecipe({ text, file, onStatus: s => (status.textContent = s) });
    editing = { id: null, nom: data.nom, source: url, ingredients: data.ingredients };
    status.textContent = "";
    render();
    toast("Vérifiez puis enregistrez la recette.");
  } catch (e) {
    console.error(e);
    status.textContent = "Erreur : " + e.message;
  } finally {
    btn.disabled = false;
  }
}

// ---------- Éditeur de recette ----------
function renderEditor() {
  const r = editing;
  const unitOptions = ["", "g", "kg", "ml", "cl", "l", "c. à soupe", "c. à café", "pincée", "tranche", "boîte", "sachet", "botte", "gousse"];
  $view.innerHTML = `
    <section class="card">
      <h2>${r.id ? `Recette #${r.num}` : "Nouvelle recette"}</h2>
      <label>Nom</label>
      <input id="ed-nom" value="${esc(r.nom)}" placeholder="Ex. Pâtes carbonara">
      <label>Lien de la vidéo</label>
      <input id="ed-src" type="url" value="${esc(r.source || "")}">
      ${r.source ? `<p class="hint"><a href="${esc(r.source)}" target="_blank" rel="noopener">Ouvrir la vidéo</a></p>` : ""}
      <h3>Ingrédients</h3>
      <div id="ed-ings">
        ${r.ingredients.map((i, idx) => `
          <div class="ing" data-idx="${idx}">
            <input class="q" inputmode="decimal" value="${esc(i.quantite)}" placeholder="Qté">
            <select class="u">${[...new Set([...unitOptions, i.unite || ""])].map(u => `<option ${u === (i.unite || "") ? "selected" : ""} value="${esc(u)}">${u || "—"}</option>`).join("")}</select>
            <input class="n" value="${esc(i.nom)}" placeholder="Ingrédient">
            <select class="r">${L.RAYONS.map(ry => `<option ${ry === i.rayon ? "selected" : ""}>${ry}</option>`).join("")}</select>
            <button class="icon del" title="Supprimer">✕</button>
          </div>`).join("")}
      </div>
      <button id="ed-add">+ Ingrédient</button>
      <div class="row">
        <button class="primary" id="ed-save">Enregistrer</button>
        <button id="ed-cancel">Annuler</button>
        ${r.id ? `<button class="danger" id="ed-delete">Supprimer</button>` : ""}
      </div>
    </section>`;

  const readForm = () => {
    r.nom = $view.querySelector("#ed-nom").value.trim();
    r.source = $view.querySelector("#ed-src").value.trim();
    r.ingredients = [...$view.querySelectorAll(".ing")].map(row => ({
      quantite: row.querySelector(".q").value.trim().replace(",", "."),
      unite: row.querySelector(".u").value,
      nom: row.querySelector(".n").value.trim(),
      rayon: row.querySelector(".r").value,
    }));
  };
  $view.querySelectorAll(".ing .del").forEach(b => b.addEventListener("click", () => {
    readForm(); r.ingredients.splice(Number(b.closest(".ing").dataset.idx), 1); render();
  }));
  $view.querySelector("#ed-add").addEventListener("click", () => {
    readForm(); r.ingredients.push({ nom: "", quantite: "", unite: "", rayon: "Autre" }); render();
    const rows = $view.querySelectorAll(".ing .q"); rows[rows.length - 1]?.focus();
  });
  $view.querySelector("#ed-cancel").addEventListener("click", () => { editing = null; render(); });
  $view.querySelector("#ed-delete")?.addEventListener("click", () => {
    if (!confirm(`Supprimer la recette « ${r.nom} » ?`)) return;
    state.recipes = state.recipes.filter(x => x.id !== r.id);
    state.selection = state.selection.filter(x => x !== r.id);
    save(); editing = null; render();
  });
  $view.querySelector("#ed-save").addEventListener("click", () => {
    readForm();
    if (!r.nom) return toast("Donnez un nom à la recette.");
    r.ingredients = r.ingredients.filter(i => i.nom).map(i => ({ ...i, quantite: i.quantite === "" ? "" : Number(i.quantite) }));
    if (r.id) {
      state.recipes = state.recipes.map(x => (x.id === r.id ? r : x));
    } else {
      r.id = crypto.randomUUID();
      r.num = state.nextNum++;
      r.createdAt = new Date().toISOString();
      state.recipes.push(r);
      state.selection.push(r.id);
    }
    save(); editing = null; toast(`Recette #${r.num} enregistrée`); setTab("recettes");
  });
}

// ---------- Onglet Liste ----------
function renderList() {
  const recipes = selectedRecipes();
  const items = currentList();
  const buy = items.filter(i => !i.staple && !state.pantry[i.key]);
  let lastRayon = null;
  $view.innerHTML = `
    <section class="card">
      <h2>Liste du mois</h2>
      <p class="hint">${recipes.length} recette(s) : ${recipes.map(r => `#${r.num} ${esc(r.nom)}`).join(", ") || "aucune, cochez-en dans l'onglet Recettes."}</p>
      <p class="hint">Cochez « J'ai » pour ce que vous avez déjà. ${buy.length} article(s) à acheter.</p>
    </section>
    ${items.length ? `<section class="card list">
      ${items.map(i => {
        const head = i.rayon !== lastRayon ? `<h3>${esc(i.rayon)}</h3>` : ""; lastRayon = i.rayon;
        const have = i.staple || state.pantry[i.key];
        return `${head}<div class="item ${have ? "have" : ""}">
          <div class="txt"><b>${esc(i.quantiteTexte)} ${esc(i.nom)}</b><small>${i.recettes.map((n, k) => `#${i.recettesNums[k]} ${esc(n)}`).join(" · ")}</small></div>
          ${i.staple ? `<span class="tag" title="Toujours au placard (Réglages)">placard</span>` :
            `<label class="have-toggle"><input type="checkbox" data-have="${esc(i.key)}" ${have ? "checked" : ""}> J'ai</label>`}
        </div>`;
      }).join("")}
    </section>
    <section class="card">
      <div class="row">
        <button class="primary" id="btn-shortcut">📲 Envoyer dans To Do (Raccourcis)</button>
        <button id="btn-todo">Envoyer via compte Microsoft</button>
        <button id="btn-copy">Copier la liste</button>
      </div>
      <div class="row">
        <button id="btn-reset-pantry">Remettre le placard à zéro</button>
      </div>
      <p class="hint" id="todo-status">${state.settings.todoListName ? `Liste To Do : « ${esc(state.settings.todoListName)} »` : "Choisissez la liste To Do dans Réglages."}</p>
    </section>` : ""}`;

  $view.querySelectorAll("[data-have]").forEach(cb => cb.addEventListener("change", () => {
    if (cb.checked) state.pantry[cb.dataset.have] = true; else delete state.pantry[cb.dataset.have];
    save(); render();
  }));
  $view.querySelector("#btn-reset-pantry")?.addEventListener("click", () => { state.pantry = {}; save(); render(); });
  $view.querySelector("#btn-copy")?.addEventListener("click", async () => {
    const text = toBuy().map(i => "• " + labelFor(i)).join("\n");
    try { await navigator.clipboard.writeText(text); toast("Liste copiée"); } catch { prompt("Copiez la liste :", text); }
  });
  $view.querySelector("#btn-todo")?.addEventListener("click", sendToTodo);
  $view.querySelector("#btn-shortcut")?.addEventListener("click", () => {
    const text = toBuy().map(labelFor).join("\n");
    if (!text) return toast("Rien à envoyer.");
    const name = state.settings.shortcutName || "Courses To Do";
    location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(name)}&input=text&text=${encodeURIComponent(text)}`;
  });
}

// ---------- Onglet Drive ----------
function renderDrive() {
  const items = toBuy();
  const done = items.filter(i => state.driveDone[i.key]).length;
  let lastRayon = null;
  $view.innerHTML = `
    <section class="card">
      <h2>Mode Leclerc Drive</h2>
      <p class="hint">${done}/${items.length} dans le panier. Touchez 🔍 pour chercher l'article sur votre drive, puis cochez-le.
      ✎ mémorise le produit précis à chercher la prochaine fois.</p>
      ${state.settings.leclercUrl ? "" : `<p class="warn">Réglez d'abord l'adresse de recherche de votre drive dans Réglages.</p>`}
      ${items.length ? `<button id="btn-drive-reset">Tout décocher</button>` : ""}
    </section>
    ${items.length ? `<section class="card list">
      ${items.map(i => {
        const head = i.rayon !== lastRayon ? `<h3>${esc(i.rayon)}</h3>` : ""; lastRayon = i.rayon;
        const prod = state.products[i.key];
        return `${head}<div class="item ${state.driveDone[i.key] ? "done" : ""}">
          <label class="check grow"><input type="checkbox" data-done="${esc(i.key)}" ${state.driveDone[i.key] ? "checked" : ""}>
            <span class="txt"><b>${esc(i.quantiteTexte)} ${esc(i.nom)}</b>${prod ? `<small>→ ${esc(prod)}</small>` : ""}</span></label>
          <button class="icon" data-search="${esc(i.key)}" title="Chercher">🔍</button>
          <button class="icon" data-prod="${esc(i.key)}" title="Produit mémorisé">✎</button>
        </div>`;
      }).join("")}
    </section>` : `<section class="card"><p class="hint">Rien à acheter : choisissez des recettes d'abord.</p></section>`}`;

  const byKey = Object.fromEntries(items.map(i => [i.key, i]));
  $view.querySelectorAll("[data-done]").forEach(cb => cb.addEventListener("change", () => {
    if (cb.checked) state.driveDone[cb.dataset.done] = true; else delete state.driveDone[cb.dataset.done];
    save(); render();
  }));
  $view.querySelectorAll("[data-search]").forEach(b => b.addEventListener("click", () => {
    const i = byKey[b.dataset.search];
    const term = state.products[i.key] || i.nom;
    const url = L.leclercSearchUrl(state.settings.leclercUrl, term);
    if (!url) { toast("Adresse de recherche Leclerc manquante ou invalide (Réglages)."); return; }
    window.open(url, "_blank", "noopener");
  }));
  $view.querySelectorAll("[data-prod]").forEach(b => b.addEventListener("click", () => {
    const i = byKey[b.dataset.prod];
    const v = prompt(`Produit à chercher pour « ${i.nom} » (ex. « crème entière Président 20 cl »). Laissez vide pour oublier.`, state.products[i.key] || "");
    if (v === null) return;
    if (v.trim()) state.products[i.key] = v.trim(); else delete state.products[i.key];
    save(); render();
  }));
  $view.querySelector("#btn-drive-reset")?.addEventListener("click", () => { state.driveDone = {}; save(); render(); });
}

// ---------- Onglet Réglages ----------
function renderSettings() {
  const s = state.settings;
  const connected = !!(state.ms && state.ms.refresh_token);
  $view.innerHTML = `
    <section class="card">
      <h2>Lecture des recettes (Gemini)</h2>
      <label>Clé API Gemini</label>
      <input id="st-gkey" type="password" value="${esc(s.geminiKey)}" placeholder="AIza…" autocomplete="off">
      <p class="hint">Gratuite sur <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a>. Elle reste sur ce téléphone.</p>
      <label>Modèle</label>
      <input id="st-gmodel" value="${esc(s.geminiModel)}" placeholder="choisi automatiquement">
      <div class="row"><button id="st-gtest">Tester la clé</button></div>
      <p class="hint" id="st-gstatus"></p>
    </section>

    <section class="card">
      <h2>To Do via Raccourcis (iPhone)</h2>
      <label>Nom du raccourci</label>
      <input id="st-shortcut" value="${esc(s.shortcutName)}">
      <p class="hint">Le raccourci reçoit la liste (un article par ligne) et ajoute chaque ligne à votre liste To Do.</p>
    </section>

    <section class="card">
      <h2>Microsoft To Do (compte développeur, facultatif)</h2>
      <label>Identifiant d'application Microsoft (client ID)</label>
      <input id="st-msid" value="${esc(s.msClientId)}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" autocomplete="off">
      <p class="hint">Adresse de retour à déclarer chez Microsoft (type « Application monopage ») :<br><code>${esc(redirectUri())}</code></p>
      <div class="row">
        ${connected ? `<button id="st-mslists">Choisir la liste</button><button id="st-mslogout">Se déconnecter</button>` : `<button class="primary" id="st-mslogin">Se connecter à Microsoft</button>`}
      </div>
      <div id="st-lists"></div>
      <p class="hint">${s.todoListName ? `Liste choisie : « ${esc(s.todoListName)} »` : "Aucune liste choisie."}</p>
      <label class="check"><input type="checkbox" id="st-nums" ${s.showNums ? "checked" : ""}> <span>Dans To Do, indiquer les numéros de recette (#3, #7) au lieu des noms</span></label>
    </section>

    <section class="card">
      <h2>Leclerc Drive</h2>
      <label>Adresse d'une recherche « lait » sur votre drive</label>
      <input id="st-leclerc" type="url" value="${esc(s.leclercUrl)}" placeholder="https://…leclercdrive.fr/…lait…">
      <p class="hint">Sur le site de votre drive, cherchez le mot <b>lait</b>, puis copiez l'adresse de la page de résultats ici.</p>
    </section>

    <section class="card">
      <h2>Toujours au placard</h2>
      <textarea id="st-staples" rows="3">${esc(state.staples.join(", "))}</textarea>
      <p class="hint">Séparés par des virgules. Ces ingrédients ne sont jamais ajoutés à la liste.</p>
    </section>

    <section class="card">
      <h2>Sauvegarde</h2>
      <div class="row">
        <button id="st-export">Exporter mes données</button>
        <button id="st-import">Importer</button>
        <input type="file" id="st-import-file" accept="application/json" hidden>
      </div>
      <p class="hint">Vos recettes sont enregistrées sur cet appareil uniquement. Exportez-les de temps en temps.</p>
    </section>
    <button class="primary wide" id="st-save">Enregistrer les réglages</button>`;

  const persist = () => {
    s.geminiKey = $view.querySelector("#st-gkey").value.trim();
    s.geminiModel = $view.querySelector("#st-gmodel").value.trim();
    s.msClientId = $view.querySelector("#st-msid").value.trim();
    s.leclercUrl = $view.querySelector("#st-leclerc").value.trim();
    s.showNums = $view.querySelector("#st-nums").checked;
    s.shortcutName = $view.querySelector("#st-shortcut").value.trim() || "Courses To Do";
    state.staples = $view.querySelector("#st-staples").value.split(",").map(x => x.trim()).filter(Boolean);
    save();
  };
  $view.querySelector("#st-save").addEventListener("click", () => { persist(); toast("Réglages enregistrés"); render(); });
  $view.querySelector("#st-gtest").addEventListener("click", async () => {
    persist();
    const st = $view.querySelector("#st-gstatus");
    st.textContent = "Test en cours…";
    try { const m = await pickModel(true); st.textContent = `✅ Clé valide. Modèle utilisé : ${m}`; render(); }
    catch (e) { st.textContent = "❌ " + e.message; }
  });
  $view.querySelector("#st-mslogin")?.addEventListener("click", () => { persist(); msLogin(); });
  $view.querySelector("#st-mslogout")?.addEventListener("click", () => { state.ms = null; save(); render(); });
  $view.querySelector("#st-mslists")?.addEventListener("click", async () => {
    persist();
    const box = $view.querySelector("#st-lists");
    box.innerHTML = `<p class="hint">Chargement…</p>`;
    try {
      const lists = await graph("GET", "/me/todo/lists?$top=100").then(r => r.value);
      box.innerHTML = `<ul class="pick">${lists.map(l => `<li><button data-list="${esc(l.id)}" data-name="${esc(l.displayName)}">${esc(l.displayName)}${l.isShared ? " 👥" : ""}</button></li>`).join("")}</ul>`;
      box.querySelectorAll("[data-list]").forEach(b => b.addEventListener("click", () => {
        s.todoListId = b.dataset.list; s.todoListName = b.dataset.name; save(); toast("Liste choisie"); render();
      }));
    } catch (e) { box.innerHTML = `<p class="warn">${esc(e.message)}</p>`; }
  });
  $view.querySelector("#st-export").addEventListener("click", () => {
    const data = { ...state, ms: null, settings: { ...state.settings, geminiKey: "" } };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `mes-courses-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  });
  const fileIn = $view.querySelector("#st-import-file");
  $view.querySelector("#st-import").addEventListener("click", () => fileIn.click());
  fileIn.addEventListener("change", async () => {
    try {
      const data = JSON.parse(await fileIn.files[0].text());
      if (!Array.isArray(data.recipes)) throw new Error("Fichier non reconnu");
      if (!confirm(`Remplacer vos données par ce fichier (${data.recipes.length} recettes) ?`)) return;
      const keep = { geminiKey: state.settings.geminiKey };
      state = { ...structuredClone(DEFAULT_STATE), ...data, ms: state.ms, settings: { ...DEFAULT_STATE.settings, ...data.settings, ...keep } };
      save(); toast("Données importées"); render();
    } catch (e) { toast("Import impossible : " + e.message); }
  });
}

// ---------- Gemini ----------
const GEMINI = "https://generativelanguage.googleapis.com";

async function pickModel(force = false) {
  const s = state.settings;
  if (s.geminiModel && !force) return s.geminiModel;
  const res = await fetch(`${GEMINI}/v1beta/models?pageSize=200`, { headers: { "x-goog-api-key": s.geminiKey } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || `Erreur ${res.status}`);
  const ok = (body.models || [])
    .filter(m => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map(m => m.name.replace(/^models\//, ""))
    .filter(n => /^gemini-[\d.]+-flash(-lite)?$/.test(n));
  if (!ok.length) throw new Error("Aucun modèle Gemini Flash disponible pour cette clé.");
  // Préfère le Flash (non lite) le plus récent.
  const ver = n => parseFloat(n.match(/gemini-([\d.]+)/)[1]);
  ok.sort((a, b) => (a.includes("lite") - b.includes("lite")) || ver(b) - ver(a));
  // Garde le modèle saisi s'il existe, sinon prend le meilleur disponible.
  if (!ok.includes(s.geminiModel)) { s.geminiModel = ok[0]; save(); }
  return s.geminiModel;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

async function uploadToGemini(file, onStatus) {
  const key = state.settings.geminiKey;
  onStatus("Envoi de la vidéo…");
  const start = await fetch(`${GEMINI}/upload/v1beta/files`, {
    method: "POST",
    headers: {
      "x-goog-api-key": key,
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(file.size),
      "X-Goog-Upload-Header-Content-Type": file.type || "video/mp4",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: file.name || "recette" } }),
  });
  const uploadUrl = start.headers.get("x-goog-upload-url");
  if (!start.ok || !uploadUrl) throw new Error("Envoi de la vidéo impossible (fichier trop gros ?).");
  const up = await fetch(uploadUrl, {
    method: "POST",
    headers: { "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" },
    body: file,
  });
  const info = await up.json();
  let f = info.file;
  // Attendre que la vidéo soit prête.
  for (let i = 0; i < 60 && f.state === "PROCESSING"; i++) {
    onStatus("Analyse de la vidéo par Google…");
    await new Promise(r => setTimeout(r, 2000));
    f = await fetch(`${GEMINI}/v1beta/${f.name}`, { headers: { "x-goog-api-key": key } }).then(r => r.json());
  }
  if (f.state === "FAILED") throw new Error("Google n'a pas pu lire la vidéo.");
  return { file_data: { mime_type: f.mimeType, file_uri: f.uri } };
}

function buildPrompt(text, hasMedia) {
  const known = [...new Set(state.recipes.flatMap(r => r.ingredients.map(i => i.nom)))].slice(0, 300);
  return `Tu extrais les ingrédients d'une recette de cuisine trouvée sur TikTok ou Instagram, pour faire une liste de courses en français.
${hasMedia ? "La recette est dans la vidéo jointe : écoute ce qui est dit et lis le texte affiché à l'écran." : ""}
${text ? `Description de la vidéo :\n"""\n${text}\n"""` : ""}

Règles :
- "nom" de la recette : court et clair, en français (ex. "Pâtes carbonara").
- Un ingrédient par ligne, nom générique tel qu'on l'achète en magasin, au singulier quand c'est possible, sans marque (ex. "crème fraîche épaisse", "oignon jaune", "parmesan").
- Réutilise exactement le même nom si l'ingrédient fait partie de cette liste déjà connue : ${JSON.stringify(known)}.
- "quantite" : un nombre (ex. 200, 0.5, 2), ou null si aucune quantité n'est donnée.
- "unite" : une valeur parmi "g", "kg", "ml", "cl", "l", "c. à soupe", "c. à café", "pincée", "tranche", "boîte", "sachet", "botte", "gousse", ou "" pour un nombre de pièces.
- "rayon" : une valeur parmi ${JSON.stringify(L.RAYONS)}.
- N'invente pas d'ingrédients absents de la recette. N'ajuste pas les quantités.

Réponds uniquement avec un objet JSON de la forme :
{"nom": "…", "ingredients": [{"nom": "…", "quantite": 200, "unite": "g", "rayon": "…"}]}`;
}

async function extractRecipe({ text, file, onStatus }) {
  const key = state.settings.geminiKey;
  onStatus("Préparation…");
  const model = await pickModel();
  const parts = [];
  if (file) {
    const mime = file.type || "video/mp4";
    if (file.size < 15 * 1024 * 1024) {
      onStatus("Lecture de la vidéo…");
      parts.push({ inline_data: { mime_type: mime, data: await fileToBase64(file) } });
    } else {
      parts.push(await uploadToGemini(file, onStatus));
    }
  }
  parts.push({ text: buildPrompt(text, !!file) });
  onStatus("Extraction des ingrédients…");
  const res = await fetch(`${GEMINI}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || `Erreur Gemini ${res.status}`);
  const out = (body.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
  if (!out) throw new Error("Réponse vide de Gemini.");
  return L.parseModelJson(out);
}

// ---------- Microsoft (connexion OAuth PKCE + Graph) ----------
const MS_AUTH = "https://login.microsoftonline.com/common/oauth2/v2.0";
const MS_SCOPES = "Tasks.ReadWrite offline_access";

function redirectUri() { return location.origin + location.pathname.replace(/index\.html$/, ""); }
function b64url(bytes) { return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }

async function msLogin() {
  if (!state.settings.msClientId) return toast("Renseignez d'abord l'identifiant d'application Microsoft.");
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  // Le vérificateur voyage aussi dans « state » : sur iPhone, le retour peut arriver dans un autre contexte de stockage.
  const st = b64url(new TextEncoder().encode(JSON.stringify({ v: verifier, c: state.settings.msClientId })));
  localStorage.setItem("ms-pkce", verifier);
  const p = new URLSearchParams({
    client_id: state.settings.msClientId, response_type: "code", redirect_uri: redirectUri(),
    scope: MS_SCOPES, code_challenge: challenge, code_challenge_method: "S256", state: st, prompt: "select_account",
  });
  location.href = `${MS_AUTH}/authorize?${p}`;
}

async function msHandleRedirect() {
  const q = new URLSearchParams(location.search);
  if (!q.has("code") && !q.has("error")) return;
  history.replaceState(null, "", redirectUri());
  if (q.has("error")) { toast("Connexion Microsoft refusée : " + (q.get("error_description") || q.get("error")), 6000); return; }
  try {
    const st = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(q.get("state").replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0))));
    if (!state.settings.msClientId) state.settings.msClientId = st.c;
    await msToken({ grant_type: "authorization_code", code: q.get("code"), code_verifier: st.v || localStorage.getItem("ms-pkce") });
    toast("Connecté à Microsoft ✅");
    currentTab = "reglages";
  } catch (e) { toast("Connexion Microsoft impossible : " + e.message, 6000); }
}

async function msToken(params) {
  const res = await fetch(`${MS_AUTH}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: state.settings.msClientId, redirect_uri: redirectUri(), scope: MS_SCOPES, ...params }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error_description?.split("\r\n")[0] || body.error || res.status);
  state.ms = { access_token: body.access_token, refresh_token: body.refresh_token || state.ms?.refresh_token, expires_at: Date.now() + (body.expires_in - 60) * 1000 };
  save();
}

async function msAccessToken() {
  if (!state.ms?.refresh_token) throw new Error("Connectez-vous à Microsoft dans Réglages.");
  if (Date.now() > state.ms.expires_at) {
    try { await msToken({ grant_type: "refresh_token", refresh_token: state.ms.refresh_token }); }
    catch (e) { state.ms = null; save(); throw new Error("Session Microsoft expirée : reconnectez-vous dans Réglages."); }
  }
  return state.ms.access_token;
}

async function graph(method, path, body) {
  const token = await msAccessToken();
  const res = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || `Erreur Microsoft ${res.status}`);
  return data;
}

async function sendToTodo() {
  const status = $view.querySelector("#todo-status");
  const listId = state.settings.todoListId;
  if (!listId) { toast("Choisissez la liste To Do dans Réglages."); return setTab("reglages"); }
  const items = toBuy();
  if (!items.length) return toast("Rien à envoyer.");
  if (!confirm(`Ajouter ${items.length} article(s) à la liste To Do « ${state.settings.todoListName} » ?`)) return;
  try {
    let sent = 0;
    for (let i = 0; i < items.length; i += 20) {
      const chunk = items.slice(i, i + 20);
      const res = await graph("POST", "/$batch", {
        requests: chunk.map((it, k) => ({
          id: String(k + 1), method: "POST", url: `/me/todo/lists/${listId}/tasks`,
          headers: { "Content-Type": "application/json" },
          body: { title: labelFor(it), body: { contentType: "text", content: `Rayon : ${it.rayon}\nRecettes : ${it.recettes.map((n, j) => `#${it.recettesNums[j]} ${n}`).join(", ")}` } },
        })),
      });
      const failed = res.responses.filter(r => r.status >= 300);
      sent += chunk.length - failed.length;
      if (failed.length) throw new Error(failed[0].body?.error?.message || "certains articles n'ont pas été ajoutés");
      status.textContent = `Envoi… ${sent}/${items.length}`;
    }
    status.textContent = `✅ ${sent} article(s) ajoutés à « ${state.settings.todoListName} ».`;
    toast("Liste envoyée dans To Do");
  } catch (e) {
    status.textContent = "❌ " + e.message;
  }
}

// ---------- Démarrage ----------
(async () => {
  await msHandleRedirect();
  setTab(currentTab);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
})();

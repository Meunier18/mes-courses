// Logique pure : normalisation, fusion des ingrédients, formatage.
// Fonctionne dans le navigateur (window.Logic) et dans Node (tests).
(function (root) {
  const RAYONS = [
    "Fruits & légumes", "Boucherie & poisson", "Crèmerie & œufs", "Fromages",
    "Épicerie salée", "Épicerie sucrée", "Conserves & sauces", "Épices & condiments",
    "Surgelés", "Boulangerie", "Boissons", "Autre"
  ];

  // Unités reconnues -> { famille, facteur vers l'unité de base, libellé de base }
  const UNITS = {
    "g": ["masse", 1], "gr": ["masse", 1], "gramme": ["masse", 1], "grammes": ["masse", 1],
    "kg": ["masse", 1000], "kilo": ["masse", 1000], "kilos": ["masse", 1000],
    "ml": ["volume", 1], "cl": ["volume", 10], "dl": ["volume", 100],
    "l": ["volume", 1000], "litre": ["volume", 1000], "litres": ["volume", 1000],
    "c. à soupe": ["cas", 1], "cas": ["cas", 1], "c.à.s": ["cas", 1], "cuillère à soupe": ["cas", 1], "cuillères à soupe": ["cas", 1], "cs": ["cas", 1],
    "c. à café": ["cac", 1], "cac": ["cac", 1], "c.à.c": ["cac", 1], "cuillère à café": ["cac", 1], "cuillères à café": ["cac", 1], "cc": ["cac", 1],
    "": ["piece", 1], "pièce": ["piece", 1], "pièces": ["piece", 1], "pc": ["piece", 1], "unité": ["piece", 1], "unités": ["piece", 1],
  };
  const BASE_LABEL = { masse: "g", volume: "ml", cas: "c. à soupe", cac: "c. à café", piece: "" };

  function stripAccents(s) {
    return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
  }

  // Clé de regroupement d'un ingrédient : minuscules, sans accents, singulier simple.
  function ingredientKey(nom) {
    let s = stripAccents(String(nom || "").toLowerCase().trim())
      .replace(/[’']/g, "'")
      .replace(/\s+/g, " ")
      .replace(/^(de |d'|du |des |la |le |les |l')/, "");
    s = s.split(" ").map(w => (w.length > 3 && /[sx]$/.test(w) && !/(ss|is|us|as|os)$/.test(w)) ? w.slice(0, -1) : w).join(" ");
    return s;
  }

  function unitInfo(unite) {
    const u = String(unite || "").toLowerCase().trim().replace(/\.$/, "");
    if (UNITS[u]) return { famille: UNITS[u][0], facteur: UNITS[u][1] };
    return { famille: "autre:" + u, facteur: 1, label: unite.trim() };
  }

  function round(n) {
    return Math.round(n * 100) / 100;
  }

  function formatNumber(n) {
    return String(round(n)).replace(".", ",");
  }

  // Formate une quantité d'une famille d'unités.
  function formatQty(famille, qte, label) {
    if (qte == null || isNaN(qte)) return label || "";
    if (famille === "masse") return qte >= 1000 ? `${formatNumber(qte / 1000)} kg` : `${formatNumber(qte)} g`;
    if (famille === "volume") {
      if (qte >= 1000) return `${formatNumber(qte / 1000)} L`;
      if (qte >= 100 && qte % 10 === 0) return `${formatNumber(qte / 10)} cl`;
      return `${formatNumber(qte)} ml`;
    }
    if (famille === "piece") return formatNumber(qte);
    const l = famille.startsWith("autre:") ? label : BASE_LABEL[famille];
    return `${formatNumber(qte)} ${l || ""}`.trim();
  }

  function isStaple(key, staples) {
    return (staples || []).some(s => ingredientKey(s) === key);
  }

  // Fusionne les ingrédients des recettes choisies.
  // recipes : [{ id, num, nom, ingredients: [{ nom, quantite, unite, rayon }] }]
  // Retourne [{ key, nom, rayon, quantiteTexte, recettes: [noms], recettesNums, staple }]
  function mergeIngredients(recipes, staples) {
    const map = new Map();
    for (const r of recipes) {
      for (const ing of r.ingredients || []) {
        if (!ing || !ing.nom) continue;
        const key = ingredientKey(ing.nom);
        if (!key) continue;
        if (!map.has(key)) {
          map.set(key, { key, nom: String(ing.nom).trim(), rayon: ing.rayon || "Autre", parts: new Map(), sansQte: false, recettes: [], recettesNums: [] });
        }
        const item = map.get(key);
        if (!item.recettes.includes(r.nom)) { item.recettes.push(r.nom); item.recettesNums.push(r.num); }
        const q = ing.quantite === "" || ing.quantite == null ? null : Number(String(ing.quantite).replace(",", "."));
        const u = unitInfo(ing.unite || "");
        if (q == null || isNaN(q)) {
          if (u.famille !== "piece") {
            const p = item.parts.get(u.famille) || { qte: null, label: u.label || ing.unite };
            item.parts.set(u.famille, p);
          } else {
            item.sansQte = true;
          }
          continue;
        }
        const p = item.parts.get(u.famille) || { qte: 0, label: u.label };
        p.qte = (p.qte || 0) + q * u.facteur;
        item.parts.set(u.famille, p);
      }
    }
    const out = [];
    for (const item of map.values()) {
      const textes = [];
      for (const [famille, p] of item.parts) textes.push(formatQty(famille, p.qte, p.label));
      out.push({
        key: item.key,
        nom: item.nom,
        rayon: RAYONS.includes(item.rayon) ? item.rayon : "Autre",
        quantiteTexte: textes.filter(Boolean).join(" + "),
        recettes: item.recettes,
        recettesNums: item.recettesNums,
        staple: isStaple(item.key, staples),
      });
    }
    out.sort((a, b) => RAYONS.indexOf(a.rayon) - RAYONS.indexOf(b.rayon) || a.nom.localeCompare(b.nom, "fr"));
    return out;
  }

  // Texte d'un article, ex. « 200 g crème (Pâtes carbo, Gratin) »
  function itemLabel(item, withRecipes = true) {
    const base = `${item.quantiteTexte ? item.quantiteTexte + " " : ""}${item.nom}`;
    return withRecipes ? `${base} (${item.recettes.join(", ")})` : base;
  }

  // Extrait un objet JSON d'une réponse de modèle (tolère ```json ... ```).
  function parseModelJson(text) {
    let t = String(text || "").trim();
    const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fence) t = fence[1].trim();
    const start = t.indexOf("{");
    const end = t.lastIndexOf("}");
    if (start >= 0 && end > start) t = t.slice(start, end + 1);
    const data = JSON.parse(t);
    if (!data || !Array.isArray(data.ingredients)) throw new Error("Réponse sans liste d'ingrédients");
    data.ingredients = data.ingredients
      .filter(i => i && i.nom)
      .map(i => ({
        nom: String(i.nom).trim(),
        quantite: i.quantite === null || i.quantite === undefined || i.quantite === "" ? "" : Number(String(i.quantite).replace(",", ".")),
        unite: String(i.unite || "").trim(),
        rayon: RAYONS.includes(i.rayon) ? i.rayon : "Autre",
      }));
    data.nom = String(data.nom || "Recette sans nom").trim();
    return data;
  }

  // Construit l'URL de recherche Leclerc à partir d'une URL d'exemple où l'on a cherché « lait ».
  function leclercSearchUrl(exampleUrl, terme) {
    if (!exampleUrl) return null;
    const enc = encodeURIComponent(terme);
    if (exampleUrl.includes("{q}")) return exampleUrl.replace("{q}", enc);
    const re = /([=\/])lait(?=($|[&#\/?]))/i;
    if (re.test(exampleUrl)) return exampleUrl.replace(re, `$1${enc}`);
    return null;
  }

  const api = { RAYONS, ingredientKey, unitInfo, formatQty, mergeIngredients, itemLabel, parseModelJson, leclercSearchUrl, stripAccents };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Logic = api;
})(typeof window !== "undefined" ? window : globalThis);

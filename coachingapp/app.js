// ============================================================
// STATO GLOBALE
// ============================================================
let clienteNome = "";
let clienteCodice = ""; // codice del cliente: e' quello che lo identifica nel database
let clienteCsvUrl = "";
let clientiList = [];     // elenco Codice/Cliente/Link scheda
let eserciziTotali = []; // tutte le righe del foglio del cliente, tutti i blocchi
let esercizi = [];        // sottoinsieme del blocco attualmente aperto
let currentBloccoNumero = 1;
let storicoCliente = [];  // tutte le sedute concluse (tutti i blocchi), per la consultazione dei blocchi chiusi
let archivio = {};        // nome esercizio -> {video, descrizione, alternative[]}
let fotoGruppi = {};      // gruppo muscolare -> url foto
let giorni = [];          // elenco ordinato dei giorni
let currentGiorno = null;
let currentSessione = 1;
let currentDettaglio = null; // {giorno, gruppo, esercizio, ...}
let editState = {};       // salvato in localStorage, per cliente

// ============================================================
// AVVIO
// ============================================================
window.addEventListener("DOMContentLoaded", init);

async function init() {
  try {
    clientiList = await fetchCsv(CLIENTI_CSV_URL);
  } catch (err) {
    console.error(err);
    showScreen("screen-error");
    document.getElementById("error-message").textContent =
      "Non riesco a contattare il server. Controlla la connessione e riprova.";
    return;
  }

  // sessione gi\u00e0 validata in precedenza su questo telefono?
  const sessione = localStorage.getItem("gm_sessione");
  if (sessione) {
    const obj = JSON.parse(sessione);
    clienteNome = obj.cliente;
    clienteCsvUrl = obj.csvUrl;
    clienteCodice = String(obj.codice || "").trim();
    if (!clienteCodice) {
      // sessioni salvate prima di questa versione: il codice si ricava dall'elenco clienti
      const rg = clientiList.find(r => (r.Cliente || "").trim().toLowerCase() === (clienteNome || "").trim().toLowerCase());
      clienteCodice = rg ? String(rg.Codice || "").trim() : "";
      if (clienteCodice) { try { obj.codice = clienteCodice; localStorage.setItem("gm_sessione", JSON.stringify(obj)); } catch (e) {} }
    }
    await caricaSchedaCliente();
    return;
  }

  showScreen("screen-access");
  document.getElementById("access-title").textContent = "Benvenuto";
  document.getElementById("access-submit").onclick = provaAccesso;
}

async function provaAccesso() {
  const inserito = document.getElementById("access-code-input").value.trim();
  const riga = clientiList.find(r => (r.Codice || "").trim() === inserito);
  if (!riga || !riga["Link scheda"]) {
    document.getElementById("access-error").textContent = "Codice non corretto, riprova.";
    return;
  }
  clienteNome = (riga.Cliente || "").trim();
  clienteCsvUrl = (riga["Link scheda"] || "").trim();
  clienteCodice = inserito;
  localStorage.setItem("gm_sessione", JSON.stringify({ cliente: clienteNome, csvUrl: clienteCsvUrl, codice: clienteCodice }));

  document.getElementById("access-submit").textContent = "Attendere...";
  await caricaSchedaCliente();
}

async function caricaSchedaCliente() {
  showScreen("screen-loading");
  try {
    const [datiCliente, datiArchivio, datiFoto, imgSb, progressi] = await Promise.all([
      fetchCsv(clienteCsvUrl),
      fetchCsv(ARCHIVIO_CSV_URL),
      fetchCsv(FOTO_CSV_URL),
      leggiImmaginiSb("palestra"),
      leggiProgressi()
    ]);

    eserciziTotali = datiCliente.filter(r => r.Esercizio && r.Esercizio.trim() !== "");
    currentBloccoNumero = Math.max(1, ...eserciziTotali.map(r => parseBloccoNum(r.Blocco)));
    applicaProgressi(progressi.progressi);
    storicoCliente = progressi.storico || [];
    applicaStorico(progressi.storico);
    riprovaCoda(progressi.progressi);
    archivio = {};
    datiArchivio.forEach(r => {
      if (!r.Esercizio) return;
      archivio[r.Esercizio.trim()] = {
        video: (r.Video || "").trim(),
        descrizione: (r.Descrizione || "").trim(),
        alternative: (r.Alternative || "").split(";").map(s => s.trim()).filter(Boolean),
        img1: (r["Immagine 1"] || "").trim(),
        img2: (r["Immagine 2"] || "").trim()
      };
    });
    const nrm = s => (s || "").toString().trim().toLowerCase().replace(/\s+/g, " ");
    imgSb.forEach(o => {
      let k = Object.keys(archivio).find(x => nrm(x) === nrm(o.nome));
      if (!k) { k = (o.nome || "").trim(); if (!k) return; archivio[k] = { video: "", descrizione: "", alternative: [], img1: "", img2: "" }; }
      if (o.img1 !== null && o.img1 !== undefined) archivio[k].img1 = o.img1;
      if (o.img2 !== null && o.img2 !== undefined) archivio[k].img2 = o.img2;
    });
    fotoGruppi = {};
    datiFoto.forEach(r => {
      if (!r["Gruppo muscolare"]) return;
      fotoGruppi[r["Gruppo muscolare"].trim()] = (r.Foto || "").trim();
    });

    loadEditState();
    afterAccessGranted();
  } catch (err) {
    console.error(err);
    showScreen("screen-error");
    document.getElementById("error-message").textContent =
      "Non riesco a leggere la tua scheda. Controlla la connessione e riprova.";
  }
}

// Chiave con cui i dati di un foglio sono salvati su Supabase (tabella gm_cache).
// Deve coincidere con quella scritta dallo script di Google (sincronizza).
function chiaveSupabase(url) {
  const mappa = [
    [typeof CLIENTI_CSV_URL !== "undefined" && CLIENTI_CSV_URL, "clienti"],
    [typeof ARCHIVIO_CSV_URL !== "undefined" && ARCHIVIO_CSV_URL, "archivio"],
    [typeof FOTO_CSV_URL !== "undefined" && FOTO_CSV_URL, "foto"],
    [typeof FUNZIONALE_CSV_URL !== "undefined" && FUNZIONALE_CSV_URL, "funzionale"],
    [typeof FUNZIONALE_RISULTATI_URL !== "undefined" && FUNZIONALE_RISULTATI_URL, "risultati_funzionale"],
    [typeof FUNZIONALE_ARCHIVIO_URL !== "undefined" && FUNZIONALE_ARCHIVIO_URL, "archivio_funzionale"]
  ];
  for (const [u, k] of mappa) if (u && u === url) return k;
  return "scheda:" + url.trim();
}

function supabaseAttivo() {
  return typeof SUPABASE_URL !== "undefined" && SUPABASE_URL && typeof SUPABASE_ANON_KEY !== "undefined" && SUPABASE_ANON_KEY;
}

// Legge le righe da Supabase (un'unica richiesta JSON, molto piu' veloce del CSV di Google).
// Restituisce null se non disponibile: in quel caso si usa il foglio Google.
async function leggiSupabase(url) {
  return leggiChiaveSb(chiaveSupabase(url));
}

async function leggiChiaveSb(chiave, ammettiVuoto) {
  if (!supabaseAttivo()) return null;
  try {
    const q = SUPABASE_URL.replace(/\/+$/, "") + "/rest/v1/gm_cache?select=righe&chiave=eq." + encodeURIComponent(chiave);
    const r = await fetch(q, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY, "Cache-Control": "no-cache" } });
    if (!r.ok) return null;
    const j = await r.json();
    if (!Array.isArray(j) || !j.length || !Array.isArray(j[0].righe) || (!j[0].righe.length && !ammettiVuoto)) return null;
    return j[0].righe;
  } catch (e) { return null; }
}

// Immagini caricate dall'app (tabella gm_immagini su Supabase): hanno la precedenza su quelle del foglio
async function leggiImmaginiSb(dest) {
  if (!supabaseAttivo()) return [];
  try {
    const r = await fetch(SUPABASE_URL.replace(/\/+$/, "") + "/rest/v1/gm_immagini?select=nome,img1,img2&dest=eq." + dest,
      { headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY, "Cache-Control": "no-cache" } });
    if (!r.ok) return [];
    const j = await r.json();
    return Array.isArray(j) ? j : [];
  } catch (e) { return []; }
}

// ============================================================
// PROGRESSI (allenamenti completati): salvati anche su Supabase / tab "Risultati"
// ============================================================
function normNomeP(s) { return (s || "").toString().trim().toLowerCase().replace(/\s+/g, " "); }

// righe grezze del tab "Risultati" (in ordine cronologico) -> [{Cliente, Blocco, Giorno, Sessioni:"1,2,3"}]
function riduciRisultati(rows, soloCliente) {
  const m = {};
  rows.forEach(r => {
    const cli = (r.Cliente || "").toString().trim();
    if (!cli || (soloCliente && normNomeP(cli) !== normNomeP(soloCliente))) return;
    const t = normNomeP(r.Tipo);
    const bl = parseBloccoNum(String(r.Blocco || ""));
    if (t === "azzeramento") {
      Object.keys(m).forEach(k => { if (k.startsWith(normNomeP(cli) + "|" + bl + "|")) delete m[k]; });
      return;
    }
    if (t !== "giorno completato" || !r.Giorno) return;
    const n = parseInt(((r.Commento || "").match(/\d+/) || [])[0], 10);
    if (!n) return;
    const k = normNomeP(cli) + "|" + bl + "|" + r.Giorno;
    if (!m[k]) m[k] = { Cliente: cli, Blocco: String(bl), Giorno: r.Giorno, set: new Set() };
    m[k].set.add(n);
  });
  return Object.keys(m).map(k => ({ Cliente: m[k].Cliente, Blocco: m[k].Blocco, Giorno: m[k].Giorno,
    Sessioni: [...m[k].set].sort((a, b) => a - b).join(",") }));
}

// Storico delle sedute concluse (kg, rep, fatica, commento) ricavato dalle righe "Allenamento" del tab "Risultati":
// le righe "Allenamento" prima di "Giorno completato (Allenamento N concluso)" appartengono alla seduta N.
function riduciStorico(rows, soloCliente) {
  const pend = {}, fatte = {};
  rows.forEach(r => {
    const cli = (r.Cliente || "").toString().trim();
    if (!cli || normNomeP(cli) !== normNomeP(soloCliente)) return;
    const t = normNomeP(r.Tipo);
    const bl = parseBloccoNum(String(r.Blocco || ""));
    const giorno = (r.Giorno || "").toString().trim();
    if (t === "azzeramento") {
      delete fatte[bl];
      Object.keys(pend).forEach(k => { if (k.startsWith(bl + "|")) delete pend[k]; });
      return;
    }
    const kg = bl + "|" + giorno;
    if (t === "allenamento") {
      (pend[kg] = pend[kg] || []).push({ Gruppo: r["Gruppo muscolare"] || "", Esercizio: r.Esercizio || "", Kg: r.Kg || "", Rep: r.Rep || "", Commento: r.Commento || "" });
      return;
    }
    if (t !== "giorno completato" || !giorno) return;
    const n = parseInt(((r.Commento || "").match(/\d+/) || [])[0], 10);
    if (!n) return;
    const righe = pend[kg] || [];
    delete pend[kg];
    fatte[bl] = fatte[bl] || [];
    righe.forEach(x => fatte[bl].push(Object.assign({ Blocco: String(bl), Giorno: giorno, Sessione: n }, x)));
  });
  return [].concat(...Object.values(fatte));
}

// Legge progressi e storico: prima da Supabase (veloce); se non ci sono, li ricostruisce dal tab "Risultati" di Google.
async function leggiProgressi() {
  const vuoto = { progressi: [], storico: [] };
  try {
    const [p, st] = await Promise.all([
      leggiChiaveSb("progressi", true),
      leggiChiaveSb("storico:" + normNomeP(clienteNome), true)
    ]);
    if (p && st) return { progressi: p, storico: st };
    const url = ARCHIVIO_CSV_URL.replace(/export\?.*$/, "gviz/tq?tqx=out:csv&sheet=Risultati");
    const rows = await Promise.race([fetchCsvGoogle(url), new Promise(res => setTimeout(() => res([]), 6000))]);
    return { progressi: p || riduciRisultati(rows, clienteNome), storico: st || riduciStorico(rows, clienteNome) };
  } catch (e) { return vuoto; }
}

// Ripristina sul telefono kg, rep, fatica e commento delle sedute gia' concluse (solo blocco attuale).
// Non sovrascrive mai quello che il telefono ha gia'.
function applicaStorico(righe) {
  try {
    (righe || []).forEach(r => {
      if (parseBloccoNum(String(r.Blocco || "")) !== currentBloccoNumero) return;
      const giorno = r.Giorno, gruppo = r.Gruppo || "", es = r.Esercizio || "", sess = parseInt(r.Sessione, 10);
      if (!giorno || !es || !sess) return;
      let nome = es, idx = -1;
      const parti = t => String(t || "").split("+").map(x => x.trim()).filter(Boolean);
      const par = eserciziTotali.find(x => x.Giorno === giorno && (x["Gruppo muscolare"] || "") === gruppo && parti(x.Esercizio).length > 1 && parti(x.Esercizio).some(sn => normNomeP(sn) === normNomeP(es)));
      if (par) { nome = par.Esercizio; idx = parti(par.Esercizio).findIndex(sn => normNomeP(sn) === normNomeP(es)); }
      const key = inKey(giorno + "|" + gruppo + "|" + nome + "|s" + sess);
      let o = {};
      try { o = JSON.parse(localStorage.getItem(key) || "{}"); } catch (e) {}
      const sfx = idx >= 0 ? "_" + idx : "";
      let cambiato = false;
      if (String(r.Rep || "") !== "" && !o["valori" + sfx]) { o["valori" + sfx] = String(r.Rep).split("-"); cambiato = true; }
      if (String(r.Kg || "") !== "" && !o["valoriKg" + sfx]) { o["valoriKg" + sfx] = String(r.Kg).split("-"); cambiato = true; }
      if (idx <= 0) {
        const m = String(r.Commento || "").match(/^Fatica:\s*(\d+)\/10\.\s?([\s\S]*)$/);
        const rpe = m ? parseInt(m[1], 10) : null;
        const com = m ? m[2] : String(r.Commento || "");
        if (rpe && o.rpe === undefined) { o.rpe = rpe; cambiato = true; }
        if (com && o.commento === undefined) { o.commento = com; cambiato = true; }
      }
      if (cambiato) localStorage.setItem(key, JSON.stringify(o));
    });
  } catch (e) {}
}

// Aggiunge ai progressi salvati sul telefono quelli ricostruiti (unione: non toglie mai nulla).
function applicaProgressi(righe) {
  try {
    (righe || []).forEach(r => {
      if (normNomeP(r.Cliente) !== normNomeP(clienteNome)) return;
      const bl = parseBloccoNum(String(r.Blocco || ""));
      // appena azzerato su questo telefono: non ricostruire per qualche minuto (il foglio si aggiorna con ritardo)
      const azz = parseInt(localStorage.getItem(storageKey("azz_" + bl)) || "0", 10);
      if (azz && Date.now() - azz < 5 * 60 * 1000) return;
      const dal = String(r.Sessioni || "").split(",").map(x => parseInt(x, 10)).filter(Boolean);
      const key = storageKey("sessioni_completate_" + bl + "_" + r.Giorno);
      let loc = [];
      try { loc = JSON.parse(localStorage.getItem(key) || "[]"); } catch (e) {}
      const unione = [...new Set([...loc, ...dal])].sort((a, b) => a - b);
      if (unione.length !== loc.length) localStorage.setItem(key, JSON.stringify(unione));
    });
  } catch (e) {}
}

async function fetchCsv(url) {
  const sb = await leggiSupabase(url);
  if (sb) return sb;
  return fetchCsvGoogle(url);
}

function fetchCsvGoogle(url) {
  const separatore = url.includes("?") ? "&" : "?";
  const urlFresca = url + separatore + "_=" + Date.now();
  return new Promise((resolve, reject) => {
    Papa.parse(urlFresca, {
      download: true,
      header: true,
      skipEmptyLines: true,
      complete: results => resolve(results.data),
      error: reject
    });
  });
}

// ============================================================
// ACCESSO (vedi provaAccesso() piu' in alto)
// ============================================================
// i dati inseriti negli allenamenti sono separati per blocco (il blocco 1 mantiene le chiavi di sempre)
function inKey(chiave, blocco) {
  const b = blocco || currentBloccoNumero;
  return storageKey("input_" + (b > 1 ? "b" + b + "_" : "") + chiave);
}
function storageKey(suffix) {
  return "gm_palestra_" + btoa(clienteCsvUrl).slice(0, 40) + "_" + suffix;
}

const FRASI_HOME = ["Scegli il tuo allenamento", "Pronto per allenarti?", "Che allenamento fai oggi?", "È ora di allenarsi", "Iniziamo!"];

function rigaCliente() {
  return clientiList.find(x => (x.Cliente || "").trim().toLowerCase() === (clienteNome || "").trim().toLowerCase());
}

function saluto() {
  const r = rigaCliente();
  const k = "gm_visto_" + ((r && r.Codice) ? String(r.Codice).trim() : (clienteNome || "").toLowerCase());
  let visto = false;
  try { visto = !!localStorage.getItem(k); localStorage.setItem(k, "1"); } catch (e) {}
  document.getElementById("home-saluto").textContent = visto ? "Bentornato" : "Benvenuto";
  document.getElementById("greeting-text").textContent = clienteNome ? String(clienteNome).trim().split(/\s+/)[0] : "";
  // frase casuale, mai la stessa due aperture di fila
  let ultima = -1;
  try { ultima = parseInt(localStorage.getItem("gm_ultima_frase"), 10); } catch (e) {}
  let i;
  do { i = Math.floor(Math.random() * FRASI_HOME.length); } while (i === ultima && FRASI_HOME.length > 1);
  try { localStorage.setItem("gm_ultima_frase", String(i)); } catch (e) {}
  document.getElementById("home-frase").textContent = FRASI_HOME[i];
}

function afterAccessGranted() {
  saluto();
  abilitaFunzionale();
  showScreen("screen-categorie");
}

// Allenamento funzionale: si sblocca con "Si" nella colonna "Funzionale" del foglio Clienti
function funzionaleAttivo() {
  const r = clientiList.find(x => (x.Cliente || "").trim().toLowerCase() === (clienteNome || "").trim().toLowerCase());
  const v = ((r && r.Funzionale) || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return v === "si" || v === "s" || v === "yes" || v === "x";
}
function trainerAttivo() {
  const r = clientiList.find(x => (x.Cliente || "").trim().toLowerCase() === (clienteNome || "").trim().toLowerCase());
  const v = ((r && r.Trainer) || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return v === "si" || v === "s" || v === "yes" || v === "x";
}
// permessi (Funzionale / Trainer): letti da Supabase per codice cliente; se non risponde, valgono le colonne del foglio
async function leggiPermessi() {
  const r = rigaCliente();
  const sheet = { funzionale: funzionaleAttivo(), trainer: trainerAttivo() };
  if (!r || !r.Codice || !supabaseAttivo()) return sheet;
  try {
    const res = await fetch(SUPABASE_URL.replace(/\/+$/, "") + "/rest/v1/rpc/gc_permessi", {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ p_codice: String(r.Codice).trim() })
    });
    if (!res.ok) return sheet;
    const j = await res.json();
    if (j && typeof j === "object") return { funzionale: !!j.funzionale, trainer: !!j.trainer };
  } catch (e) {}
  return sheet;
}
async function abilitaFunzionale() {
  const gest = document.getElementById("cat-gestione");
  const card = document.getElementById("cat-funzionale");
  const p = await leggiPermessi();
  if (gest) gest.style.display = p.trainer ? "" : "none";
  if (!card) return;
  const ok = p.funzionale;
  card.classList.toggle("disabled", !ok);
  card.classList.toggle("active", ok);
  if (ok) card.dataset.category = "funzionale"; else delete card.dataset.category;
}

// ============================================================
// BLOCCHI
// ============================================================
function parseBloccoNum(s) {
  const m = (s || "").match(/\d+/);
  return m ? parseInt(m[0]) : 1;
}

function caricoColumns(row) {
  return Object.keys(row)
    .map(k => {
      const m = k.match(/^Carico\s*(\d+)\s*sett/i);
      return m ? { n: parseInt(m[1]), key: k } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.n - b.n);
}

function caricoColonnaSessione(row, sessione) {
  const cols = caricoColumns(row);
  const trovata = cols.find(c => c.n === sessione);
  return trovata ? (row[trovata.key] || "").trim() : "";
}

function notaColonnaSessione(row, sessione) {
  const chiave = "Nota " + sessione + " sett";
  return (row[chiave] || "").toString().trim();
}

function estraiKgDaCarico(testo) {
  const str = (testo || "").toString().trim();
  if (!str || /test/i.test(str)) return "";
  const conUnita = str.match(/(\d+(?:[.,]\d+)?)\s*kg/i);
  if (conUnita) return conUnita[1].replace(",", ".");
  const soloNumero = str.match(/(\d+(?:[.,]\d+)?)/);
  return soloNumero ? soloNumero[1].replace(",", ".") : "";
}

function ultimoCarico(row) {
  const cols = caricoColumns(row);
  for (let i = cols.length - 1; i >= 0; i--) {
    const val = (row[cols[i].key] || "").trim();
    if (val && !/test/i.test(val)) return val;
  }
  return "";
}

function buildBlocchi() {
  const list = document.getElementById("blocchi-list");
  list.innerHTML = "";

  for (let i = 1; i <= currentBloccoNumero; i++) {
    const card = document.createElement("div");
    if (i < currentBloccoNumero) {
      card.className = "blocco-card completato";
      card.innerHTML = `
        <div style="flex:1;">
          <p class="blocco-nome">Blocco ${i}</p>
          <p class="blocco-stato">COMPLETATO</p>
        </div>
        <span class="blocco-check"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
      `;
      card.style.cursor = "pointer";
      card.addEventListener("click", () => apriBloccoLettura(i));
    } else {
      card.className = "blocco-card attivo";
      card.innerHTML = `
        <div style="flex:1;">
          <p class="blocco-nome">Blocco ${i}</p>
          <p class="blocco-stato">In corso</p>
        </div>
        <span>&#8250;</span>
      `;
      card.addEventListener("click", () => apriBlocco(i));
    }
    list.appendChild(card);
  }

  const prossimo = document.createElement("div");
  prossimo.className = "blocco-card bloccato";
  prossimo.innerHTML = `
    <div style="flex:1;">
      <p class="blocco-nome">Blocco ${currentBloccoNumero + 1}</p>
      <p class="blocco-stato">Si sblocca al completamento del Blocco ${currentBloccoNumero}</p>
    </div>
    <span style="font-size:16px;">&#128274;</span>
  `;
  list.appendChild(prossimo);
}

// ============================================================
// BLOCCHI COMPLETATI: SOLA LETTURA
// ============================================================
function escHtml(t) { return String(t == null ? "" : t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

function formattaSerie(r, tipoCorpo) {
  const kg = String(r.Kg || "").split("-").map(x => x.trim()).filter(x => x !== "");
  const rep = String(r.Rep || "").split("-").map(x => x.trim()).filter(x => x !== "");
  if (!tipoCorpo && kg.length && rep.length && kg.length === rep.length) {
    return rep.map((x, i) => escHtml(kg[i]) + " kg &times; " + escHtml(x)).join(" &middot; ");
  }
  const parti = [];
  if (!tipoCorpo && kg.length) parti.push(escHtml(kg.join(" - ")) + " kg");
  if (rep.length) parti.push(escHtml(rep.join(" - ")) + " rep");
  return parti.join(" &middot; ");
}

function apriBloccoLettura(numero) {
  const righeBlocco = eserciziTotali.filter(r => parseBloccoNum(r.Blocco) === numero)
    .sort((a, b) => (parseInt(a.Ordine) || 0) - (parseInt(b.Ordine) || 0));
  const sedute = (storicoCliente || []).filter(r => parseBloccoNum(String(r.Blocco || "")) === numero);
  document.getElementById("lettura-title").textContent = "Blocco " + numero;

  const giorniOrd = [];
  righeBlocco.forEach(r => { if (r.Giorno && !giorniOrd.includes(r.Giorno)) giorniOrd.push(r.Giorno); });
  sedute.forEach(r => { if (r.Giorno && !giorniOrd.includes(r.Giorno)) giorniOrd.push(r.Giorno); });

  let html = '<p class="lettura-nota">Blocco concluso: puoi rivedere quello che hai fatto, ma non modificarlo.</p>';
  if (!sedute.length) html += '<p class="lettura-vuoto">Non ci sono dati registrati per questo blocco.</p>';

  giorniOrd.forEach(giorno => {
    const sedGiorno = sedute.filter(r => r.Giorno === giorno);
    const nSedute = [...new Set(sedGiorno.map(r => parseInt(r.Sessione, 10)).filter(Boolean))].sort((a, b) => a - b);
    html += '<div class="lettura-giorno"><p class="lettura-giorno-titolo">' + escHtml(giorno) + '</p>';
    if (!nSedute.length) html += '<p class="lettura-vuoto">Nessun allenamento registrato.</p>';
    nSedute.forEach(n => {
      const righe = sedGiorno.filter(r => parseInt(r.Sessione, 10) === n);
      const ordine = nome => { const i = righeBlocco.findIndex(x => normNomeP(x.Esercizio) === normNomeP(nome)); return i < 0 ? 999 : i; };
      righe.sort((a, b) => ordine(a.Esercizio) - ordine(b.Esercizio));
      html += '<details class="lettura-seduta"><summary>Allenamento ' + n + '</summary>';
      righe.forEach(r => {
        const def = righeBlocco.find(x => normNomeP(x.Esercizio) === normNomeP(r.Esercizio));
        const corpo = def && String(def.Tipo || "").toLowerCase().includes("corpo");
        const m = String(r.Commento || "").match(/^Fatica:\s*(\d+)\/10\.\s?([\s\S]*)$/);
        const fatica = m ? m[1] : "";
        const com = m ? m[2] : String(r.Commento || "");
        html += '<div class="lettura-riga"><p class="lettura-es">' + escHtml(r.Esercizio) + '</p>' +
          '<p class="lettura-serie">' + (formattaSerie(r, corpo) || "&ndash;") + '</p>' +
          (fatica ? '<p class="lettura-extra">Fatica ' + escHtml(fatica) + '/10</p>' : "") +
          (com ? '<p class="lettura-extra">&ldquo;' + escHtml(com) + '&rdquo;</p>' : "") + '</div>';
      });
      html += '</details>';
    });
    html += '</div>';
  });
  document.getElementById("lettura-body").innerHTML = html;
  showScreen("screen-lettura");
}

function apriBlocco(numero) {
  esercizi = eserciziTotali.filter(r => parseBloccoNum(r.Blocco) === numero);
  document.getElementById("giorni-title").textContent = "Blocco " + numero;
  buildGiorni();
  showScreen("screen-giorni");
}

document.getElementById("reset-blocchi-btn").addEventListener("click", resetAllenamenti);

function resetAllenamenti() {
  const codice = prompt("Inserisci il codice per confermare il reset:");
  if (codice === null) return;
  if (codice.trim() !== "7858") {
    alert("Codice non corretto.");
    return;
  }
  if (!confirm("Sicuro di voler azzerare da 0 tutti gli allenamenti (rep, fatica, commenti) di questo blocco?")) return;

  const giorniBlocco = [...new Set(
    eserciziTotali.filter(r => parseBloccoNum(r.Blocco) === currentBloccoNumero).map(r => r.Giorno)
  )];
  giorniBlocco.forEach(g => localStorage.removeItem(sessioniCompletateKey(g)));

  // rimuovo tutte le chiavi di input (rep/fatica/commento) che appartengono
  // a uno di questi giorni, per qualunque gruppo/esercizio/sessione
  const daRimuovere = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(storageKey("input_"))) continue;
    const appartieneAlBlocco = giorniBlocco.some(g => k.startsWith(inKey(g + "|")));
    if (appartieneAlBlocco) daRimuovere.push(k);
  }
  daRimuovere.forEach(k => localStorage.removeItem(k));

  try { localStorage.setItem(storageKey("azz_" + currentBloccoNumero), String(Date.now())); } catch (e) {}
  try { codaScrivi(codaLeggi().filter(it => !(normNomeP(it.cliente) === normNomeP(clienteNome) && it.blocco === currentBloccoNumero))); } catch (e) {}
  inviaEvento({ tipo: "Azzeramento", blocco: currentBloccoNumero, commento: "Allenamenti azzerati" }, true);
  alert("Allenamenti azzerati completamente.");
  buildBlocchi();
}

// ============================================================
// NAVIGAZIONE SCHERMATE
// ============================================================
function showScreen(id) {
  document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
  document.getElementById(id).classList.add("active");
  if (id === "screen-dettaglio") window.scrollTo(0, 0);
  if (id === "screen-esercizi") { try { aggiornaStatiElenco(); } catch (e) {} }
}

document.addEventListener("click", e => {
  const back = e.target.closest("[data-back]");
  if (back) {
    const target = back.dataset.back;
    if (target === "screen-giorni") buildGiorni();
    if (target === "screen-sessioni" && currentGiorno) apriSessioni(currentGiorno);
    showScreen(target);
  }
  const catCard = e.target.closest(".category-card");
  if (catCard && catCard.dataset.category === "palestra") {
    buildBlocchi();
    showScreen("screen-blocchi");
  }
  if (catCard && catCard.dataset.category === "funzionale") {
    fzApri();
  }
});

// ============================================================
// GIORNI
// ============================================================
function sessioniCompletateKey(giorno) {
  return storageKey("sessioni_completate_" + currentBloccoNumero + "_" + giorno);
}
function getSessioniCompletate(giorno) {
  const raw = localStorage.getItem(sessioniCompletateKey(giorno));
  return raw ? JSON.parse(raw) : [];
}
function segnaSessioneCompletata(giorno, sessione) {
  const arr = getSessioniCompletate(giorno);
  if (!arr.includes(sessione)) {
    arr.push(sessione);
    localStorage.setItem(sessioniCompletateKey(giorno), JSON.stringify(arr));
  }
}

// durata di massima della seduta: serie x (ripetizioni x 4" + recupero) + 45" di cambio esercizio
function durataGiornoMin(rows) {
  const num = v => { const m = String(v == null ? "" : v).replace(",", ".").match(/\d+(\.\d+)?/); return m ? parseFloat(m[0]) : NaN; };
  const rec = v => {
    const t = String(v || "").trim(); if (!t) return 60;
    let m = t.match(/^(\d+)\s*'(?!')\s*(\d+)?/); if (m) return parseInt(m[1]) * 60 + (m[2] ? parseInt(m[2]) : 0);
    m = t.match(/^(\d+)\s*(''|"|s)/); if (m) return parseInt(m[1]);
    const n = num(t); return isNaN(n) ? 60 : (n >= 15 ? n : n * 60);
  };
  let sec = 0;
  rows.forEach(r => {
    if (!String(r.Esercizio || "").trim()) return;
    const s = num(r.Serie), serie = isNaN(s) ? 0 : s;
    if (/min/i.test(String(r.Rep || ""))) { const m = num(r.Rep); sec += (isNaN(m) ? 0 : m) * 60 * (serie || 1); return; }
    const t = String(r.Rep || "").replace(",", ".").match(/\d+(\.\d+)?/g), rp = t ? (t.length > 1 ? (parseFloat(t[0]) + parseFloat(t[1])) / 2 : parseFloat(t[0])) : 10;
    sec += serie * (rp * 4 + rec(r.Recupero)) + 45;
  });
  return Math.round(sec / 60);
}

const CHECK_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
// icone dei giorni: ordine casuale diverso a ogni apertura dell'app (uguale per tutta la sessione)
const ICONE_GIORNO = ["<svg viewBox=\"0 0 24 24\" width=\"24\" height=\"24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11\"/></svg>", "<svg viewBox=\"0 0 24 24\" width=\"24\" height=\"24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M8.5 8.5a3.5 3.5 0 0 1 7 0\"/><path d=\"M9 8.5C6 10 4.5 12.5 4.5 15a5 5 0 0 0 5 5h5a5 5 0 0 0 5-5c0-2.5-1.5-5-4.5-6.5\"/></svg>", "<svg viewBox=\"0 0 24 24\" width=\"24\" height=\"24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M13 2L4.5 13.5H11L10 22l9-12h-6.5z\"/></svg>", "<svg viewBox=\"0 0 24 24\" width=\"24\" height=\"24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 22c4 0 7-2.8 7-6.8 0-3.2-2-5.2-3.5-7-.4 1.8-1.5 2.8-2.5 3 .5-3.5-.5-6.5-4-9.2C9.5 6 5 9.5 5 15.2 5 19.2 8 22 12 22z\"/></svg>", "<svg viewBox=\"0 0 24 24\" width=\"24\" height=\"24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M9.5 2.5h5v3h-5z\"/><path d=\"M8 5.5h8a1 1 0 0 1 1 1V8l-1 1.5V20a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V9.5L7 8V6.5a1 1 0 0 1 1-1z\"/><path d=\"M8 14c1.3-1 2.7 1 4 0s2.7-1 4 0\"/></svg>", "<svg viewBox=\"0 0 24 24\" width=\"24\" height=\"24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"13.5\" r=\"7.5\"/><path d=\"M12 13.5V9M9.5 2.5h5M12 2.5v3M19 6l1.5-1.5\"/></svg>", "<svg viewBox=\"0 0 24 24\" width=\"24\" height=\"24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 20.5s-8-4.8-8-10.5a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.7-8 10.5-8 10.5z\"/><path d=\"M6.5 12h3l1.5-2.5 2 5 1.5-2.5h3\"/></svg>"];
const ORDINE_ICONE = ICONE_GIORNO.map((_, i) => i).sort(() => Math.random() - 0.5);
function iconaGiorno(idx) { return ICONE_GIORNO[ORDINE_ICONE[idx % ICONE_GIORNO.length]]; }

function buildGiorni() {
  giorni = [];
  esercizi.forEach(r => {
    if (r.Giorno && !giorni.includes(r.Giorno)) giorni.push(r.Giorno);
  });

  const dati = giorni.map(giorno => {
    const rows = esercizi.filter(r => r.Giorno === giorno);
    const gruppi = [...new Set(rows.map(r => r["Gruppo muscolare"]).filter(Boolean))];
    const totale = rows.length ? Math.max(1, caricoColumns(rows[0]).length) : 0;
    const completate = getSessioniCompletate(giorno).length;
    const percentuale = totale > 0 ? Math.min(100, Math.round((completate / totale) * 100)) : 0;
    return { giorno, gruppi, rowsCount: rows.length, totale, completate, percentuale, durata: durataGiornoMin(rows) };
  });

  // il "prossimo" e' quello non ancora completato al 100% con meno allenamenti fatti,
  // a parita' vince l'ordine alfabetico del nome del giorno
  const candidati = dati.filter(d => d.totale > 0 && d.percentuale < 100);
  candidati.sort((a, b) => a.completate - b.completate || a.giorno.localeCompare(b.giorno));
  const prossimoGiorno = candidati.length ? candidati[0].giorno : null;

  const list = document.getElementById("day-list");
  list.innerHTML = "";
  dati.forEach((d, idx) => {
    const completato = d.totale > 0 && d.percentuale >= 100;
    const evidenziato = d.giorno === prossimoGiorno;

    const card = document.createElement("div");
    card.className = "day-card" + (evidenziato ? " day-card-next" : "");
    card.innerHTML = `
      <div class="day-card-top">
        <div class="day-icon-box${completato ? " completato" : ""}">${completato ? CHECK_SVG : iconaGiorno(idx)}</div>
        <div class="day-info">
          <p class="day-name">${d.giorno}${evidenziato ? '<span class="next-badge">Prossimo</span>' : ""}</p>
          <p class="day-sub">${d.totale > 0 ? d.completate + " di " + d.totale + " allenamenti" : d.rowsCount + " esercizi"}${d.durata > 0 ? " · circa " + d.durata + " min" : ""}</p>
        </div>
        <span class="day-arrow">&#8250;</span>
      </div>
      ${d.totale > 0 ? `<div class="day-progress"><div class="day-progress-fill" style="width:${d.percentuale}%;"></div></div>` : ""}
    `;
    card.addEventListener("click", () => apriSessioni(d.giorno));
    list.appendChild(card);
  });
}

function apriSessioni(giorno) {
  currentGiorno = giorno;
  const rows = esercizi.filter(r => r.Giorno === giorno);
  const totale = rows.length ? Math.max(1, caricoColumns(rows[0]).length) : 1;
  const completate = getSessioniCompletate(giorno);

  document.getElementById("sessioni-title").textContent = giorno;
  const list = document.getElementById("sessioni-list");
  list.innerHTML = "";

  let prossimaSessione = null;
  for (let i = 1; i <= totale; i++) {
    if (!completate.includes(i)) { prossimaSessione = i; break; }
  }

  for (let i = 1; i <= totale; i++) {
    const fatto = completate.includes(i);
    const evidenziato = i === prossimaSessione;
    const card = document.createElement("div");
    card.className = "day-card" + (evidenziato ? " day-card-next" : "");
    card.innerHTML = `
      <div class="day-card-top">
        <div class="day-icon-box${fatto ? " completato" : ""}">${fatto ? CHECK_SVG : i}</div>
        <div class="day-info">
          <p class="day-name">Allenamento ${i}${evidenziato ? '<span class="next-badge">Oggi</span>' : ""}</p>
          <p class="day-sub">${fatto ? "Completato" : "Da fare"}</p>
        </div>
        <span class="day-arrow">&#8250;</span>
      </div>
    `;
    card.addEventListener("click", () => {
      currentSessione = i;
      openGiorno(giorno);
    });
    list.appendChild(card);
  }

  showScreen("screen-sessioni");
}

// foto di intestazione: prima cerca su Supabase (esercizi/gruppi/<gruppo>.jpg), poi l'eventuale link nel foglio
const _fotoGruppoCache = {};
function slugGruppo(nome) {
  return String(nome || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
function candidatiFotoGruppo(gruppo) {
  const lista = [];
  if (supabaseAttivo()) {
    const base = SUPABASE_URL.replace(/\/+$/, "") + "/storage/v1/object/public/esercizi/gruppi/" + slugGruppo(gruppo);
    ["jpg", "jpeg", "png", "webp"].forEach(e => lista.push(base + "." + e));
  }
  const foglio = (fotoGruppi[gruppo] || "").trim();
  if (foglio && !foglio.includes("LINK_FOTO_DRIVE")) lista.push(foglio);
  return lista;
}
function provaImmagine(url) {
  return new Promise(res => { const im = new Image(); im.onload = () => res(true); im.onerror = () => res(false); im.src = url; });
}
async function trovaFotoGruppo(gruppo) {
  if (_fotoGruppoCache[gruppo] !== undefined) return _fotoGruppoCache[gruppo];
  let trovata = "";
  for (const url of candidatiFotoGruppo(gruppo)) {
    if (await provaImmagine(url)) { trovata = url; break; }
  }
  _fotoGruppoCache[gruppo] = trovata;
  return trovata;
}
async function caricaFotoGruppo(gruppo, header) {
  const url = await trovaFotoGruppo(gruppo);
  if (url && currentGiorno && document.getElementById("day-header") === header) {
    header.style.backgroundImage = `linear-gradient(rgba(0,0,0,0.25), rgba(0,0,0,0.35)), url('${url}')`;
  }
}

function openGiorno(giorno) {
  currentGiorno = giorno;
  const rows = esercizi.filter(r => r.Giorno === giorno)
    .sort((a, b) => (parseInt(a.Ordine) || 0) - (parseInt(b.Ordine) || 0));

  const gruppi = [];
  const conteggi = {};
  rows.forEach(r => {
    const g = r["Gruppo muscolare"];
    if (!g) return;
    if (!gruppi.includes(g)) gruppi.push(g);
    conteggi[g] = (conteggi[g] || 0) + 1;
  });
  const gruppiPrincipali = gruppi.slice().sort((a, b) => conteggi[b] - conteggi[a]).slice(0, 2);

  document.getElementById("day-header-title").textContent = giorno;
  document.getElementById("day-header-sessione").textContent = "Allenamento " + currentSessione;
  const chipRow = document.getElementById("day-chips");
  chipRow.innerHTML = gruppiPrincipali.map(g => `<span class="chip">${g}</span>`).join("");

  const primoGruppo = gruppiPrincipali[0];
  const header = document.getElementById("day-header");
  header.style.backgroundImage = "";
  if (primoGruppo) caricaFotoGruppo(primoGruppo, header);

  renderElencoEsercizi(giorno);
  document.getElementById("concludi-btn").onclick = () => concludiAllenamento(giorno);
  showScreen("screen-esercizi");
}

function getSavedInputRefs(giorno, gruppo, esercizio, campo) {
  const chiave = giorno + "|" + gruppo + "|" + esercizio + "|s" + currentSessione;
  const saved = localStorage.getItem(inKey(chiave));
  if (!saved) return null;
  return JSON.parse(saved)[campo];
}

function calcolaProgressione(ex, ultimoValore, ultimaRep, rpe) {
  const tipo = (ex.Tipo || "pesi").toLowerCase();
  const passo = parseFloat((ex.Passo || "").toString().replace(",", ".")) || 1;
  const repObiettivo = parseFloat((("" + (ex.Rep || "")).match(/(\d+(?:[.,]\d+)?)/) || [])[1]) || 0;

  if (!repObiettivo || isNaN(ultimaRep)) return null;

  let esito = "mantieni";
  let nota = "";
  const percentuale = ultimaRep / repObiettivo;

  if (percentuale < 0.4) {
    esito = "diminuisci";
  } else if (ultimaRep < repObiettivo) {
    esito = "mantieni";
    nota = "Obiettivo: completa tutte le rep previste";
  } else if (rpe !== null && rpe !== undefined && rpe <= 7) {
    esito = "aumenta";
  }

  if (tipo.includes("corpo")) {
    let nuovoTarget = repObiettivo;
    if (esito === "aumenta") nuovoTarget = repObiettivo + passo;
    if (esito === "diminuisci") nuovoTarget = Math.max(passo, repObiettivo - passo);
    return { nuovoCarico: Math.round(nuovoTarget), nota };
  } else {
    if (isNaN(ultimoValore) || !ultimoValore) return null;
    let nuovoKg = ultimoValore;
    if (esito === "aumenta") nuovoKg = ultimoValore + passo;
    if (esito === "diminuisci") nuovoKg = Math.max(passo, ultimoValore - passo);
    nuovoKg = Math.round(nuovoKg / passo) * passo;
    return { nuovoCarico: nuovoKg, nota };
  }
}

function concludiAllenamento(giorno) {
  codaBatch = [];
  const flat = listaFlatGiorno(giorno);

  flat.forEach(item => {
    const subNomi = item.nome.split("+").map(s => s.trim()).filter(Boolean);
    const commento = getSavedInputRefs(giorno, item.gruppo, item.nome, "commento") || "";
    const rpe = getSavedInputRefs(giorno, item.gruppo, item.nome, "rpe");
    const commentoCompleto = (rpe ? "Fatica: " + rpe + "/10. " : "") + commento;
    const tipo = (item.ex.Tipo || "pesi").toLowerCase();

    if (subNomi.length > 1) {
      // super-set / tri-set: un invio per ciascun esercizio, stesso commento/fatica condivisi
      subNomi.forEach((subNome, idx) => {
        const valori = getSavedInputRefs(giorno, item.gruppo, item.nome, "valori_" + idx) || [];
        const valoriKg = getSavedInputRefs(giorno, item.gruppo, item.nome, "valoriKg_" + idx) || [];
        const haDati = valori.some(v => v) || (idx === 0 && (rpe || (commento && commento.trim())));
        if (!haDati) return;

        const kgCompilati = valoriKg.some(v => v && v.trim() !== "");
        const kg = kgCompilati ? valoriKg.join("-") : "";
        const rep = valori.join("-");

        inviaEvento({
          tipo: "Allenamento",
          blocco: currentBloccoNumero,
          giorno: giorno,
          gruppoMuscolare: item.gruppo,
          esercizio: subNome,
          serieRipetizioni: (item.ex.Serie || "") + "x" + (item.ex.Rep || ""),
          kg, rep,
          commento: idx === 0 ? commentoCompleto : ("Parte di super-set/tri-set con: " + subNomi.filter((n, i2) => i2 !== idx).join(", "))
        });
      });
      return;
    }

    const valori = getSavedInputRefs(giorno, item.gruppo, item.nome, "valori") || [];
    const valoriKg = getSavedInputRefs(giorno, item.gruppo, item.nome, "valoriKg") || [];

    const haDati = valori.some(v => v) || rpe || (commento && commento.trim());
    if (!haDati) return;

    let kg = "", rep = "";
    if (tipo.includes("corpo")) {
      rep = valori.join("-");
    } else {
      const kgCompilati = valoriKg.some(v => v && v.trim() !== "");
      kg = kgCompilati ? valoriKg.join("-") : (caricoColonnaSessione(item.ex, currentSessione) || ultimoCarico(item.ex) || "");
      rep = valori.join("-");
    }

    // progressione automatica (solo esercizi singoli, non super-set/tri-set)
    const ultimaRep = parseFloat(valori[valori.length - 1]);
    const ultimoValore = tipo.includes("corpo") ? ultimaRep : parseFloat(valoriKg[valoriKg.length - 1]);
    const rpeNum = rpe ? parseInt(rpe) : null;
    const progressione = calcolaProgressione(item.ex, ultimoValore, ultimaRep, rpeNum);

    const eventoDati = {
      tipo: "Allenamento",
      blocco: currentBloccoNumero,
      giorno: giorno,
      gruppoMuscolare: item.gruppo,
      esercizio: item.nome,
      serieRipetizioni: (item.ex.Serie || "") + "x" + (item.ex.Rep || ""),
      kg, rep,
      commento: commentoCompleto
    };
    if (progressione) {
      eventoDati.prossimaSessione = currentSessione + 1;
      eventoDati.nuovoCarico = progressione.nuovoCarico;
      eventoDati.notaProssima = progressione.nota;
    }

    inviaEvento(eventoDati);
  });

  segnaSessioneCompletata(giorno, currentSessione);
  inviaEvento({
    tipo: "Giorno completato",
    blocco: currentBloccoNumero,
    giorno: giorno,
    commento: "Allenamento " + currentSessione + " concluso"
  });

  // un'unica richiesta con tutte le righe, "Giorno completato" per ultima (ordine garantito, niente righe perse)
  const eventiBatch = codaBatch;
  codaBatch = null;
  inviaBatch(eventiBatch, giorno, currentSessione);

  mostraCongratulazioni(giorno);
}

function statisticheBlocco() {
  const giorniBlocco = [...new Set(esercizi.map(r => r.Giorno))];
  let totale = 0, completate = 0;
  giorniBlocco.forEach(g => {
    const rows = esercizi.filter(r => r.Giorno === g);
    const t = rows.length ? Math.max(1, caricoColumns(rows[0]).length) : 0;
    totale += t;
    completate += getSessioniCompletate(g).length;
  });
  const percentuale = totale > 0 ? Math.round((completate / totale) * 100) : 0;
  return { totale, completate, percentuale };
}

function mostraCongratulazioni(giorno) {
  const stats = statisticheBlocco();
  const primoNome = clienteNome ? clienteNome.trim().split(" ")[0] : "";

  document.getElementById("congrats-titolo").textContent = "Ottimo lavoro" + (primoNome ? " " + primoNome : "") + "!";
  document.getElementById("congrats-sottotitolo").textContent = "Hai concluso l'allenamento n\u00b0" + currentSessione + " del " + giorno;
  document.getElementById("congrats-stat1").textContent = stats.completate + " di " + stats.totale;
  document.getElementById("congrats-stat2").textContent = stats.percentuale + "%";

  showScreen("screen-congratulazioni");
}

document.getElementById("congrats-avanti-btn").addEventListener("click", () => {
  buildGiorni();
  showScreen("screen-giorni");
});

// ============================================================
// GRUPPI ED ESERCIZI (con modalità modifica)
// ============================================================
function chiaveEsercizio(giorno, gruppo, nome) {
  return giorno + "|" + gruppo + "|" + nome;
}

function isRimosso(chiave) {
  return !!(editState.removed && editState.removed[chiave]);
}

function renderElencoEsercizi(giorno) {
  const container = document.getElementById("exercise-groups");
  container.innerHTML = "";

  const header = document.createElement("div");
  header.className = "group-header";
  header.innerHTML = `<p class="group-name">Esercizi</p><span class="group-toggle" id="modifica-toggle">Modifica</span>`;
  container.appendChild(header);

  const listWrap = document.createElement("div");
  container.appendChild(listWrap);

  let editMode = false;

  function draw() {
    listWrap.innerHTML = "";
    header.querySelector("#modifica-toggle").textContent = editMode ? "Fatto" : "Modifica";

    const originali = esercizi.filter(r => r.Giorno === giorno);
    const aggiunti = Object.values(editState.added || {}).filter(a => a.giorno === giorno);
    let elenco = [];

    originali.forEach(ex => {
      const chiave = chiaveEsercizio(giorno, ex["Gruppo muscolare"], ex.Esercizio);
      if (isRimosso(chiave)) return;
      elenco.push({ ex, gruppo: ex["Gruppo muscolare"], chiave, bloccato: ex.Bloccato === "si", ordine: parseInt(ex.Ordine) || 0 });
    });
    aggiunti.forEach(agg => {
      const chiave = chiaveEsercizio(giorno, agg.gruppo, agg.esercizio);
      elenco.push({ ex: agg, gruppo: agg.gruppo, chiave, bloccato: false, ordine: parseInt(agg.Ordine) || 0 });
    });
    elenco.sort((a, b) => a.ordine - b.ordine);

    elenco.forEach(item => {
      listWrap.appendChild(renderRigaEsercizio(item.ex, giorno, item.gruppo, item.chiave, item.bloccato, editMode, draw));
    });
  }

  header.querySelector("#modifica-toggle").addEventListener("click", () => {
    editMode = !editMode;
    draw();
  });

  draw();
}

// V verde se tutte le serie dell'esercizio hanno kg e rep (solo rep per il corpo libero), X rossa se manca qualcosa
function statoEsercizio(ex, giorno, gruppo) {
  const nome = ex.Esercizio || ex.esercizio || "";
  let obj = {};
  try { obj = JSON.parse(localStorage.getItem(inKey(giorno + "|" + gruppo + "|" + nome + "|s" + currentSessione)) || "{}") || {}; } catch (e) {}
  const rep = obj.valori || [], kg = obj.valoriKg || [];
  const tipo = String(ex.Tipo || "pesi").toLowerCase();
  const corpo = tipo.includes("corpo");
  const pieno = v => v !== undefined && v !== null && String(v).trim() !== "";
  if (String(ex["Prog test"] || "").trim() && !corpo && currentSessione === 1) return pieno(kg[0]);
  const n = parseInt(ex.Serie) || 1;
  for (let i = 0; i < n; i++) {
    if (!pieno(rep[i])) return false;
    if (!corpo && !pieno(kg[i])) return false;
  }
  return true;
}
function aggiornaStatoRiga(row) {
  const el = row.querySelector(".ex-stato");
  if (!el || !row._stato) return;
  let ok = false;
  try { ok = row._stato(); } catch (e) {}
  el.textContent = ok ? "\u2713" : "\u2715";
  el.className = "ex-stato " + (ok ? "ok" : "no");
}
function aggiornaStatiElenco() {
  document.querySelectorAll("#exercise-groups .exercise-row").forEach(aggiornaStatoRiga);
}

function renderRigaEsercizio(ex, giorno, gruppo, chiave, bloccato, editMode, onChange) {
  const row = document.createElement("div");
  row.className = "exercise-row";
  const nome = ex.Esercizio || ex.esercizio;
  const variante = ex.Variante ? ` (${ex.Variante})` : "";
  const serie = ex.Serie, rip = ex.Rep;

  let iconsHtml;
  if (!editMode) {
    iconsHtml = `<span class="ex-stato"></span>`;
  } else if (bloccato) {
    iconsHtml = `<div class="edit-icons"><span class="icon-btn icon-lock-sm">&#128274;</span></div>`;
  } else {
    iconsHtml = `<div class="edit-icons">
      <span class="icon-btn icon-replace" data-action="sostituisci">&#8635;</span>
    </div>`;
  }

  row.innerHTML = `
    <p class="exercise-name">${nome}${variante}</p>
    <span class="exercise-sub">${serie} x ${rip}</span>
    ${iconsHtml}
  `;

  if (!editMode) {
    row._stato = () => statoEsercizio(ex, giorno, gruppo);
    aggiornaStatoRiga(row);
    row.addEventListener("click", () => apriDettaglio(ex, giorno, gruppo));
  } else if (!bloccato) {
    row.querySelector('[data-action="sostituisci"]').addEventListener("click", ev => {
      ev.stopPropagation();
      sostituisciEsercizio(giorno, gruppo, ex, nome);
      onChange();
    });
  }

  return row;
}

// ============================================================
// MODIFICHE (sostituisci / togli / aggiungi) - salvate in locale
// ============================================================
function loadEditState() {
  const saved = localStorage.getItem(storageKey("modifiche"));
  editState = saved ? JSON.parse(saved) : { removed: {}, added: {} };
}
function saveEditState() {
  localStorage.setItem(storageKey("modifiche"), JSON.stringify(editState));
}

function togliEsercizio(giorno, gruppo, nome, ex) {
  const chiave = chiaveEsercizio(giorno, gruppo, nome);
  editState.removed[chiave] = true;
  saveEditState();
  inviaModifica(giorno, gruppo, nome, "Rimosso dalla scheda");
}

function sostituisciEsercizio(giorno, gruppo, ex, nomeOriginale) {
  const info = archivio[nomeOriginale.trim()];
  const alternative = info ? info.alternative : [];
  if (alternative.length === 0) {
    alert("Nessuna alternativa disponibile per questo esercizio.");
    return;
  }
  const scelta = prompt("Sostituisci con:\n" + alternative.map((a, i) => (i + 1) + ") " + a).join("\n") + "\n\nScrivi il numero:");
  const idx = parseInt(scelta) - 1;
  if (isNaN(idx) || !alternative[idx]) return;
  const nuovo = alternative[idx];

  editState.removed[chiaveEsercizio(giorno, gruppo, nomeOriginale)] = true;
  editState.added[chiaveEsercizio(giorno, gruppo, nuovo)] = {
    esercizio: nuovo, giorno, gruppo,
    Serie: ex.Serie, Rep: ex.Rep, Recupero: ex.Recupero, Tipo: ex.Tipo, Ordine: ex.Ordine
  };
  saveEditState();
  inviaModifica(giorno, gruppo, nomeOriginale, "Sostituito con: " + nuovo);
}

// ============================================================
// DETTAGLIO ESERCIZIO
// ============================================================
function parseRecuperoSecondi(testo) {
  const str = (testo || "").toString().trim();
  if (!str) return 0;
  const m = str.match(/(\d+(?:[.,]\d+)?)\s*('{1,2})/);
  if (m) {
    const num = parseFloat(m[1].replace(",", "."));
    return m[2] === "'" ? Math.round(num * 60) : Math.round(num);
  }
  const soloNumero = str.match(/\d+/);
  return soloNumero ? parseInt(soloNumero[0]) : 0;
}

// la cornice delle immagini prende le proporzioni della prima foto (senza tagliarla)
function aggiornaRapporto(img) {
  const box = img.closest(".img-pair");
  if (!box || box.dataset.r || !img.naturalWidth) return;
  box.dataset.r = "1";
  box.style.setProperty("--r", Math.min(1.4, Math.max(0.45, img.naturalWidth / img.naturalHeight)));
}

// ============================================================
// VIDEO ESERCIZIO (finestra grande)
// ============================================================
function idYoutube(url) {
  const m = String(url || "").match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/))([A-Za-z0-9_-]{11})/);
  return m ? m[1] : "";
}

function apriVideo(url, titolo) {
  const ov = document.getElementById("video-overlay");
  const box = document.getElementById("video-overlay-box");
  if (!ov || !box) return;
  const id = idYoutube(url);
  const verticale = /youtube\.com\/shorts\//.test(url);
  box.className = "video-overlay-box" + (verticale ? " verticale" : "");
  if (id) {
    box.innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0&playsinline=1&modestbranding=1" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>';
  } else if (/\.(mp4|webm|mov)(\?|$)/i.test(url)) {
    box.innerHTML = '<video src="' + escHtml(url) + '" controls autoplay playsinline></video>';
  } else {
    box.innerHTML = '<iframe src="' + escHtml(toEmbedUrl(url)) + '" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>';
  }
  document.getElementById("video-overlay-titolo").textContent = titolo || "";
  ov.classList.add("aperto");
}

function chiudiVideo() {
  const ov = document.getElementById("video-overlay");
  if (!ov) return;
  ov.classList.remove("aperto");
  document.getElementById("video-overlay-box").innerHTML = "";   // ferma la riproduzione
}
document.addEventListener("click", e => {
  if (e.target.closest("#video-overlay-chiudi") || e.target.id === "video-overlay") chiudiVideo();
});
document.addEventListener("keydown", e => { if (e.key === "Escape") chiudiVideo(); });

const VIDEO_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="19" height="14" rx="3.5"/><path d="M10 9.2v5.6l4.8-2.8z" fill="#fff"/></svg>';
const CLOCK_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5V9M9.5 2.5h5"/></svg>';

function apriDettaglio(ex, giorno, gruppo) {
  const nomeGrezzo = ex.Esercizio || ex.esercizio;
  const subNomi = nomeGrezzo.split("+").map(s => s.trim()).filter(Boolean);
  const isTecnica = subNomi.length > 1;

  const caricoPrevisto = caricoColonnaSessione(ex, currentSessione) || ultimoCarico(ex);

  currentDettaglio = {
    giorno, gruppo, esercizio: nomeGrezzo,
    serie: parseInt(ex.Serie) || 1,
    ripetizioni: ex.Rep,
    progTest: (ex["Prog test"] || "").trim(),
    progNota1: (ex["Prog nota 1"] || "").trim(),
    recupero: parseRecuperoSecondi(ex.Recupero),
    tipo: (ex.Tipo || "pesi").toLowerCase(),
    caricoPrevisto,
    isTecnica,
    subNomi,
    valori: []
  };

  document.getElementById("detail-name-top").textContent = isTecnica ? "Esercizi" : (gruppo || nomeGrezzo);
  document.getElementById("dett-hero").style.display = isTecnica ? "none" : "block";
  // posizione dell'esercizio nell'allenamento: "2 di 7" + barra di completamento
  try {
    const flatPos = listaFlatGiorno(giorno);
    const iPos = flatPos.findIndex(it => it.gruppo === gruppo && (it.nome === nomeGrezzo || it.nome === (ex.Esercizio || "")));
    const posEl = document.getElementById("dett-pos"), fillEl = document.getElementById("dett-progress-fill");
    if (iPos >= 0 && flatPos.length) {
      posEl.textContent = (iPos + 1) + " di " + flatPos.length;
      fillEl.style.width = Math.round(((iPos + 1) / flatPos.length) * 100) + "%";
    } else { posEl.textContent = ""; fillEl.style.width = "0%"; }
  } catch (e) {}

  // immagini di partenza e arrivo (dall'archivio, una volta per esercizio); se mancano, eventuale video
  const infoPrimo = archivio[subNomi[0].trim()] || { video: "", descrizione: "" };
  const box = document.getElementById("video-box");
  const imgs = [[infoPrimo.img1, "Partenza"], [infoPrimo.img2, "Arrivo"]].filter(x => x[0]);
  const video = (ex.Video || "").trim() || infoPrimo.video;
  delete box.dataset.r; box.style.removeProperty("--r");
  if (imgs.length) {
    box.className = "img-pair" + (imgs.length === 1 ? " uno" : "");
    box.innerHTML = imgs.map(x => '<figure><img src="' + fzImg(x[0]).replace(/"/g, "&quot;") + '" alt="" onload="aggiornaRapporto(this)"><figcaption>' + x[1] + '</figcaption></figure>').join("");
  } else {   // il video, se c'e', si apre dal pulsante "Guarda il video"
    box.className = "";
    box.innerHTML = "";
  }

  // pulsante/i "Guarda il video" (finestra grande); per i super-set uno per ciascun esercizio
  const wrapVid = document.getElementById("video-btns");
  if (wrapVid) {
    wrapVid.innerHTML = "";
    const elenco = subNomi.map((n, i) => ({
      nome: n,
      url: ((i === 0 && (ex.Video || "").trim()) || (archivio[n.trim()] || {}).video || "").trim()
    })).filter(x => x.url);
    elenco.forEach(x => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn-video";
      b.innerHTML = VIDEO_SVG + "<span>" + (subNomi.length > 1 ? "Video: " + escHtml(x.nome) : "Guarda il video") + "</span>";
      b.addEventListener("click", () => apriVideo(x.url, x.nome));
      wrapVid.appendChild(b);
    });
  }

  const chip = document.getElementById("chip-tecnica");
  if (isTecnica) {
    chip.style.display = "inline-block";
    chip.textContent = subNomi.length === 2 ? "Super-set" : "Tri-set";
  } else {
    chip.style.display = "none";
  }

  document.getElementById("single-exercise-body").style.display = isTecnica ? "none" : "block";
  document.getElementById("superset-body").style.display = isTecnica ? "block" : "none";

  if (!isTecnica) {
    const info = infoPrimo;
    const variante = ex.Variante ? " (" + ex.Variante + ")" : "";
    document.getElementById("detail-name").textContent = nomeGrezzo + variante;
    document.getElementById("desc-text").textContent = info.descrizione || "Nessuna descrizione disponibile.";
    document.getElementById("desc-text").style.display = "none";
    document.getElementById("desc-chevron").classList.remove("open");
    const progSchema = (ex.ProgSchema || "").trim();
    const recTxt = (ex.Recupero || "").trim() || (currentDettaglio.recupero + "''");
    const stat = (l, v, cls) => '<div class="hs' + (cls ? " " + cls : "") + '"><span class="hs-l">' + l + '</span><b class="hs-v">' + escHtml(String(v)) + "</b></div>";
    document.getElementById("dett-hero-stats").innerHTML = progSchema
      ? stat("Progressione", progSchema.replace(/\s*→\s*/, " → "), "hs-prog") + stat("Recupero", recTxt)
      : stat("Serie", currentDettaglio.serie) + stat("Rep", currentDettaglio.ripetizioni) + stat("Recupero", recTxt);

    const nota = notaColonnaSessione(ex, currentSessione);
    const notaBanner = document.getElementById("nota-banner");
    if (nota) {
      notaBanner.textContent = nota;
      notaBanner.style.display = "block";
    } else {
      notaBanner.style.display = "none";
    }

    const progBox = document.getElementById("prog-box");
    const progTxt = (ex.Progressione || "").trim();
    if (progTxt) {
      const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
      const notaProg = (ex["Prog nota " + currentSessione] || "").trim();
      const inTest = currentDettaglio.progTest && currentSessione === 1; // nel test il testo e' gia' mostrato in grande
      progBox.innerHTML =
        '<div class="prog-toggle"><span class="prog-title">Progressione da seguire</span><span class="chevron"></span></div>' +
        '<div class="prog-body" style="display:none;">' + esc(progTxt) +
        (notaProg && !inTest ? '<div class="prog-oggi"><b>Allenamento ' + currentSessione + '</b><br>' + esc(notaProg) + "</div>" : "") +
        "</div>";
      progBox.querySelector(".prog-toggle").addEventListener("click", () => {
        const body = progBox.querySelector(".prog-body"), chev = progBox.querySelector(".chevron");
        const open = body.style.display !== "none";
        body.style.display = open ? "none" : "block";
        chev.classList.toggle("open", !open);
      });
      progBox.style.display = inTest ? "none" : "block"; // nel test (allenamento 1) il box non serve
    } else {
      progBox.style.display = "none";
    }

    renderSetsInputs();
  } else {
    renderSuperset();
  }

  setupRecTimer(currentDettaglio.recupero);

  const commentoPrec = currentSessione > 1 ? getSavedInputSessione(currentSessione - 1, "commento") : null;
  document.getElementById("prev-comment-text").textContent = (commentoPrec && commentoPrec.trim()) ? commentoPrec.trim() : "-";

  showScreen("screen-dettaglio");
}

function kgPerSottoEsercizio(caricoPrevisto, subNomi) {
  const parti = (caricoPrevisto || "").split("+").map(s => s.trim());
  if (parti.length === subNomi.length) {
    return parti.map(estraiKgDaCarico);
  }
  const kgUnico = estraiKgDaCarico(caricoPrevisto);
  return subNomi.map(() => kgUnico);
}

function renderSuperset() {
  const dett = currentDettaglio;
  const container = document.getElementById("superset-body");
  container.innerHTML = "";
  const kgSuggeriti = kgPerSottoEsercizio(dett.caricoPrevisto, dett.subNomi);

  dett.subNomi.forEach((subNome, idx) => {
    const savedRep = getSavedInput("valori_" + idx) || [];
    const savedKg = getSavedInput("valoriKg_" + idx) || [];
    const kgSuggerito = kgSuggeriti[idx] || "";

    const block = document.createElement("div");
    block.className = "superset-block";
    const descrizione = (archivio[subNome.trim()] && archivio[subNome.trim()].descrizione) || "Nessuna descrizione disponibile.";
    let righeHtml = "";
    for (let i = 1; i <= dett.serie; i++) {
      const valoreRep = savedRep[i - 1] || "";
      const valoreKg = savedKg[i - 1] !== undefined ? savedKg[i - 1] : (kgSuggerito || "");
      righeHtml += `
        <div class="set-row" data-t="${valoreRep ? "1" : ""}">
          <span class="set-label">Serie ${i}</span>
          <div class="set-input-group">
            <input type="text" inputmode="decimal" placeholder="0" class="kg-input" data-sub="${idx}" data-idx="${i - 1}" value="${valoreKg}">
            <span class="set-unit">Kg</span>
            <input type="text" inputmode="numeric" placeholder="0" class="rep-input" data-sub="${idx}" data-idx="${i - 1}" value="${valoreRep}">
            <span class="set-unit">rep</span>
          </div>
        </div>
      `;
    }
    block.innerHTML = `
      <div class="desc-toggle superset-desc-toggle" data-sub="${idx}">
        <p class="superset-block-nome">${idx + 1}. ${subNome}</p>
        <span class="desc-hint-wrap">
          <span class="desc-hint">Descrizione</span>
          <span class="chevron"></span>
        </span>
      </div>
      <div class="desc-text superset-desc-text" data-sub="${idx}" style="display:none;">${descrizione}</div>
      <p class="superset-block-sub">${dett.serie} x ${dett.ripetizioni}${idx > 0 ? " &middot; subito dopo" : ""}</p>
      ${righeHtml}
    `;
    container.appendChild(block);
    if (idx < dett.subNomi.length - 1) {
      const divider = document.createElement("div");
      divider.className = "superset-divider";
      container.appendChild(divider);
    }
  });

  container.querySelectorAll("input").forEach(inp => {
    inp.addEventListener("input", salvaValoriSuperset);
  });
  aggiornaSpunte();

  container.querySelectorAll(".superset-desc-toggle").forEach(toggle => {
    toggle.addEventListener("click", () => {
      const idx = toggle.dataset.sub;
      const desc = container.querySelector(`.superset-desc-text[data-sub="${idx}"]`);
      const chevron = toggle.querySelector(".chevron");
      const aperta = desc.style.display !== "none";
      desc.style.display = aperta ? "none" : "block";
      chevron.classList.toggle("open", !aperta);
    });
  });
}

function salvaValoriSuperset() {
  currentDettaglio.subNomi.forEach((subNome, idx) => {
    const valoriRep = [];
    document.querySelectorAll(`#superset-body .rep-input[data-sub="${idx}"]`).forEach(inp => {
      valoriRep[parseInt(inp.dataset.idx)] = inp.value;
    });
    const valoriKg = [];
    document.querySelectorAll(`#superset-body .kg-input[data-sub="${idx}"]`).forEach(inp => {
      valoriKg[parseInt(inp.dataset.idx)] = inp.value;
    });
    saveInput("valori_" + idx, valoriRep);
    saveInput("valoriKg_" + idx, valoriKg);
  });
}

document.getElementById("avanti-btn").addEventListener("click", vaiAValutazione);

function vaiAValutazione() {
  const rpeSalvato = getSavedInput("rpe");
  const grid = document.getElementById("rpe-grid");
  grid.innerHTML = "";
  for (let i = 1; i <= 10; i++) {
    const opt = document.createElement("div");
    opt.className = "rpe-option" + (rpeSalvato == i ? " selezionato" : "");
    opt.textContent = i;
    opt.addEventListener("click", () => {
      grid.querySelectorAll(".rpe-option").forEach(o => o.classList.remove("selezionato"));
      opt.classList.add("selezionato");
      saveInput("rpe", i);
      pianificaAutosalvataggio();
    });
    grid.appendChild(opt);
  }

  document.getElementById("comment-input").value = getSavedInput("commento") || "";
  showScreen("screen-valutazione");
}

document.getElementById("prossimo-btn").addEventListener("click", prossimoEsercizio);
document.getElementById("indietro-btn").addEventListener("click", esercizioPrecedente);

function listaFlatGiorno(giorno) {
  const originali = esercizi.filter(r => r.Giorno === giorno);
  const aggiunti = Object.values(editState.added || {}).filter(a => a.giorno === giorno);
  let flat = [];

  originali.forEach(ex => {
    const gruppo = ex["Gruppo muscolare"];
    const chiave = chiaveEsercizio(giorno, gruppo, ex.Esercizio);
    if (isRimosso(chiave)) return;
    flat.push({ ex, giorno, gruppo, nome: ex.Esercizio, ordine: parseInt(ex.Ordine) || 0 });
  });
  aggiunti.forEach(agg => {
    flat.push({ ex: agg, giorno, gruppo: agg.gruppo, nome: agg.esercizio, ordine: parseInt(agg.Ordine) || 0 });
  });

  flat.sort((a, b) => a.ordine - b.ordine);
  return flat;
}

function esercizioPrecedente() {
  if (!currentDettaglio) return;
  const flat = listaFlatGiorno(currentDettaglio.giorno);
  const idx = flat.findIndex(item => item.gruppo === currentDettaglio.gruppo && item.nome === currentDettaglio.esercizio);
  if (idx > 0) {
    const prev = flat[idx - 1];
    apriDettaglio(prev.ex, prev.giorno, prev.gruppo);
  } else {
    showScreen("screen-esercizi");
  }
}

function prossimoEsercizio() {
  const giorno = currentDettaglio.giorno;
  const gruppoCorrente = currentDettaglio.gruppo;
  const nomeCorrente = currentDettaglio.esercizio;
  currentDettaglio = null;

  const flat = listaFlatGiorno(giorno);
  const idx = flat.findIndex(item => item.gruppo === gruppoCorrente && item.nome === nomeCorrente);

  if (idx >= 0 && idx < flat.length - 1) {
    const next = flat[idx + 1];
    apriDettaglio(next.ex, next.giorno, next.gruppo);
  } else {
    showScreen("screen-esercizi");
  }
}

function toEmbedUrl(url) {
  if (!url) return url;
  if (url.includes("drive.google.com")) {
    return url.replace(/\/view.*$/, "/preview");
  }
  if (url.includes("youtu.be/")) {
    return url.replace("youtu.be/", "www.youtube.com/embed/");
  }
  if (url.includes("watch?v=")) {
    return url.replace("watch?v=", "embed/").split("&")[0];
  }
  return url;
}

document.getElementById("desc-toggle").addEventListener("click", () => {
  const desc = document.getElementById("desc-text");
  const chev = document.getElementById("desc-chevron");
  const open = desc.style.display !== "none";
  desc.style.display = open ? "none" : "block";
  chev.classList.toggle("open", !open);
});

function inputKeyFor(dett) {
  return dett.giorno + "|" + dett.gruppo + "|" + dett.esercizio + "|s" + currentSessione;
}
function getSavedInput(campo) {
  if (!currentDettaglio) return null;
  const saved = localStorage.getItem(inKey(inputKeyFor(currentDettaglio)));
  if (!saved) return null;
  const obj = JSON.parse(saved);
  return obj[campo];
}
function getSavedInputSessione(sessione, campo) {
  if (!currentDettaglio) return null;
  const chiave = currentDettaglio.giorno + "|" + currentDettaglio.gruppo + "|" + currentDettaglio.esercizio + "|s" + sessione;
  const saved = localStorage.getItem(inKey(chiave));
  if (!saved) return null;
  const obj = JSON.parse(saved);
  return obj[campo];
}
function saveInput(campo, valore) {
  if (!currentDettaglio) return;
  const key = inKey(inputKeyFor(currentDettaglio));
  const obj = localStorage.getItem(key) ? JSON.parse(localStorage.getItem(key)) : {};
  obj[campo] = valore;
  localStorage.setItem(key, JSON.stringify(obj));
}

function renderSetsInputs() {
  const wrap = document.getElementById("sets-inputs");
  wrap.innerHTML = "";
  const tipo = currentDettaglio.tipo;
  const isSecondi = tipo.includes("secondi");
  const isCorpoLibero = tipo.includes("corpo");
  const savedRep = getSavedInput("valori") || [];
  const savedKg = getSavedInput("valoriKg") || [];
  let kgSuggerito = estraiKgDaCarico(currentDettaglio.caricoPrevisto);
  const targetSecondi = parseInt(currentDettaglio.ripetizioni) || "";

  // progressione con test (es. 10RM): nell'allenamento 1 si mostra solo il test; dopo, il carico parte da quello trovato
  if (currentDettaglio.progTest && !isCorpoLibero) {
    if (currentSessione === 1) {
      const kgTest = savedKg[0] !== undefined ? savedKg[0] : "";
      const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
      wrap.innerHTML = `
        <div class="test-box">
          <p class="test-title">Allenamento 1 &rarr; TEST ${esc(currentDettaglio.progTest)}</p>
          <div class="test-text">${currentDettaglio.progNota1.split(/\n+/).filter(Boolean).map(p => "<p>" + esc(p) + "</p>").join("")}</div>
          <p class="test-label">Il tuo ${esc(currentDettaglio.progTest)}</p>
          <div class="test-input-group">
            <input type="text" inputmode="decimal" placeholder="0" class="kg-input test-kg" data-idx="0" value="${esc(kgTest)}">
            <span class="test-unit">Kg</span>
          </div>
          <input type="text" class="rep-input" data-idx="0" value="${kgTest ? "10" : ""}" style="display:none;">
        </div>`;
      wrap.querySelector(".test-kg").addEventListener("input", e => {
        wrap.querySelector(".rep-input").value = e.target.value.trim() ? "10" : ""; // il 10RM vale 10 ripetizioni
        salvaValoriCorrenti();
      });
      return;
    }
    if (!kgSuggerito) {
      for (let s = currentSessione - 1; s >= 1; s--) {
        const v = (getSavedInputSessione(s, "valoriKg") || []).find(x => x && String(x).trim() !== "");
        if (v) { kgSuggerito = v; break; }
      }
    }
  }

  for (let i = 1; i <= currentDettaglio.serie; i++) {
    const row = document.createElement("div");
    row.className = "set-row";
    row.dataset.t = (savedRep[i - 1] !== undefined && savedRep[i - 1] !== "") ? "1" : "";

    if (isCorpoLibero) {
      const unita = isSecondi ? "sec" : "rep";
      const valoreSalvato = savedRep[i - 1];
      const valore = valoreSalvato !== undefined ? valoreSalvato : (isSecondi ? targetSecondi : "");
      row.innerHTML = `
        <span class="set-label">Serie ${i}</span>
        <div class="set-input-group">
          <input type="text" inputmode="numeric" placeholder="0" class="rep-input" data-idx="${i - 1}" value="${valore}">
          <span class="set-unit">${unita}</span>
        </div>
      `;
    } else {
      const valoreRep = savedRep[i - 1] || "";
      const valoreKg = savedKg[i - 1] !== undefined ? savedKg[i - 1] : (kgSuggerito || "");
      row.innerHTML = `
        <span class="set-label">Serie ${i}</span>
        <div class="set-input-group">
          <input type="text" inputmode="decimal" placeholder="0" class="kg-input" data-idx="${i - 1}" value="${valoreKg}">
          <span class="set-unit">Kg</span>
          <input type="text" inputmode="numeric" placeholder="0" class="rep-input" data-idx="${i - 1}" value="${valoreRep}">
          <span class="set-unit">rep</span>
        </div>
      `;
    }
    wrap.appendChild(row);
  }

  wrap.querySelectorAll("input[type=text]").forEach(inp => {
    inp.addEventListener("input", salvaValoriCorrenti);
  });
  aggiornaSpunte();
}

// spunta verde su ogni serie compilata (kg e rep inseriti)
function aggiornaSpunte() {
  document.querySelectorAll("#screen-dettaglio .set-row").forEach(row => {
    const campi = [...row.querySelectorAll("input[type=text]")];
    row.classList.toggle("ok", row.dataset.t === "1" && campi.length > 0 && campi.every(c => c.value.trim() !== ""));
  });
}
document.addEventListener("input", e => {
  const row = e.target.closest && e.target.closest("#screen-dettaglio .set-row");
  if (!row) return;
  row.dataset.t = "1";
  aggiornaSpunte();
});

// ============================================================
// SALVATAGGIO AUTOMATICO DELL'ESERCIZIO COMPLETATO
// Quando tutte le serie (kg e rep) di un esercizio sono compilate, l'esercizio parte da solo
// verso il database, in background (nessuna attesa). "Concludi allenamento" resta il passaggio
// che segna l'allenamento come completato. Vale solo per i clienti gestiti dal database.
// ============================================================
const AUTOSAVE_MS = 2500;
const autoTimers = {};
const autoUltimo = {};

function costruisciBozzaEsercizio() {
  const d = currentDettaglio;
  if (!d || !clienteNome || typeof APPS_SCRIPT_URL === "undefined" || !APPS_SCRIPT_URL) return null;
  if ((d.esercizio || "").includes("+")) return null; // super-set / tri-set: si salvano a fine allenamento
  const repEls = [...document.querySelectorAll("#sets-inputs .rep-input")];
  const kgEls = [...document.querySelectorAll("#sets-inputs .kg-input")];
  if (!repEls.length && !kgEls.length) return null;
  const pieno = el => el.value.trim() !== "";
  if (!repEls.every(pieno) || !kgEls.every(pieno)) return null; // esercizio non ancora completo
  const rpe = getSavedInput("rpe");
  const commento = (document.getElementById("comment-input") || {}).value || getSavedInput("commento") || "";
  return {
    tipo: "Bozza esercizio",
    cliente: clienteNome,
    codice: clienteCodice,
    blocco: currentBloccoNumero,
    giorno: d.giorno,
    sessione: currentSessione,
    gruppoMuscolare: d.gruppo,
    esercizio: d.esercizio,
    kg: kgEls.length ? kgEls.map(e => e.value.trim()).join("-") : "",
    rep: repEls.map(e => e.value.trim()).join("-"),
    commento: (rpe ? "Fatica: " + rpe + "/10. " : "") + commento
  };
}

function pianificaAutosalvataggio() {
  let ev;
  try { ev = costruisciBozzaEsercizio(); } catch (e) { return; }
  if (!ev) return;
  const chiave = ev.giorno + "|" + ev.gruppoMuscolare + "|" + ev.esercizio + "|s" + ev.sessione;
  clearTimeout(autoTimers[chiave]);
  autoTimers[chiave] = setTimeout(() => {
    const body = JSON.stringify(ev);
    if (autoUltimo[chiave] === body) return;
    autoUltimo[chiave] = body;
    try {
      fetch(APPS_SCRIPT_URL, { method: "POST", body, keepalive: true, mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" } }).catch(() => { delete autoUltimo[chiave]; });
    } catch (e) { delete autoUltimo[chiave]; }
  }, AUTOSAVE_MS);
}

function salvaValoriCorrenti() {
  const valoriRep = [];
  document.querySelectorAll("#sets-inputs .rep-input").forEach(inp => {
    valoriRep[parseInt(inp.dataset.idx)] = inp.value;
  });
  saveInput("valori", valoriRep);

  const valoriKg = [];
  document.querySelectorAll("#sets-inputs .kg-input").forEach(inp => {
    valoriKg[parseInt(inp.dataset.idx)] = inp.value;
  });
  saveInput("valoriKg", valoriKg);
  pianificaAutosalvataggio();
}

document.getElementById("comment-input").addEventListener("input", e => {
  saveInput("commento", e.target.value);
  pianificaAutosalvataggio();
});

// ============================================================
// TIMER DI RECUPERO CON SUONO
// ============================================================
let recInterval = null;
let recRunning = false;

function sbloccaAudio() {
  // non usiamo più suoni per il timer: vibrazione + lampeggio visivo al posto del bip
}

function setupRecTimer(secondiTotali) {
  clearInterval(recInterval);
  recRunning = false;
  const btn = document.getElementById("timer-btn");
  const stopBtn = document.getElementById("timer-stop-btn");
  let tempoRimasto = secondiTotali;
  let avviato = false;

  function formatTempo(s) {
    const h = Math.floor(s / 3600).toString().padStart(2, "0");
    const m = Math.floor((s % 3600) / 60).toString().padStart(2, "0");
    const sec = Math.floor(s % 60).toString().padStart(2, "0");
    return h + ":" + m + ":" + sec;
  }

  function mostraIdle() {
    btn.innerHTML = CLOCK_SVG + "<span>Avvia timer</span>";
    btn.classList.remove("attivo");
    stopBtn.style.display = "none";
    stopBtn.classList.remove("attivo");
  }
  function mostraConteggio(inPausa) {
    const icona = inPausa
      ? '<span class="timer-icon-play"></span>'
      : '<span class="timer-icon-pause"><span></span><span></span></span>';
    btn.innerHTML = '<span class="timer-time">' + formatTempo(tempoRimasto) + '</span>' + icona;
    btn.classList.add("attivo");
    stopBtn.style.display = "flex";
    stopBtn.classList.add("attivo");
  }
  function avvia() {
    recRunning = true;
    mostraConteggio(false);
    recInterval = setInterval(() => {
      tempoRimasto -= 1;
      if (tempoRimasto <= 0) {
        clearInterval(recInterval);
        recRunning = false;
        avviato = false;
        tempoRimasto = secondiTotali;
        mostraIdle();
        suonaFineTimer();
      } else {
        mostraConteggio(false);
      }
    }, 1000);
  }
  function ferma() {
    clearInterval(recInterval);
    recRunning = false;
    avviato = false;
    tempoRimasto = secondiTotali;
    mostraIdle();
  }

  mostraIdle();

  btn.onclick = () => {
    sbloccaAudio();
    if (!avviato) {
      avviato = true;
      avvia();
    } else if (recRunning) {
      recRunning = false;
      clearInterval(recInterval);
      mostraConteggio(true);
    } else {
      avvia();
    }
  };

  stopBtn.onclick = ferma;
}

function suonaFineTimer() {
  // Vibrazione: funziona su Android, non supportata da Safari/iPhone
  try { navigator.vibrate && navigator.vibrate([250, 100, 250, 100, 250]); } catch (e) {}

  // Lampeggio visivo del tasto timer: funziona sempre, su qualsiasi telefono
  const btn = document.getElementById("timer-btn");
  if (btn) {
    btn.classList.add("timer-lampeggio");
    setTimeout(() => btn.classList.remove("timer-lampeggio"), 2400);
  }
}

// ============================================================
// INVIO DATI VERSO GOOGLE SHEETS (Apps Script)
// ============================================================
function inviaModifica(giorno, gruppo, esercizio, descrizioneModifica) {
  inviaEvento({
    tipo: "Modifica scheda",
    blocco: currentBloccoNumero,
    giorno, gruppoMuscolare: gruppo, esercizio,
    commento: descrizioneModifica
  }, true);
}

// Durante "Concludi allenamento" gli eventi si accumulano qui e partono tutti insieme.
let codaBatch = null;

function codaLeggi() {
  try { return JSON.parse(localStorage.getItem("gm_coda_invio") || "[]"); } catch (e) { return []; }
}
function codaScrivi(arr) {
  try { localStorage.setItem("gm_coda_invio", JSON.stringify(arr)); } catch (e) {}
}

// Spedisce un allenamento concluso in UN'unica richiesta; lo tiene in coda finche' il foglio non lo conferma.
function inviaBatch(eventi, giorno, sessione) {
  if (typeof APPS_SCRIPT_URL === "undefined" || !APPS_SCRIPT_URL || !eventi || !eventi.length) return;
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const payload = { batch: true, id, cliente: clienteNome, codice: clienteCodice, eventi };
  const coda = codaLeggi();
  coda.push({ id, payload, cliente: clienteNome, blocco: currentBloccoNumero, giorno, sessione, ts: Date.now(), ultimo: Date.now() });
  codaScrivi(coda);
  spedisciBatch(payload);
}

function spedisciBatch(payload) {
  const body = JSON.stringify(payload);
  try {
    fetch(APPS_SCRIPT_URL, { method: "POST", body, keepalive: true, mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" } }).catch(() => {});
  } catch (e) {
    try { navigator.sendBeacon(APPS_SCRIPT_URL, new Blob([body], { type: "text/plain;charset=utf-8" })); } catch (e2) {}
  }
}

// All'apertura: se un allenamento concluso non risulta ancora sul foglio, lo rimanda (il foglio ignora i doppioni).
function riprovaCoda(progressi) {
  try {
    const coda = codaLeggi(), resto = [];
    coda.forEach(it => {
      if (Date.now() - it.ts > 30 * 86400000) return;
      if (normNomeP(it.cliente) !== normNomeP(clienteNome)) { resto.push(it); return; }
      const confermato = (progressi || []).some(r => normNomeP(r.Cliente) === normNomeP(it.cliente)
        && parseBloccoNum(String(r.Blocco || "")) === it.blocco && r.Giorno === it.giorno
        && String(r.Sessioni || "").split(",").map(Number).includes(it.sessione));
      if (confermato) return;
      resto.push(it);
      if (Date.now() - (it.ultimo || it.ts) > 90000) { it.ultimo = Date.now(); spedisciBatch(it.payload); }
    });
    codaScrivi(resto);
  } catch (e) {}
}

function inviaEvento(dati, diretto) {
  if (typeof APPS_SCRIPT_URL === "undefined" || !APPS_SCRIPT_URL) return;
  dati.cliente = clienteNome;
  dati.codice = clienteCodice;
  if (codaBatch && !diretto) { codaBatch.push(dati); return; }
  try {
    navigator.sendBeacon(APPS_SCRIPT_URL, new Blob([JSON.stringify(dati)], { type: "text/plain;charset=utf-8" }));
  } catch (e) {
    fetch(APPS_SCRIPT_URL, { method: "POST", body: JSON.stringify(dati) }).catch(() => {});
  }
}


// Pulsante "Esci": dimentica il codice su questo telefono e torna alla schermata di inserimento codice.
document.addEventListener("click", e => {
  if (!e.target || e.target.id !== "btn-esci-cliente") return;
  if (!confirm("Vuoi uscire e inserire un altro codice?")) return;
  try { localStorage.removeItem("gm_sessione"); } catch (err) {}
  location.reload();
});

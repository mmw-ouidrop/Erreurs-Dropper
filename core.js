/* ═══════════════════════════════════════════════
   OUIDROP — Core JS (auth, cache, utils)
   ═══════════════════════════════════════════════ */

'use strict';

// ─── CONFIG ────────────────────────────────────────────────────────────
const OD = {
  // Auth
  SESSION_KEY: 'od_session',
  SESSION_LONG: 1000 * 60 * 60 * 24 * 30,
  SESSION_SHORT: 1000 * 60 * 60 * 8,
  PASSWORD_HASH: 'a3f1c9de8b2f4e6d7a1b5c3e9f2d4a6b8c0e2f4a6b8d0e2f4a6b8c0e2f4a6b',

  // Cache BDD
  CACHE_KEY: 'od_db_cache',
  CACHE_TS_KEY: 'od_db_ts',

  // Local user data
  HISTORY_KEY: 'od_history',
  LINKS_KEY: 'od_user_links',
  NOTES_KEY: 'od_notes',

  // Google Apps Script URL (à remplacer par votre URL déployée)
  // Le script doit accepter ?action=getData et retourner JSON
  GAS_URL: 'https://script.google.com/macros/s/AKfycby6JEGPaEWrCSZn7pIP9bcbpYjffL0fvgxTDLk0Nd4_xO5j9mINkKSNGaYPiutq1Sgjsw/exec',

  // Durée d'affichage max de l'historique
  HISTORY_MAX: 50,
};

// ─── AUTH GUARD ────────────────────────────────────────────────────────
function requireAuth() {
  const raw = localStorage.getItem(OD.SESSION_KEY);
  if (!raw) { redirectLogin(); return false; }
  try {
    const s = JSON.parse(raw);
    if (!s.exp || Date.now() >= s.exp) { redirectLogin(); return false; }
    return true;
  } catch (e) { redirectLogin(); return false; }
}

function redirectLogin() {
  localStorage.removeItem(OD.SESSION_KEY);
  const base = window.location.pathname.split('/').slice(0, -1).join('/') + '/';
  window.location.href = base + 'login.html';
}

function logout() {
  localStorage.removeItem(OD.SESSION_KEY);
  redirectLogin();
}

// ─── DATABASE CACHE ────────────────────────────────────────────────────
// Stratégie « local d'abord » :
//  1. Si des données locales existent → on les renvoie IMMÉDIATEMENT
//     et on lance la synchronisation cloud en arrière-plan.
//  2. Sinon (premier lancement) → on attend le cloud.
//  3. forceRefresh (bouton Actualiser) → on attend le cloud.
async function getDB(forceRefresh = false) {
  if (forceRefresh) {
    return await syncFromCloud({ silent: true });
  }

  const local = readLocalDB();
  if (local) {
    syncFromCloud();           // volontairement non attendu (arrière-plan)
    return local;
  }
  return await syncFromCloud({ silent: true });
}

function readLocalDB() {
  try {
    const raw = localStorage.getItem(OD.CACHE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return isValidDB(data) ? data : null;
  } catch (e) { return null; }
}

// Un échec côté GAS renvoie { error: … } avec un HTTP 200 : on refuse
// d'écraser les données locales avec autre chose qu'une vraie base.
function isValidDB(d) {
  return !!d && Array.isArray(d.automate) && Array.isArray(d.lexium);
}

// JSON.stringify indépendant de l'ordre des clés (comparaison fiable)
function stableStringify(v) {
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort()
      .map(k => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}

// Empreinte du CONTENU de la base. On ignore volontairement `meta`
// (le script GAS y met `generatedAt`, une date qui change à chaque appel :
// la comparer ferait croire à une mise à jour à chaque chargement).
function dbFingerprint(d) {
  return stableStringify({
    automate: d.automate || [],
    lexium: d.lexium || [],
    liens: d.liens || [],
  });
}

async function fetchFromGAS() {
  const resp = await fetch(OD.GAS_URL + '?action=getData');
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = await resp.json();
  if (!isValidDB(data)) throw new Error(data?.error || 'Réponse GAS invalide');
  return data;
}

let _syncPromise = null;

// Récupère le cloud, compare avec le local, écrase si différent.
// Émet l'évènement « od:dbsync » ({ changed, data }) à chaque réussite.
// silent = true : pas de popup (appel explicite de l'utilisateur ou 1er chargement).
function syncFromCloud({ silent = false } = {}) {
  if (_syncPromise) return _syncPromise;          // une seule requête à la fois
  _syncPromise = (async () => {
    try {
      const remote = await fetchFromGAS();
      const local = readLocalDB();
      const changed = !local || dbFingerprint(local) !== dbFingerprint(remote);

      if (changed) localStorage.setItem(OD.CACHE_KEY, JSON.stringify(remote));
      localStorage.setItem(OD.CACHE_TS_KEY, Date.now().toString());

      window.dispatchEvent(new CustomEvent('od:dbsync', { detail: { changed, data: remote } }));
      if (changed && local && !silent) showUpdatePopup();
      return remote;
    } catch (e) {
      console.warn('[OUIDROP] Synchronisation cloud impossible :', e.message || e);
      throw e;
    } finally {
      _syncPromise = null;
    }
  })();
  // Appel en arrière-plan : on évite l'erreur « unhandled rejection »
  _syncPromise.catch(() => { });
  return _syncPromise;
}

// Popup « données mises à jour » (non bloquant)
function showUpdatePopup() {
  if (document.getElementById('odUpdatePopup')) return;
  const el = document.createElement('div');
  el.id = 'odUpdatePopup';
  el.className = 'od-popup';
  el.setAttribute('role', 'alert');
  el.innerHTML = `
    <div class="od-popup-title">Données mises à jour</div>
    <div class="od-popup-text">La base de codes erreur a été mise à jour depuis le cloud.</div>
    <div class="od-popup-actions">
      <button class="btn btn-primary btn-sm" id="odPopupReload">Actualiser l'affichage</button>
      <button class="btn btn-ghost btn-sm" id="odPopupClose">Plus tard</button>
    </div>`;
  document.body.appendChild(el);
  document.getElementById('odPopupReload').onclick = () => window.location.reload();
  document.getElementById('odPopupClose').onclick = () => el.remove();
}

function getCacheAge() {
  const ts = parseInt(localStorage.getItem(OD.CACHE_TS_KEY) || '0');
  if (!ts) return null;
  const diff = Date.now() - ts;
  if (diff < 60000) return 'à l\'instant';
  if (diff < 3600000) return `il y a ${Math.floor(diff / 60000)} min`;
  if (diff < 86400000) return `il y a ${Math.floor(diff / 3600000)}h`;
  return `il y a ${Math.floor(diff / 86400000)}j`;
}

// ─── HISTORY ───────────────────────────────────────────────────────────
function addToHistory(code, source) {
  let hist = getHistory();
  // Retire si déjà présent
  hist = hist.filter(h => !(h.code === code && h.source === source));
  hist.unshift({ code, source, ts: Date.now() });
  hist = hist.slice(0, OD.HISTORY_MAX);
  localStorage.setItem(OD.HISTORY_KEY, JSON.stringify(hist));
}

function getHistory() {
  try { return JSON.parse(localStorage.getItem(OD.HISTORY_KEY) || '[]'); }
  catch (e) { return []; }
}

function clearHistory() {
  localStorage.removeItem(OD.HISTORY_KEY);
}

// ─── NOTES ─────────────────────────────────────────────────────────────
function getNotes() {
  try { return JSON.parse(localStorage.getItem(OD.NOTES_KEY) || '{}'); }
  catch (e) { return {}; }
}

function setNote(key, text) {
  const notes = getNotes();
  if (text.trim()) notes[key] = { text: text.trim(), ts: Date.now() };
  else delete notes[key];
  localStorage.setItem(OD.NOTES_KEY, JSON.stringify(notes));
}

function exportNotes() {
  const notes = getNotes();
  const keys = Object.keys(notes);
  if (!keys.length) return null;

  let out = 'Code Erreur\tSource\tDate\tNote\n';
  for (const k of keys) {
    const [source, code] = k.split('::');
    const d = new Date(notes[k].ts).toLocaleString('fr-FR');
    out += `${code}\t${source}\t${d}\t${notes[k].text.replace(/\n/g, ' ')}\n`;
  }
  return out;
}

// ─── USER LINKS ─────────────────────────────────────────────────────────
function getUserLinks() {
  try { return JSON.parse(localStorage.getItem(OD.LINKS_KEY) || '[]'); }
  catch (e) { return []; }
}

function saveUserLinks(links) {
  localStorage.setItem(OD.LINKS_KEY, JSON.stringify(links));
}

// ─── FUZZY SEARCH ──────────────────────────────────────────────────────
function fuzzyMatch(query, text) {
  if (!query || !text) return false;
  const q = normalize(query);
  const t = normalize(text);
  // Exact substring
  if (t.includes(q)) return true;
  // Chaque mot du query doit apparaître dans text
  return q.split(' ').filter(w => w.length > 1).every(w => t.includes(w));
}

function normalize(str) {
  return str.toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

// ─── TOAST ─────────────────────────────────────────────────────────────
function toast(msg, type = 'info', duration = 3000) {
  let container = document.getElementById('toastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toastContainer';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const icons = { success: '✓', error: '✕', info: 'ℹ', warn: '⚠' };
  el.innerHTML = `<span>${icons[type] || 'ℹ'}</span><span>${msg}</span>`;
  container.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity 0.3s'; setTimeout(() => el.remove(), 300); }, duration);
}

// ─── CLIPBOARD ─────────────────────────────────────────────────────────
async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copié dans le presse-papier !', 'success');
  } catch (e) {
    // Fallback
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast('Copié !', 'success');
  }
}

// ─── DATE FORMAT ───────────────────────────────────────────────────────
function fmtDate(ts) {
  return new Date(ts).toLocaleString('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
}

function fmtDateShort(ts) {
  const d = new Date(ts);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  if (isToday) return 'Auj. ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

// ─── SEVERITY LABEL ────────────────────────────────────────────────────
function severityLabel(cls) {
  const labels = {
    '0': 'Info', '1': 'Avertissement',
    '2': 'Récupérable', '3': 'Grave', '4': 'Fatale'
  };
  return labels[String(cls)] || 'Inconnue';
}

// ─── MISSING CHECK ─────────────────────────────────────────────────────
function isMissing(val) {
  return !val || val.trim() === '--' || val.trim() === '-' || val.trim() === '';
}

// ─── SAMPLE DATA (fallback si GAS non configuré) ──────────────────────
// Permet de tester l'interface sans le Google Apps Script
function getSampleData() {
  return {
    automate: [
      { code: '10001', emplacement: 'Data Exchange', description: 'Taille de la trame envoyée par le serveur non conforme (voir log LLUM)', causes: '--', mesures: '--', regle: '--' },
      { code: '30002', emplacement: 'Use PAP', description: 'Coordonnées de rack associées au casier erronées (RACK.Distance && NAV.diActlPos)', causes: '--', mesures: '--', regle: '--' },
      { code: '10003', emplacement: 'TcpClient', description: 'Erreur lors de la réception de la dernière trame (erreur carte KRB)', causes: '--', mesures: '--', regle: '--' },
      { code: '10004', emplacement: 'TcpClient', description: 'Perte de communication avec la carte de poids ascenseur (erreur carte KRB)', causes: '--', mesures: '--', regle: '--' },
      { code: '30004', emplacement: 'TcpClient', description: 'Perte de communication avec la carte de poids ascenseur (erreur carte KRB)', causes: 'Perte de communication avec la carte sondes de poids.', mesures: 'Acquitter (clear) le code erreur ou vérifier la connexion.', regle: '--' },
      { code: '20005', emplacement: 'Back', description: 'Perte de communication ponctuelle avec un équipement CAREL', causes: '--', mesures: '--', regle: '--' },
      { code: '30005', emplacement: 'Back', description: 'Perte de communication prolongée avec un équipement CAREL', causes: 'Perte de communication prolongée avec un équipement CAREL (froid).', mesures: 'Rebrancher physiquement la sonde de température en laissant du mou.', regle: 'Couper l\'alimentation de la sonde avant intervention.' },
      { code: '30301', emplacement: 'Drive Stepper', description: 'Perte de la communication avec le driver moteur (.HeartBit)', causes: 'Perte de communication WiFi avec la carte driver (ex: PAP).', mesures: 'RAZ du code erreur et ARM du driver concerné.', regle: 'Vérifier qu\'aucun opérateur n\'est dans la zone avant ARM.' },
      { code: '30304', emplacement: 'Drive Stepper', description: 'Echec de l\'amorçage du mouvement du moteur (.Error)', causes: 'Échec armement moteur ou blocage physique (ex: ALD2).', mesures: 'Effectuer ARM + RUN ou petit homing avant de relancer.', regle: 'S\'assurer que la zone du moteur est dégagée avant tout mouvement.' },
      { code: '30305', emplacement: 'Drive Stepper', description: 'Echec en cours de mouvement du moteur (.Error)', causes: 'Échec en cours de mouvement moteur (Drive Stepper, ALF2, ALD2).', mesures: 'Effectuer ARM + RUN ou un Homing du composant.', regle: 'S\'assurer que la zone du moteur est dégagée avant tout mouvement.' },
      { code: '30306', emplacement: 'Drive Stepper', description: 'Arrêt du mouvement sur dépassement de la consigne à la précision donnée', causes: 'Dépassement de la position target pendant le mouvement (IsMoving).', mesures: 'Faire un ARM + RUN sur le PAP pour forcer la relance.', regle: '--' },
      { code: '30606', emplacement: 'Home PAP', description: 'Blocage du pap aléatoire pendant la procédure de prise d\'origine', causes: 'Blocage PAP durant son Homing.', mesures: 'Mettre Graph Home PAP à 1 (avec Side Swap à FALSE si nécessaire).', regle: 'Couper l\'alimentation avant toute intervention manuelle sur le PAP.' },
      { code: '30611', emplacement: 'Use PAP', description: 'Blocage du pap sur le mouvement d\'approche de l\'onglet', causes: 'Blocage de la courroie préhension en approche sur onglet (.Stuck).', mesures: 'Effectuer un ARM + RUN.', regle: '--' },
      { code: '30612', emplacement: 'Use PAP', description: 'Blocage du pap lors du retour à la position d\'origine sur casier', causes: 'Blocage PAP (souvent en Kick, ou transfert lent).', mesures: 'Effectuer un ARM + RUN, et ajuster position NAV si besoin.', regle: '--' },
      { code: '30613', emplacement: 'CenterPAP', description: 'Echec du centrage du casier sur la navette (.SensorLocker_SIDE)', causes: 'Échec centrage casier (SensorLocker_SIDE perdu).', mesures: 'Recentrer le casier, mettre UsePAP à 220 et PAP.Busy à FALSE.', regle: 'Vérifier l\'absence de casier coincé avant recentrage manuel.' },
      { code: '30101', emplacement: 'Computer', description: 'Le casier présent au niveau de la façade ne peut être déposé dans le rack', causes: '--', mesures: '--', regle: '--' },
      { code: '30102', emplacement: 'Computer', description: 'Le casier appelé est introuvable dans le rack', causes: 'Casier introuvable ou désynchronisation base de données (LLUM vs Automate).', mesures: 'Mettre à jour l\'automate pour correspondre au LLUM ou libérer le casier.', regle: 'Vérifier physiquement la présence du casier avant toute mise à jour BDD.' },
    ],
    lexium: [
      { codeDec: '4352', codeHex: '1100', classe: '0', description: 'Paramètres en dehors de la plage de valeurs autorisées', cause: 'La valeur indiquée était en dehors de la plage de valeurs autorisée pour ce paramètre.', mesures: 'La valeur indiquée doit être comprise dans la plage de valeurs autorisée.' },
      { codeDec: '4353', codeHex: '1101', classe: '0', description: 'Paramètre n\'existe pas', cause: 'La gestion des paramètres a détecté une erreur : le paramètre (index) n\'existe pas.', mesures: 'Sélectionnez un autre paramètre (index).' },
      { codeDec: '4355', codeHex: '1103', classe: '0', description: 'Écriture du paramètre non autorisée (READ-only)', cause: 'Accès en écriture aux paramètres Read-Only', mesures: 'Écrire uniquement dans les paramètres inscriptibles.' },
      { codeDec: '4356', codeHex: '1104', classe: '0', description: 'Accès en écriture refusé (aucun droit d\'accès)', cause: 'L\'accès au paramètre est uniquement possible en mode expert.', mesures: 'Accès en écriture expert nécessaire.' },
      { codeDec: '4358', codeHex: '1106', classe: '0', description: 'Commande non autorisée lorsque l\'étage de puissance est activé.', cause: 'Commande non autorisée lorsque l\'étage de puissance est activé.', mesures: 'Désactiver l\'étage de puissance et répéter l\'instruction.' },
      { codeDec: '4363', codeHex: '110B', classe: '3', description: 'Erreur détectée lors du téléchargement de la configuration', cause: 'Erreur détectée lors du contrôle des paramètres.', mesures: 'La valeur contenue dans les informations d\'erreur supplémentaires indique l\'adresse de registre Modbus.' },
      { codeDec: '4365', codeHex: '110D', classe: '1', description: 'Configuration de base du variateur nécessaire selon les réglages sortie usine.', cause: '"First Setup" (FSU) n\'a pas été exécuté ou pas complètement.', mesures: 'Effectuez un First Setup.' },
      { codeDec: '4372', codeHex: '1114', classe: '4', description: 'Téléchargement de la configuration annulé', cause: 'Une erreur de communication ou une erreur dans l\'outil externe a été détectée lors du téléchargement d\'une configuration.', mesures: 'Désactiver puis réactiver le variateur et répéter la tentative de téléchargement.' },
      { codeDec: '45321', codeHex: 'B109', classe: '4', description: 'Module de communication : Heartbeat de synchronisation perdu entre le module et le variateur', cause: '-', mesures: '-' },
      { codeDec: '45344', codeHex: 'B120', classe: '2', description: 'Communication cyclique : temps de cycle incorrect.', cause: 'Le variateur ne prend pas en charge le temps de cycle configuré.', mesures: 'Modifiez le temps de cycle dans la commande maître.' },
    ],
    liens: [
      { titre: 'Documentation machine', url: 'https://example.com/docs' },
      { titre: 'Portail GMAO', url: 'https://example.com/gmao' },
    ]
  };
}

// ─── PWA INSTALL PROMPT ────────────────────────────────────────────────
// Capture le beforeinstallprompt pour pouvoir le déclencher plus tard
let _pwaInstallPrompt = null;

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  _pwaInstallPrompt = e;
  // Affiche le bouton d'installation si présent dans la page
  const btn = document.getElementById('pwaInstallBtn');
  if (btn) btn.style.display = 'inline-flex';
});

window.addEventListener('appinstalled', () => {
  _pwaInstallPrompt = null;
  const btn = document.getElementById('pwaInstallBtn');
  if (btn) btn.style.display = 'none';
  toast('Application installée avec succès !', 'success', 4000);
});

async function promptPWAInstall() {
  if (!_pwaInstallPrompt) {
    toast('L\'application est déjà installée ou l\'installation n\'est pas disponible sur ce navigateur.', 'info', 4000);
    return;
  }
  _pwaInstallPrompt.prompt();
  const { outcome } = await _pwaInstallPrompt.userChoice;
  if (outcome === 'accepted') {
    _pwaInstallPrompt = null;
  }
}

// ─── MISE À JOUR AUTOMATIQUE DU SITE ───────────────────────────────────
// Quand une nouvelle version du service worker prend le contrôle de la page
// (= le site a été mis à jour), on recharge UNE fois pour utiliser les
// nouveaux fichiers. Pas de rechargement à la toute première installation.
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  let _odReloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (_odReloaded) return;
    _odReloaded = true;
    window.location.reload();
  });
}

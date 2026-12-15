const MAX_CHAR_LEVEL = 10;
function getEl(id) {
  const el = document.getElementById(id);
  return el ? el : null;   // returns null if not found
}

function debounce(fn, delay = 100) {
  let timer;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

// ============ FILTER / UI PERSISTENCE ============
// All UI preferences (filters, sort, dropdowns) live in ONE localStorage key ('dmk-ui')
// instead of one key per setting. Old 'dmk-filter-*' keys are folded in on first use.
const UI_KEY = 'dmk-ui';
const OLD_UI_PREFIX = 'dmk-filter-';
let _uiCache = null;

function readUi() {
  let ui = {};
  try {
    const raw = localStorage.getItem(UI_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object' && !Array.isArray(p)) ui = p;
    }
    // One-time migration of the old per-setting keys
    const oldKeys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(OLD_UI_PREFIX)) oldKeys.push(k);
    }
    if (oldKeys.length) {
      oldKeys.forEach(k => {
        const name = k.slice(OLD_UI_PREFIX.length);
        if (!(name in ui)) {
          try { ui[name] = JSON.parse(localStorage.getItem(k)); } catch (e) { /* skip bad value */ }
        }
      });
      localStorage.setItem(UI_KEY, JSON.stringify(ui));
      oldKeys.forEach(k => localStorage.removeItem(k));
    }
  } catch (e) { /* storage unavailable */ }
  return ui;
}

function saveFilterState(key, value) {
  try {
    const ui = readUi(); // re-read so a stale page can't wipe settings changed on another page
    ui[key] = value;
    localStorage.setItem(UI_KEY, JSON.stringify(ui));
    _uiCache = ui;
  } catch (e) { }
}
function loadFilterState(key, fallback) {
  if (!_uiCache) _uiCache = readUi();
  return Object.prototype.hasOwnProperty.call(_uiCache, key) ? _uiCache[key] : fallback;
}

function initPersistedSelect(id, key) {
  const el = getEl(id);
  if (!el) return;
  const saved = loadFilterState(key, el.value);
  if (saved !== null && saved !== undefined) {
    const optionExists = Array.from(el.options).some(o => o.value === saved);
    el.value = optionExists ? saved : el.value;
  }
  el.addEventListener('change', () => saveFilterState(key, el.value));
}

function initSearchClear(inputId, onClear) {
  const input = getEl(inputId);
  if (!input) return;

  // Wrap input in a div if not already wrapped
  if (!input.parentElement.classList.contains('search-wrap')) {
    const wrap = document.createElement('div');
    wrap.className = 'search-wrap';
    // Preserve flex/min-width styles from the input
    wrap.style.flex = input.style.flex || '1';
    wrap.style.minWidth = input.style.minWidth || '160px';
    input.style.flex = '';
    input.style.minWidth = '';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
  }

  const btn = document.createElement('button');
  btn.className = 'search-clear';
  btn.textContent = '✕';
  btn.title = 'Clear search';
  input.parentElement.appendChild(btn);

  input.addEventListener('input', () => {
    btn.classList.toggle('visible', input.value.length > 0);
    onClear();
  });

  btn.addEventListener('click', () => {
    input.value = '';
    btn.classList.remove('visible');
    input.focus();
    onClear();
  });
}

function initButton(id, handler) {
  const btn = getEl(id);
  if (!btn) return;
  btn.addEventListener('click', handler);
}

function initInputChange(id, eventName, handler) {
  const input = getEl(id);
  if (!input) return;
  input.addEventListener(eventName, handler);
}

const renderCharsDebounced = debounce(renderChars);
const renderAttractionsDebounced = debounce(renderAttractions);
const renderQuestsDebounced = debounce(renderQuests);
const renderConcessionsDebounced = debounce(renderConcessions);
const renderCostumesDebounced = debounce(renderCostumes);
const renderDecorationsDebounced = debounce(renderDecorations);
const renderFloatsDebounced = debounce(renderFloats);
const renderTokensDebounced = debounce(renderTokens);

function showToast(msg, type = 'info') {
  let container = getEl('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.style.cssText = `
      position:fixed;bottom:24px;left:50%;transform:translateX(-50%);
      display:flex;flex-direction:column;align-items:center;gap:8px;
      z-index:9999;pointer-events:none;`;
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  const bg = type === 'warn' ? 'rgba(245,158,11,0.95)'
    : type === 'error' ? 'rgba(239,68,68,0.95)'
      : 'rgba(57,232,124,0.95)';
  toast.style.cssText = `
    background:${bg};color:#fff;font-family:'Nunito',sans-serif;
    font-size:13px;font-weight:700;padding:10px 18px;border-radius:12px;
    box-shadow:0 4px 20px rgba(0,0,0,0.35);pointer-events:auto;
    animation:toastIn 0.25s ease;max-width:320px;text-align:center;`;
  toast.textContent = msg;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.3s';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const TYPE_MAP = { s: 'storyline', p: 'premium', e: 'event' };
const STATE_VERSION = 2;            // shape of the in-memory state / old full-state exports
const COMPACT_VERSION = 3;          // shape of what is written to localStorage now
const STORAGE_KEY = 'dmk-tracker-v3';          // compact format (current)
const OLD_STORAGE_KEY = 'dmk-tracker-v2';      // previous full-state format (migrated, then removed)
const LEGACY_STORAGE_KEY = 'dmk-tracker';      // even older key (migrated, then removed)
const STORAGE_BACKUP_KEY = 'dmk-tracker-v2-backup'; // one-time pre-migration copy of the old data

let migrationSource = null;        // set when the old format was loaded and must be rewritten compactly
let pendingCostumeOwned = null;    // Set of owned costume ids handed from hydrateCompact -> loadCostumes
let _persistSuspended = false;     // true => never write to localStorage (import in progress / load failed)
let _dirty = false;                // true => in-memory state differs from what's in localStorage

function getTokenSources(n) { return TOKEN_SOURCES[n.replace(/ Token$/, "")] || TOKEN_SOURCES[n] || []; }

// Determines whether `collectionName` has a shared/pooled token, and if so which one.
// IMPORTANT: this must be computed from the full canonical roster (state.characters +
// DMK_CHAR_TOKENS), never from a filtered/sorted/searched subset. It previously took
// the currently-rendered `sortedChars` array as input, so the answer could silently
// change depending on the active search/filter/sort/collection-dropdown state, or on
// which characters happened to be maxed/wishlisted/missing token data at the time.
// That made the "N collection token" pooled header (and its total) intermittently
// disappear or fall back to showing each character's individual slice of the pool
// instead of the true total — most visibly after navigating away and back, since the
// tok-sort dropdown isn't persisted and silently resets to A-Z on reload, changing
// sort order and therefore which character used to be treated as the "reference" one.
function getSharedCollectionToken(collectionName) {
  const collChars = state.characters.filter(
    c => c.collection === collectionName && DMK_CHAR_TOKENS[c.name]?.tokens?.length
  );
  if (!collChars.length) return null;
  const firstToken = DMK_CHAR_TOKENS[collChars[0].name].tokens[0];
  if (!firstToken) return null;
  const sharing = collChars.filter(c => DMK_CHAR_TOKENS[c.name].tokens[0] === firstToken);
  // Only treat it as "pooled" if more than one character actually draws from it —
  // matches the >1 threshold used by getEffectiveTokenHave/deductTokensForLevelUp.
  return sharing.length > 1 ? firstToken : null;
}

function getCollectionTokenTotal(collectionName, token, chars = null) {
  const targetChars = chars || state.characters.filter(c => c.collection === collectionName && DMK_CHAR_TOKENS[c.name]?.tokens?.[0] === token);
  return targetChars.reduce((sum, c) => sum + (state.token_inventory?.[c.name]?.[token] || 0), 0);
}

function parseCollectionCharNames(value) {
  if (!value) return [];
  const normalized = String(value)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
  try {
    const parsed = JSON.parse(normalized);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

// Returns how many of `token` a character effectively has toward their own requirement.
// If `token` is the character's shared/pooled collection token (drawn from a common
// stash shared by multiple characters), this returns the pooled total rather than
// the character's own individual inventory entry — matching how readiness and
// deduction are actually computed elsewhere (getCollectionTokenTotal / deductTokensForLevelUp).
function getEffectiveTokenHave(char, token) {
  const td = DMK_CHAR_TOKENS[char.name];
  const isSharedToken = td?.tokens?.[0] === token;
  if (isSharedToken) {
    const sharedCollChars = state.characters.filter(
      ch => ch.collection === char.collection && DMK_CHAR_TOKENS[ch.name]?.tokens?.[0] === token
    );
    if (sharedCollChars.length > 1) {
      return getCollectionTokenTotal(char.collection, token, sharedCollChars);
    }
  }
  return state.token_inventory?.[char.name]?.[token] || 0;
}

function distributeProportionally(currentValues, newTotal) {
  const n = currentValues.length;
  if (n === 0) return [];
  const normalizedTotal = Math.max(0, Math.round(newTotal));
  const currentSum = currentValues.reduce((a, b) => a + b, 0);
  const shares = currentSum > 0
    ? currentValues.map(v => (v / currentSum) * normalizedTotal)
    : currentValues.map(() => normalizedTotal / n);

  const floors = shares.map(Math.floor);
  const allocated = floors.reduce((a, b) => a + b, 0);
  let remainder = normalizedTotal - allocated;

  const order = shares
    .map((s, i) => ({ i, frac: s - floors[i] }))
    .sort((a, b) => b.frac - a.frac);

  const result = [...floors];
  for (let k = 0; k < remainder && k < order.length; k++) {
    result[order[k].i] += 1;
  }
  return result;
}

function distributeCollectionToken(collectionName, token, total, targetChars) {
  if (!targetChars || !targetChars.length) return;
  if (!state.token_inventory) state.token_inventory = {};
  const normalizedTotal = Math.max(0, total);
  const currentValues = targetChars.map(c => state.token_inventory[c.name]?.[token] || 0);
  const newValues = distributeProportionally(currentValues, normalizedTotal);
  targetChars.forEach((c, idx) => {
    const charName = c.name || c;
    if (!state.token_inventory[charName]) state.token_inventory[charName] = {};
    state.token_inventory[charName][token] = newValues[idx];
  });
}

function setCollectionToken(collectionName, token, total, chars = null) {
  const targetChars = chars || state.characters.filter(c => c.collection === collectionName && DMK_CHAR_TOKENS[c.name]?.tokens?.[0] === token);
  if (!targetChars.length) return;
  distributeCollectionToken(collectionName, token, total, targetChars);
  saveState();
  renderTokens();
}

// ============ FILTER STATE ============
let tokFilter = loadFilterState('tok', 'all');
let floatFilter = loadFilterState('float', 'all');
let conOwnerFilter = loadFilterState('con', 'all'); // 'all' | 'operating' | 'idle' | 'missing'

// ============ STATE ============
let state = {
  version: STATE_VERSION,
  characters: [],
  quests: [],
  resources: { magic: 0, gems: 0, tokens: 0, rare: 0 },
  attractions: [],
  costumes: [],
  decorations_owned: {},
  token_inventory: {},
  wishlist: {},
  floats_owned: {},
  floats_active: {},
  concessions_owned: {},
  concessions_operating: {},
};

// ============ LOAD / SAVE ============
const _nkCache = new Map();
function normalizeKey(value) {
  const raw = String(value || '');
  let r = _nkCache.get(raw);
  if (r === undefined) {
    r = raw.normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, 'and')
      .replace(/[^a-z0-9]/gi, '')
      .toLowerCase();
    _nkCache.set(raw, r);
  }
  return r;
}

// Build canonical character list from DMK_CHARS
function normalizeCharKey(value) {
  return normalizeKey(value);
}

// Returns { data, format: 'compact' | 'legacy', raw } or null.
// Prefers the compact v3 key; falls back to the old full-state keys (migration path).
function readSavedState() {
  try {
    const rawV3 = localStorage.getItem(STORAGE_KEY);
    if (rawV3) {
      try {
        const p = JSON.parse(rawV3);
        if (isValidCompactState(p)) return { data: p, format: 'compact', raw: rawV3 };
      } catch (e) { /* corrupt v3 -> try old keys */ }
    }
    for (const key of [OLD_STORAGE_KEY, LEGACY_STORAGE_KEY]) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const p = JSON.parse(raw);
        if (isValidSavedState(p)) return { data: p, format: 'legacy', raw, key };
      } catch (e) { /* try next key */ }
    }
  } catch (e) { /* localStorage unavailable */ }
  return null;
}

function isValidCompactState(p) {
  return !!p && typeof p === 'object' && p.v === COMPACT_VERSION &&
    !!p.chars && typeof p.chars === 'object' && !Array.isArray(p.chars);
}

function isValidSavedState(parsed) {
  if (!parsed || typeof parsed !== 'object') return false;
  if (!Array.isArray(parsed.characters)) return false;
  if (!parsed.resources || typeof parsed.resources !== 'object') return false;
  if (parsed.decorations_owned && typeof parsed.decorations_owned !== 'object') return false;
  if (parsed.token_inventory && typeof parsed.token_inventory !== 'object') return false;
  if (parsed.wishlist && typeof parsed.wishlist !== 'object') return false;
  if (parsed.quests !== undefined && !Array.isArray(parsed.quests)) return false;
  return true;
}

function buildAllChars() {
  return DMK_CHARS.map(([name, collection, typeCode, emoji, gemCost]) => ({
    id: 'char_' + name.toLowerCase().replace(/[^a-z0-9]/g, '_'),
    name, collection,
    type: TYPE_MAP[typeCode] || 'storyline',
    emoji: emoji || '🎪',
    gemCost: gemCost || null,
    level: 0,
    max: MAX_CHAR_LEVEL,
    welcomed: false
  }));
}

function remapSavedMap(savedMap, currentKeys) {
  if (!savedMap || typeof savedMap !== 'object') return {};
  const normalizedCurrent = new Map(currentKeys.map(key => [normalizeKey(key), key]));
  const remapped = {};

  Object.entries(savedMap).forEach(([key, value]) => {
    if (currentKeys.includes(key)) {
      remapped[key] = value;
      return;
    }
    const mappedKey = normalizedCurrent.get(normalizeKey(key));
    if (mappedKey) {
      remapped[mappedKey] = value;
    }
  });

  return remapped;
}

function remapNestedMap(savedMap, currentKeys) {
  if (!savedMap || typeof savedMap !== 'object') return {};
  const currentSet = new Set(currentKeys);
  const normalizedCurrent = new Map(currentKeys.map(key => [normalizeKey(key), key]));
  const remapped = {};

  Object.entries(savedMap).forEach(([outerKey, innerMap]) => {
    if (currentSet.has(outerKey)) {          // exact match first
      remapped[outerKey] = innerMap;
      return;
    }
    const mappedKey = normalizedCurrent.get(normalizeKey(outerKey));
    if (mappedKey && !remapped[mappedKey]) {  // avoid clobbering an existing exact match
      remapped[mappedKey] = innerMap;
    }
  });

  return remapped;
}

// ============ COMPACT SAVE FORMAT ============
// Only user-owned progress is persisted. Names, emoji, rewards, etc. are rebuilt from
// data.js on every load, so they no longer take up localStorage space.
//
//   v        format version (3)
//   res      { magic, gems, dreamsparks }
//   chars    { charId: level }            welcomed characters only (level 0 allowed)
//   wish     [charId]                     wishlisted characters
//   attr     [attractionId]               built attractions
//   ench     { attractionId: level }      enchant level > 0 (kept even if un-built)
//   cos      [costumeId]                  owned costumes
//   floats / floatsOn / con / conOn / dec   [name] lists (true entries only)
//   quests   [questKey]                   completed quests only
//   pins     { questKey: {arcId, questId, pinnedAt} }
//   tok      { charName: { token: n } }   zero counts pruned

function truthyKeys(map) {
  return Object.keys(map || {}).filter(k => map[k]);
}

function listToMap(list) {
  const m = {};
  (Array.isArray(list) ? list : []).forEach(k => { m[k] = true; });
  return m;
}

function pruneTokenInventory(inv) {
  const out = {};
  Object.entries(inv || {}).forEach(([charName, tokens]) => {
    const kept = {};
    Object.entries(tokens || {}).forEach(([token, n]) => {
      if (n > 0) kept[token] = n;
    });
    if (Object.keys(kept).length) out[charName] = kept;
  });
  return out;
}

function toSaved() {
  const chars = {};
  (state.characters || []).forEach(c => {
    const level = parseInt(c.level) || 0;
    if (c.welcomed || level > 0) chars[c.id] = level;
  });

  const attr = [];
  const ench = {};
  (state.attractions || []).forEach(a => {
    if (a.built) attr.push(a.id);
    if (a.enchant_level > 0) ench[a.id] = a.enchant_level;
  });

  const res = state.resources || {};
  return {
    v: COMPACT_VERSION,
    res: { magic: res.magic || 0, gems: res.gems || 0, dreamsparks: res.dreamsparks || 0 },
    chars,
    wish: truthyKeys(state.wishlist),
    attr,
    ench,
    cos: (state.costumes || []).filter(c => c.owned).map(c => c.id),
    floats: truthyKeys(state.floats_owned),
    floatsOn: truthyKeys(state.floats_active),
    con: truthyKeys(state.concessions_owned),
    conOn: truthyKeys(state.concessions_operating),
    dec: truthyKeys(state.decorations_owned),
    quests: (state.quests || []).filter(q => q.done).map(q => q.id),
    pins: state.pinned_quests || {},
    tok: pruneTokenInventory(state.token_inventory),
  };
}

function hydrateCompact(s, allChars) {
  const savedChars = s.chars || {};
  state.characters = allChars.map(ch => {
    if (!Object.prototype.hasOwnProperty.call(savedChars, ch.id)) return ch;
    const level = Math.min(Math.max(parseInt(savedChars[ch.id]) || 0, 0), MAX_CHAR_LEVEL);
    return { ...ch, level, welcomed: true };
  });

  state.resources = { ...state.resources, ...(s.res || {}) };
  state.wishlist = remapSavedMap(listToMap(s.wish), allChars.map(c => c.id));
  state.quests = (Array.isArray(s.quests) ? s.quests : []).map(id => ({ id, done: true }));
  state.pinned_quests = (s.pins && typeof s.pins === 'object') ? s.pins : {};

  state.floats_owned = remapSavedMap(listToMap(s.floats), DMK_FLOATS.map(f => f.name));
  state.floats_active = remapSavedMap(listToMap(s.floatsOn), DMK_FLOATS.map(f => f.name));
  state.concessions_owned = remapSavedMap(listToMap(s.con), DMK_CONCESSIONS_DATA.map(c => c.name));
  state.concessions_operating = remapSavedMap(listToMap(s.conOn), DMK_CONCESSIONS_DATA.map(c => c.name));
  state.decorations_owned = remapSavedMap(listToMap(s.dec), DMK_DECORATIONS.map(d => d.name));
  state.token_inventory = remapNestedMap(s.tok || {}, state.characters.map(c => c.name));

  // loadAttractions() / loadCostumes() merge these with the static DB right after.
  const builtIds = new Set((Array.isArray(s.attr) ? s.attr : []).map(String));
  const ench = (s.ench && typeof s.ench === 'object') ? s.ench : {};
  const attrIds = new Set([...builtIds, ...Object.keys(ench)]);
  state.attractions = [...attrIds].map(id => ({
    id, built: builtIds.has(id), enchant_level: parseInt(ench[id]) || 0
  }));
  state.costumes = [];
  pendingCostumeOwned = new Set(Array.isArray(s.cos) ? s.cos : []);
}

// Old full-state format (v2 / legacy key). Same merge + migration logic as before.
function loadLegacyState(parsed, allChars) {
  state = { ...state, ...parsed };
      // Merge: keep saved progress, add any new chars from DB as unwelcomed
      const savedByName = {};
      (state.characters || []).forEach(c => {
        savedByName[c.name] = c;
        savedByName[normalizeCharKey(c.name)] = c;
        if (c.id) {
          savedByName[c.id] = c;
          savedByName[normalizeCharKey(c.id)] = c;
        }
      });
      state.characters = allChars.map(ch => {
        const savedChar = savedByName[ch.name] || savedByName[normalizeKey(ch.name)] || savedByName[ch.id] || savedByName[normalizeKey(ch.id)];
        if (savedChar) {
          const level = parseInt(savedChar.level) || 0;
          const welcomed = savedChar.welcomed !== undefined ? savedChar.welcomed : level > 0;
          return { ...ch, level, welcomed };
        }
        return ch;
      });

      const currentCharNames = state.characters.map(c => c.name);
      state.wishlist = remapSavedMap(state.wishlist, state.characters.map(c => c.id || ''));
      state.token_inventory = remapNestedMap(state.token_inventory, currentCharNames);

      if (state.floats_owned) state.floats_owned = remapSavedMap(state.floats_owned, DMK_FLOATS.map(f => f.name));
      if (state.floats_active) state.floats_active = remapSavedMap(state.floats_active, DMK_FLOATS.map(f => f.name));
      if (state.concessions_owned) state.concessions_owned = remapSavedMap(state.concessions_owned, DMK_CONCESSIONS_DATA.map(c => c.name));
      if (state.concessions_operating) state.concessions_operating = remapSavedMap(state.concessions_operating, DMK_CONCESSIONS_DATA.map(c => c.name));
      if (state.decorations_owned) state.decorations_owned = remapSavedMap(state.decorations_owned, DMK_DECORATIONS.map(d => d.name));

      // One-time migration: rekey index-based char IDs to name-based IDs
      const needsCharMigration = state.characters.some(c => /^char_\d+$/.test(c.id));
      const needsWishlistMigration = state.wishlist && Object.keys(state.wishlist).some(id => /^char_\d+$/.test(id));
      if (needsCharMigration || needsWishlistMigration) {
        DMK_CHARS.forEach(([name], i) => {
          const oldId = 'char_' + i;
          const newId = 'char_' + name.toLowerCase().replace(/[^a-z0-9]/g, '_');
          if (state.wishlist?.[oldId]) {
            state.wishlist[newId] = state.wishlist[oldId];
            delete state.wishlist[oldId];
          }
        });
      }

      // One-time migration: rekey double-prefixed quest IDs to single-prefixed
      if (state.quests?.some(q => /^[a-z0-9_]+_[a-z0-9_]+_\d+$/.test(q.id) && q.id.split('_').length > 3)) {
        state.quests = state.quests.map(q => {
          const arc = STORYLINE_ARCS.find(a => q.id.startsWith(a.id + '_' + a.id + '_'));
          if (arc) {
            const i = q.id.slice((arc.id + '_' + arc.id + '_').length);
            return { ...q, id: arc.id + '_' + i };
          }
          return q;
        });
      }

      if (!state.decorations_owned) state.decorations_owned = {};
      if (!state.token_inventory) state.token_inventory = {};
}

function setDefaultState(allChars) {
  state.characters = allChars;
  state.quests = [];
  state.wishlist = {};
  state.decorations_owned = {};
  state.token_inventory = {};
  state.floats_owned = {};
  state.floats_active = {};
  state.concessions_owned = {};
  state.concessions_operating = {};
  state.pinned_quests = {};
}

function loadState() {
  const allChars = buildAllChars();
  const found = readSavedState();
  try {
    if (!found) {
      setDefaultState(allChars);
    } else if (found.format === 'compact') {
      hydrateCompact(found.data, allChars);
    } else {
      loadLegacyState(found.data, allChars);
      migrationSource = found; // rewritten in compact form by finishMigration()
    }
  } catch (e) {
    console.warn('Failed to load saved state; using defaults.', e);
    setDefaultState(allChars);
    state.attractions = [];
    state.costumes = [];
    pendingCostumeOwned = null;
    migrationSource = null;
    if (found) {
      // Saved data exists but couldn't be read: don't overwrite it with an empty state.
      _persistSuspended = true;
      showToast('⚠️ Could not read saved progress. Auto-save is paused to protect it — reload the page.', 'error');
    }
  }

  // Clean up wishlist to only include characters that currently exist
  if (state.wishlist) {
    const existingIds = new Set(state.characters.map(c => c.id));
    Object.keys(state.wishlist).forEach(id => {
      if (!existingIds.has(id)) {
        delete state.wishlist[id];
      }
    });
  }
}

// One-time: after the old full-state data was loaded, write it back in compact form,
// keep a single backup copy of the old data, then drop the old keys.
function finishMigration() {
  if (!migrationSource) return;
  const src = migrationSource;
  migrationSource = null;
  if (!persistStateNow(true)) return; // new write failed -> leave the old data untouched
  try {
    if (localStorage.getItem(STORAGE_KEY) === null) return;
    localStorage.setItem(STORAGE_BACKUP_KEY, src.raw);
    localStorage.removeItem(OLD_STORAGE_KEY);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch (e) {
    console.warn('Migration cleanup skipped (backup could not be written).', e);
  }
}

// Writes only when something actually changed (or when forced). Lifecycle hooks below can
// therefore fire freely: an unchanged page writes nothing, and a stale background tab can no
// longer overwrite newer progress saved from another tab just by being closed.
function persistStateNow(force = false) {
  if (_persistSuspended) return false;
  if (!_dirty && !force) return true;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toSaved()));
    _dirty = false;
    return true;
  } catch (e) {
    showToast('⚠️ Storage full — your progress wasn\'t saved. Please export a backup!', 'warn');
    return false;
  }
}
const persistState = debounce(() => persistStateNow(), 300);

// pagehide + visibilitychange cover desktop and mobile (beforeunload is unreliable on mobile
// and redundant with pagehide). Wrapped in arrows so the Event isn't passed as `force`.
window.addEventListener('pagehide', () => persistStateNow());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) persistStateNow();
});

// Use for discrete user actions (level up/down, welcome, toggles, token +/-):
// flushes to localStorage immediately so other tabs/pages never read stale data.
function syncResourcesFromInputs() {
  ['magic', 'gems', 'dreamsparks'].forEach(f => {
    const el = getEl('res-' + f);
    if (el) state.resources[f] = Number(el.value) || 0;
  });
}

// Ask the browser not to evict our data under storage pressure. Done once ever, after a real
// user action (Firefox shows a permission prompt for this, so never on page load).
function requestPersistentStorageOnce() {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.persist) return;
    if (loadFilterState('persistAsked', false)) return;
    saveFilterState('persistAsked', true);
    navigator.storage.persisted().then(p => { if (!p) return navigator.storage.persist(); }).catch(() => { });
  } catch (e) { }
}

// Use for discrete user actions (level up/down, welcome, toggles, token +/-):
// flushes to localStorage immediately so other tabs/pages never read stale data.
function saveState() {
  syncResourcesFromInputs();
  _dirty = true;
  persistStateNow();
  requestPersistentStorageOnce();
}

// Use only for rapid/continuous input (e.g. typing in a resource number field)
// where debouncing avoids hammering localStorage on every keystroke.
function saveStateDebounced() {
  syncResourcesFromInputs();
  _dirty = true;
  persistState();
}

function collIcon(collection, size = 20) {
  const file = COLLECTION_ICONS[collection];
  if (!file) return '';
  const url = `https://disneymagicalkingdoms.fandom.com/wiki/Special:FilePath/${file}`;
  return `<img src="${url}" alt="${collection}" loading="lazy" decoding="async" style="width:${size}px;height:${size}px;object-fit:contain;vertical-align:middle;margin-right:5px;" onerror="this.style.display='none'">`;
}

function charImg(name, size) {
  size = size || 40;
  const url = CHAR_URLS[name];
  if (!url) return '';
  const s = size + 'px';
  return `<img src="${url}" alt="${name}" loading="lazy" decoding="async" style="width:${s};height:${s};object-fit:contain;" onerror="this.style.display='none'">`;
}

// ---- Collection helpers ----
function getAllCollections() {
  return [...new Set(DMK_CHARS.map(ch => ch[1]))].filter(Boolean).sort();
}

let _lastCollList = '';
function populateCollFilter() {
  const sel = getEl('collection-filter');
  if (!sel) return;
  const cols = getAllCollections();
  const key = cols.join('|');
  if (key === _lastCollList) return; // no change, skip rebuild
  _lastCollList = key;
  const current = sel.value;
  sel.innerHTML = '<option value="">All Collections</option>' +
    cols.map(col => `<option value="${col}" ${col === current ? 'selected' : ''}>${col}</option>`).join('');
}

// ---- end collection helpers ----

// ============ CHARACTERS ============


function refreshTrackerViews() {
  renderChars();
  renderTokens();
  updateDashboard();
}

function deductTokensForLevelUp(char, newLevel) {
  const td = DMK_CHAR_TOKENS[char.name];
  const lvl = td?.levels.find(l => l.level === newLevel);
  if (!td || !lvl?.quantities || !state.token_inventory) return; // no entry (e.g. Pluto at L1) = nothing to pay

  const sharedToken = td.tokens[0];
  const sharedChars = state.characters.filter(ch =>
    ch.collection === char.collection &&
    DMK_CHAR_TOKENS[ch.name]?.tokens?.[0] === sharedToken);
  const isPooled = sharedChars.length > 1;

  td.tokens.forEach((t, i) => {
    const qty = lvl.quantities[i] || 0;
    if (!qty) return;
    if (i === 0 && isPooled) {
      const pool = getCollectionTokenTotal(char.collection, t, sharedChars);
      distributeCollectionToken(char.collection, t, Math.max(0, pool - qty), sharedChars);
    } else if (state.token_inventory[char.name]?.[t]) {
      state.token_inventory[char.name][t] = Math.max(0, state.token_inventory[char.name][t] - qty);
    }
  });
}

function levelUp(id) {
  const c = state.characters.find(x => x.id === id);
  if (!c) return;
  const oldLevel = parseInt(c.level) || 0;
  const newLevel = !c.welcomed ? 1 : Math.min(oldLevel + 1, MAX_CHAR_LEVEL);
  if (!c.welcomed) c.welcomed = true;
  deductTokensForLevelUp(c, newLevel);
  c.level = newLevel;
  saveState();
  refreshTrackerViews();
}

function levelDown(id) {
  const c = state.characters.find(x => x.id === id);
  if (!c) return;
  const currentLevel = parseInt(c.level);
  if (currentLevel > 0) {
    c.level = currentLevel - 1;
    if (c.level === 0) c.welcomed = false;
  }
  saveState();
  refreshTrackerViews();
}

function toggleWishlist(id) {
  const c = state.characters.find(x => x.id === id);
  if (!c || c.welcomed) return;
  if (!state.wishlist) state.wishlist = {};
  state.wishlist[id] = !state.wishlist[id];
  saveState();
  refreshTrackerViews();
}

function welcomeChar(id) {
  const c = state.characters.find(x => x.id === id);
  if (!c) return;
  deductTokensForLevelUp(c, 1); // no-op for premium/event chars (no DMK_CHAR_TOKENS entry)
  c.welcomed = true;
  if (c.level === 0) c.level = 1;
  if (state.wishlist) delete state.wishlist[c.id];
  saveState();
  refreshTrackerViews();
}

function removeChar(id) {
  const ch = state.characters.find(x => x.id === id);
  if (!ch) return;
  ch.welcomed = false;
  ch.level = 0;
  saveState();
  refreshTrackerViews();
}

let charFilter = loadFilterState('chars', 'all');

function filterChars(f, btn) {
  charFilter = f;
  saveFilterState('chars', f);
  document.querySelectorAll('#tab-characters .filter-btn').forEach(b => {
    const filterValue = b.dataset.filter;
    b.classList.toggle('active', filterValue === f);
  });
  renderChars();
}

function renderChars() {
  const grid = getEl('char-grid');
  const searchQ = (getEl('char-search-input')?.value || '').trim().toLowerCase();

  let chars = state.characters;
  if (charFilter === 'welcomed') chars = chars.filter(c => c.welcomed);
  if (charFilter === 'not-welcomed') chars = chars.filter(c => !c.welcomed);
  if (charFilter === 'wishlist') chars = chars.filter(c => !c.welcomed && state.wishlist?.[c.id]);
  if (charFilter === 'needs-level') chars = chars.filter(c => c.welcomed && parseInt(c.level) < MAX_CHAR_LEVEL);
  if (charFilter === 'maxed') chars = chars.filter(c => c.welcomed && parseInt(c.level) >= MAX_CHAR_LEVEL);
  if (charFilter === 'storyline') chars = chars.filter(c => c.type === 'storyline');
  if (charFilter === 'event') chars = chars.filter(c => c.type === 'event');
  if (charFilter === 'premium') chars = chars.filter(c => c.type === 'premium');
  if (searchQ) chars = chars.filter(c => c.name.toLowerCase().includes(searchQ) || (c.collection || '').toLowerCase().includes(searchQ));

  populateCollFilter();

  const collFilter = getEl('collection-filter')?.value || '';
  if (collFilter) chars = chars.filter(c => (c.collection || '') === collFilter);

  if (grid) {
    if (!chars.length) {
      grid.innerHTML = `<div class="empty-state" id="char-empty"><div class="es-icon">🏰</div><p>No characters match this filter.</p></div>`;
      return;
    }

    grid.innerHTML = chars.map(c => {
      const level = parseInt(c.level) || 0;
      const pct = (level / MAX_CHAR_LEVEL) * 100;
      const maxed = c.welcomed && level >= MAX_CHAR_LEVEL;
      const typeLabel = c.type === 'storyline' ? '📖 Storyline' : c.type === 'premium' ? '💎 Premium' : '🎉 Event';
      const collLabel = c.collection || '—';
      let actionBtn = '';
      if (!c.welcomed) {
        actionBtn = `<button class="btn-sm btn-welcome" data-action="welcome" data-id="${c.id}">Welcome</button>`;
      } else if (maxed) {
        actionBtn = `<button class="btn-sm btn-plus" style="background:var(--gold);cursor:default;opacity:0.8;" disabled>★ MAX</button>`;
      } else {
        actionBtn = `<button class="btn-sm btn-plus" data-action="levelup" data-id="${c.id}">+Lvl</button>`;
      }
      const isWishlisted = !c.welcomed && state.wishlist?.[c.id];
      return `
    <div class="char-card ${c.welcomed ? 'welcomed' : 'not-welcomed'} ${maxed ? 'maxed' : ''}" style="position:relative;">
      ${!c.welcomed ? `<button class="btn-wishlist" data-action="toggle-wishlist" data-id="${c.id}" title="${isWishlisted ? 'Remove from wishlist' : 'Add to wishlist'}" style="position:absolute;top:5px;right:5px;background:none;border:none;cursor:pointer;font-size:15px;line-height:1;padding:2px;z-index:2;">${isWishlisted ? '⭐' : '☆'}</button>` : ''}
      <div class="char-top">
        <div class="char-emoji">${charImg(c.name, 40) || c.emoji || '🎪'}</div>
        <div class="char-info">
          <div class="char-name">${esc(c.name)}</div>
          <div class="char-type">${typeLabel} · ${collIcon(collLabel, 14)}${esc(collLabel)}</div>
        </div>
      </div>
      <div class="level-display">
        <span class="level-label">${c.welcomed ? 'LEVEL' : 'NOT WELCOMED'}</span>
        <span class="level-val">${c.welcomed ? level + ' / ' + MAX_CHAR_LEVEL : '—'}</span>
      </div>
      <div class="level-bar"><div class="level-bar-fill" style="width:${pct}%"></div></div>
      <div class="char-actions">
        ${actionBtn}
        <button class="btn-sm btn-minus" data-action="leveldown" data-id="${c.id}">−Lvl</button>
        ${c.welcomed ? `<button class="btn-sm btn-minus" style="font-size:10px;" data-action="remove" data-id="${c.id}">Unwelcome</button>` : ''}
      </div>
    </div>`;
    }).join('');
  }
}

// Single delegated listener on the grid container
const grid = getEl('char-grid');
if (grid) {
  grid.addEventListener('click', function (e) {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;

    const id = btn.dataset.id;
    const action = btn.dataset.action;

    if (action === 'levelup') levelUp(id);
    if (action === 'leveldown') levelDown(id);
    if (action === 'welcome') welcomeChar(id);
    if (action === 'remove') removeChar(id);
    if (action === 'toggle-wishlist') toggleWishlist(id);
  });
}


// Assign stable IDs to every quest
STORYLINE_ARCS.forEach(arc => {
  arc.quests.forEach((q, i) => { q.id = String(i); });
});


// ============ CAMPAIGN STATE HELPERS ============
let arcFilter = loadFilterState('arc', 'all');

function getArcQuestState(arcId, questId, questMap) {
  const key = arcId + '_' + questId;
  if (questMap) return questMap.get(key) ?? false;
  if (!state.quests) state.quests = [];
  const q = state.quests.find(x => x.id === key);
  return q ? q.done : false;
}

function buildQuestMap() {
  const map = new Map();
  (state.quests || []).forEach(q => map.set(q.id, q.done));
  return map;
}

function toggleArcQuest(arcId, questId) {
  if (!state.quests) state.quests = [];
  const key = arcId + '_' + questId;
  const q = state.quests.find(x => x.id === key);
  if (q) { q.done = !q.done; }
  else { state.quests.push({ id: key, done: true }); }
  saveState();

  // Fall back to full re-render if search/filter is active — visibility may have changed
  const search = (getEl('campaign-search')?.value || '').trim();
  if (search || arcFilter !== 'all') { renderQuests(); return; }

  const arc = STORYLINE_ARCS.find(a => a.id === arcId);
  if (!arc) { renderQuests(); return; }

  // Compute arc stats before and after the toggle
  const questMap = buildQuestMap();
  const d = arc.quests.filter(q => getArcQuestState(arc.id, q.id, questMap)).length;
  const t = arc.quests.length;
  const newStatus = d === t ? 'done' : d > 0 ? 'progress' : 'todo';

  // Reconstruct pre-toggle d to determine old status
  const wasDone = q ? !q.done : false; // q.done reflects the NEW state after toggle above
  const oldD = wasDone ? d - 1 : d + 1;
  const oldStatus = oldD === t ? 'done' : oldD > 0 ? 'progress' : 'todo';

  // If arc status changed, border/header colours need updating — full re-render
  if (newStatus !== oldStatus) { renderQuests(); return; }

  // --- In-place updates ---
  const arcPct = t > 0 ? Math.round(d / t * 100) : 0;
  const remaining = t - d;
  const statusColor = newStatus === 'done' ? 'var(--green)' : newStatus === 'progress' ? 'var(--gold)' : 'var(--muted)';
  const statusIcon = newStatus === 'done' ? '✓' : newStatus === 'progress' ? '◑' : '○';

  // 1. Toggle the quest item class and check mark
  const questEl = document.querySelector(`.quest-item[data-arc="${arcId}"][data-quest="${questId}"]`);
  if (questEl) {
    const isDone = getArcQuestState(arcId, questId, questMap);
    questEl.classList.toggle('done', isDone);
    const checkEl = questEl.querySelector('.quest-check');
    if (checkEl) checkEl.textContent = isDone ? '✓' : '';
  }

  // 2. Update arc header — count, pct, progress bar fill, remaining label
  const arcCard = document.querySelector(`#arc-body-${arcId}`)?.closest('.card');
  if (arcCard) {
    const countEl = arcCard.querySelector('[data-arc-count]');
    if (countEl) { countEl.textContent = `${statusIcon} ${d}/${t}`; countEl.style.color = statusColor; }

    const pctEl = arcCard.querySelector('[data-arc-pct]');
    if (pctEl) pctEl.textContent = arcPct + '%';

    const fillEl = arcCard.querySelector('[data-arc-fill]');
    if (fillEl) { fillEl.style.width = arcPct + '%'; fillEl.style.background = `linear-gradient(90deg,var(--teal),${statusColor})`; }

    const remEl = arcCard.querySelector('[data-arc-remaining]');
    if (remEl) {
      remEl.textContent = remaining > 0 ? `${remaining} quest${remaining > 1 ? 's' : ''} remaining` : '';
      remEl.style.display = (newStatus !== 'done' && remaining > 0) ? '' : 'none';
    }

    // Update Complete All button visibility and text
    const completeBtn = arcCard.querySelector('button[data-action="complete-all-arc-quests"]');
    const uncompleteBtn = arcCard.querySelector('button[data-action="uncomplete-all-arc-quests"]');
    if (newStatus !== 'done') {
      if (completeBtn) completeBtn.style.display = '';
      if (uncompleteBtn) uncompleteBtn.style.display = 'none';
    } else {
      if (completeBtn) completeBtn.style.display = 'none';
      if (uncompleteBtn) uncompleteBtn.style.display = '';
    }
  }

  // 3. Update top-level progress bar and act pills only
  renderQuestsHeader();
  // 4. Refresh active quests panel if a pinned quest was toggled
  renderActiveQuests();
}

// Updates only the top progress bar and act pills — called from toggleArcQuest in-place path
function renderQuestsHeader() {
  const questMap = buildQuestMap();
  let totalQ = 0, doneQ = 0, totalSide = 0, doneSide = 0;
  STORYLINE_ARCS.forEach(arc => {
    arc.quests.forEach(q => {
      if (arc.side) { totalSide++; if (getArcQuestState(arc.id, q.id, questMap)) doneSide++; }
      else { totalQ++; if (getArcQuestState(arc.id, q.id, questMap)) doneQ++; }
    });
  });
  const pct = totalQ > 0 ? Math.round(doneQ / totalQ * 100) : 0;
  const story_pct_label = getEl('story-pct-label');
  if (story_pct_label) story_pct_label.textContent = `${doneQ} / ${totalQ} main quests (${pct}%) · ${doneSide}/${totalSide} side`;
  const story_prog_bar = getEl('story-prog-bar');
  if (story_prog_bar) story_prog_bar.style.width = pct + '%';

  const pillRow = getEl('arc-pill-row');
  if (!pillRow) return;
  const actNums = [...new Set(STORYLINE_ARCS.map(a => a.act))].sort((a, b) => a - b);
  pillRow.innerHTML = actNums.map(actNum => {
    const actArcs = STORYLINE_ARCS.filter(a => a.act === actNum);
    const aD = actArcs.reduce((s, a) => s + a.quests.filter(q => getArcQuestState(a.id, q.id, questMap)).length, 0);
    const aT = actArcs.reduce((s, a) => s + a.quests.length, 0);
    const aPct = aT > 0 ? Math.round(aD / aT * 100) : 0;
    const col = aPct === 100 ? 'var(--green)' : aPct > 0 ? 'var(--gold)' : 'var(--muted)';
    const bg = aPct === 100 ? 'rgba(57,232,124,0.12)' : aPct > 0 ? 'rgba(245,200,66,0.1)' : 'rgba(255,255,255,0.05)';
    const landNames = { 1: 'Toontown', 2: 'Tomorrowland', 3: 'Fantasyland', 4: 'Frontierland', 5: 'Adventureland' };
    return `<span style="font-size:11px;font-weight:700;padding:3px 10px;border-radius:10px;background:${bg};color:${col}">Act ${actNum} ${landNames[actNum] || ''}: ${aD}/${aT}</span>`;
  }).join('');
}

function filterArcs(f, btn) {
  arcFilter = f;
  saveFilterState('arc', f);
  document.querySelectorAll('#tab-campaign .filter-btn').forEach(b => {
    const filterValue = b.dataset.filter;
    b.classList.toggle('active', filterValue === f);
  });
  renderQuests();
}

function expandAllArcs() {
  document.querySelectorAll('[id^="arc-body-"]').forEach(el => el.style.display = '');
}

function completeAllArcQuests(arcId) {
  if (!state.quests) state.quests = [];
  const arc = STORYLINE_ARCS.find(a => a.id === arcId);
  if (!arc) return;

  // Mark all quests in this arc as done
  arc.quests.forEach(q => {
    const key = arcId + '_' + q.id;
    const existing = state.quests.find(x => x.id === key);
    if (existing) {
      existing.done = true;
    } else {
      state.quests.push({ id: key, done: true });
    }
  });

  saveState();
  renderQuests(); // Full re-render to update everything
}

function uncompleteAllArcQuests(arcId) {
  if (!state.quests) state.quests = [];
  const arc = STORYLINE_ARCS.find(a => a.id === arcId);
  if (!arc) return;

  // Mark all quests in this arc as not done
  arc.quests.forEach(q => {
    const key = arcId + '_' + q.id;
    const existing = state.quests.find(x => x.id === key);
    if (existing) {
      existing.done = false;
    }
  });

  saveState();
  renderQuests(); // Full re-render to update everything
}

function collapseAllArcs() {
  document.querySelectorAll('[id^="arc-body-"]').forEach(el => el.style.display = 'none');
}

function renderQuests() {
  renderQuestsHeader();
  renderActiveQuests();

  const questMap = buildQuestMap();
  const arcStats = STORYLINE_ARCS.map(arc => {
    const d = arc.quests.filter(q => getArcQuestState(arc.id, q.id, questMap)).length;
    const t = arc.quests.length;
    const status = d === t ? 'done' : d > 0 ? 'progress' : 'todo';
    return { arc, d, t, status };
  });

  const search = (getEl('campaign-search')?.value || '').trim().toLowerCase();

  let arcs = arcStats;
  if (arcFilter === 'done') arcs = arcs.filter(x => x.status === 'done');
  if (arcFilter === 'inprogress') arcs = arcs.filter(x => x.status === 'progress');
  if (arcFilter === 'todo') arcs = arcs.filter(x => x.status === 'todo');
  if (arcFilter === 'main') arcs = arcs.filter(x => !x.arc.side);
  if (arcFilter === 'side') arcs = arcs.filter(x => !!x.arc.side);

  if (search) {
    arcs = arcs.filter(({ arc }) =>
      arc.title.toLowerCase().includes(search) ||
      arc.quests.some(q =>
        q.name.toLowerCase().includes(search) ||
        (q.chars || []).some(c => c.toLowerCase().includes(search))
      )
    );
  }

  const container = getEl('arc-list');
  if (!container) return;

  if (!arcs.length) {
    container.innerHTML = '<div class="empty-state"><div class="es-icon">📖</div><p>No arcs match this filter.</p></div>';
    return;
  }

  const firstActive = arcs.find(x => x.status === 'progress') || arcs.find(x => x.status === 'todo');

  {
    container.innerHTML = arcs.map(({ arc, d, t, status }) => {
      const arcPct = t > 0 ? Math.round(d / t * 100) : 0;
      const statusColor = status === 'done' ? 'var(--green)' : status === 'progress' ? 'var(--gold)' : 'var(--muted)';
      const statusIcon = status === 'done' ? '✓' : status === 'progress' ? '◑' : '○';
      const isSide = !!arc.side;
      const headerBg = isSide
        ? (status === 'done' ? 'rgba(57,232,124,0.10)' : status === 'progress' ? 'rgba(87,210,255,0.10)' : 'rgba(87,210,255,0.04)')
        : (status === 'done' ? 'rgba(57,232,124,0.08)' : status === 'progress' ? 'rgba(245,200,66,0.07)' : 'rgba(255,255,255,0.03)');

      const existingBody = getEl('arc-body-' + arc.id);
      const isOpen = search
        ? true
        : existingBody
          ? existingBody.style.display !== 'none'
          : (status === 'progress' || arc === firstActive?.arc);
      const remaining = t - d;

      const questsHtml = arc.quests.map(q => {
        const done = getArcQuestState(arc.id, q.id, questMap);
        const pinned = isQuestPinned(arc.id, q.id);
        const pinBtn = !done
          ? `<button class="pin-quest-btn" data-action="toggle-pin-quest" data-arc="${arc.id}" data-quest="${q.id}"
               title="${pinned ? 'Unpin quest' : 'Pin to Active Quests'}"
               style="background:none;border:none;cursor:pointer;font-size:11px;padding:0 2px;line-height:1;opacity:${pinned ? '1' : '0.4'};flex-shrink:0;transition:opacity 0.15s;"
             >${pinned ? '📌' : '📍'}</button>`
          : '';
        const matchesSearch = search && (
          q.name.toLowerCase().includes(search) ||
          (q.chars || []).some(c => c.toLowerCase().includes(search))
        );
        const charsHtml = q.chars && q.chars.length
          ? q.chars.map(c => {
            const charMatches = search && c.toLowerCase().includes(search);
            return `<span style="font-size:10px;background:${charMatches ? 'rgba(245,200,66,0.25)' : 'rgba(255,255,255,0.07)'};
                padding:1px 6px;border-radius:6px;margin-right:3px;
                ${charMatches ? 'color:var(--gold);font-weight:700;' : ''}">${c}</span>`;
          }).join('')
          : '';
        return `
          <div class="quest-item ${done ? 'done' : ''}"
            data-arc="${arc.id}" data-quest="${q.id}"
            style="cursor:pointer;user-select:none;${matchesSearch ? 'background:rgba(245,200,66,0.05);border-radius:8px;' : ''}">
            <div class="quest-check">${done ? '✓' : ''}</div>
            <div class="quest-content" style="flex:1;min-width:0;">
              <div class="quest-name" style="display:flex;align-items:center;gap:4px;">
                <span>${esc(q.name)}</span>${pinBtn}
              </div>
              ${charsHtml ? `<div style="margin-top:4px;">${charsHtml}</div>` : ''}
              ${q.tip ? `<div style="font-size:10px;color:var(--teal);margin-top:3px;">💡 ${esc(q.tip)}</div>` : ''}
            </div>
          </div>`;
      }).join('');

      return `
      <div class="card" style="margin-bottom:10px;border-color:${statusColor}22;">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;background:${headerBg};border-radius:10px;padding:10px 12px;cursor:pointer;" data-action="toggle-arc" data-arc="${arc.id}">
          <span style="font-size:24px;">${arc.emoji}</span>
          <div style="flex:1;min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span style="font-size:10px;font-weight:800;background:rgba(245,200,66,0.18);color:var(--gold);padding:1px 7px;border-radius:6px;">ACT ${arc.act}</span>
              ${isSide ? `<span class="badge badge-teal">SIDE</span>` : ''}
              <span style="font-weight:800;font-size:14px;">${collIcon(arc.collection || '', 18)}${esc(arc.title)}</span>
            </div>
            <div style="font-size:11px;color:var(--muted);margin-top:2px;">${esc(arc.desc)}</div>
            ${arc.unlock ? `<div style="font-size:10px;color:var(--teal);margin-top:2px;">🔓 Unlocks after: ${esc(arc.unlock)}</div>` : ''}
            ${status !== 'done' && remaining > 0 ? `<div data-arc-remaining style="font-size:10px;color:var(--muted);margin-top:2px;">${remaining} quest${remaining > 1 ? 's' : ''} remaining</div>` : `<div data-arc-remaining style="display:none;font-size:10px;color:var(--muted);margin-top:2px;"></div>`}
          </div>
          <div style="text-align:right;flex-shrink:0;">
            <div data-arc-count style="font-size:12px;font-weight:800;color:${statusColor}">${statusIcon} ${d}/${t}</div>
            <div data-arc-pct style="font-size:10px;color:var(--muted);">${arcPct}%</div>
            ${status !== 'done'
          ? `<button data-action="complete-all-arc-quests" data-arc="${arc.id}" style="font-size:10px;padding:2px 6px;margin-top:4px;border-radius:4px;border:1px solid var(--border);background:var(--card2);color:var(--text);cursor:pointer;">Complete All</button>`
          : `<button data-action="uncomplete-all-arc-quests" data-arc="${arc.id}" style="font-size:10px;padding:2px 6px;margin-top:4px;border-radius:4px;border:1px solid var(--border);background:var(--card2);color:var(--text);cursor:pointer;">Uncomplete All</button>`}
          </div>
        </div>
        <div style="height:4px;background:rgba(255,255,255,0.06);border-radius:10px;overflow:hidden;margin-bottom:10px;">
          <div data-arc-fill style="height:100%;width:${arcPct}%;border-radius:10px;background:linear-gradient(90deg,var(--teal),${statusColor});transition:width 0.4s;"></div>
        </div>
        <div id="arc-body-${arc.id}" class="quest-list" style="${isOpen ? '' : 'display:none;'}">
          ${questsHtml}
        </div>
      </div>`;
    }).join('');

  }
}

// One delegated listener instead of one per quest row on every render.
const _arcListEl = getEl('arc-list');
if (_arcListEl) {
  _arcListEl.addEventListener('click', e => {
    if (e.target.closest('[data-action]')) return;
    const el = e.target.closest('.quest-item[data-arc]');
    if (el) toggleArcQuest(el.dataset.arc, el.dataset.quest);
  });
}

function toggleArcCollapse(arcId) {
  const body = getEl('arc-body-' + arcId);
  if (body) body.style.display = body.style.display === 'none' ? '' : 'none';
}

// ============ DECORATIONS ============
let decFilter = loadFilterState('dec', 'all');
let decCatFilter = loadFilterState('decCat', '');

function setDecFilter(f, btn) {
  decFilter = f;
  saveFilterState('dec', f);
  ['all', 'owned', 'missing'].forEach(k => {
    const b = getEl('dec-btn-' + k);
    if (b) b.classList.toggle('active', k === f);
  });
  renderDecorations();
}

function setDecCatFilter(f, btn) {
  decCatFilter = f;
  saveFilterState('decCat', f);
  ['', 'Trophy', 'Greenery', 'Monument', 'Scenery', 'Amenity'].forEach(k => {
    const id = 'dec-cat-' + (k === '' ? 'all' : k.toLowerCase());
    const b = getEl(id);
    if (b) b.classList.toggle('active', k === f);
  });
  renderDecorations();
}

function initDecCollFilter() {
  const sel = getEl('dec-coll-filter');
  if (!sel || sel.options.length > 1) return;
  const colls = [...new Set(DMK_DECORATIONS.map(d => d.collection))].sort();
  colls.forEach(c => {
    const o = document.createElement('option');
    o.value = c; o.textContent = c;
    sel.appendChild(o);
  });
}

function toggleDecOwned(name) {
  if (!state.decorations_owned) state.decorations_owned = {};
  state.decorations_owned[name] = !state.decorations_owned[name];
  saveState();
  renderDecorations();
}

function renderDecorations() {
  if (typeof DMK_DECORATIONS === 'undefined') return;
  initDecCollFilter();
  const grid = getEl('dec-grid');
  if (!grid) return;

  const search = (getEl('dec-search')?.value || '').toLowerCase();
  const coll = getEl('dec-coll-filter')?.value || '';
  const sort = getEl('dec-sort')?.value || 'name';

  let items = DMK_DECORATIONS.filter(d => {
    const owned = state.decorations_owned?.[d.name];
    if (decFilter === 'owned' && !owned) return false;
    if (decFilter === 'missing' && owned) return false;
    if (decCatFilter && d.category !== decCatFilter) return false;
    if (coll && d.collection !== coll) return false;
    if (search &&
      !d.name.toLowerCase().includes(search) &&
      !d.collection.toLowerCase().includes(search) &&
      !d.category.toLowerCase().includes(search)) return false;
    return true;
  });

  if (sort === 'collection') items.sort((a, b) => a.collection.localeCompare(b.collection) || a.name.localeCompare(b.name));
  else if (sort === 'category') items.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  else if (sort === 'size') items.sort((a, b) => a.size.localeCompare(b.size) || a.name.localeCompare(b.name));
  else if (sort === 'elixir') items.sort((a, b) => (b.elixir || 0) - (a.elixir || 0) || a.name.localeCompare(b.name));
  else items.sort((a, b) => a.name.localeCompare(b.name));

  // Progress bar
  const totalAll = DMK_DECORATIONS.length;
  const ownedAll = DMK_DECORATIONS.filter(d => state.decorations_owned?.[d.name]).length;
  const pct = totalAll > 0 ? Math.round(ownedAll / totalAll * 100) : 0;
  const pctLabel = getEl('dec-pct-label');
  if (pctLabel) pctLabel.textContent = `${ownedAll} / ${totalAll} owned (${pct}%)`;
  const progBar = getEl('dec-prog-bar');
  if (progBar) progBar.style.width = pct + '%';

  const countEl = getEl('dec-count');
  if (countEl) countEl.textContent = items.length + ' decorations';

  const catEmoji = { Trophy: '🏆', Greenery: '🌿', Monument: '🗿', Scenery: '🏞️', Amenity: '🪑' };
  const catColor = { Trophy: 'var(--gold)', Greenery: '#34d399', Monument: '#9ca3af', Scenery: '#60a5fa', Amenity: '#f472b6' };
  const rarityColor = { Common: '#9ca3af', Uncommon: '#34d399', Rare: '#60a5fa', Epic: '#c084fc', Legendary: '#fbbf24' };

  if (!items.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div class="es-icon">🎀</div><p>No decorations match this filter.</p></div>`;
    return;
  }

  grid.innerHTML = items.map(d => {
    const owned = state.decorations_owned?.[d.name];
    const col = catColor[d.category] || 'var(--muted)';
    const rCol = rarityColor[d.rarity] || 'var(--muted)';
    const borderCol = owned ? 'var(--green)' : 'var(--border)';
    const bgStyle = owned ? 'background:rgba(57,232,124,0.04);' : '';

    return `<div class="item-card cv-auto" style="border-color:${borderCol};${bgStyle}">
      <div style="display:flex;align-items:flex-start;gap:10px;">
        <span style="font-size:26px;line-height:1;">${d.emoji}</span>
        <div style="flex:1;min-width:0;">
          <div style="font-weight:800;font-size:13px;line-height:1.3;">${esc(d.name)}</div>
          <div style="font-size:11px;color:var(--muted);margin-top:2px;">${collIcon(d.collection, 14)}${esc(d.collection)}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:5px;">
            <span class="badge" style="color:${col};">${catEmoji[d.category] || ''} ${d.category}</span>
            <span class="badge" style="color:${rCol};">${d.rarity || ''}</span>
            ${owned ? `<span class="badge badge-green">✓ OWNED</span>` : ''}
          </div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:11px;">
        <div class="stat-cell">
          <div class="stat-cell-label">Size</div>
          <div class="stat-cell-value">${d.size}</div>
        </div>
        <div class="stat-cell">
          <div class="stat-cell-label">⚗️ Elixir</div>
          <div class="stat-cell-value" style="color:${rCol};">${d.elixir || '—'}</div>
        </div>
      </div>
      <button class="dec-card-btn card-action-btn ${owned ? 'owned' : 'unowned'}" data-name="${esc(d.name)}">
        ${owned ? '✓ Mark as Not Owned' : '＋ Mark as Owned'}
      </button>
    </div>`;
  }).join('');
}

// ============ DASHBOARD ============
function updateDashboard() {
  const chars = state.characters;
  const welcomed = chars.filter(c => c.welcomed).length;
  const maxed = chars.filter(c => c.level >= c.max && c.welcomed).length;
  // Count done quests across all arcs
  let questsDone = 0;
  if (STORYLINE_ARCS) {
    STORYLINE_ARCS.forEach(arc => {
      arc.quests.forEach(q => {
        if (getArcQuestState(arc.id, q.id)) questsDone++;
      });
    });
  }

  const stat_chars = getEl('stat-chars')
  if (stat_chars) stat_chars.textContent = welcomed + ' / ' + chars.length;
  const stat_maxed = getEl('stat-maxed');
  if (stat_maxed) stat_maxed.textContent = maxed;
  const totalArqQuests = STORYLINE_ARCS ? STORYLINE_ARCS.reduce((s, a) => s + a.quests.length, 0) : 0;

  const stat_quests = getEl('stat-quests');
  if (stat_quests) stat_quests.textContent = questsDone + '/' + totalArqQuests;

  if (state.attractions && state.attractions.length) {
    const attrBuilt = state.attractions.filter(a => a.built).length;
    const attrTotal = state.attractions.length;
    const attrEl = getEl('stat-attractions');
    if (attrEl) attrEl.textContent = attrBuilt + ' / ' + attrTotal;
    const attrBarEl = getEl('dash-attr-bar');
    const attrPctEl = getEl('dash-attr-pct');
    const attrPct = attrTotal > 0 ? Math.round(attrBuilt / attrTotal * 100) : 0;
    if (attrBarEl) attrBarEl.style.width = attrPct + '%';
    if (attrPctEl) attrPctEl.textContent = attrPct + '%';
  }

  // Costumes
  if (state.costumes && state.costumes.length) {
    const cosOwned = state.costumes.filter(c => c.owned).length;
    const cosTotal = state.costumes.length;
    const cosPct = cosTotal > 0 ? Math.round(cosOwned / cosTotal * 100) : 0;
    const cosBar = getEl('dash-cos-bar'); const cosPctEl = getEl('dash-cos-pct');
    if (cosBar) cosBar.style.width = cosPct + '%';
    if (cosPctEl) cosPctEl.textContent = cosOwned + ' / ' + cosTotal;
  }

  // Floats
  if (typeof DMK_FLOATS !== 'undefined') {
    const floatOwned = DMK_FLOATS.filter(f => state.floats_owned?.[f.name]).length;
    const floatTotal = DMK_FLOATS.length;
    const floatPct = floatTotal > 0 ? Math.round(floatOwned / floatTotal * 100) : 0;
    const floatBar = getEl('dash-float-bar'); const floatPctEl = getEl('dash-float-pct');
    if (floatBar) floatBar.style.width = floatPct + '%';
    if (floatPctEl) floatPctEl.textContent = floatOwned + ' / ' + floatTotal;
  }

  // Concessions
  if (typeof DMK_CONCESSIONS_DATA !== 'undefined') {
    const conOwned = DMK_CONCESSIONS_DATA.filter(c => state.concessions_owned?.[c.name]).length;
    const conTotal = DMK_CONCESSIONS_DATA.length;
    const conPct = conTotal > 0 ? Math.round(conOwned / conTotal * 100) : 0;
    const conBar = getEl('dash-con-bar'); const conPctEl = getEl('dash-con-pct');
    if (conBar) conBar.style.width = conPct + '%';
    if (conPctEl) conPctEl.textContent = conOwned + ' / ' + conTotal;
  }

  // Decorations
  if (typeof DMK_DECORATIONS !== 'undefined') {
    const decOwned = DMK_DECORATIONS.filter(d => state.decorations_owned?.[d.name]).length;
    const decTotal = DMK_DECORATIONS.length;
    const decPct = decTotal > 0 ? Math.round(decOwned / decTotal * 100) : 0;
    const decBar = getEl('dash-dec-bar'); const decPctEl = getEl('dash-dec-pct');
    if (decBar) decBar.style.width = decPct + '%';
    if (decPctEl) decPctEl.textContent = decOwned + ' / ' + decTotal;
  }

  const storyPct = totalArqQuests > 0 ? Math.round(questsDone / totalArqQuests * 100) : 0;
  const charsPct = chars.length > 0 ? Math.round(welcomed / chars.length * 100) : 0;

  const dashStoryPct = getEl('dash-story-pct');
  if (dashStoryPct) dashStoryPct.textContent = storyPct + '%';
  const dashStoryBar = getEl('dash-story-bar');
  if (dashStoryBar) dashStoryBar.style.width = storyPct + '%';
  const dashCharsPct = getEl('dash-chars-pct');
  if (dashCharsPct) dashCharsPct.textContent = charsPct + '%';
  const dashCharsBar = getEl('dash-chars-bar');
  if (dashCharsBar) dashCharsBar.style.width = charsPct + '%';

  // Sync resource inputs
  const res_magic = getEl('res-magic');
  if (res_magic) res_magic.value = state.resources.magic || 0;
  const res_gems = getEl('res-gems');
  if (res_gems) res_gems.value = state.resources.gems || 0;
  const res_dreamsparks = getEl('res-dreamsparks');
  if (res_dreamsparks) res_dreamsparks.value = state.resources.dreamsparks || 0;

  // Focus list
  const focusItems = [];
  const missingDecorations = DMK_DECORATIONS
    ? DMK_DECORATIONS.filter(d => !state.decorations_owned?.[d.name])
    : [];
  if (missingDecorations.length > 0 && missingDecorations.length <= 20) {
    focusItems.push({ icon: '🎀', text: `<strong>${missingDecorations.length} decoration(s)</strong> almost complete — visit the Decorations tab to finish your collection.` });
  }
  const needsLevel = chars.filter(c => c.welcomed && parseInt(c.level) < MAX_CHAR_LEVEL);
  if (needsLevel.length) focusItems.push({ icon: '⬆️', text: `<strong>${needsLevel.length} character(s)</strong> can be leveled up. Prioritize characters blocking quest progress!` });
  const notWelcomed = chars.filter(c => !c.welcomed);
  const notWelcomedStory = notWelcomed.filter(c => c.type === 'storyline');
  if (notWelcomedStory.length) focusItems.push({ icon: '🏰', text: `<strong>${notWelcomedStory.length} storyline character(s)</strong> not yet welcomed (${notWelcomed.length} total). Tap a card to welcome them!` });
  // Find next pending arc quest
  let nextQuest = null, nextArc = null;
  outerLoop: for (const arc of (STORYLINE_ARCS || [])) {
    for (const q of arc.quests) {
      if (!getArcQuestState(arc.id, q.id)) { nextQuest = q; nextArc = arc; break outerLoop; }
    }
  }
  if (nextQuest) focusItems.push({ icon: '📖', text: `Next quest: <strong>${nextQuest.name}</strong> (${nextArc.title}) — needs: ${nextQuest.chars.join(', ')}` });

  const focusList = getEl('focus-list');
  if (!focusList) return;
  if (!focusItems.length) {
    focusList.innerHTML = '<div class="tip-item"><span class="tip-icon">🏆</span><div class="tip-text">Your kingdom is in great shape! Keep collecting and check back after adding more characters or quests.</div></div>';
  } else {
    focusList.innerHTML = focusItems.map(f => `<div class="tip-item"><span class="tip-icon">${f.icon}</span><div class="tip-text">${f.text}</div></div>`).join('');
  }
}

// ============================================================
// ATTRACTION TOKEN TASKS — index + status logic (no UI)
// Paste into main.js (after loadAttractions/loadCostumes) or load as its own <script>.
// Relies on globals that already exist: state, normalizeKey, DMK_TOKEN_ACTIVITIES,
// DMK_CHAR_TOKENS, getNeededQty, getEffectiveTokenHave.
// ============================================================

function parseLevelNum(s) {
  const m = /(\d+)/.exec(String(s || ''));
  return m ? parseInt(m[1], 10) : 0;
}

function timeToMinutes(t) {
  const m = /(\d+)\s*([hm])/i.exec(String(t || ''));
  if (!m) return 99999;
  return parseInt(m[1], 10) * (m[2].toLowerCase() === 'h' ? 60 : 1);
}

// ---- Step 2: invert DMK_TOKEN_ACTIVITIES into attraction -> tasks (built once) ----
let ATTR_TASKS = null; // normalizeKey(attractionName) -> [task]

// Converts one DMK_TOKEN_ACTIVITIES row into a task object (null for floats).
// Works with old-format rows too (no requires / source_type).
function rowToTask(token, r) {
  if (r.source_type === 'float' || r.char_level === 'Float') return null;
  if (r.source_type === 'attraction') {
    const lvl = parseLevelNum(r.char_level);
    return {
      token, kind: 'attraction', char: r.char, activity: r.activity, time: r.time,
      enchRequired: lvl, requiresAttractions: [{ name: r.char, ench_level: lvl }],
      costumes: [], chars: [], alsoDrops: [],
    };
  }
  const names = String(r.char).split(/\s\+\s/).map(s => s.trim()).filter(Boolean);
  return {
    token, kind: 'character', char: r.char, activity: r.activity, time: r.time,
    enchRequired: 0,
    requiresAttractions: r.requires?.attractions || [],
    costumes: r.requires?.costumes || [],
    chars: names.map((n, i) => ({ name: n, level: parseLevelNum(i === 0 ? r.char_level : (r.with_level || r.char_level)) })),
    alsoDrops: [],
  };
}

function buildAttrTasks() {
  const index = {};
  const add = (attrName, task) => {
    const key = normalizeKey(attrName);
    (index[key] = index[key] || []).push(task);
  };
  Object.entries(DMK_TOKEN_ACTIVITIES).forEach(([token, rows]) => {
    rows.forEach(r => {
      const task = rowToTask(token, r);
      if (!task) return;
      if (task.kind === 'attraction') { add(r.char, task); return; }
      // character task: listed under every attraction it requires
      task.requiresAttractions.forEach(a => add(a.name, { ...task, enchRequired: a.ench_level || 0 }));
    });
  });
  return index;
}

// ---- tokens that welcomed, non-maxed characters still need (same rules as renderTokenSummary) ----
function getNeededTokenGaps() {
  const gaps = {};
  const seenShared = new Set();
  state.characters.filter(c => c.welcomed && c.level < c.max).forEach(c => {
    const needed = getNeededQty(c.name, c.level);
    if (!needed) return;
    needed.tokens.forEach((t, i) => {
      const isShared = DMK_CHAR_TOKENS[c.name]?.tokens?.[0] === t;
      const sk = c.collection + '|' + t;
      if (isShared) { if (seenShared.has(sk)) return; seenShared.add(sk); }
      const gap = Math.max(0, needed.quantities[i] - getEffectiveTokenHave(c, t));
      if (gap > 0) gaps[t] = (gaps[t] || 0) + gap;
    });
  });
  return gaps;
}

// ---- Step 3: status of one task ----
// returns { available: bool, reasons: [{code, text}], needed: bool, gap: number }
// in getTaskStatus, replace the three .find() lookups
function getTaskStatus(task, ctx) {
  const reasons = [];
  // built lazily so existing callers (e.g. tokenSourceRowsHtml) keep working
  const attrs = ctx.attrs || (ctx.attrs = new Map(state.attractions.map(a => [normalizeKey(a.name), a])));
  const chars = ctx.chars || (ctx.chars = new Map(state.characters.map(c => [normalizeKey(c.name), c])));
  const costumes = ctx.costumes || (ctx.costumes = new Map(state.costumes.map(c => [c.id, c])));

  task.requiresAttractions.forEach(req => {
    const a = attrs.get(normalizeKey(req.name));
    if (!a || !a.built) {
      reasons.push({ code: 'unbuilt', text: `Build ${req.name}` });
    } else if ((a.enchant_level || 0) < (req.ench_level || 0)) {
      reasons.push({ code: 'enchant', text: `${req.name} needs enchant L${req.ench_level}` });
    }
  });

  task.chars.forEach(c => {
    const ch = chars.get(normalizeKey(c.name));
    if (!ch || !ch.welcomed) reasons.push({ code: 'char', text: `Welcome ${c.name}` });
    else if ((parseInt(ch.level) || 0) < c.level) reasons.push({ code: 'char-level', text: `${c.name} needs Lv ${c.level}` });
  });

  task.costumes.forEach(id => {
    const cos = costumes.get(id);
    if (!cos || !cos.owned) reasons.push({ code: 'costume', text: `Needs ${id.replace(/^cos_/, '').replace('|', ' ')} costume` });
  });

  const gap = ctx.gaps[task.token] || 0;
  return { available: reasons.length === 0, reasons, needed: gap > 0, gap };
}

// ---- per-attraction summary used by the card ----
// returns { total, available, needed, groups: [{token, gap, tasks:[{task,status}]}] }
function getAttractionTasks(attractionName, ctx) {
  if (!ATTR_TASKS) ATTR_TASKS = buildAttrTasks();
  ctx = ctx || { gaps: getNeededTokenGaps() };
  const tasks = (ATTR_TASKS[normalizeKey(attractionName)] || []).map(task => ({ task, status: getTaskStatus(task, ctx) }));

  const byToken = {};
  tasks.forEach(t => (byToken[t.task.token] = byToken[t.task.token] || []).push(t));

  const groups = Object.entries(byToken).map(([token, list]) => {
    // available first, then by shortest time
    list.sort((a, b) => (b.status.available - a.status.available) || timeToMinutes(a.task.time) - timeToMinutes(b.task.time));
    return { token, gap: ctx.gaps[token] || 0, anyAvailable: list.some(t => t.status.available), tasks: list };
  });
  // needed + available tokens first, then needed but blocked, then the rest
  const rank = g => (g.gap > 0 ? 0 : 2) + (g.anyAvailable ? 0 : 1);
  groups.sort((a, b) => rank(a) - rank(b) || a.token.localeCompare(b.token));

  return {
    total: tasks.length,
    available: tasks.filter(t => t.status.available).length,
    needed: tasks.filter(t => t.status.available && t.status.needed).length,
    groups,
  };
}


// ---- Tokens tab: activity rows with source type, requirements and greyed-out blocked rows ----
function tokenSourceRowsHtml(sources, token) {
  const ctx = { gaps: {} };
  const items = sources.map(r => {
    const task = rowToTask(token, r);
    return { r, status: task ? getTaskStatus(task, ctx) : { available: true, reasons: [] } };
  });
  items.sort((a, b) => (b.status.available - a.status.available) || timeToMinutes(a.r.time) - timeToMinutes(b.r.time));

  return items.map(({ r, status }) => {
    const lvl = parseLevelNum(r.char_level);
    const type = r.source_type || (r.char_level === 'Float' ? 'float' : 'character');
    const icon = type === 'attraction' ? '🏗️' : type === 'float' ? '🎡' : '👤';
    const chip = type === 'attraction' ? (lvl > 0 ? '⚡L' + lvl : 'Base') : type === 'float' ? 'Float' : 'Lv ' + lvl;
    const label = type === 'float' ? esc(r.char) : `${esc(r.char)}${r.activity ? ` · <span style="font-size:10px;color:var(--muted);">${esc(r.activity)}</span>` : ''}`;
    let note = '';
    if (!status.available) {
      note = `<div style="font-size:10px;color:var(--red);margin:1px 0 0 54px;">🔒 ${status.reasons.map(x => esc(x.text)).join(' · ')}</div>`;
    } else if (type === 'character' && ((r.requires?.attractions || []).length || (r.requires?.costumes || []).length)) {
      const reqs = (r.requires.attractions || []).map(a => esc(a.name) + (a.ench_level > 0 ? ' ⚡L' + a.ench_level : ''))
        .concat((r.requires.costumes || []).map(id => esc(id.replace(/^cos_/, '').replace('|', ' ')) + ' costume'));
      note = `<div style="font-size:10px;color:var(--green);margin:1px 0 0 54px;">✓ ${reqs.join(' · ')}</div>`;
    }
    return `<div style="padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.04);">
      <div style="display:flex;justify-content:space-between;align-items:center;${status.available ? '' : 'opacity:0.4;filter:grayscale(1);'}">
        <div style="display:flex;align-items:center;gap:6px;min-width:0;">
          <span style="font-size:10px;color:var(--muted);min-width:48px;flex-shrink:0;">${icon} ${chip}</span>
          <div style="min-width:0;overflow:hidden;font-size:11px;font-weight:600;">${label}</div>
        </div>
        <span style="font-size:10px;color:var(--accent);flex-shrink:0;margin-left:8px;">⏱ ${esc(r.time)}</span>
      </div>${note}
    </div>`;
  }).join('');
}

// ---- Attractions tab: token task helpers (UI) ----
const _attrSearchCache = {};
function attrTaskSearchText(name) {
  if (!ATTR_TASKS) ATTR_TASKS = buildAttrTasks();
  const key = normalizeKey(name);
  if (_attrSearchCache[key] === undefined) {
    _attrSearchCache[key] = (ATTR_TASKS[key] || [])
      .map(t => [t.token, t.char || '', t.activity].join(' ')).join(' ').toLowerCase();
  }
  return _attrSearchCache[key];
}

// ============ ATTRACTIONS ============
// Filters: status (dropdown) + type (Regular/Elixir buttons). Old single 'attr' value is migrated.
const _oldAttr = loadFilterState('attr', 'all');
let attrStatus = loadFilterState('attrStatus', ['built', 'not-built', 'useful', 'enchant'].includes(_oldAttr) ? _oldAttr : 'all');
let attrType = loadFilterState('attrType', ['regular', 'elixir'].includes(_oldAttr) ? _oldAttr : 'all');
const attrOpen = new Set(); // ids of expanded attraction cards (session only)

function loadAttractions() {
  if (!state.attractions) state.attractions = [];
  // Merge DB with saved state — preserve built and enchant_level
  const saved = {};
  state.attractions.forEach(a => { saved[a.id] = { built: a.built, enchant_level: a.enchant_level || 0 }; });
  state.attractions = DMK_ATTRACTIONS.map(a => ({
    ...a,
    built: saved[a.id]?.built || false,
    enchant_level: saved[a.id]?.enchant_level || 0
  }));
}

function loadCostumes() {
  if (!state.costumes) state.costumes = [];
  const savedOwned = {};
  state.costumes.forEach(c => {
    if (!c || !c.char || !c.costume) return; // guard against null/malformed entries
    const stableId = 'cos_' + c.char + '|' + c.costume;
    savedOwned[stableId] = c.owned;
  });
  if (pendingCostumeOwned) { // compact format: ids are already in 'cos_char|costume' form
    pendingCostumeOwned.forEach(id => { savedOwned[id] = true; });
    pendingCostumeOwned = null;
  }
  state.costumes = DMK_COSTUMES.filter(c => c && c.char && c.costume).map(c => ({
    id: 'cos_' + c.char + '|' + c.costume,
    char: c.char, collection: c.collection, costume: c.costume,
    owned: savedOwned['cos_' + c.char + '|' + c.costume] || false
  }));
}

function toggleCostume(id) {
  const c = state.costumes.find(x => x.id === id);
  if (c) { c.owned = !c.owned; saveState(); renderCostumes(); }
}

let costumeFilter = loadFilterState('costume', 'all');
function setCostumeFilter(f, btn) {
  costumeFilter = f;
  saveFilterState('costume', f);
  document.querySelectorAll('#tab-costumes .filter-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  renderCostumes();
}

let _lastCostumeCollList = '';
function populateCostumeCollFilter() {
  const sel = getEl('costume-coll-filter');
  if (!sel) return;
  const cols = [...new Set(DMK_COSTUMES.map(c => c.collection))].sort();
  const key = cols.join('|');
  if (key === _lastCostumeCollList) return;
  _lastCostumeCollList = key;
  const cur = sel.value;
  sel.innerHTML = '<option value="">All Collections</option>' +
    cols.map(c => `<option value="${c}" ${c === cur ? 'selected' : ''}>${c}</option>`).join('');
}

function renderCostumes() {
  const list = getEl('costume-list');
  const prog = getEl('costume-progress');
  if (!list) return;
  if (!prog) return;

  populateCostumeCollFilter();

  const search = (getEl('costume-search')?.value || '').toLowerCase();
  const collFilter = getEl('costume-coll-filter')?.value || '';

  let costumes = state.costumes;
  if (search) costumes = costumes.filter(c =>
    c.char.toLowerCase().includes(search) ||
    c.costume.toLowerCase().includes(search) ||
    c.collection.toLowerCase().includes(search));
  if (collFilter) costumes = costumes.filter(c => c.collection === collFilter);
  if (costumeFilter === 'owned') costumes = costumes.filter(c => c.owned);
  if (costumeFilter === 'missing') costumes = costumes.filter(c => !c.owned);

  const total = state.costumes.length;
  const owned = state.costumes.filter(c => c.owned).length;
  const pct = total > 0 ? Math.round(owned / total * 100) : 0;
  prog.innerHTML = `<span style="color:var(--gold);font-weight:700;">${owned}/${total}</span> costumes owned &nbsp;
    <span style="color:var(--green);">${pct}%</span>
    <div style="height:4px;background:var(--border);border-radius:4px;margin-top:4px;max-width:300px;">
      <div style="height:4px;background:var(--gold);border-radius:4px;width:${pct}%;transition:width 0.3s;"></div>
    </div>`;

  if (!costumes.length) {
    list.innerHTML = `<div class="empty-state"><div class="es-icon">👗</div><p>No costumes match this filter.</p></div>`;
    return;
  }

  // Group by collection then by character
  const byCollection = {};
  costumes.forEach(c => {
    if (!byCollection[c.collection]) byCollection[c.collection] = {};
    if (!byCollection[c.collection][c.char]) byCollection[c.collection][c.char] = [];
    byCollection[c.collection][c.char].push(c);
  });

  list.innerHTML = Object.keys(byCollection).sort().map(col => {
    const chars = byCollection[col];
    const colTotal = Object.values(chars).flat().length;
    const colOwned = Object.values(chars).flat().filter(c => c.owned).length;
    return `
      <div style="margin-bottom:16px;">
        <div style="font-size:11px;font-weight:700;color:var(--gold);letter-spacing:1.5px;text-transform:uppercase;
          padding:6px 10px;background:var(--card2);border-radius:8px;margin-bottom:8px;
          display:flex;justify-content:space-between;align-items:center;">
          <span>${collIcon(col, 22)}${esc(col)}</span>
          <span style="color:var(--muted);font-size:10px;">${colOwned}/${colTotal}</span>
        </div>
        ${Object.keys(chars).sort().map(char => {
      const charCostumes = chars[char];
      return `
            <div style="margin-left:8px;margin-bottom:10px;">
              <div style="font-size:12px;color:var(--text);font-weight:700;margin-bottom:5px;opacity:0.85;">${esc(char)}</div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${charCostumes.map(c => `
                  <button data-action="toggle-costume" data-id="${c.id}"
                    style="padding:5px 12px;border-radius:20px;border:1px solid ${c.owned ? 'var(--green)' : 'var(--border)'};
                      background:${c.owned ? 'rgba(57,232,124,0.12)' : 'var(--card2)'};
                      color:${c.owned ? 'var(--green)' : 'var(--muted)'};
                      font-size:11px;font-weight:700;cursor:pointer;font-family:'Nunito',sans-serif;
                      transition:all 0.15s;">
                    ${c.owned ? '✅' : '○'} ${c.costume}
                  </button>`).join('')}
              </div>
            </div>`;
    }).join('')}
      </div>`;
  }).join('');
}

function toggleAttr(id) {
  const a = state.attractions.find(x => x.id === id);
  if (!a) return;
  a.built = !a.built;
  saveState();
  renderAttractions();
  updateDashboard();
}

// ============ ATTRACTIONS (merged with enchantments) ============
function attrDomKey(id) { return String(id).replace(/[^a-zA-Z0-9]/g, '_'); }

let _encByName = null;
function getEnchantData(name) {
  if (typeof DMK_ENCHANTMENTS === 'undefined' || !DMK_ENCHANTMENTS) return null;
  if (!_encByName) _encByName = new Map(DMK_ENCHANTMENTS.map(e => [e.name, e]));
  return _encByName.get(name) || null;
}

function setAttrType(f) {
  attrType = f;
  saveFilterState('attrType', f);
  restoreFilterButtons('#tab-attractions', f);
  renderAttractions();
}

function toggleAttrCard(id) {
  const sid = String(id);
  const key = attrDomKey(sid);
  const card = getEl('attrcard_' + key);
  if (!card) return;
  const open = card.classList.toggle('open');
  if (open) {
    attrOpen.add(sid);
    const body = card.querySelector('.attr-body');
    if (body && !body.innerHTML.trim()) {
      const a = state.attractions.find(x => String(x.id) === sid);
      if (a) {
        const sum = typeof DMK_TOKEN_ACTIVITIES !== 'undefined' ? getAttractionTasks(a.name) : null;
        body.innerHTML = attrBodyHtml(a, getEnchantData(a.name), sum);
      }
    }
  } else attrOpen.delete(sid);
  const cv = getEl('attrcv_' + key);
  if (cv) cv.textContent = open ? '▲' : '▼';
}

let _lastAttrCollList = '';
function populateAttrCollFilter() {
  const sel = getEl('attr-collection-filter');
  if (!sel) return;
  const cols = [...new Set(DMK_ATTRACTIONS.map(a => a.collection))].sort();
  const key = cols.join('|');
  if (key === _lastAttrCollList) return;
  _lastAttrCollList = key;
  const cur = sel.value;
  sel.innerHTML = '<option value="">All Collections</option>' +
    cols.map(c => `<option value="${esc(c)}" ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('');
}

// ---- expanded body: enchant tracker + next cost + drops ----
function attrEnchantHtml(a, enc) {
  if (!enc) return '';
  const lvlColors = ['', '#9ca3af', '#34d399', '#60a5fa', '#c084fc', '#fbbf24'];
  const maxLevel = ENCHANT_COSTS.length;
  const lvl = a.enchant_level || 0;
  const isMaxed = lvl >= maxLevel;

  const dots = Array.from({ length: maxLevel }, (_, i) => {
    const n = i + 1;
    const done = lvl >= n;
    const col = BLUEPRINT_COLOR[ENCHANT_COSTS[i].blueprint];
    if (!a.built) {
      return `<span class="enc-dot locked" style="--c:${col}" title="Build this attraction first">${n}</span>`;
    }
    return `<span class="enc-dot${done ? ' done' : ''}" style="--c:${col}"
      data-action="set-enchant-level" data-id="${esc(a.id)}" data-level="${done && lvl === n ? n - 1 : n}"
      title="Level ${n}: ${ENCHANT_COSTS[i].blueprint} Blueprint">${n}</span>`;
  }).join('');

  const nextCost = a.built && !isMaxed ? ENCHANT_COSTS[lvl] : null;
  let nextHtml;
  if (!a.built) {
    nextHtml = `<div class="attr-note">Build this attraction to start enchanting.</div>`;
  } else if (nextCost) {
    nextHtml = `<div>
      <div class="attr-label">NEXT: LEVEL ${lvl + 1}</div>
      <div class="attr-chips">
        <span class="attr-chip">🔵 10 <span style="color:${BLUEPRINT_COLOR[nextCost.blueprint]};font-weight:700;">${nextCost.blueprint}</span> Blueprints</span>
        <span class="attr-chip">🔶 ${nextCost.relics.toLocaleString()} ${esc(enc.relic || enc.collection)} Relics</span>
        <span class="attr-chip">✨ ${nextCost.magic.toLocaleString()} Magic</span>
        <span class="attr-chip">⏱ ${nextCost.time}</span>
      </div>
    </div>`;
  } else {
    nextHtml = `<div class="attr-note maxed">⭐ Fully enchanted</div>`;
  }

  const baseRow = enc.base_token
    ? `<div class="attr-drop"><span class="attr-lv" style="color:#f59e0b;">Base</span><span class="attr-dname">${esc(enc.base_token)} Token</span><span class="attr-dmeta">always drops</span></div>`
    : '';
  const levelRows = enc.levels.filter(l => l.token).map(l => {
    const dbl = l.token === 'Two Drop Chances';
    const on = lvl >= l.level;
    return `<div class="attr-drop${on ? '' : ' locked'}">
      <span class="attr-lv" style="color:${lvlColors[l.level]};">L${l.level}</span>
      <span class="attr-dname"${dbl ? ' style="color:var(--gold);font-weight:700;"' : ''}>${dbl ? '✦ Two Drop Chances' : esc(l.token) + ' Token'}</span>
      <span class="attr-dmeta">+${l.cost} <span style="opacity:.6;">(${l.total} total)</span></span>
      ${on ? '<span style="color:var(--green);font-size:10px;">✓</span>' : ''}
    </div>`;
  }).join('');

  return `<div class="attr-section">
    <div class="attr-label attr-label-row"><span>⚡ ENCHANTMENT</span><span>⏱ ${esc(enc.timing)} · Base ${enc.base_cost} elixir</span></div>
    <div class="attr-dots-row">${dots}<span class="attr-lvl-count${isMaxed ? ' maxed' : ''}">${isMaxed ? '⭐ MAX' : lvl + '/' + maxLevel}</span></div>
    ${nextHtml}
    <div>
      <div class="attr-label">TOKEN DROPS</div>
      ${baseRow}${levelRows}
    </div>
  </div>`;
}

// ---- expanded body: token tasks ----
function attrTasksBodyHtml(sum) {
  if (!sum || !sum.total) return '';
  const needTxt = sum.needed ? ` · <span style="color:var(--gold);font-weight:700;">${sum.needed} you need</span>` : '';
  const groups = sum.groups.map(g => {
    const gapBadge = g.gap > 0 ? `<span class="attr-need-badge">NEED ${g.gap}</span>` : '';
    const rows = g.tasks.map(({ task, status }) => {
      const who = task.kind === 'character' ? `${esc(task.char)}: ` : '';
      const ench = task.enchRequired > 0 ? `<span style="font-size:9px;font-weight:800;color:#c084fc;margin-left:4px;">⚡L${task.enchRequired}</span>` : '';
      const reasons = status.available ? ''
        : `<div style="font-size:10px;color:var(--red);margin-top:1px;">🔒 ${status.reasons.map(r => esc(r.text)).join(' · ')}</div>`;
      return `<div class="attr-task">
        <div class="attr-task-row${status.available ? '' : ' blocked'}">
          <span>${status.available ? '✅' : '○'} ${who}${esc(task.activity)}${ench}</span>
          <span class="attr-dmeta">⏱ ${esc(task.time)}</span>
        </div>${reasons}
      </div>`;
    }).join('');
    return `<div style="margin-top:6px;">
      <div style="font-size:11px;font-weight:700;${g.anyAvailable ? '' : 'opacity:.55;'}">🪙 ${esc(g.token)}${gapBadge}</div>
      ${rows}
    </div>`;
  }).join('');
  return `<div class="attr-section">
    <div class="attr-label">🪙 TOKEN TASKS · <span style="color:var(--green);">${sum.available} available</span> of ${sum.total}${needTxt}</div>
    ${groups}
  </div>`;
}

function attrBodyHtml(a, enc, sum) {
  return `${attrEnchantHtml(a, enc)}
      ${attrTasksBodyHtml(sum)}
      <div class="attr-foot">✨ Magic reward <b>${esc(a.rewardMagic)}</b></div>`;
}

function attrCardHtml(a, sum) {
  const key = attrDomKey(a.id);
  const open = attrOpen.has(String(a.id));
  const enc = getEnchantData(a.name);
  const lvl = a.enchant_level || 0;

  const elixir = a.elixir ? `<span class="badge badge-teal">⚗️ Elixir</span>` : '';
  const need = (sum?.groups || []).filter(g => g.gap > 0 && g.anyAvailable);
  const needTxt = need.length
    ? `<span class="attr-need">🪙 ${esc(need[0].token)} (need ${need[0].gap})${need.length > 1 ? ' +' + (need.length - 1) : ''}</span>`
    : '';
  const encTxt = enc ? `<span>⚡ ${lvl}/${ENCHANT_COSTS.length}</span>` : '';
  const summary = [encTxt, needTxt].filter(Boolean).join('<span class="attr-sep">·</span>');

  return `<div class="attr-card${a.built ? ' built' : ''}${open ? ' open' : ''}" id="attrcard_${key}">
    <div class="attr-head" data-action="toggle-attr-card" data-id="${esc(a.id)}">
      <div class="attr-row">
        <div class="attr-title">
          <div class="attr-name">${esc(a.name)}</div>
          <div class="attr-sub">${collIcon(a.collection, 14)}${esc(a.collection)} ${elixir}</div>
        </div>
        <div class="attr-ctrl">
          <button class="attr-built-btn${a.built ? ' on' : ''}" data-action="toggle-attr" data-id="${esc(a.id)}">${a.built ? '✓ Built' : 'Mark built'}</button>
          <span class="attr-chev" id="attrcv_${key}">${open ? '▲' : '▼'}</span>
        </div>
      </div>
      <div class="attr-row attr-meta">
        <div>Size <b>${esc(a.size)}</b> · Collect <b>${esc(a.rewardTime)}</b></div>
        <div class="attr-summary">${summary}</div>
      </div>
    </div>
        <div class="attr-body">${open ? attrBodyHtml(a, enc, sum) : ''}</div>
  </div>`;
}

function renderAttractions() {
  const grid = getEl('attr-grid');
  if (!grid) return;
  const search = (getEl('attr-search-input')?.value || '').toLowerCase();
  const coll = getEl('attr-collection-filter')?.value || '';
  populateAttrCollFilter();

  const total = state.attractions.length;
  const built = state.attractions.filter(a => a.built).length;
  const pct = total > 0 ? Math.round(built / total * 100) : 0;
  const pctLabel = getEl('attr-pct-label');
  if (pctLabel) pctLabel.textContent = `${built} / ${total} built (${pct}%)`;
  const progBar = getEl('attr-prog-bar');
  if (progBar) progBar.style.width = pct + '%';

  const hasTaskData = typeof DMK_TOKEN_ACTIVITIES !== 'undefined';
  const taskCtx = hasTaskData ? { gaps: getNeededTokenGaps() } : null; // computed once per render
  const taskSum = {};
  const sumFor = a => (a.id in taskSum) ? taskSum[a.id] : (taskSum[a.id] = hasTaskData ? getAttractionTasks(a.name, taskCtx) : null);

  let list = state.attractions;
  if (search) list = list.filter(a => a.name.toLowerCase().includes(search) || a.collection.toLowerCase().includes(search) ||
    (hasTaskData && attrTaskSearchText(a.name).includes(search)));
  if (coll) list = list.filter(a => a.collection === coll);

  if (attrType === 'regular') list = list.filter(a => !a.elixir);
  if (attrType === 'elixir') list = list.filter(a => a.elixir);

  if (attrStatus === 'built') list = list.filter(a => a.built);
  if (attrStatus === 'not-built') list = list.filter(a => !a.built);
  // available tasks that produce a token one of your characters still needs
  if (attrStatus === 'useful') list = list.filter(a => (sumFor(a)?.needed || 0) > 0);
  // needed tokens whose only blocker is the enchant level
  if (attrStatus === 'enchant') list = list.filter(a => sumFor(a)?.groups.some(g => g.gap > 0 &&
    g.tasks.some(t => t.status.reasons.length && t.status.reasons.every(r => r.code === 'enchant'))));

  const countEl = getEl('attr-count');
  if (countEl) countEl.textContent = list.length + ' attractions';

  if (!list.length) {
    grid.innerHTML = `<div class="empty-state"><div class="es-icon">🏰</div><p>No attractions match this filter.</p></div>`;
    return;
  }

  const byColl = {};
  list.forEach(a => { (byColl[a.collection] = byColl[a.collection] || []).push(a); });

  grid.innerHTML = Object.keys(byColl).sort().map(col => {
    const items = byColl[col];
    const colBuilt = items.filter(a => a.built).length;
    return `<div class="attr-group">
      <div class="coll-header sticky">
        <span>${collIcon(col, 20)}${esc(col)}</span>
        <span class="coll-header-count">${colBuilt}/${items.length} built</span>
      </div>
      <div class="attr-cards">${items.map(a => attrCardHtml(a, sumFor(a))).join('')}</div>
    </div>`;
  }).join('');
}

// ============ INIT ============
loadState();
loadAttractions();
loadCostumes();
if (!state.decorations_owned) state.decorations_owned = {};
if (!state.concessions_owned) state.concessions_owned = {};
if (!state.concessions_operating) state.concessions_operating = {};

finishMigration();

const _page = document.body.dataset.page;

const PAGE_CONFIG = {
  dashboard: {
    init: () => updateDashboard(),
  },
  characters: {
    init: () => {
      populateCollFilter();
      initPersistedSelect('collection-filter', 'charCollection');
      initInputChange('collection-filter', 'change', renderChars);
      renderChars();
      initSearchClear('char-search-input', renderCharsDebounced);
    },
    restore: () => restoreFilterButtons('#tab-characters', charFilter),
    filter: () => initFilterGroup('#tab-characters .char-filters', filterChars),
  },
  attractions: {
    init: () => {
      initPersistedSelect('attr-collection-filter', 'attrCollection');
      initInputChange('attr-collection-filter', 'change', renderAttractions);
      const statusSel = getEl('attr-status');
      if (statusSel) {
        statusSel.value = attrStatus;
        statusSel.addEventListener('change', () => {
          attrStatus = statusSel.value;
          saveFilterState('attrStatus', attrStatus);
          renderAttractions();
        });
      }
      renderAttractions();
      initSearchClear('attr-search-input', renderAttractionsDebounced);
    },
    restore: () => restoreFilterButtons('#tab-attractions', attrType),
    filter: () => initFilterGroup('#tab-attractions .attr-type-filters', setAttrType),
  },
  costumes: {
    init: () => {
      initPersistedSelect('costume-coll-filter', 'costumeCollection');
      initInputChange('costume-coll-filter', 'change', renderCostumes);
      renderCostumes();
      initSearchClear('costume-search', renderCostumesDebounced);
    },
    restore: () => restoreFilterButtons('#tab-costumes', costumeFilter),
    filter: () => initFilterGroup('#tab-costumes .char-filters', setCostumeFilter),
  },
  tokens: {
    init: () => {
      initTokCollFilter();
      initPersistedSelect('tok-coll-filter', 'tokCollection');
      initPersistedSelect('tok-sort', 'tokSort');
      initInputChange('tok-coll-filter', 'change', renderTokens);
      initInputChange('tok-sort', 'change', renderTokens);
      renderTokens();
      initSearchClear('tok-search', renderTokensDebounced);
    },
    restore: () => restoreFilterButtons('#tab-tokens', tokFilter),
    filter: () => initFilterGroup('#tab-tokens .char-filters', filterTokens),
  },
  floats: {
    init: () => {
      initInputChange('float-sort', 'change', renderFloats);
      renderFloats();
      initSearchClear('float-search', renderFloatsDebounced);
    },
    restore: () => restoreFilterButtons('#tab-floats', floatFilter),
    filter: () => initFilterGroup('#tab-floats .char-filters', filterFloats),
  },
  concessions: {
    init: () => {
      initConcessionCollFilter();
      initPersistedSelect('con-cat-filter', 'conCategory');
      initPersistedSelect('con-coll-filter', 'conCollection');
      initInputChange('con-cat-filter', 'change', renderConcessions);
      initInputChange('con-coll-filter', 'change', renderConcessions);
      initInputChange('con-sort', 'change', renderConcessions);
      renderConcessions();
      initSearchClear('con-search', renderConcessionsDebounced);
    },
    restore: () => restoreFilterButtons('#tab-concessions', conOwnerFilter),
    filter: () => initFilterGroup('#tab-concessions .con-filters', filterConOwned),
  },
  campaign: {
    init: () => {
      renderQuests();
      initSearchClear('campaign-search', renderQuestsDebounced);
    },
    restore: () => restoreFilterButtons('#tab-campaign', arcFilter),
    filter: () => initFilterGroup('#tab-campaign .char-filters', filterArcs),
  },
  decorations: {
    init: () => {
      initDecCollFilter();
      initPersistedSelect('dec-coll-filter', 'decCollection');
      initInputChange('dec-coll-filter', 'change', renderDecorations);
      initInputChange('dec-sort', 'change', renderDecorations);
      renderDecorations();
      initSearchClear('dec-search', renderDecorationsDebounced);
    },
    restore: () => {
      restoreFilterButtons('#tab-decorations', decFilter);
      restoreFilterButtons('#tab-decorations', decCatFilter);
    },
    filter: () => {
      initFilterGroup('#tab-decorations .dec-filters', setDecFilter);
      initFilterGroup('#tab-decorations .dec-cat-filters', setDecCatFilter);
    },
  },
};

const config = PAGE_CONFIG[_page];
if (config) {
  config.init?.();
  config.restore?.();
  config.filter?.();
}

// Re-render dashboard whenever its tab becomes visible
if (_page === 'dashboard') {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) updateDashboard();
  });
  window.addEventListener('pageshow', () => updateDashboard());
}

initButton('export-backup-btn', exportState);
initButton('import-backup-btn', importState);
initInputChange('res-magic', 'input', saveStateDebounced);
initInputChange('res-gems', 'input', saveStateDebounced);
initInputChange('res-dreamsparks', 'input', saveStateDebounced);
initButton('clear-done-btn', clearCompletedPins);
initButton('expand-all-arcs-btn', expandAllArcs);
initButton('collapse-all-arcs-btn', collapseAllArcs);

// Restore active button highlights from persisted filter state
function restoreFilterButtons(containerSelector, activeValue) {
  const btns = document.querySelectorAll(containerSelector + ' .filter-btn');
  btns.forEach(b => {
    const filterValue = b.dataset.filter;
    b.classList.toggle('active', filterValue === activeValue);
  });
}

function initFilterGroup(containerSelector, actionFn) {
  const container = document.querySelector(containerSelector);
  if (!container) return;
  container.addEventListener('click', event => {
    const btn = event.target.closest('button.filter-btn');
    if (!btn || !container.contains(btn)) return;
    const filterValue = btn.dataset.filter;
    if (filterValue === undefined || filterValue === null) return;
    actionFn(filterValue, btn);
  });
}


// ============ EXPORT / IMPORT STATE ============
function exportState() {
  syncResourcesFromInputs(); // pull in any resource input edits first
  const json = JSON.stringify(toSaved());
  const blob = new Blob([json], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'dmk-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 100);
  showToast('✅ Backup exported successfully!');
}

function validateImportedState(parsed) {
  if (!parsed || typeof parsed !== 'object') throw new Error('File is not a valid JSON object');
  if (!Array.isArray(parsed.characters) || parsed.characters.length === 0) throw new Error('Missing or empty characters list');
  if (!parsed.resources || typeof parsed.resources !== 'object') throw new Error('Missing resources data');
  if (!parsed.decorations_owned || typeof parsed.decorations_owned !== 'object') throw new Error('Missing decorations data');
  if (!parsed.quests || !Array.isArray(parsed.quests)) parsed.quests = [];
  if (!parsed.wishlist || typeof parsed.wishlist !== 'object') parsed.wishlist = {};
  parsed.version = STATE_VERSION;
  return parsed;
}

function importState() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const parsed = JSON.parse(ev.target.result);
        if (!parsed || typeof parsed !== 'object')
          throw new Error('File is not a valid JSON object');
        if (isValidCompactState(parsed)) {
          // New compact backup
          _persistSuspended = true; // otherwise pagehide would overwrite the import with in-memory state
          localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
        } else {
          // Old full-state backup: stash it under the old key and let the migration convert it on reload
          if (!Array.isArray(parsed.characters) || parsed.characters.length === 0)
            throw new Error('Missing or empty characters list');
          const validated = validateImportedState(parsed);
          _persistSuspended = true;
          localStorage.setItem(OLD_STORAGE_KEY, JSON.stringify(validated));
          localStorage.removeItem(STORAGE_KEY);
        }
        showToast('✅ Backup imported successfully!');
        setTimeout(() => location.reload(), 1000);
      } catch (err) {
        _persistSuspended = false;
        showToast('❌ Import failed: ' + err.message, 'error');
      }
    };
    reader.readAsText(file);
  };
  input.click();
}


function filterConOwned(f) {
  conOwnerFilter = f;
  saveFilterState('con', f);
  ['all', 'operating', 'idle', 'missing'].forEach(k => {
    const btn = getEl('con-btn-' + k);
    if (btn) btn.classList.toggle('active', k === f);
  });
  renderConcessions();
}

function initConcessionCollFilter() {
  const sel = getEl('con-coll-filter');
  if (!sel || sel.options.length > 1) return;
  const colls = [...new Set(DMK_CONCESSIONS_DATA.map(c => c.collection))].sort();
  colls.forEach(c => {
    const o = document.createElement('option');
    o.value = c; o.textContent = c;
    sel.appendChild(o);
  });
}

function isConOwned(name) { return !!(state.concessions_owned && state.concessions_owned[name]); }
function isConOperating(name) { return isConOwned(name) && !!(state.concessions_operating && state.concessions_operating[name]); }

function updateConcessionsHeader() {
  const all = DMK_CONCESSIONS_DATA;
  const total = all.length;
  const operating = all.filter(c => isConOperating(c.name));
  const idle = all.filter(c => isConOwned(c.name) && !isConOperating(c.name));
  const ownedCount = operating.length + idle.length;
  const pct = total > 0 ? Math.round(ownedCount / total * 100) : 0;

  const pctLabel = getEl('con-pct-label');
  if (pctLabel) pctLabel.textContent = `${ownedCount}/${total} owned (${pct}%) · ${operating.length} operating · ${idle.length} idle`;

  const opPct = total > 0 ? Math.round(operating.length / total * 100) : 0;
  const idlePct = total > 0 ? Math.round(idle.length / total * 100) : 0;
  const opBar = getEl('con-prog-operating');
  const idleBar = getEl('con-prog-idle');
  if (opBar) opBar.style.width = opPct + '%';
  if (idleBar) idleBar.style.width = idlePct + '%';

  const totalMagic = operating.reduce((sum, c) => sum + (parseFloat(c.magic_per_hour) || 0), 0);
  const incomeEl = getEl('con-income-total');
  if (incomeEl) incomeEl.textContent = `✨ ${Math.round(totalMagic * 10) / 10}/hr`;
}

function renderConcessions() {
  const grid = getEl('con-grid');
  if (!grid) return;
  const search = (getEl('con-search')?.value || '').toLowerCase();
  const cat = getEl('con-cat-filter')?.value || '';
  const coll = getEl('con-coll-filter')?.value || '';
  const sort = getEl('con-sort')?.value || 'name';

  updateConcessionsHeader();

  let items = DMK_CONCESSIONS_DATA.filter(c => {
    if (search && !c.name.toLowerCase().includes(search) && !c.collection.toLowerCase().includes(search) && !c.category.toLowerCase().includes(search)) return false;
    if (cat && c.category !== cat) return false;
    if (coll && c.collection !== coll) return false;
    const owned = isConOwned(c.name);
    const operating = isConOperating(c.name);
    if (conOwnerFilter === 'operating' && !operating) return false;
    if (conOwnerFilter === 'idle' && !(owned && !operating)) return false;
    if (conOwnerFilter === 'missing' && owned) return false;
    return true;
  });

  const con_count = getEl('con-count');
  if (con_count) con_count.textContent = items.length + ' concessions';

  if (!items.length) {
    grid.innerHTML = `<div class="empty-state"><div class="es-icon">🍦</div><p>No concessions match this filter.</p></div>`;
    return;
  }

  const catIcon = { 'Food Stand': '🍔', 'Drink Stand': '🥤', 'Headwear Stand': '🎩', 'Souvenir Stand': '🎁' };

  const cardHtml = (c) => {
    const owned = isConOwned(c.name);
    const operating = isConOperating(c.name);
    const mphNum = parseFloat(c.magic_per_hour || 0);
    const mphColor = !operating ? 'var(--muted)' : mphNum >= 11 ? 'var(--gold)' : mphNum >= 9 ? 'var(--teal)' : 'var(--muted)';
    const borderColor = operating ? 'var(--green)' : owned ? 'rgba(245,200,66,0.35)' : 'var(--border)';
    const opacity = owned ? '1' : '0.6';

    const actions = owned
      ? `<div style="display:flex;gap:6px;">
          <button class="con-action-btn" data-action="toggle-con-owned" data-name="${esc(c.name)}"
            style="flex:1;padding:6px;border-radius:8px;border:1px solid rgba(57,232,124,0.3);font-size:11px;font-weight:700;background:rgba(57,232,124,0.15);color:var(--green);cursor:pointer;">✓ Owned</button>
          <button class="con-action-btn" data-action="toggle-con-operating" data-name="${esc(c.name)}"
            style="flex:1;padding:6px;border-radius:8px;border:1px solid ${operating ? 'rgba(57,232,124,0.3)' : 'var(--border)'};font-size:11px;font-weight:700;background:${operating ? 'rgba(57,232,124,0.15)' : 'var(--card2)'};color:${operating ? 'var(--green)' : 'var(--muted)'};cursor:pointer;">${operating ? '⚙️ Operating' : '⭕ Idle'}</button>
        </div>`
      : `<button class="con-action-btn" data-action="toggle-con-owned" data-name="${esc(c.name)}"
          style="width:100%;padding:6px;border-radius:8px;border:1px solid var(--border);font-size:11px;font-weight:700;background:transparent;color:var(--muted);cursor:pointer;">🔒 Not owned</button>`;

    return `<div class="card cv-auto" style="padding:12px;border:1px solid ${borderColor};opacity:${opacity};">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px;">
        <div style="flex:1;">
          <div style="font-size:13px;font-weight:600;line-height:1.3;">${esc(c.name)}</div>
          <div style="font-size:11px;color:var(--muted);margin-top:2px;">${catIcon[c.category] || '📦'} ${c.category}</div>
        </div>
        <div style="text-align:right;flex-shrink:0;">
          <div style="font-size:13px;font-weight:700;color:${mphColor};">✨${c.magic_per_hour}/hr</div>
          <div class="text-xs text-muted">⏱ ${c.time}</div>
        </div>
      </div>
      <div style="margin-bottom:8px;display:flex;gap:8px;flex-wrap:wrap;font-size:11px;color:var(--muted);">
        <span>💰 Cost: ${c.exchange_rate}</span>
        <span>🧪 Elixir: ${c.elixir}</span>
        <span>⭐ XP: ${c.xp}</span>
        <span>✨ Magic: ${c.magic}</span>
      </div>
      ${actions}
    </div>`;
  };

  if (sort === 'magic_per_hour') items.sort((a, b) => parseFloat(b.magic_per_hour || 0) - parseFloat(a.magic_per_hour || 0));
  else items.sort((a, b) => a.name.localeCompare(b.name));

  // Always grouped by collection — sort applies within each group
  const byCollection = {};
  items.forEach(c => {
    if (!byCollection[c.collection]) byCollection[c.collection] = [];
    byCollection[c.collection].push(c);
  });

  grid.innerHTML = Object.keys(byCollection).sort().map(col => {
    const colItems = byCollection[col];
    const colOwned = colItems.filter(c => isConOwned(c.name)).length;
    const colOperating = colItems.filter(c => isConOperating(c.name)).length;
    return `<div style="margin-bottom:16px;">
      <div class="coll-header">
        <span>${collIcon(col, 20)}${esc(col)}</span>
        <span class="coll-header-count">${colOwned}/${colItems.length} owned · ${colOperating} operating</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:8px;">
        ${colItems.map(cardHtml).join('')}
      </div>
    </div>`;
  }).join('');
}

function toggleConcession(name) {
  if (!state.concessions_owned) state.concessions_owned = {};
  if (!state.concessions_operating) state.concessions_operating = {};
  const nowOwned = !state.concessions_owned[name];
  state.concessions_owned[name] = nowOwned;
  if (!nowOwned) state.concessions_operating[name] = false; // un-owning stops operation too
  saveState();
  renderConcessions();
  updateDashboard();
}

function toggleConcessionOperating(name) {
  if (!isConOwned(name)) return; // must be owned first
  if (!state.concessions_operating) state.concessions_operating = {};
  state.concessions_operating[name] = !state.concessions_operating[name];
  saveState();
  renderConcessions();
}

// Delegated click handler for decoration toggle buttons
document.addEventListener('click', e => {
  const btn = e.target.closest('.dec-card-btn');
  if (btn) toggleDecOwned(btn.dataset.name);
});


// ============ ENCHANT LEVEL (UI lives in the merged Attractions card) ============
function setEnchantLevel(id, level) {
  const a = state.attractions.find(x => x.id === id);
  if (!a || !a.built) return; // must be built first
  a.enchant_level = level;
  saveState();
  renderAttractions();
  updateDashboard();
}

// ============ TOKEN TRACKER ============

function initTokCollFilter() {
  const sel = getEl('tok-coll-filter');
  if (!sel || sel.options.length > 1) return;
  const cols = [...new Set(state.characters.map(c => c.collection).filter(Boolean))].sort();
  cols.forEach(c => {
    const o = document.createElement('option');
    o.value = c; o.textContent = c;
    sel.appendChild(o);
  });
}

function filterTokens(f) {
  tokFilter = f;
  saveFilterState('tok', f);
  ['all', 'ready', 'missing', 'maxed', 'wishlist'].forEach(k => {
    const btn = getEl('tok-btn-' + k);
    if (btn) btn.classList.toggle('active', k === f);
  });
  renderTokens();
}

function getNeededQty(charName, currentLevel) {
  const td = DMK_CHAR_TOKENS[charName];
  if (!td) return null;
  const nextLvl = td.levels.find(l => l.level === currentLevel + 1);
  if (!nextLvl) return null; // already max or no data
  return { tokens: td.tokens, quantities: nextLvl.quantities, nextLevel: currentLevel + 1 };
}

// Aggregates the "TOKENS STILL NEEDED" panel at the top of the Tokens tab.
// Pulled out of renderTokens so it can also be refreshed from adjustToken's
// fast in-place path (previously only a full renderTokens() call refreshed
// this panel, so quick +/- token edits could leave it showing stale totals).
function renderTokenSummary() {
  const summaryEl = getEl('tok-summary');
  if (!summaryEl) return;
  const allNonMaxed = state.characters.filter(c => c.welcomed && c.level < c.max);
  const totals = {};
  const seenSharedKeys = new Set(); // collection|token — avoid re-adding a pooled shortfall per sharing character
  allNonMaxed.forEach(c => {
    const needed = getNeededQty(c.name, c.level);
    if (!needed) return;
    needed.tokens.forEach((t, i) => {
      const td = DMK_CHAR_TOKENS[c.name];
      const isShared = td?.tokens?.[0] === t;
      const sharedKey = c.collection + '|' + t;
      if (isShared) {
        if (seenSharedKeys.has(sharedKey)) return; // already counted this pool's shortfall
        seenSharedKeys.add(sharedKey);
      }
      const have = getEffectiveTokenHave(c, t);
      const need = needed.quantities[i];
      const gap = Math.max(0, need - have);
      if (gap > 0) totals[t] = (totals[t] || 0) + gap;
    });
  });
  const entries = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  if (entries.length) {
    summaryEl.innerHTML = `
      <div style="background:var(--card2);border-radius:10px;padding:10px 12px;margin-bottom:10px;font-size:11px;">
        <div style="font-weight:700;color:var(--muted);font-size:10px;letter-spacing:0.05em;margin-bottom:6px;">TOKENS STILL NEEDED (all ${allNonMaxed.length} active characters)</div>
        <div style="display:flex;flex-wrap:wrap;gap:5px;">
          ${entries.map(([t, n]) => `<span style="background:var(--card);border-radius:6px;padding:2px 8px;font-weight:700;">
            ${t} <span style="color:var(--red);">×${n}</span>
          </span>`).join('')}
        </div>
      </div>`;
  } else {
    summaryEl.innerHTML = '';
  }
}

function renderTokens() {
  const list = getEl('tok-list');
  if (!list) return;
  const search = (getEl('tok-search')?.value || '').toLowerCase();
  const sort = getEl('tok-sort')?.value || 'name';
  const collFilter = getEl('tok-coll-filter')?.value || '';

  // Welcomed characters always shown; wishlisted unwelcomed chars also included
  let chars;
  if (tokFilter === 'wishlist') {
    chars = state.characters.filter(c => !c.welcomed && state.wishlist?.[c.id]);
  } else {
    // Include ALL welcomed characters (maxed or not) plus wishlisted-but-unwelcomed ones.
    // Maxed/ready/missing filtering happens below via tokFilter — excluding maxed chars
    // here made the "⭐ Maxed" filter (and maxed cards under "All") permanently empty.
    chars = state.characters.filter(c => c.welcomed || state.wishlist?.[c.id]);
  }

  if (collFilter) chars = chars.filter(c => (c.collection || '') === collFilter);

  if (search) chars = chars.filter(c => {
    const td = DMK_CHAR_TOKENS[c.name];
    const tokenNames = td ? td.tokens.join(' ').toLowerCase() : '';
    return c.name.toLowerCase().includes(search) || tokenNames.includes(search);
  });

  // Compute readiness for each char
  const withStatus = chars.map(c => {
    const td = DMK_CHAR_TOKENS[c.name];
    const inv = state.token_inventory?.[c.name] || {};
    const maxed = c.level >= c.max;
    const noData = !td;
    let ready = false, pct = 0;

    if (!maxed && td) {
      const needed = getNeededQty(c.name, c.level);
      if (needed) {
        const tokensMet = needed.tokens.filter((t, i) => getEffectiveTokenHave(c, t) >= needed.quantities[i]).length;
        ready = tokensMet === needed.tokens.length;
        pct = needed.tokens.length > 0 ? Math.round(tokensMet / needed.tokens.length * 100) : 0;
      }
    }
    return { ...c, td, inv, maxed, noData, ready, pct };
  });

  // Filter
  let filtered = withStatus;
  if (tokFilter === 'ready') filtered = withStatus.filter(c => c.ready);
  if (tokFilter === 'missing') filtered = withStatus.filter(c => !c.ready && !c.maxed);
  if (tokFilter === 'maxed') filtered = withStatus.filter(c => c.maxed);

  // Sort
  if (sort === 'ready') filtered.sort((a, b) => (b.ready - a.ready) || a.name.localeCompare(b.name));
  else if (sort === 'progress') filtered.sort((a, b) => (b.pct - a.pct) || a.name.localeCompare(b.name));
  else if (sort === 'collection') filtered.sort((a, b) => (a.collection || '').localeCompare(b.collection || '') || a.name.localeCompare(b.name));
  else filtered.sort((a, b) => a.name.localeCompare(b.name));

  const tokCount = getEl('tok-count');
  if (tokCount) tokCount.textContent = filtered.length + ' characters';

  const collectionGroups = filtered.reduce((groups, c) => {
    const collection = c.collection || '';
    if (!groups[collection]) groups[collection] = [];
    groups[collection].push(c);
    return groups;
  }, {});

  // Summary: aggregate tokens needed across all non-maxed welcomed chars
  renderTokenSummary();

  const collectionSections = Object.entries(collectionGroups)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([collection, chars]) => {
      const sortedChars = [...chars].sort((a, b) => {
        if (sort === 'ready') return (b.ready - a.ready) || a.name.localeCompare(b.name);
        if (sort === 'progress') return (b.pct - a.pct) || a.name.localeCompare(b.name);
        return a.name.localeCompare(b.name);
      });

      const sharedToken = getSharedCollectionToken(collection);
      const collectionTargetChars = sharedToken
        ? state.characters.filter(ch => ch.collection === collection && DMK_CHAR_TOKENS[ch.name]?.tokens?.[0] === sharedToken)
        : [];
      const counts = sharedToken ? collectionTargetChars.map(ch => state.token_inventory?.[ch.name]?.[sharedToken] || 0) : [];
      const countValue = sharedToken ? counts.reduce((sum, v) => sum + v, 0) : 0;
      const countMatch = sharedToken ? counts.every(v => v === (counts[0] || 0)) : true;
      const collectionCharNames = JSON.stringify(collectionTargetChars.map(ch => ch.name));
      const mismatchNote = sharedToken && !countMatch ? '<span style="font-size:11px;color:var(--muted);margin-left:6px;">(counts vary)</span>' : '';
      const expandId = sharedToken ? ('tokcoll_' + collection + '_' + sharedToken).replace(/[^a-zA-Z0-9]/g, '_') : '';

      const hasCollectionDetails = sharedToken ? tokenHasSources(sharedToken) : false;

      const sectionHeader = sharedToken
        ? `<div class="card" style="padding:12px 14px;margin-bottom:10px;background:var(--card2);border:1px solid var(--border);">
            <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
              <div style="min-width:0;flex:1;">
                <div style="font-weight:700;font-size:13px;">${esc(collection)} collection token</div>
                <div style="font-size:11px;color:var(--muted);">${esc(sharedToken)} ${mismatchNote}</div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <button data-action="toggle-token-expand" data-id="${expandId}" id="btn_${expandId}"
                  style="width:22px;height:22px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--muted);font-size:11px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;">▼</button>
                <button class="tok-coll-adj" data-collection="${esc(collection)}" data-token="${esc(sharedToken)}" data-char-names='${esc(collectionCharNames)}' data-delta="-1"
                  style="width:28px;height:28px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:16px;cursor:pointer;">−</button>
                <input id="tokcoll_input_${expandId}" type="number" min="0" data-collection="${esc(collection)}" data-token="${esc(sharedToken)}" data-char-names='${esc(collectionCharNames)}'
                  value="${countValue}" style="width:64px;font-weight:800;font-size:14px;text-align:center;color:var(--text);background:var(--card);border:1px solid var(--border);border-radius:8px;padding:8px;">
                <button class="tok-coll-adj" data-collection="${esc(collection)}" data-token="${esc(sharedToken)}" data-char-names='${esc(collectionCharNames)}' data-delta="1"
                  style="width:28px;height:28px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:16px;cursor:pointer;">+</button>
              </div>
            </div>
            ${hasCollectionDetails ? `<div id="${expandId}" data-lazy-token="${esc(sharedToken)}" style="display:none;margin-top:8px;border-top:1px solid var(--border);padding-top:6px;">
            </div>` : ''}
          </div>`
        : `<div style="padding:8px 0 10px;font-size:12px;font-weight:700;color:var(--gold);">${esc(collection)}</div>`;

      const cards = sortedChars.map(c => {
        const needed = (!c.maxed && c.td) ? getNeededQty(c.name, c.level) : null;
        const sharedTokenForCard = sharedToken;

        if (c.maxed) {
          return `<div class="card" style="padding:12px 14px;opacity:0.5;margin-bottom:10px;">
            <div style="display:flex;align-items:center;gap:10px;">
              ${charImg(c.name, 36)}
              <div style="flex:1;">
                <div style="font-weight:700;font-size:13px;">${esc(c.name)}</div>
                <div style="font-size:11px;color:var(--muted);">${esc(c.collection)}</div>
              </div>
              <span style="font-size:11px;color:var(--gold);font-weight:700;">⭐ Max Level</span>
            </div>
          </div>`;
        }

        if (!c.welcomed && !state.wishlist?.[c.id]) {
          const isPremium = c.type === 'premium';
          const isEvent = c.type === 'event';
          const rightBadge = isPremium && c.gemCost
            ? `<span style="font-size:12px;font-weight:800;color:var(--gold);">💎 ${c.gemCost} gems</span>`
            : isEvent
              ? `<span style="font-size:11px;color:var(--pink);font-weight:700;">🎉 Legendary Chest</span>`
              : `<span style="font-size:11px;color:var(--muted);">No data</span>`;
          const subText = isPremium && c.gemCost
            ? `<div style="font-size:10px;color:var(--muted);margin-top:2px;">${esc(c.collection)} · Premium</div>`
            : isEvent
              ? `<div style="font-size:10px;color:var(--muted);margin-top:2px;">${esc(c.collection)} · May appear in Legendary Chest</div>`
              : `<div style="font-size:11px;color:var(--muted);margin-top:2px;">${esc(c.collection)}</div>`;
          return `<div class="card" style="padding:12px 14px;opacity:0.75;margin-bottom:10px;">
            <div style="display:flex;align-items:center;gap:10px;">
              ${charImg(c.name, 36)}
              <div style="flex:1;min-width:0;">
                <div style="font-weight:700;font-size:13px;">${esc(c.name)}</div>
                ${subText}
              </div>
              ${rightBadge}
            </div>
          </div>`;
        }

        if (c.noData || !needed) {
          const isPremium = c.type === 'premium';
          const isEvent = c.type === 'event';
          const rightBadge = isPremium && c.gemCost
            ? `<span style="font-size:12px;font-weight:800;color:var(--gold);">💎 ${c.gemCost} gems</span>`
            : isEvent
              ? `<span style="font-size:11px;color:var(--pink);font-weight:700;">🎉 Legendary Chest</span>`
              : `<span style="font-size:11px;color:var(--muted);">No data</span>`;
          const subText = isPremium && c.gemCost
            ? `<div style="font-size:10px;color:var(--muted);margin-top:2px;">${esc(c.collection)} · Premium</div>`
            : isEvent
              ? `<div style="font-size:10px;color:var(--muted);margin-top:2px;">${esc(c.collection)} · May appear in Legendary Chest</div>`
              : `<div style="font-size:11px;color:var(--muted);margin-top:2px;">${esc(c.collection)}</div>`;
          return `<div class="card" style="padding:12px 14px;opacity:0.75;margin-bottom:10px;">
            <div style="display:flex;align-items:center;gap:10px;">
              ${charImg(c.name, 36)}
              <div style="flex:1;min-width:0;">
                <div style="font-weight:700;font-size:13px;">${esc(c.name)}</div>
                ${subText}
              </div>
              ${rightBadge}
            </div>
          </div>`;
        }

        const sharedTokenNeed = sharedTokenForCard && needed.tokens[0] === sharedTokenForCard ? needed.quantities[0] : null;
        const sharedTokenHave = sharedTokenForCard
          ? getCollectionTokenTotal(collection, sharedTokenForCard, collectionTargetChars)
          : (c.inv[sharedTokenForCard] || 0);
        const readinessChecks = needed.tokens.map((t, i) => {
          if (sharedTokenForCard && t === sharedTokenForCard) {
            return sharedTokenHave >= needed.quantities[i];
          }
          return (c.inv[t] || 0) >= needed.quantities[i];
        });
        const allReady = readinessChecks.every(Boolean);
        const borderColor = allReady ? 'var(--green)' : 'var(--border)';
        const sharedTokenGap = sharedTokenNeed !== null ? Math.max(0, sharedTokenNeed - sharedTokenHave) : null;
        const sharedTokenBadge = sharedTokenForCard && sharedTokenNeed !== null
          ? `<div style="margin-top:4px;display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:999px;font-size:11px;font-weight:700;background:${sharedTokenGap > 0 ? 'rgba(245,158,11,0.16)' : 'rgba(52,211,153,0.16)'};color:${sharedTokenGap > 0 ? 'var(--gold)' : 'var(--green)'};">
              🪙 ${esc(sharedTokenForCard)}: ${sharedTokenHave}/${sharedTokenNeed}${sharedTokenGap > 0 ? ` · +${sharedTokenGap}` : ''}
            </div>`
          : '';

        const tokensHtml = needed.tokens.filter((token, i) => !(sharedTokenForCard && i === 0)).map((token) => {
          const have = c.inv[token] || 0;
          const qtyIndex = needed.tokens.indexOf(token);
          const need = qtyIndex >= 0 ? needed.quantities[qtyIndex] : 0;
          const enough = have >= need;
          const hasAny = tokenHasSources(token);
          const expandId = ('tok_' + c.name + '_' + token).replace(/[^a-zA-Z0-9]/g, '_');
          const rarity = (typeof TOKEN_RARITY !== 'undefined' && TOKEN_RARITY[token]) || 'unknown';
          return `<div style="background:var(--card2);border-radius:10px;padding:8px 10px;border:1px solid ${enough ? 'rgba(52,211,153,0.3)' : 'var(--border)'}" id="tokrow_${expandId}">
            <div style="display:flex;align-items:center;gap:8px;">
              <div style="flex:1;min-width:0;">
                <div style="font-size:12px;font-weight:700;">${token} Token <span class="rarity rarity-${rarity}">${rarity}</span></div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                <button class="tok-adj" data-char="${c.name.replace(/"/g, '&quot;')}" data-token="${token.replace(/"/g, '&quot;')}" data-delta="-1"
                  style="width:24px;height:24px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:14px;cursor:pointer;display:flex;align-items:center;justify-content:center;">−</button>
                <input id="tokcnt_${expandId}" type="number" min="0" data-char="${c.name.replace(/"/g, '&quot;')}" data-token="${token.replace(/"/g, '&quot;')}"
                  value="${have}" style="width:64px;font-weight:800;font-size:14px;text-align:center;
                  color:${enough ? 'var(--green)' : 'var(--red)'};
                  background:var(--card);border:1px solid var(--border);
                  border-radius:6px;padding:2px 4px;font-family:'Nunito',sans-serif;">
                <button class="tok-adj" data-char="${c.name.replace(/"/g, '&quot;')}" data-token="${token.replace(/"/g, '&quot;')}" data-delta="1"
                  style="width:24px;height:24px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:14px;cursor:pointer;display:flex;align-items:center;justify-content:center;">+</button>
                <span style="font-size:11px;color:var(--muted);min-width:40px;">/ ${need}</span>
                <span id="tokst_${expandId}" style="font-size:11px;">${enough ? '<span style="color:var(--green);font-size:12px;">✓</span>' : '<span style="color:var(--red);">-' + (need - have) + '</span>'}</span>
                ${hasAny ? `<button data-action="toggle-token-expand" data-id="${expandId}" id="btn_${expandId}"
                  style="width:22px;height:22px;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--muted);font-size:11px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;">▼</button>` : ''}
              </div>
            </div>
            ${hasAny ? `<div id="${expandId}" data-lazy-token="${esc(token)}" style="display:none;margin-top:8px;border-top:1px solid var(--border);padding-top:6px;">
            </div>` : ''}
          </div>`;
        }).join('');

        const isWishlistChar = !c.welcomed;
        const readyBadge = isWishlistChar
          ? (allReady
            ? `<span style="font-size:11px;color:var(--green);font-weight:700;">🌟 Ready to Welcome!</span>`
            : `<span style="font-size:11px;color:var(--gold);font-weight:700;">🌟 Not welcomed</span>`)
          : allReady
            ? `<span style="font-size:11px;color:var(--green);font-weight:700;">✅ Ready!</span>`
            : `<span style="font-size:11px;color:var(--muted);">Lv ${c.level} → ${needed.nextLevel}</span>`;

        return `<div class="card cv-auto" style="padding:12px 14px;border-color:${borderColor};margin-bottom:10px;">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
            ${charImg(c.name, 36)}
            <div style="flex:1;">
              <div style="font-weight:700;font-size:13px;">${c.name}</div>
              <div style="font-size:11px;color:var(--muted);">${c.collection}</div>
              ${sharedTokenBadge}
            </div>
            ${readyBadge}
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;">${tokensHtml}</div>
          ${allReady ? `<button class="tok-levelup" data-char="${c.name.replace(/"/g, '&quot;')}" data-level="${needed.nextLevel}"
            style="margin-top:10px;width:100%;padding:8px;border-radius:10px;border:none;cursor:pointer;font-size:12px;font-weight:700;background:rgba(52,211,153,0.15);color:var(--green);">
            ${isWishlistChar ? '✨ Mark as Welcomed' : `✨ Mark as Level ${needed.nextLevel}`}
          </button>` : ''}
        </div>`;
      }).join('');

      return `<div style="margin-bottom:12px;">${sectionHeader}${cards}</div>`;
    }).join('');

  list.innerHTML = collectionSections;
}

function adjustToken(charName, token, delta) {
  if (!state.token_inventory) state.token_inventory = {};
  if (!state.token_inventory[charName]) state.token_inventory[charName] = {};
  state.token_inventory[charName][token] = Math.max(0, (state.token_inventory[charName][token] || 0) + delta);
  saveState();

  // Update in-place — find the row by its stable id
  const expandId = ('tok_' + charName + '_' + token).replace(/[^a-zA-Z0-9]/g, '_');
  const cntEl = getEl('tokcnt_' + expandId);
  const stEl = getEl('tokst_' + expandId);
  const rowEl = getEl('tokrow_' + expandId);
  if (!cntEl) { renderTokens(); return; }

  const have = state.token_inventory[charName][token];
  const td = DMK_CHAR_TOKENS[charName];
  const char = state.characters.find(c => c.name === charName);
  const needed = (td && char) ? getNeededQty(charName, char.level) : null;
  if (!needed) { renderTokens(); return; }

  const tIdx = needed.tokens.indexOf(token);
  const need = tIdx >= 0 ? needed.quantities[tIdx] : 0;
  const enough = have >= need;

  if (cntEl.tagName === 'INPUT') {
    cntEl.value = have;
  } else {
    cntEl.textContent = have;
  }
  cntEl.style.color = enough ? 'var(--green)' : 'var(--red)';
  stEl.innerHTML = enough
    ? '<span style="color:var(--green);font-size:12px;">✓</span>'
    : `<span style="color:var(--red);">-${need - have}</span>`;
  rowEl.style.borderColor = enough ? 'rgba(52,211,153,0.3)' : 'var(--border)';

  // Keep the aggregate "tokens still needed" panel in sync — this used to only
  // refresh on a full renderTokens() call, so it went stale after quick +/- edits.
  renderTokenSummary();

  // Re-render the whole card only if ready-state changed (border + badge + level button).
  // Use getEffectiveTokenHave (not raw inventory) so characters that draw a shared/pooled
  // collection token are evaluated against the true pool total, matching the readiness
  // logic used elsewhere (renderTokens' readinessChecks, getNeededQty consumers, etc.) —
  // otherwise a character's own partial share of the pool could wrongly read as "not ready"
  // (or vice versa) even though the full render would show it correctly.
  const allReady = needed.tokens.every((t, i) => getEffectiveTokenHave(char, t) >= needed.quantities[i]);
  const wasReady = rowEl.closest('.card')?.querySelector('.tok-levelup') !== null;
  if (allReady !== wasReady) renderTokens();
}

const handleTokenInputUpdate = (inp) => {
  const token = inp.dataset.token;
  const newVal = Math.max(0, parseInt(inp.value) || 0);
  inp.value = newVal;
  if (inp.dataset.collection) {
    const charNames = parseCollectionCharNames(inp.dataset.charNames || '');
    const targetChars = charNames.length ? charNames.map(name => state.characters.find(c => c.name === name)).filter(Boolean) : null;
    setCollectionToken(inp.dataset.collection, token, newVal, targetChars);
    return;
  }
  const charName = inp.dataset.char;
  if (!state.token_inventory) state.token_inventory = {};
  const oldVal = state.token_inventory[charName]?.[token] || 0;
  const delta = newVal - oldVal;
  adjustToken(charName, token, delta);
};

function levelUpChar(charName, newLevel) {
  const char = state.characters.find(c => c.name === charName);
  if (!char) return;
  deductTokensForLevelUp(char, newLevel);
  char.level = newLevel;
  if (!char.welcomed) {
    char.welcomed = true;
    if (state.wishlist) delete state.wishlist[char.id];
  }
  saveState();
  refreshTrackerViews();
}


// Token source panels (character activities + enchantment drops) are only built when first
// opened, instead of for every token on every card on every render.
function tokenHasSources(token) {
  return (DMK_TOKEN_ACTIVITIES[token] || []).length > 0 || getTokenSources(token).length > 0;
}

function buildTokenSourcesHtml(token) {
  const actRows = tokenSourceRowsHtml(DMK_TOKEN_ACTIVITIES[token] || [], token);
  const enchRows = getTokenSources(token).slice(0, 3).map(s =>
    `<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.04);">
      <div style="display:flex;align-items:center;gap:6px;">
        <span style="font-size:10px;color:var(--gold);min-width:48px;flex-shrink:0;">⚡${s.enchant_level === 0 ? 'Base' : 'L' + s.enchant_level}</span>
        <span style="font-size:11px;font-weight:600;">${s.attraction}</span>
      </div>
      <span style="font-size:10px;color:var(--accent);flex-shrink:0;margin-left:8px;">⏱ ${s.timing}</span>
    </div>`
  ).join('');
  return (actRows ? '<div style="font-size:10px;color:var(--muted);margin-bottom:4px;font-weight:600;letter-spacing:0.05em;">CHARACTER ACTIVITIES</div>' + actRows : '') +
    (enchRows ? '<div style="font-size:10px;color:var(--muted);margin:6px 0 4px;font-weight:600;letter-spacing:0.05em;">ENCHANTMENT DROPS</div>' + enchRows : '');
}

function toggleTokExpand(id) {
  const el = getEl(id);
  const btn = getEl('btn_' + id);
  if (!el) return;
  const open = el.style.display !== 'none';
  if (!open && el.dataset.lazyToken !== undefined && !el.dataset.built) {
    el.innerHTML = buildTokenSourcesHtml(el.dataset.lazyToken);
    el.dataset.built = '1';
  }
  el.style.display = open ? 'none' : 'block';
  if (btn) btn.textContent = open ? '▼' : '▲';
}

// Delegated listeners — safe for any character/token name including apostrophes
document.addEventListener('click', e => {
  const actionBtn = e.target.closest('[data-action]');
  if (actionBtn) {
    const action = actionBtn.dataset.action;
    const arcId = actionBtn.dataset.arc;
    const questId = actionBtn.dataset.quest;
    const itemId = actionBtn.dataset.id;
    const level = actionBtn.dataset.level ? parseInt(actionBtn.dataset.level, 10) : null;

    if (action === 'toggle-token-expand') { toggleTokExpand(itemId); return; }
    if (action === 'set-enchant-level' && itemId && level !== null) { setEnchantLevel(itemId, level); return; }
    if (action === 'toggle-attr' && itemId) { toggleAttr(itemId); return; }
    if (action === 'toggle-attr-card' && itemId) { toggleAttrCard(itemId); return; }
    if (action === 'toggle-costume' && itemId) { toggleCostume(itemId); return; }
    if (action === 'toggle-pin-quest' && arcId && questId) { togglePinQuest(arcId, questId); return; }
    if (action === 'complete-active-quest' && arcId && questId) { completeActiveQuest(arcId, questId); return; }
    if (action === 'complete-all-arc-quests' && arcId) { completeAllArcQuests(arcId); return; }
    if (action === 'uncomplete-all-arc-quests' && arcId) { uncompleteAllArcQuests(arcId); return; }
    if (action === 'toggle-arc' && arcId) { toggleArcCollapse(arcId); return; }
  }
  const collAdj = e.target.closest('.tok-coll-adj');
  if (collAdj) {
    const collection = collAdj.dataset.collection;
    const token = collAdj.dataset.token;
    const charNames = parseCollectionCharNames(collAdj.dataset.charNames || '');
    const targetChars = charNames.length ? charNames.map(name => state.characters.find(c => c.name === name)).filter(Boolean) : null;
    const current = getCollectionTokenTotal(collection, token, targetChars);
    setCollectionToken(collection, token, current + (+collAdj.dataset.delta || 0), targetChars);
    return;
  }
  const adj = e.target.closest('.tok-adj');
  if (adj) { adjustToken(adj.dataset.char, adj.dataset.token, +adj.dataset.delta); return; }
  const lvl = e.target.closest('.tok-levelup');
  if (lvl) { levelUpChar(lvl.dataset.char, +lvl.dataset.level); return; }
  const ownBtn = e.target.closest('.float-own-btn');
  if (ownBtn) { toggleFloatOwned(ownBtn.dataset.name); return; }
  const activeBtn = e.target.closest('.float-active-btn');
  if (activeBtn) { toggleFloatActive(activeBtn.dataset.name); return; }
  const conBtn = e.target.closest('.con-action-btn');
  if (conBtn) {
    if (conBtn.dataset.action === 'toggle-con-owned') toggleConcession(conBtn.dataset.name);
    if (conBtn.dataset.action === 'toggle-con-operating') toggleConcessionOperating(conBtn.dataset.name);
    return;
  }
});

document.addEventListener('input', e => {
  const inp = e.target.closest('#tok-list input[type="number"][data-char], #tok-list input[type="number"][data-collection]');
  if (!inp) return;
  const val = parseInt(inp.value) || 0;
  inp.style.color = val > 0 ? 'var(--text)' : 'var(--red)';
});

document.addEventListener('change', e => {
  const inp = e.target.closest('#tok-list input[type="number"][data-char], #tok-list input[type="number"][data-collection]');
  if (!inp) return;
  handleTokenInputUpdate(inp);
});

document.addEventListener('blur', e => {
  const inp = e.target.closest('#tok-list input[type="number"][data-char], #tok-list input[type="number"][data-collection]');
  if (!inp) return;
  handleTokenInputUpdate(inp);
}, true);


// ============ FLOATS ============


function filterFloats(f) {
  floatFilter = f;
  saveFilterState('float', f);
  ['all', 'owned', 'active', 'inactive', 'unowned'].forEach(k => {
    const btn = getEl('float-btn-' + k);
    if (btn) btn.classList.toggle('active', k === f);
  });
  renderFloats();
}

function renderFloats() {
  const list = getEl('float-list');
  if (!list) return;
  const search = (getEl('float-search')?.value || '').toLowerCase();
  const sort = getEl('float-sort')?.value || 'name';

  let floats = DMK_FLOATS.map(f => ({
    ...f,
    owned: state.floats_owned?.[f.name] || false,
    active: state.floats_active?.[f.name] || false,
  }));

  if (search) floats = floats.filter(f =>
    f.name.toLowerCase().includes(search) || f.collection.toLowerCase().includes(search)
  );

  if (floatFilter === 'owned') floats = floats.filter(f => f.owned);
  if (floatFilter === 'active') floats = floats.filter(f => f.owned && f.active);
  if (floatFilter === 'inactive') floats = floats.filter(f => f.owned && !f.active);
  if (floatFilter === 'unowned') floats = floats.filter(f => !f.owned);

  if (sort === 'magic') floats.sort((a, b) => parseInt(b.magic_reward.replace(/,/g, '')) - parseInt(a.magic_reward.replace(/,/g, '')) || a.name.localeCompare(b.name));
  else if (sort === 'cost') floats.sort((a, b) => parseInt(a.cost.replace(/,/g, '')) - parseInt(b.cost.replace(/,/g, '')) || a.name.localeCompare(b.name));
  else floats.sort((a, b) => {
    // Sort: active first, then inactive owned, then unowned
    const aScore = a.active ? 0 : a.owned ? 1 : 2;
    const bScore = b.active ? 0 : b.owned ? 1 : 2;
    return aScore - bScore || a.name.localeCompare(b.name);
  });

  const floatCount = getEl('float-count');
  if (floatCount) floatCount.textContent = floats.length + ' floats';

  list.innerHTML = floats.map(f => {
    const floatToks = DMK_FLOAT_TOKENS[f.name] || [];
    const magicNum = parseInt(f.magic_reward.replace(/,/g, '') || '0');
    const magicColor = magicNum >= 1000 ? 'var(--gold)' : magicNum >= 500 ? 'var(--accent)' : 'var(--text)';
    const borderColor = f.active ? 'var(--green)' : f.owned ? 'var(--accent)' : 'var(--border)';
    const opacity = f.owned ? '1' : '0.45';
    const statusIcon = f.active ? '✅' : f.owned ? '⭕' : '🔒';
    const statusLabel = f.active ? 'Active' : f.owned ? 'Inactive' : 'Unowned';
    const statusColor = f.active ? 'var(--green)' : f.owned ? 'var(--muted)' : 'var(--muted)';

    return `<div class="card cv-auto" style="padding:12px 14px;border-color:${borderColor};opacity:${opacity};">
      <div style="display:flex;align-items:center;gap:10px;">
        <span style="font-size:24px;">🎡</span>
        <div style="flex:1;min-width:0;">
          <div style="font-weight:700;font-size:13px;">${esc(f.name)}</div>
          <div style="font-size:11px;color:var(--muted);">${esc(f.collection)}</div>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
          <button class="float-own-btn" data-name="${f.name.replace(/"/g, '&quot;')}"
  style="font-size:10px;padding:2px 8px;border-radius:6px;border:1px solid var(--border);background:${f.owned ? 'rgba(52,211,153,0.15)' : 'var(--card2)'};color:${f.owned ? 'var(--green)' : 'var(--muted)'};cursor:pointer;">
  ${f.owned ? '✓ Owned' : '+ Own'}
</button>
${f.owned ? `<button class="float-active-btn" data-name="${f.name.replace(/"/g, '&quot;')}"
  style="font-size:10px;padding:2px 8px;border-radius:6px;border:1px solid var(--border);background:${f.active ? 'rgba(52,211,153,0.15)' : 'var(--card2)'};color:${f.active ? 'var(--green)' : 'var(--muted)'};cursor:pointer;">
  ${statusIcon} ${statusLabel}
</button>` : `<span style="font-size:10px;color:var(--muted);">${statusIcon} ${statusLabel}</span>`}
        </div>
      </div>
      <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;">
        <span style="font-size:11px;background:var(--card2);border-radius:6px;padding:3px 8px;">⏱ ${f.time}</span>
        <span style="font-size:11px;background:var(--card2);border-radius:6px;padding:3px 8px;">💰 ${f.cost} assign</span>
        <span style="font-size:11px;background:var(--card2);border-radius:6px;padding:3px 8px;color:${magicColor};">✨ ${f.magic_reward} magic</span>
        <span style="font-size:11px;background:var(--card2);border-radius:6px;padding:3px 8px;color:var(--accent);">💎 ${f.gems} gems chance</span>
      </div>
      ${floatToks.length ? `<div style="margin-top:6px;">
        <div style="font-size:10px;color:var(--muted);margin-bottom:3px;">🎟 POSSIBLE TOKENS</div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;">
          ${floatToks.map(t => `<span style="font-size:10px;background:var(--card2);border-radius:5px;padding:2px 6px;color:var(--text);">${t}</span>`).join('')}
        </div>
      </div>` : ''}
    </div>`;
  }).join('');
}

function toggleFloatOwned(name) {
  if (!state.floats_owned) state.floats_owned = {};
  state.floats_owned[name] = !state.floats_owned[name];
  if (!state.floats_owned[name]) {
    if (!state.floats_active) state.floats_active = {};
    state.floats_active[name] = false;
  }
  saveState();
  renderFloats();
}

function toggleFloatActive(name) {
  if (!state.floats_active) state.floats_active = {};
  state.floats_active[name] = !state.floats_active[name];
  saveState();
  renderFloats();
}

// Scroll active tab into view on load
const activeTab = document.querySelector('.tabs .tab.active');
if (activeTab) {
  activeTab.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' });
}


// ============================================================
// ACTIVE QUESTS PANEL
// ============================================================

function getPinnedQuests() {
  if (!state.pinned_quests) state.pinned_quests = {};
  return state.pinned_quests;
}

function isQuestPinned(arcId, questId) {
  return !!(getPinnedQuests()[arcId + '_' + questId]);
}

function togglePinQuest(arcId, questId) {
  const key = arcId + '_' + questId;
  const pins = getPinnedQuests();
  if (pins[key]) {
    delete pins[key];
  } else {
    pins[key] = { arcId, questId, pinnedAt: Date.now() };
  }
  saveState();
  renderActiveQuests();
  // Refresh the pin icon in the arc list without full re-render
  const btn = document.querySelector(
    `.pin-quest-btn[data-arc="${arcId}"][data-quest="${questId}"]`
  );
  if (btn) {
    const pinned = isQuestPinned(arcId, questId);
    btn.textContent = pinned ? '📌' : '📍';
    btn.title = pinned ? 'Unpin quest' : 'Pin to Active Quests';
    btn.style.opacity = pinned ? '1' : '0.4';
  }
}

function clearCompletedPins() {
  const pins = getPinnedQuests();
  const questMap = buildQuestMap();
  Object.keys(pins).forEach(key => {
    const { arcId, questId } = pins[key];
    if (getArcQuestState(arcId, questId, questMap)) delete pins[key];
  });
  saveState();
  renderActiveQuests();
}

function completeActiveQuest(arcId, questId) {
  if (!state.quests) state.quests = [];
  const key = arcId + '_' + questId;
  const existing = state.quests.find(x => x.id === key);
  if (existing) existing.done = true;
  else state.quests.push({ id: key, done: true });
  saveState();

  // Also update the arc list checkbox in-place if visible
  const questEl = document.querySelector(`.quest-item[data-arc="${arcId}"][data-quest="${questId}"]`);
  if (questEl) {
    questEl.classList.add('done');
    const checkEl = questEl.querySelector('.quest-check');
    if (checkEl) checkEl.textContent = '✓';
    // Remove pin button from the row since it's now done
    questEl.querySelector('.pin-quest-btn')?.remove();
  }

  // Animate the active card: strikethrough → fade out → remove
  const card = document.querySelector(`.active-quest-card[data-key="${key}"]`);
  if (card) {
    const nameEl = card.querySelector('.aq-name');
    if (nameEl) nameEl.style.textDecoration = 'line-through';
    card.style.opacity = '0.55';
    card.style.borderColor = 'rgba(57,232,124,0.4)';

    setTimeout(() => {
      card.style.transition = 'opacity 0.45s ease, max-height 0.4s ease, margin-bottom 0.4s ease, padding 0.4s ease';
      card.style.opacity = '0';
      card.style.maxHeight = '0';
      card.style.overflow = 'hidden';
      card.style.marginBottom = '0';
      card.style.padding = '0';

      setTimeout(() => {
        const pins = getPinnedQuests();
        delete pins[key];
        saveState();
        renderActiveQuests();
        renderQuestsHeader();
      }, 420);
    }, 900);
  }
}

function renderActiveQuests() {
  const listEl = getEl('active-quest-list');
  const emptyEl = getEl('active-quest-empty');
  const countEl = getEl('active-quest-count');
  const clearBtn = getEl('clear-done-btn');
  if (!listEl) return;

  const pins = getPinnedQuests();
  const questMap = buildQuestMap();

  const entries = Object.values(pins).sort((a, b) => a.pinnedAt - b.pinnedAt);

  if (!entries.length) {
    listEl.innerHTML = '';
    if (emptyEl) emptyEl.style.display = '';
    if (countEl) countEl.textContent = '';
    if (clearBtn) clearBtn.style.display = 'none';
    return;
  }

  if (emptyEl) emptyEl.style.display = 'none';

  const SCROLL_AFTER = 4;
  const needsScroll = entries.length > SCROLL_AFTER;
  listEl.style.maxHeight = needsScroll ? `${SCROLL_AFTER * 96}px` : 'none';
  listEl.style.overflowY = needsScroll ? 'auto' : 'visible';
  if (needsScroll) {
    listEl.style.paddingRight = '4px';
    listEl.style.scrollbarWidth = 'thin';
  }

  const anyDone = entries.some(({ arcId, questId }) =>
    getArcQuestState(arcId, questId, questMap)
  );
  if (clearBtn) clearBtn.style.display = anyDone ? '' : 'none';
  if (countEl) countEl.textContent = `(${entries.length})`;

  listEl.innerHTML = entries.map(({ arcId, questId }) => {
    const arc = STORYLINE_ARCS.find(a => a.id === arcId);
    if (!arc) return '';
    const q = arc.quests.find(q => q.id === questId);
    if (!q) return '';

    const done = getArcQuestState(arcId, questId, questMap);
    const key = arcId + '_' + questId;
    const isSide = !!arc.side;
    const chars = q.chars || [];

    const charsHtml = chars.map(charName => {
      const char = state.characters.find(c => c.name === charName);
      const welcomed = char?.welcomed;
      const level = char?.level ?? 0;
      const td = typeof DMK_CHAR_TOKENS !== 'undefined' ? DMK_CHAR_TOKENS[charName] : null;
      const inv = state.token_inventory?.[charName] || {};
      let tokenReady = null;

      if (welcomed && td && char.level < char.max) {
        const nextLvl = td.levels.find(l => l.level === (char.level + 1));
        if (nextLvl) {
          const met = td.tokens.filter((t, i) => (inv[t] || 0) >= nextLvl.quantities[i]).length;
          tokenReady = met === td.tokens.length;
        }
      }

      // Readiness dot
      const dot = !welcomed
        ? `<span title="Not welcomed" style="color:var(--muted);font-size:10px;">○</span>`
        : tokenReady === true
          ? `<span title="Tokens ready!" style="color:var(--green);font-size:10px;">✓</span>`
          : tokenReady === false
            ? `<span title="Missing tokens" style="color:var(--red);font-size:10px;">⚠</span>`
            : `<span title="Max level" style="color:var(--gold);font-size:10px;">★</span>`;

      // Level badge — only show if welcomed
      const levelBadge = welcomed
        ? `<span style="font-size:9px;color:var(--muted);font-weight:700;">Lv ${level}</span>`
        : `<span style="font-size:9px;color:var(--red);font-weight:700;">Not welcomed</span>`;

      return `<span style="display:inline-flex;align-items:center;gap:3px;font-size:11px;
        background:${!welcomed ? 'rgba(255,92,122,0.08)' : 'var(--card)'};
        border:1px solid ${!welcomed ? 'rgba(255,92,122,0.25)' : 'transparent'};
        border-radius:6px;padding:2px 7px;white-space:nowrap;">
        ${dot} ${esc(charName)} ${levelBadge}
      </span>`;
    }).join('');

    return `<div class="active-quest-card" data-key="${key}"
      style="background:var(--card2);border:1px solid ${done ? 'rgba(57,232,124,0.35)' : 'rgba(245,200,66,0.2)'};
             border-radius:12px;padding:10px 12px;${done ? 'opacity:0.55;' : ''}">
      <div style="display:flex;align-items:flex-start;gap:8px;">
        <div style="flex:1;min-width:0;">

          <!-- Quest name -->
          <div class="aq-name" style="font-weight:700;font-size:13px;${done ? 'text-decoration:line-through;' : ''}">
            ${esc(q.name)}
          </div>

          <!-- Arc info -->
          <div style="font-size:10px;color:var(--muted);margin-top:3px;display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
            <span style="font-size:10px;font-weight:700;background:rgba(245,200,66,0.12);color:var(--gold);padding:1px 6px;border-radius:5px;">ACT ${arc.act}</span>
            ${isSide ? `<span style="font-size:10px;font-weight:700;background:rgba(87,210,255,0.12);color:var(--teal);padding:1px 6px;border-radius:5px;">SIDE</span>` : ''}
            <span>${arc.emoji} ${esc(arc.title)}</span>
          </div>

          <!-- Tip -->
          ${q.tip ? `<div style="font-size:11px;color:var(--teal);margin-top:5px;line-height:1.4;">💡 ${esc(q.tip)}</div>` : ''}

          <!-- Characters -->
          ${chars.length ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;">${charsHtml}</div>` : ''}

        </div>

        <!-- Action buttons -->
        <div style="display:flex;flex-direction:column;gap:5px;align-items:flex-end;flex-shrink:0;">
          ${!done
        ? `<button data-action="complete-active-quest" data-arc="${arcId}" data-quest="${questId}"
                style="font-size:10px;padding:3px 9px;border-radius:7px;border:none;
                       background:rgba(57,232,124,0.15);color:var(--green);
                       cursor:pointer;font-family:'Nunito',sans-serif;font-weight:700;white-space:nowrap;">
                ✓ Done
              </button>`
        : `<span style="font-size:10px;color:var(--green);font-weight:700;">✓ Done</span>`}
          <button data-action="toggle-pin-quest" data-arc="${arcId}" data-quest="${questId}"
            style="font-size:10px;padding:2px 7px;border-radius:6px;border:1px solid var(--border);
                   background:none;color:var(--muted);cursor:pointer;font-family:'Nunito',sans-serif;">
            Unpin
          </button>
        </div>
      </div>
    </div>`;
  }).join('');
}
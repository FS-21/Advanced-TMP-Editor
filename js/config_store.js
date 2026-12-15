/**
 * Unified Configuration Store
 * Uses synchronous native INI bootstrap + Rust IPC in Tauri desktop mode,
 * and preserves localStorage persistence in standalone HTML / PWA mode.
 */

import { isNativeApp } from './native_bridge.js';

const _CFG_LS_LANG = 'tmp_editor_lang';
const _CFG_LS_STARTUP_PAL = 'ate_pref_startup_pal';
const _CFG_LS_SHOW_GRID = 'ate_pref_show_grid';
const _CFG_LS_SHOW_GAME_GRID = 'ate_pref_show_game_grid';
const _CFG_LS_SHOW_CNC_RELOADED = 'ate_pref_show_cncreloaded';
const _CFG_LS_LAST_NATIVE_DIR = 'last_native_directory';
const _CFG_LS_UPDATES = 'ate_update_prefs';
const _CFG_LS_HOTKEYS = 'ate_custom_hotkeys_v1';
const _CFG_LS_PALETTE_LIB = 'shpEditor_paletteLib';

const _CFG_VALID_LANGS = new Set(['en', 'es', 'de', 'fr', 'ru', 'zh-hans', 'zh-hant']);
const _CFG_SAVE_DEBOUNCE_MS = 80;

let _cfgState = null;
let _cfgSaveTimer = null;
let _cfgPendingSave = false;
let _cfgInFlightPromise = null;
let _cfgQueuedAfterInFlight = false;

export function isNativeConfigMode() {
    if (typeof window === 'undefined') return false;
    return Boolean(
        window.__ATE_NATIVE_CONFIG__ ||
        isNativeApp() ||
        window.__TAURI_INTERNALS__
    );
}

function _cfgDefaultNativeState() {
    return {
        configPath: '',
        isPortable: true,
        general: {
            language: 'en',
            startupPalette: 'remember',
            showGrid: false,
            showGameGrid: false,
            showCnCReloaded: true,
            lastNativeDirectory: ''
        },
        updates: {
            checkOnStartup: true,
            skippedVersion: '',
            lastCheckTs: 0
        },
        hotkeys: {},
        paletteLibrary: {
            pinned: [],
            lastUsed: [],
            usageCount: {},
            customFolders: [],
            customPalettes: []
        }
    };
}

function _cfgClampByte(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    const rounded = Math.round(n);
    if (rounded < 0) return 0;
    if (rounded > 255) return 255;
    return rounded;
}

function _cfgNormalizeColors(rawColors) {
    const out = new Array(256);
    for (let i = 0; i < 256; i++) {
        const c = Array.isArray(rawColors) && Array.isArray(rawColors[i]) ? rawColors[i] : null;
        if (c && c.length >= 3) {
            out[i] = [_cfgClampByte(c[0]), _cfgClampByte(c[1]), _cfgClampByte(c[2])];
        } else {
            out[i] = [0, 0, 0];
        }
    }
    return out;
}

function _cfgNormalizeNativeState(raw) {
    const def = _cfgDefaultNativeState();
    if (!raw || typeof raw !== 'object') return def;

    const g = raw.general && typeof raw.general === 'object' ? raw.general : {};
    const langNorm = typeof g.language === 'string' ? g.language.trim().toLowerCase() : 'en';
    const showReloadedRaw = (typeof g.showCnCReloaded === 'boolean')
        ? g.showCnCReloaded
        : (typeof g.showCncReloaded === 'boolean' ? g.showCncReloaded : true);

    const u = raw.updates && typeof raw.updates === 'object' ? raw.updates : {};
    const hk = {};
    if (raw.hotkeys && typeof raw.hotkeys === 'object') {
        for (const [k, v] of Object.entries(raw.hotkeys)) {
            if (typeof k === 'string' && k.length > 0 && typeof v === 'string') {
                hk[k] = v;
            }
        }
    }

    const pl = raw.paletteLibrary && typeof raw.paletteLibrary === 'object' ? raw.paletteLibrary : {};
    const pinned = Array.isArray(pl.pinned)
        ? pl.pinned.filter(id => typeof id === 'string' && id.trim().length > 0)
        : [];
    const lastUsed = Array.isArray(pl.lastUsed)
        ? pl.lastUsed
            .filter(e => e && typeof e.id === 'string' && e.id.trim().length > 0)
            .map(e => ({
                id: e.id.trim(),
                name: typeof e.name === 'string' ? e.name : '',
                path: Array.isArray(e.path) ? e.path.filter(s => typeof s === 'string' && s.length > 0) : []
            }))
        : [];
    const usageCount = {};
    if (pl.usageCount && typeof pl.usageCount === 'object') {
        for (const [k, v] of Object.entries(pl.usageCount)) {
            const num = Number(v);
            if (typeof k === 'string' && k.length > 0 && Number.isFinite(num) && num > 0) {
                usageCount[k] = Math.floor(num);
            }
        }
    }
    const customFolders = Array.isArray(pl.customFolders)
        ? pl.customFolders
            .filter(segs => Array.isArray(segs) && segs.length > 0)
            .map(segs => segs.filter(s => typeof s === 'string' && s.trim().length > 0).map(s => s.trim()))
            .filter(segs => segs.length > 0)
        : [];
    const customPalettes = Array.isArray(pl.customPalettes)
        ? pl.customPalettes
            .filter(p => p && typeof p.id === 'string' && p.id.trim().length > 0)
            .map(p => ({
                id: p.id.trim(),
                name: typeof p.name === 'string' && p.name.trim().length > 0 ? p.name.trim() : p.id.trim(),
                path: Array.isArray(p.path)
                    ? p.path.filter(s => typeof s === 'string' && s.trim().length > 0).map(s => s.trim())
                    : [],
                format: (typeof p.format === 'string' && p.format.trim().toLowerCase() === 'jasc8') ? 'jasc8' : 'westwood6',
                colors: _cfgNormalizeColors(p.colors)
            }))
        : [];

    return {
        configPath: typeof raw.configPath === 'string' ? raw.configPath : '',
        isPortable: raw.isPortable !== false,
        general: {
            language: _CFG_VALID_LANGS.has(langNorm) ? langNorm : 'en',
            startupPalette: (typeof g.startupPalette === 'string' && g.startupPalette.trim().length > 0)
                ? g.startupPalette.trim()
                : 'remember',
            showGrid: Boolean(g.showGrid),
            showGameGrid: Boolean(g.showGameGrid),
            showCnCReloaded: showReloadedRaw,
            lastNativeDirectory: typeof g.lastNativeDirectory === 'string' ? g.lastNativeDirectory : ''
        },
        updates: {
            checkOnStartup: u.checkOnStartup !== false,
            skippedVersion: typeof u.skippedVersion === 'string' ? u.skippedVersion : '',
            lastCheckTs: (typeof u.lastCheckTs === 'number' && Number.isFinite(u.lastCheckTs) && u.lastCheckTs >= 0)
                ? Math.floor(u.lastCheckTs)
                : 0
        },
        hotkeys: hk,
        paletteLibrary: {
            pinned,
            lastUsed,
            usageCount,
            customFolders,
            customPalettes
        }
    };
}

function _cfgEnsureNativeState() {
    if (!_cfgState) {
        const boot = (typeof window !== 'undefined' && window.__ATE_NATIVE_CONFIG__)
            ? window.__ATE_NATIVE_CONFIG__
            : null;
        _cfgState = _cfgNormalizeNativeState(boot);
        if (typeof window !== 'undefined') {
            window.__ATE_NATIVE_CONFIG__ = _cfgState;
        }
    }
    return _cfgState;
}

function _cfgInvokeRustSave(payload) {
    if (typeof window === 'undefined') return Promise.resolve();
    if (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function') {
        return window.__TAURI__.core.invoke('save_app_config', { config: payload });
    }
    if (window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === 'function') {
        return window.__TAURI_INTERNALS__.invoke('save_app_config', { config: payload });
    }
    return Promise.resolve();
}

function _cfgBuildSavePayload() {
    const st = _cfgEnsureNativeState();
    return {
        configPath: st.configPath || '',
        isPortable: st.isPortable !== false,
        general: {
            language: st.general.language,
            startupPalette: st.general.startupPalette,
            showGrid: Boolean(st.general.showGrid),
            showGameGrid: Boolean(st.general.showGameGrid),
            showCnCReloaded: Boolean(st.general.showCnCReloaded),
            lastNativeDirectory: st.general.lastNativeDirectory || ''
        },
        window: null,
        updates: {
            checkOnStartup: st.updates.checkOnStartup !== false,
            skippedVersion: st.updates.skippedVersion || '',
            lastCheckTs: st.updates.lastCheckTs || 0
        },
        hotkeys: { ...st.hotkeys },
        paletteLibrary: {
            pinned: [...st.paletteLibrary.pinned],
            lastUsed: st.paletteLibrary.lastUsed.map(e => ({
                id: e.id,
                name: e.name,
                path: [...(e.path || [])]
            })),
            usageCount: { ...st.paletteLibrary.usageCount },
            customFolders: st.paletteLibrary.customFolders.map(segs => [...segs]),
            customPalettes: st.paletteLibrary.customPalettes.map(p => ({
                id: p.id,
                name: p.name,
                path: [...(p.path || [])],
                format: p.format,
                colors: p.colors.map(c => [c[0], c[1], c[2]])
            }))
        }
    };
}

async function _cfgExecuteSaveNow() {
    if (!isNativeConfigMode()) return;
    if (_cfgInFlightPromise) {
        _cfgQueuedAfterInFlight = true;
        await _cfgInFlightPromise;
        return;
    }

    _cfgPendingSave = false;
    const payload = _cfgBuildSavePayload();
    const runPromise = (async () => {
        try {
            const saved = await _cfgInvokeRustSave(payload);
            if (saved && typeof saved === 'object' && _cfgState) {
                if (typeof saved.configPath === 'string') _cfgState.configPath = saved.configPath;
                if (typeof saved.isPortable === 'boolean') _cfgState.isPortable = saved.isPortable;
            }
        } catch (err) {
            console.warn('[ConfigStore] Failed to persist INI config:', err);
        }
    })();

    _cfgInFlightPromise = runPromise;
    await runPromise;
    _cfgInFlightPromise = null;

    if (_cfgQueuedAfterInFlight || _cfgPendingSave) {
        _cfgQueuedAfterInFlight = false;
        await _cfgExecuteSaveNow();
    }
}

function _cfgScheduleSave() {
    if (!isNativeConfigMode()) return;
    _cfgPendingSave = true;
    if (_cfgSaveTimer !== null) {
        clearTimeout(_cfgSaveTimer);
    }
    _cfgSaveTimer = setTimeout(() => {
        _cfgSaveTimer = null;
        _cfgExecuteSaveNow();
    }, _CFG_SAVE_DEBOUNCE_MS);
}

export async function cfg_flushConfigSave() {
    if (!isNativeConfigMode()) return;
    if (_cfgSaveTimer !== null) {
        clearTimeout(_cfgSaveTimer);
        _cfgSaveTimer = null;
    }
    if (_cfgPendingSave) {
        await _cfgExecuteSaveNow();
    } else if (_cfgInFlightPromise) {
        await _cfgInFlightPromise;
    }
}

function _cfgB64ToBytes(b64) {
    const bin = atob(String(b64 || ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
}

function _cfgBytesToB64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}

function _cfgDecodePaletteB64(b64) {
    const colors = new Array(256);
    for (let i = 0; i < 256; i++) colors[i] = [0, 0, 0];
    if (!b64 || typeof b64 !== 'string') {
        return { format: 'westwood6', colors };
    }
    try {
        const bytes = _cfgB64ToBytes(b64);
        const isJasc = bytes.length >= 8 &&
            bytes[0] === 74 && bytes[1] === 65 && bytes[2] === 83 && bytes[3] === 67 &&
            bytes[4] === 45 && bytes[5] === 80 && bytes[6] === 65 && bytes[7] === 76;
        if (isJasc) {
            const txt = new TextDecoder().decode(bytes);
            const lines = txt.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
            let pIdx = 0;
            for (let i = 3; i < lines.length && pIdx < 256; i++) {
                const parts = lines[i].split(/\s+/);
                if (parts.length >= 3) {
                    const r = parseInt(parts[0], 10);
                    const g = parseInt(parts[1], 10);
                    const b = parseInt(parts[2], 10);
                    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
                        colors[pIdx] = [_cfgClampByte(r), _cfgClampByte(g), _cfgClampByte(b)];
                        pIdx++;
                    }
                }
            }
            return { format: 'jasc8', colors };
        }
        if (bytes.length === 768) {
            for (let i = 0; i < 256; i++) {
                const r6 = bytes[i * 3] > 63 ? 63 : bytes[i * 3];
                const g6 = bytes[i * 3 + 1] > 63 ? 63 : bytes[i * 3 + 1];
                const b6 = bytes[i * 3 + 2] > 63 ? 63 : bytes[i * 3 + 2];
                colors[i] = [
                    (r6 << 2) | (r6 >> 4),
                    (g6 << 2) | (g6 >> 4),
                    (b6 << 2) | (b6 >> 4)
                ];
            }
            return { format: 'westwood6', colors };
        }
    } catch (err) {
        console.warn('[ConfigStore] Failed to decode palette b64:', err);
    }
    return { format: 'westwood6', colors };
}

function _cfgEncodePaletteToB64(format, colors) {
    const safeColors = _cfgNormalizeColors(colors);
    if (String(format || '').toLowerCase() === 'jasc8') {
        const lines = ['JASC-PAL', '0100', '256'];
        for (let i = 0; i < 256; i++) {
            const c = safeColors[i];
            lines.push(`${c[0]} ${c[1]} ${c[2]}`);
        }
        const text = lines.join('\r\n') + '\r\n';
        const bytes = new Uint8Array(text.length);
        for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xFF;
        return _cfgBytesToB64(bytes);
    }
    const bytes = new Uint8Array(768);
    for (let i = 0; i < 256; i++) {
        const c = safeColors[i];
        bytes[i * 3] = c[0] >> 2;
        bytes[i * 3 + 1] = c[1] >> 2;
        bytes[i * 3 + 2] = c[2] >> 2;
    }
    return _cfgBytesToB64(bytes);
}

function _cfgFlattenCustomTree(nodes) {
    const customFolders = [];
    const customPalettes = [];
    const walk = (list, parentPath) => {
        if (!Array.isArray(list)) return;
        for (const node of list) {
            if (!node || typeof node !== 'object') continue;
            if (node.type === 'folder') {
                const name = typeof node.name === 'string' ? node.name.trim() : '';
                if (!name) continue;
                const folderPath = [...parentPath, name];
                customFolders.push(folderPath);
                walk(node.children || [], folderPath);
            } else if (node.type === 'palette' && node.id) {
                const decoded = _cfgDecodePaletteB64(node.b64);
                customPalettes.push({
                    id: String(node.id),
                    name: typeof node.name === 'string' ? node.name : String(node.id),
                    path: [...parentPath],
                    format: decoded.format,
                    colors: decoded.colors
                });
            }
        }
    };
    walk(nodes, []);
    return { customFolders, customPalettes };
}

function _cfgBuildCustomTree(customFolders, customPalettes) {
    const root = [];
    let folderCounter = 0;

    const ensureFolder = (segments) => {
        let current = root;
        if (!Array.isArray(segments)) return current;
        for (const rawSeg of segments) {
            const seg = typeof rawSeg === 'string' ? rawSeg.trim() : '';
            if (!seg) continue;
            let folder = current.find(n => n.type === 'folder' && n.name === seg);
            if (!folder) {
                folder = {
                    id: 'fld_' + (folderCounter++),
                    name: seg,
                    type: 'folder',
                    children: []
                };
                current.push(folder);
            }
            current = folder.children;
        }
        return current;
    };

    if (Array.isArray(customFolders)) {
        for (const segs of customFolders) {
            if (Array.isArray(segs) && segs.length > 0) {
                ensureFolder(segs);
            }
        }
    }

    if (Array.isArray(customPalettes)) {
        for (const pal of customPalettes) {
            if (!pal || !pal.id) continue;
            const target = ensureFolder(pal.path || []);
            target.push({
                id: String(pal.id),
                name: typeof pal.name === 'string' && pal.name.length > 0 ? pal.name : String(pal.id),
                type: 'palette',
                b64: _cfgEncodePaletteToB64(pal.format, pal.colors)
            });
        }
    }

    return root;
}

// --- General Preferences ---

export function cfg_getLanguage() {
    if (isNativeConfigMode()) {
        return _cfgEnsureNativeState().general.language || 'en';
    }
    try {
        if (typeof localStorage === 'undefined') return 'en';
        const saved = localStorage.getItem(_CFG_LS_LANG);
        return saved || 'en';
    } catch (e) {
        return 'en';
    }
}

export function cfg_setLanguage(lang) {
    const clean = typeof lang === 'string' ? lang.trim().toLowerCase() : 'en';
    if (isNativeConfigMode()) {
        const st = _cfgEnsureNativeState();
        const next = _CFG_VALID_LANGS.has(clean) ? clean : 'en';
        if (st.general.language === next) return;
        st.general.language = next;
        _cfgScheduleSave();
        return;
    }
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(_CFG_LS_LANG, clean);
        }
    } catch (e) {}
}

export function cfg_getStartupPalette() {
    if (isNativeConfigMode()) {
        return _cfgEnsureNativeState().general.startupPalette || 'remember';
    }
    try {
        if (typeof localStorage === 'undefined') return 'remember';
        return localStorage.getItem(_CFG_LS_STARTUP_PAL) || 'remember';
    } catch (e) {
        return 'remember';
    }
}

export function cfg_setStartupPalette(val) {
    const next = (typeof val === 'string' && val.trim().length > 0) ? val.trim() : 'remember';
    if (isNativeConfigMode()) {
        const st = _cfgEnsureNativeState();
        if (st.general.startupPalette === next) return;
        st.general.startupPalette = next;
        _cfgScheduleSave();
        return;
    }
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(_CFG_LS_STARTUP_PAL, next);
        }
    } catch (e) {}
}

export function cfg_getShowGrid() {
    if (isNativeConfigMode()) {
        return Boolean(_cfgEnsureNativeState().general.showGrid);
    }
    try {
        if (typeof localStorage === 'undefined') return false;
        return localStorage.getItem(_CFG_LS_SHOW_GRID) === '1';
    } catch (e) {
        return false;
    }
}

export function cfg_setShowGrid(flag) {
    const next = Boolean(flag);
    if (isNativeConfigMode()) {
        const st = _cfgEnsureNativeState();
        if (st.general.showGrid === next) return;
        st.general.showGrid = next;
        _cfgScheduleSave();
        return;
    }
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(_CFG_LS_SHOW_GRID, next ? '1' : '0');
        }
    } catch (e) {}
}

export function cfg_getShowGameGrid() {
    if (isNativeConfigMode()) {
        return Boolean(_cfgEnsureNativeState().general.showGameGrid);
    }
    try {
        if (typeof localStorage === 'undefined') return false;
        return localStorage.getItem(_CFG_LS_SHOW_GAME_GRID) === '1';
    } catch (e) {
        return false;
    }
}

export function cfg_setShowGameGrid(flag) {
    const next = Boolean(flag);
    if (isNativeConfigMode()) {
        const st = _cfgEnsureNativeState();
        if (st.general.showGameGrid === next) return;
        st.general.showGameGrid = next;
        _cfgScheduleSave();
        return;
    }
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(_CFG_LS_SHOW_GAME_GRID, next ? '1' : '0');
        }
    } catch (e) {}
}

export function cfg_getShowCnCReloaded() {
    if (isNativeConfigMode()) {
        return _cfgEnsureNativeState().general.showCnCReloaded !== false;
    }
    try {
        if (typeof localStorage === 'undefined') return true;
        const saved = localStorage.getItem(_CFG_LS_SHOW_CNC_RELOADED);
        if (saved !== null) return saved === '1';
    } catch (e) {}
    return typeof window !== 'undefined' && typeof window.CnCReloadedMode !== 'undefined'
        ? Boolean(window.CnCReloadedMode)
        : true;
}

export function cfg_setShowCnCReloaded(flag) {
    const next = Boolean(flag);
    if (isNativeConfigMode()) {
        const st = _cfgEnsureNativeState();
        if (st.general.showCnCReloaded === next) return;
        st.general.showCnCReloaded = next;
        _cfgScheduleSave();
        return;
    }
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(_CFG_LS_SHOW_CNC_RELOADED, next ? '1' : '0');
        }
    } catch (e) {}
}

export function cfg_getLastNativeDirectory() {
    if (isNativeConfigMode()) {
        return _cfgEnsureNativeState().general.lastNativeDirectory || '';
    }
    try {
        if (typeof localStorage === 'undefined') return '';
        return localStorage.getItem(_CFG_LS_LAST_NATIVE_DIR) || '';
    } catch (e) {
        return '';
    }
}

export function cfg_setLastNativeDirectory(dir) {
    const next = typeof dir === 'string' ? dir.trim() : '';
    if (isNativeConfigMode()) {
        const st = _cfgEnsureNativeState();
        if (st.general.lastNativeDirectory === next) return;
        st.general.lastNativeDirectory = next;
        _cfgScheduleSave();
        return;
    }
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(_CFG_LS_LAST_NATIVE_DIR, next);
        }
    } catch (e) {}
}

// --- Updates ---

export function cfg_getUpdatePrefs() {
    const defaults = {
        checkOnStartup: true,
        skippedVersion: '',
        lastCheckTs: 0
    };
    if (isNativeConfigMode()) {
        const u = _cfgEnsureNativeState().updates;
        return {
            checkOnStartup: u.checkOnStartup !== false,
            skippedVersion: typeof u.skippedVersion === 'string' ? u.skippedVersion : '',
            lastCheckTs: (typeof u.lastCheckTs === 'number' && Number.isFinite(u.lastCheckTs)) ? u.lastCheckTs : 0
        };
    }
    try {
        if (typeof localStorage === 'undefined') return defaults;
        const raw = localStorage.getItem(_CFG_LS_UPDATES);
        if (!raw) return defaults;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return defaults;
        return {
            checkOnStartup: parsed.checkOnStartup !== false,
            skippedVersion: typeof parsed.skippedVersion === 'string' ? parsed.skippedVersion : '',
            lastCheckTs: (typeof parsed.lastCheckTs === 'number' && Number.isFinite(parsed.lastCheckTs))
                ? parsed.lastCheckTs
                : 0
        };
    } catch (err) {
        return defaults;
    }
}

export function cfg_setUpdatePrefs(prefs) {
    const normalized = {
        checkOnStartup: prefs && prefs.checkOnStartup !== false,
        skippedVersion: (prefs && typeof prefs.skippedVersion === 'string') ? prefs.skippedVersion : '',
        lastCheckTs: (prefs && typeof prefs.lastCheckTs === 'number' && Number.isFinite(prefs.lastCheckTs))
            ? Math.floor(prefs.lastCheckTs)
            : 0
    };
    if (isNativeConfigMode()) {
        const st = _cfgEnsureNativeState();
        if (
            st.updates.checkOnStartup === normalized.checkOnStartup &&
            st.updates.skippedVersion === normalized.skippedVersion &&
            st.updates.lastCheckTs === normalized.lastCheckTs
        ) {
            return;
        }
        st.updates = normalized;
        _cfgScheduleSave();
        return;
    }
    try {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem(_CFG_LS_UPDATES, JSON.stringify(normalized));
    } catch (err) {
        console.warn('[ConfigStore] Failed to persist update preferences:', err);
    }
}

// --- Hotkeys ---

export function cfg_getHotkeyOverrides() {
    if (isNativeConfigMode()) {
        return { ..._cfgEnsureNativeState().hotkeys };
    }
    try {
        if (typeof localStorage === 'undefined') return {};
        const raw = localStorage.getItem(_CFG_LS_HOTKEYS);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (e) {
        console.warn('[ConfigStore] Failed to load hotkey overrides:', e);
        return {};
    }
}

export function cfg_setHotkeyOverrides(overrides) {
    const clean = {};
    if (overrides && typeof overrides === 'object') {
        for (const [k, v] of Object.entries(overrides)) {
            if (typeof k === 'string' && typeof v === 'string') {
                clean[k] = v;
            }
        }
    }
    if (isNativeConfigMode()) {
        const st = _cfgEnsureNativeState();
        st.hotkeys = clean;
        _cfgScheduleSave();
        return;
    }
    try {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem(_CFG_LS_HOTKEYS, JSON.stringify(clean));
    } catch (e) {
        console.warn('[ConfigStore] Failed to save hotkey overrides:', e);
    }
}

// --- Palette Library ---

export function cfg_getPaletteLibrary() {
    const fallback = { custom: [], lastUsed: [], usageCount: {}, pinned: [] };
    if (isNativeConfigMode()) {
        const pl = _cfgEnsureNativeState().paletteLibrary;
        return {
            custom: _cfgBuildCustomTree(pl.customFolders, pl.customPalettes),
            lastUsed: pl.lastUsed.map(e => ({
                id: e.id,
                name: e.name,
                path: [...(e.path || [])]
            })),
            usageCount: { ...pl.usageCount },
            pinned: [...pl.pinned]
        };
    }
    try {
        if (typeof localStorage === 'undefined') return fallback;
        const raw = localStorage.getItem(_CFG_LS_PALETTE_LIB);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return fallback;
        return {
            custom: Array.isArray(parsed.custom) ? parsed.custom : [],
            lastUsed: Array.isArray(parsed.lastUsed) ? parsed.lastUsed : [],
            usageCount: (parsed.usageCount && typeof parsed.usageCount === 'object') ? parsed.usageCount : {},
            pinned: Array.isArray(parsed.pinned) ? parsed.pinned : []
        };
    } catch (e) {
        console.error('PaletteLibrary: failed to load config', e);
        return fallback;
    }
}

export function cfg_setPaletteLibrary(lib) {
    const safeLib = lib || { custom: [], lastUsed: [], usageCount: {}, pinned: [] };
    if (isNativeConfigMode()) {
        const st = _cfgEnsureNativeState();
        const { customFolders, customPalettes } = _cfgFlattenCustomTree(safeLib.custom || []);
        st.paletteLibrary = {
            pinned: Array.isArray(safeLib.pinned) ? [...safeLib.pinned] : [],
            lastUsed: Array.isArray(safeLib.lastUsed)
                ? safeLib.lastUsed.slice(0, 8).map(e => ({
                    id: String(e.id || ''),
                    name: typeof e.name === 'string' ? e.name : '',
                    path: Array.isArray(e.path) ? e.path.map(String) : []
                })).filter(e => e.id.length > 0)
                : [],
            usageCount: (safeLib.usageCount && typeof safeLib.usageCount === 'object')
                ? { ...safeLib.usageCount }
                : {},
            customFolders,
            customPalettes
        };
        _cfgScheduleSave();
        return;
    }
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(_CFG_LS_PALETTE_LIB, JSON.stringify(safeLib));
    }
}

if (typeof window !== 'undefined') {
    window.__ateFlushConfigSave = cfg_flushConfigSave;
    if (isNativeConfigMode()) {
        _cfgEnsureNativeState();
        window.addEventListener('pagehide', () => {
            if (_cfgPendingSave) {
                cfg_flushConfigSave();
            }
        });
    }
}

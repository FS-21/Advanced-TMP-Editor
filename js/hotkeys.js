/**
 * Configurable Keyboard Shortcuts Manager
 * Persists user overrides in localStorage and synchronizes menu badges live.
 */
import { t } from './translations.js';

const _hkStorageKey = 'ate_custom_hotkeys_v1';

const _hkCategoryOrder = [
    { id: 'file', labelKey: 'hk_cat_file' },
    { id: 'edit', labelKey: 'hk_cat_edit' },
    { id: 'copypaste', labelKey: 'hk_cat_copypaste' },
    { id: 'selection', labelKey: 'hk_cat_selection' },
    { id: 'view', labelKey: 'hk_cat_view' },
    { id: 'tiles', labelKey: 'hk_cat_tiles' }
];

const _hkActions = [
    // File
    { id: 'file.new', category: 'file', labelKey: 'hk_act_new', defaultCombo: 'Ctrl+N', menuIds: ['menuNew'], allowInEmpty: true },
    { id: 'file.open', category: 'file', labelKey: 'hk_act_open', defaultCombo: 'Ctrl+O', menuIds: ['menuOpen'], allowInEmpty: true },
    { id: 'file.save', category: 'file', labelKey: 'hk_act_save', defaultCombo: 'Ctrl+S', menuIds: ['menuSave'] },
    { id: 'file.saveAs', category: 'file', labelKey: 'hk_act_save_as', defaultCombo: 'Ctrl+Shift+S', menuIds: ['menuSaveAs'] },
    { id: 'file.saveAll', category: 'file', labelKey: 'hk_act_save_all', defaultCombo: 'Ctrl+Alt+S', menuIds: ['menuSaveAll'] },
    { id: 'file.closeTab', category: 'file', labelKey: 'hk_act_close_tab', defaultCombo: 'Ctrl+W', menuIds: ['menuCloseTmp'], allowInEmpty: true, altCombos: ['Ctrl+F4'] },
    { id: 'file.nextTab', category: 'file', labelKey: 'hk_act_next_tab', defaultCombo: 'Ctrl+Tab', menuIds: [], allowInEmpty: true },
    { id: 'file.prevTab', category: 'file', labelKey: 'hk_act_prev_tab', defaultCombo: 'Ctrl+Shift+Tab', menuIds: [], allowInEmpty: true },

    // Edit
    { id: 'edit.undo', category: 'edit', labelKey: 'hk_act_undo', defaultCombo: 'Ctrl+Z', menuIds: ['menuUndo', 'cmUndo'] },
    { id: 'edit.redo', category: 'edit', labelKey: 'hk_act_redo', defaultCombo: 'Ctrl+Y', menuIds: ['menuRedo', 'cmRedo'], altCombos: ['Ctrl+Shift+Z'] },
    { id: 'edit.cut', category: 'edit', labelKey: 'hk_act_cut', defaultCombo: 'Ctrl+X', menuIds: ['menuCut', 'cmCut'] },
    { id: 'edit.copyFull', category: 'edit', labelKey: 'hk_act_copy_full', defaultCombo: 'Ctrl+C', menuIds: ['menuCopyFull', 'cmCopyFull'] },
    { id: 'edit.pasteFull', category: 'edit', labelKey: 'hk_act_paste_full', defaultCombo: 'Ctrl+V', menuIds: ['menuPasteFull', 'cmPasteFull'] },
    { id: 'edit.pasteIntoFull', category: 'edit', labelKey: 'hk_act_paste_into_full', defaultCombo: 'Ctrl+Shift+V', menuIds: ['menuPasteIntoFull', 'cmPasteIntoFull'] },
    { id: 'edit.delete', category: 'edit', labelKey: 'hk_act_delete', defaultCombo: 'Delete', menuIds: ['menuDelete', 'cmDelete'] },

    // Copy / Paste Modes
    { id: 'copy.onlyCell', category: 'copypaste', labelKey: 'hk_act_copy_only_cell', defaultCombo: 'Ctrl+1', menuIds: ['menuCopyOnlyCell', 'cmCopyOnlyCell'] },
    { id: 'copy.onlyExtra', category: 'copypaste', labelKey: 'hk_act_copy_only_extra', defaultCombo: 'Ctrl+2', menuIds: ['menuCopyOnlyExtra', 'cmCopyOnlyExtra'] },
    { id: 'copy.imgCell', category: 'copypaste', labelKey: 'hk_act_copy_img_cell', defaultCombo: 'Shift+1', menuIds: ['menuCopyImgCell', 'cmCopyImgCell'] },
    { id: 'copy.imgExtra', category: 'copypaste', labelKey: 'hk_act_copy_img_extra', defaultCombo: 'Shift+2', menuIds: ['menuCopyImgExtra', 'cmCopyImgExtra'] },
    { id: 'copy.imgMerged', category: 'copypaste', labelKey: 'hk_act_copy_img_merged', defaultCombo: 'Shift+3', menuIds: ['menuCopyImgMerged', 'cmCopyImgMerged'] },
    { id: 'copy.imgTotal', category: 'copypaste', labelKey: 'hk_act_copy_img_total', defaultCombo: 'Shift+4', menuIds: ['menuCopyImgFullCanvas', 'cmCopyImgFullCanvas'] },
    { id: 'copy.zCell', category: 'copypaste', labelKey: 'hk_act_copy_z_cell', defaultCombo: 'Shift+5', menuIds: ['menuCopyZCell', 'cmCopyZCell'] },
    { id: 'copy.zExtra', category: 'copypaste', labelKey: 'hk_act_copy_z_extra', defaultCombo: 'Shift+6', menuIds: ['menuCopyZExtra', 'cmCopyZExtra'] },
    { id: 'copy.zMerged', category: 'copypaste', labelKey: 'hk_act_copy_z_merged', defaultCombo: 'Shift+7', menuIds: ['menuCopyZMerged', 'cmCopyZMerged'] },
    { id: 'copy.zTotal', category: 'copypaste', labelKey: 'hk_act_copy_z_total', defaultCombo: 'Shift+8', menuIds: ['menuCopyZFullCanvas', 'cmCopyZFullCanvas'] },
    { id: 'paste.imgCell', category: 'copypaste', labelKey: 'hk_act_paste_img_cell', defaultCombo: 'Alt+1', menuIds: ['menuPasteImgCell', 'cmPasteImgCell'] },
    { id: 'paste.imgExtra', category: 'copypaste', labelKey: 'hk_act_paste_img_extra', defaultCombo: 'Alt+2', menuIds: ['menuPasteImgExtra', 'cmPasteImgExtra'] },
    { id: 'paste.imgMerged', category: 'copypaste', labelKey: 'hk_act_paste_img_merged', defaultCombo: 'Alt+3', menuIds: ['menuPasteImgMerged', 'cmPasteImgMerged'] },
    { id: 'paste.imgTotal', category: 'copypaste', labelKey: 'hk_act_paste_img_total', defaultCombo: 'Alt+4', menuIds: ['menuPasteImgFullCanvas', 'cmPasteImgFullCanvas'] },
    { id: 'paste.zCell', category: 'copypaste', labelKey: 'hk_act_paste_z_cell', defaultCombo: 'Alt+5', menuIds: ['menuPasteZCell', 'cmPasteZCell'] },
    { id: 'paste.zExtra', category: 'copypaste', labelKey: 'hk_act_paste_z_extra', defaultCombo: 'Alt+6', menuIds: ['menuPasteZExtra', 'cmPasteZExtra'] },
    { id: 'paste.zMerged', category: 'copypaste', labelKey: 'hk_act_paste_z_merged', defaultCombo: 'Alt+7', menuIds: ['menuPasteZMerged', 'cmPasteZMerged'] },
    { id: 'paste.zTotal', category: 'copypaste', labelKey: 'hk_act_paste_z_total', defaultCombo: 'Alt+8', menuIds: ['menuPasteZFullCanvas', 'cmPasteZFullCanvas'] },

    // Selection
    { id: 'sel.all', category: 'selection', labelKey: 'hk_act_select_all', defaultCombo: 'Ctrl+A', menuIds: ['menuSelectAll', 'cmSelectAll'] },
    { id: 'sel.deselect', category: 'selection', labelKey: 'hk_act_deselect', defaultCombo: 'Ctrl+D', menuIds: ['menuDeselect', 'cmDeselect'] },
    { id: 'sel.invert', category: 'selection', labelKey: 'hk_act_invert_sel', defaultCombo: 'Ctrl+I', menuIds: ['menuInvertSelection', 'cmInvertSelection'] },
    { id: 'sel.zoomTo', category: 'selection', labelKey: 'hk_act_zoom_sel', defaultCombo: 'Ctrl+B', menuIds: [] },

    // View & Grid
    { id: 'view.zoomIn', category: 'view', labelKey: 'hk_act_zoom_in', defaultCombo: 'Ctrl++', menuIds: ['menuZoomIn'] },
    { id: 'view.zoomOut', category: 'view', labelKey: 'hk_act_zoom_out', defaultCombo: 'Ctrl+-', menuIds: ['menuZoomOut'] },
    { id: 'view.zoom100', category: 'view', labelKey: 'hk_act_zoom_100', defaultCombo: 'Ctrl+0', menuIds: ['menuZoom100'] },
    { id: 'view.toggleGrid', category: 'view', labelKey: 'hk_act_toggle_grid', defaultCombo: 'G', menuIds: [] },
    { id: 'view.gridLight', category: 'view', labelKey: 'hk_act_grid_light', defaultCombo: 'Ctrl+L', menuIds: ['menuGridShowLight'] },
    { id: 'view.gridDark', category: 'view', labelKey: 'hk_act_grid_dark', defaultCombo: 'Ctrl+Alt+L', menuIds: ['menuGridShowDark'] },
    { id: 'view.toggleGameGrid', category: 'view', labelKey: 'hk_act_toggle_game_grid', defaultCombo: '', menuIds: ['menuToggleGameGrid'] },
    { id: 'view.toggleFlatCells', category: 'view', labelKey: 'hk_act_toggle_flat_cells', defaultCombo: '', menuIds: ['menuToggleFlatCells'] },
    { id: 'view.toggleTileTable', category: 'view', labelKey: 'hk_act_toggle_tile_table', defaultCombo: '', menuIds: ['menuToggleTileTable'] },
    { id: 'view.toggleBackground', category: 'view', labelKey: 'hk_act_toggle_bg', defaultCombo: '', menuIds: ['menuToggleBackground'] },

    // Tiles & Navigation
    { id: 'tiles.moveMode', category: 'tiles', labelKey: 'hk_act_move_mode', defaultCombo: 'M', menuIds: [] },
    { id: 'tiles.prev', category: 'tiles', labelKey: 'hk_act_prev_tile', defaultCombo: 'PageUp', menuIds: [] },
    { id: 'tiles.next', category: 'tiles', labelKey: 'hk_act_next_tile', defaultCombo: 'PageDown', menuIds: [] }
];

const _hkActionMap = new Map(_hkActions.map(a => [a.id, a]));
let _hkOverrides = {};
let _hkLoaded = false;
let _hkRecordingActionId = null;
let _hkSearchQuery = '';
let _hkLastStatusText = '';
let _hkLastStatusType = 'info';
let _hkCaptureListenerAttached = false;

function _hkLoadOverrides() {
    if (_hkLoaded) return;
    _hkLoaded = true;
    _hkOverrides = {};
    try {
        if (typeof localStorage === 'undefined') return;
        const raw = localStorage.getItem(_hkStorageKey);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
            for (const [id, val] of Object.entries(parsed)) {
                if (_hkActionMap.has(id) && typeof val === 'string') {
                    _hkOverrides[id] = val;
                }
            }
        }
    } catch (e) {
        console.warn('[Hotkeys] Failed to load overrides:', e);
    }
}

function _hkSaveOverrides() {
    try {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem(_hkStorageKey, JSON.stringify(_hkOverrides));
    } catch (e) {
        console.warn('[Hotkeys] Failed to save overrides:', e);
    }
}

export function hk_isTextInput(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
        const type = (el.type || 'text').toLowerCase();
        const nonTextTypes = ['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file'];
        return !nonTextTypes.includes(type);
    }
    return false;
}

export function hk_hasOpenModal() {
    if (typeof document === 'undefined') return false;
    return Boolean(document.querySelector('dialog[open]'));
}

export function hk_isRecording() {
    return _hkRecordingActionId !== null;
}

export function hk_stopRecording() {
    if (_hkRecordingActionId === null) return;
    _hkRecordingActionId = null;
    _hkLastStatusText = '';
    hk_renderPreferencesUI();
}

export function hk_eventToCombo(e) {
    if (!e || !e.key) return null;
    const ignored = ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'Dead', 'Process', 'Unidentified', 'CapsLock', 'NumLock', 'ScrollLock'];
    if (ignored.includes(e.key)) return null;

    const ctrl = Boolean(e.ctrlKey || e.metaKey);
    const alt = Boolean(e.altKey);
    let shift = Boolean(e.shiftKey);

    let keyToken = null;
    const code = e.code || '';

    if (code.startsWith('Digit') && code.length === 6) {
        keyToken = code.charAt(5);
    } else if (code.startsWith('Numpad') && code.length === 7 && code.charAt(6) >= '0' && code.charAt(6) <= '9') {
        keyToken = code.charAt(6);
    } else if (e.key === '+' || e.key === '=' || code === 'Equal' || code === 'NumpadAdd') {
        keyToken = '+';
        if (ctrl && !alt && shift && (e.key === '+' || code === 'Equal')) {
            shift = false;
        }
    } else if (e.key === '-' || code === 'Minus' || code === 'NumpadSubtract') {
        keyToken = '-';
    } else if (/^F([1-9]|1[0-2])$/.test(code)) {
        keyToken = code;
    } else if (/^F([1-9]|1[0-2])$/.test(e.key)) {
        keyToken = e.key;
    } else if (e.key === ' ' || code === 'Space') {
        keyToken = 'Space';
    } else {
        const specialKeys = {
            'delete': 'Delete',
            'backspace': 'Backspace',
            'tab': 'Tab',
            'enter': 'Enter',
            'escape': 'Escape',
            'pageup': 'PageUp',
            'pagedown': 'PageDown',
            'home': 'Home',
            'end': 'End',
            'insert': 'Insert',
            'arrowup': 'ArrowUp',
            'arrowdown': 'ArrowDown',
            'arrowleft': 'ArrowLeft',
            'arrowright': 'ArrowRight'
        };
        const lower = e.key.toLowerCase();
        if (specialKeys[lower]) {
            keyToken = specialKeys[lower];
        } else if (e.key.length === 1 && /[a-z0-9]/i.test(e.key)) {
            keyToken = e.key.toUpperCase();
        } else if (code.startsWith('Key') && code.length === 4) {
            keyToken = code.charAt(3).toUpperCase();
        } else if (e.key.length === 1) {
            keyToken = e.key.toUpperCase();
        }
    }

    if (!keyToken) return null;

    const parts = [];
    if (ctrl) parts.push('Ctrl');
    if (alt) parts.push('Alt');
    if (shift) parts.push('Shift');
    parts.push(keyToken);
    return parts.join('+');
}

export function hk_formatComboForDisplay(combo) {
    if (!combo) return '';
    return combo
        .split('+')
        .map(part => {
            if (part === 'Delete') return 'Del';
            if (part === 'PageUp') return 'PgUp';
            if (part === 'PageDown') return 'PgDn';
            return part;
        })
        .join('+');
}

export function hk_getBinding(actionId) {
    _hkLoadOverrides();
    if (Object.prototype.hasOwnProperty.call(_hkOverrides, actionId)) {
        return _hkOverrides[actionId];
    }
    const def = _hkActionMap.get(actionId);
    return def ? def.defaultCombo : '';
}

export function hk_isCustomized(actionId) {
    _hkLoadOverrides();
    const def = _hkActionMap.get(actionId);
    if (!def) return false;
    return hk_getBinding(actionId) !== def.defaultCombo;
}

export function hk_findConflict(combo, excludeActionId = null) {
    if (!combo) return null;
    _hkLoadOverrides();
    for (const action of _hkActions) {
        if (action.id === excludeActionId) continue;
        if (hk_getBinding(action.id) === combo) {
            return action;
        }
    }
    return null;
}

export function hk_setBinding(actionId, combo) {
    _hkLoadOverrides();
    const action = _hkActionMap.get(actionId);
    if (!action) return null;

    let displaced = null;
    if (combo) {
        displaced = hk_findConflict(combo, actionId);
        if (displaced) {
            _hkOverrides[displaced.id] = '';
        }
    }

    if (combo === action.defaultCombo) {
        delete _hkOverrides[actionId];
    } else {
        _hkOverrides[actionId] = combo || '';
    }

    _hkSaveOverrides();
    hk_syncMenuShortcuts();
    return displaced;
}

export function hk_resetBinding(actionId) {
    _hkLoadOverrides();
    const action = _hkActionMap.get(actionId);
    if (!action) return null;
    const targetCombo = action.defaultCombo;
    let displaced = null;
    if (targetCombo) {
        displaced = hk_findConflict(targetCombo, actionId);
        if (displaced) {
            _hkOverrides[displaced.id] = '';
        }
    }
    delete _hkOverrides[actionId];
    _hkSaveOverrides();
    hk_syncMenuShortcuts();
    return displaced;
}

export function hk_resetAllBindings() {
    _hkLoadOverrides();
    _hkOverrides = {};
    _hkSaveOverrides();
    _hkRecordingActionId = null;
    hk_syncMenuShortcuts();
    _hkLastStatusText = t('hk_status_reset_all');
    _hkLastStatusType = 'success';
    hk_renderPreferencesUI();
}

export function hk_matchEvent(e) {
    _hkLoadOverrides();
    const combo = hk_eventToCombo(e);
    if (!combo) return null;

    // 1. Exact primary binding match
    for (const action of _hkActions) {
        if (hk_getBinding(action.id) === combo) {
            return action;
        }
    }

    // 2. Secondary fallback combos (only if not claimed by another binding)
    for (const action of _hkActions) {
        if (action.altCombos && action.altCombos.includes(combo)) {
            if (hk_getBinding(action.id) !== '') {
                return action;
            }
        }
    }

    return null;
}

export function hk_syncMenuShortcuts() {
    if (typeof document === 'undefined') return;
    _hkLoadOverrides();

    for (const action of _hkActions) {
        if (!action.menuIds || action.menuIds.length === 0) continue;
        const binding = hk_getBinding(action.id);
        const display = hk_formatComboForDisplay(binding);

        for (const menuId of action.menuIds) {
            const el = document.getElementById(menuId);
            if (!el) continue;

            const isContextItem = el.classList.contains('cm-item');
            const badgeClass = isContextItem ? 'cm-shortcut' : 'shortcut';
            let badge = el.querySelector(`:scope > .${badgeClass}`) || el.querySelector('.shortcut, .cm-shortcut');

            if (display) {
                if (!badge) {
                    badge = document.createElement('span');
                    badge.className = badgeClass;
                    el.appendChild(badge);
                }
                badge.textContent = display;
                badge.style.display = '';
            } else if (badge) {
                badge.textContent = '';
                badge.style.display = 'none';
            }
        }
    }
}

function _hkAttachCaptureListener() {
    if (_hkCaptureListenerAttached || typeof window === 'undefined') return;
    _hkCaptureListenerAttached = true;

    window.addEventListener('keydown', (e) => {
        if (_hkRecordingActionId === null) return;

        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        if (e.key === 'Escape') {
            _hkRecordingActionId = null;
            _hkLastStatusText = t('hk_status_cancelled');
            _hkLastStatusType = 'info';
            hk_renderPreferencesUI();
            return;
        }

        const combo = hk_eventToCombo(e);
        if (!combo) return;

        const targetId = _hkRecordingActionId;
        const targetAction = _hkActionMap.get(targetId);

        if (combo === 'Backspace') {
            hk_setBinding(targetId, '');
            _hkRecordingActionId = null;
            _hkLastStatusText = t('hk_status_unbound').replace('{action}', targetAction ? t(targetAction.labelKey) : targetId);
            _hkLastStatusType = 'info';
            hk_renderPreferencesUI();
            return;
        }

        const displaced = hk_setBinding(targetId, combo);
        _hkRecordingActionId = null;
        if (displaced) {
            _hkLastStatusText = t('hk_status_reassigned')
                .replace('{key}', hk_formatComboForDisplay(combo))
                .replace('{from}', t(displaced.labelKey))
                .replace('{to}', targetAction ? t(targetAction.labelKey) : targetId);
            _hkLastStatusType = 'warning';
        } else {
            _hkLastStatusText = t('hk_status_assigned')
                .replace('{key}', hk_formatComboForDisplay(combo))
                .replace('{action}', targetAction ? t(targetAction.labelKey) : targetId);
            _hkLastStatusType = 'success';
        }
        hk_renderPreferencesUI();
    }, true);
}

export function hk_setupPreferencesUI() {
    if (typeof document === 'undefined') return;
    _hkLoadOverrides();
    _hkAttachCaptureListener();

    const searchInput = document.getElementById('hkSearchInput');
    if (searchInput && !searchInput._hkBound) {
        searchInput._hkBound = true;
        searchInput.addEventListener('input', () => {
            _hkSearchQuery = searchInput.value || '';
            hk_renderPreferencesUI();
        });
    }

    const btnResetAll = document.getElementById('btnHkResetAll');
    if (btnResetAll && !btnResetAll._hkBound) {
        btnResetAll._hkBound = true;
        btnResetAll.addEventListener('click', () => {
            hk_resetAllBindings();
        });
    }

    hk_renderPreferencesUI();
}

export function hk_renderPreferencesUI() {
    if (typeof document === 'undefined') return;
    _hkLoadOverrides();

    const container = document.getElementById('hkListContainer');
    const banner = document.getElementById('hkStatusBanner');
    if (!container) return;

    if (banner) {
        if (_hkRecordingActionId) {
            const act = _hkActionMap.get(_hkRecordingActionId);
            banner.textContent = t('hk_press_keys_hint').replace('{action}', act ? t(act.labelKey) : '');
            banner.className = 'hk-status-banner recording';
        } else if (_hkLastStatusText) {
            banner.textContent = _hkLastStatusText;
            banner.className = `hk-status-banner ${_hkLastStatusType}`;
        } else {
            banner.textContent = t('hk_click_to_record_hint');
            banner.className = 'hk-status-banner info';
        }
    }

    const query = _hkSearchQuery.trim().toLowerCase();
    container.innerHTML = '';

    let totalRendered = 0;

    for (const cat of _hkCategoryOrder) {
        const actions = _hkActions.filter(a => {
            if (a.category !== cat.id) return false;
            if (!query) return true;
            const label = t(a.labelKey).toLowerCase();
            const combo = hk_formatComboForDisplay(hk_getBinding(a.id)).toLowerCase();
            const catLabel = t(cat.labelKey).toLowerCase();
            return label.includes(query) || combo.includes(query) || catLabel.includes(query);
        });

        if (actions.length === 0) continue;

        const section = document.createElement('div');
        section.className = 'hk-category-group';

        const header = document.createElement('div');
        header.className = 'hk-category-header';
        header.textContent = t(cat.labelKey);
        section.appendChild(header);

        for (const action of actions) {
            totalRendered++;
            const current = hk_getBinding(action.id);
            const isRec = (_hkRecordingActionId === action.id);
            const isMod = hk_isCustomized(action.id);

            const row = document.createElement('div');
            row.className = 'hk-row' + (isRec ? ' recording' : '') + (isMod ? ' modified' : '');

            const labelEl = document.createElement('span');
            labelEl.className = 'hk-row-label';
            labelEl.textContent = t(action.labelKey);

            const controls = document.createElement('div');
            controls.className = 'hk-row-controls';

            const keyBtn = document.createElement('button');
            keyBtn.type = 'button';
            keyBtn.className = 'hk-key-btn' + (isRec ? ' recording' : '') + (!current && !isRec ? ' unbound' : '');
            keyBtn.textContent = isRec
                ? t('hk_listening')
                : (current ? hk_formatComboForDisplay(current) : t('hk_unbound'));
            keyBtn.title = t('hk_click_to_record_hint');
            keyBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (_hkRecordingActionId === action.id) {
                    _hkRecordingActionId = null;
                    _hkLastStatusText = '';
                } else {
                    _hkRecordingActionId = action.id;
                }
                hk_renderPreferencesUI();
            });

            const clearBtn = document.createElement('button');
            clearBtn.type = 'button';
            clearBtn.className = 'hk-mini-btn hk-clear-btn';
            clearBtn.textContent = '×';
            clearBtn.title = t('hk_btn_clear');
            clearBtn.disabled = !current;
            clearBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                _hkRecordingActionId = null;
                hk_setBinding(action.id, '');
                _hkLastStatusText = t('hk_status_unbound').replace('{action}', t(action.labelKey));
                _hkLastStatusType = 'info';
                hk_renderPreferencesUI();
            });

            const resetBtn = document.createElement('button');
            resetBtn.type = 'button';
            resetBtn.className = 'hk-mini-btn hk-reset-btn';
            resetBtn.textContent = '↺';
            resetBtn.title = t('hk_btn_reset');
            resetBtn.disabled = !isMod;
            resetBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                _hkRecordingActionId = null;
                const displaced = hk_resetBinding(action.id);
                if (displaced) {
                    _hkLastStatusText = t('hk_status_reassigned')
                        .replace('{key}', hk_formatComboForDisplay(action.defaultCombo))
                        .replace('{from}', t(displaced.labelKey))
                        .replace('{to}', t(action.labelKey));
                    _hkLastStatusType = 'warning';
                } else {
                    _hkLastStatusText = t('hk_status_reset_one').replace('{action}', t(action.labelKey));
                    _hkLastStatusType = 'info';
                }
                hk_renderPreferencesUI();
            });

            controls.appendChild(keyBtn);
            controls.appendChild(clearBtn);
            controls.appendChild(resetBtn);

            row.appendChild(labelEl);
            row.appendChild(controls);
            section.appendChild(row);
        }

        container.appendChild(section);
    }

    if (totalRendered === 0) {
        const empty = document.createElement('div');
        empty.className = 'hk-empty-state';
        empty.textContent = t('hk_no_matches');
        container.appendChild(empty);
    }
}

export function hk_initHotkeys() {
    _hkLoadOverrides();
    _hkAttachCaptureListener();
    hk_syncMenuShortcuts();
}

if (typeof window !== 'undefined') {
    window.hk_isRecording = hk_isRecording;
    window.hk_stopRecording = hk_stopRecording;
    window.hk_syncMenuShortcuts = hk_syncMenuShortcuts;
    window.hk_renderPreferencesUI = hk_renderPreferencesUI;
    window.hk_setupPreferencesUI = hk_setupPreferencesUI;
}

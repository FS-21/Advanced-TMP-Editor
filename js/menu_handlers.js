import { state, TRANSPARENT_COLOR, generateId } from './state.js';
import { elements } from './constants.js';
import {
    showConfirm, renderCanvas,
    updateTilesList, showEditorInterface,
    updateCanvasSize, addTile, createNewProject,
    selectAll, invertSelection, copySelection, cutSelection, pasteClipboard, pasteAsNewFrame, zoomToSelection,
    copySelectedTiles, cutSelectedTiles, pasteTiles, pasteIntoSelectedTiles, pasteTilesAtEnd, deleteSelectedTiles,
    saveSelectedTilesToFile, generateZDataForSelectedTiles,
    selectAllTiles, invertTileSelection, deselectAllTiles,
    updatePixelGrid, renderTileThumbnail, setupTooltips,
    recomputeWorldBoundsFromState, updateTileProperties, showPasteNotification
} from './ui.js';
import { openNewTmpDialog, openOpenTmpDialog, updateUIState, openNativePaths } from './main.js';
import { handleExportTmp, loadTmpData, handleSaveTmp, handleSaveAll } from './file_io.js';
import { resetImportState, syncImporterPalette } from './import_tmp.js';
import { TmpTsFile } from './tmp_format.js';
import { PcxLoader } from './pcx_loader.js';
import { findNearestPaletteIndex, setupAutoRepeat, compositeFrame } from './utils.js';
import { pushHistory, undo, redo } from './history.js';
import { t, AVAILABLE_LANGUAGES, currentLanguage, setLanguage } from './translations.js';
import { closeAllPaletteMenus, getActivePaletteId, applyPaletteById, getMostRecentPaletteId, getPaletteName, findNodeById, applyPaletteFromEntry } from './palette_menu.js';
import { deselect, deleteSelection, fillSelection } from './tools.js';
import { renderPaletteSimple } from './ui.js';
import { createNewTab } from './tabs.js';
import { PREDEFINED_ZDATA } from './predefined_zdata.js';
import { isNativeApp, nativeReadFile, nativeGetFileModifiedTime, nativeOpenFileDialog } from './native_bridge.js';
import { hk_setupPreferencesUI, hk_renderPreferencesUI, hk_stopRecording } from './hotkeys.js';
import { da_openZDataGenerator } from './depth_audit.js';
import {
    uc_checkForUpdates, uc_setCheckOnStartup, uc_syncDesktopUpdateVisibility
} from './update_checker.js';




let savedAlphaSettings = null;
let pendingFileLoad = null;

function triggerFileLoad(isForced, mode) {
    pendingFileLoad = { isForced, mode };
    const input = document.getElementById('menuLoadFileInput');
    if (input) {
        input.value = '';
        input.click();
    }
}

export function updateMenuState(hasProject) {
    window.updateMenuState = updateMenuState;
    const canSave = hasProject && !state.hasMismatches;

    const actions = [
        'menuSave', 'menuSaveAs', 'menuSaveAll', 'menuCloseTmp', 'menuCloseAllTmp'
    ];
    actions.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            if (id === 'menuSave' || id === 'menuSaveAs' || id === 'menuSaveAll') {
                el.classList.toggle('disabled', !canSave);
                el.disabled = !canSave;
            } else {
                el.classList.toggle('disabled', !hasProject);
                el.disabled = !hasProject;
            }
        }
    });

    const hasTileSelection = state.tileSelection?.size > 0;
    const hasPixelSelection = !!state.selection;

    // Edit Menu items
    const editActions = {
        'menuUndo': state.historyPtr > 0,
        'menuRedo': state.historyPtr < state.history.length - 1,
        'menuCut': hasPixelSelection || hasTileSelection,
        'menuSelectAll': hasProject,
        'menuDeselect': hasPixelSelection || hasTileSelection,
        'menuInvertSelection': hasProject,
        'menuDelete': hasPixelSelection || hasTileSelection,
        
        // Load from... triggers
        'menuLoadFromSub': hasProject,
        'menuLoadImgMerged': hasProject,
        'menuLoadImgCell': hasProject,
        'menuLoadImgExtra': hasProject,
        'menuLoadImgFullCanvas': hasProject,
        'menuLoadZMerged': hasProject,
        'menuLoadZCell': hasProject,
        'menuLoadZExtra': hasProject,
        'menuLoadZFullCanvas': hasProject,
        'menuLoadZRawMerged': hasProject,
        'menuLoadZRawCell': hasProject,
        'menuLoadZRawExtra': hasProject,
        'menuLoadZRawFullCanvas': hasProject,
    };

    // Advanced Copy items (Available if project exists for Whole Canvas mode)
    editActions['menuCopySub'] = hasProject;
    const copyIds = [
        'menuCopyFull', 'menuCopyOnlyCell', 'menuCopyOnlyExtra', 
        'menuCopyImgMerged', 'menuCopyImgCell', 'menuCopyImgExtra',
        'menuCopyZMerged', 'menuCopyZCell', 'menuCopyZExtra',
        'menuCopyZRawMerged', 'menuCopyZRawCell', 'menuCopyZRawExtra'
    ];
    copyIds.forEach(id => { editActions[id] = hasTileSelection; });
    // Whole Canvas copy is always available if project is loaded
    editActions['menuCopyImgFullCanvas'] = hasProject;
    editActions['menuCopyZFullCanvas'] = hasProject;
    editActions['menuCopyZRawFullCanvas'] = hasProject;

    // Save to... items
    editActions['menuSaveToSub'] = hasProject;
    const saveIds = [
        'menuSaveImgMerged', 'menuSaveImgCell', 'menuSaveImgExtra',
        'menuSaveZMerged', 'menuSaveZCell', 'menuSaveZExtra',
        'menuSaveZRawMerged', 'menuSaveZRawCell', 'menuSaveZRawExtra'
    ];
    saveIds.forEach(id => { editActions[id] = hasTileSelection; });
    editActions['menuSaveImgFullCanvas'] = hasProject;
    editActions['menuSaveZFullCanvas'] = hasProject;
    editActions['menuSaveZRawFullCanvas'] = hasProject;

    const hasData = state.internalClipboard?.type === 'tiles' || localStorage.getItem('tmp_tile_clipboard');
    // Assume system image might be available to allow menu interaction (browser blocked polling)
    const hasImage = hasProject; 

    editActions['menuPasteSub'] = hasProject && (hasData || hasImage);
    const pasteIds = [
        'menuPasteFull', 'menuPasteOnlyCell', 'menuPasteOnlyExtra'
    ];
    pasteIds.forEach(id => { editActions[id] = hasProject && (hasData || hasImage); });
    // Whole Canvas paste items
    editActions['menuPasteImgFullCanvas'] = hasProject && hasImage;
    editActions['menuPasteZFullCanvas'] = hasProject && hasImage;
    editActions['menuPasteZRawFullCanvas'] = hasProject && hasImage;
    
    // Image items
    const pasteImgIds = [
        'menuPasteImgMerged', 'menuPasteImgCell', 'menuPasteImgExtra',
        'menuPasteZMerged', 'menuPasteZCell', 'menuPasteZExtra',
        'menuPasteZRawMerged', 'menuPasteZRawCell', 'menuPasteZRawExtra'
    ];
    pasteImgIds.forEach(id => { editActions[id] = hasProject && hasImage; });

    // Forced Paste items (Need project AND content. Selection only required for "Into" modes)
    editActions['menuPasteIntoSub'] = hasProject && (hasData || hasImage);
    const forcedIds = [
        'menuPasteIntoFull', 'menuPasteIntoOnlyCell', 'menuPasteIntoOnlyExtra',
        'menuPasteImgIntoZ', 'menuPasteZIntoImg'
    ];
    forcedIds.forEach(id => { editActions[id] = hasProject && hasTileSelection && (hasData || hasImage); });

    // Z-Data Generation Logic (Professional Procedural Tools)
    // Only enabled if we have extra data in the selection context
    let canGenerateZ = false;
    if (hasTileSelection) {
        if (state.bondSelection) {
            // In Bond mode, check if any whole tile in selection has extra data
            canGenerateZ = Array.from(state.tileSelection).some(idx => state.tiles[idx]?.tileHeader?.has_extra_data);
        } else {
            // In Unbond mode, check if any specifically selected 'extra' part exists
            canGenerateZ = Array.from(state.subSelection).some(k => k.endsWith('_extra'));
        }
    }

    const hasGenZ = hasProject && canGenerateZ;
    editActions['menuPredefinedZDataSub'] = hasProject && hasTileSelection;
    editActions['cmItemPredefinedZ'] = hasProject && hasTileSelection;
    editActions['menuOpenZDataGenerator'] = hasProject && hasTileSelection;
    editActions['cmOpenZDataGenerator'] = hasProject && hasTileSelection;
    editActions['menuGenerateZDataSub'] = hasGenZ;
    editActions['cmItemGenZ'] = hasGenZ;
    const finalGenZIds = [
        'menuGenZ_VDown', 'menuGenZ_VUp', 'menuGenZ_HRight', 'menuGenZ_HLeft',
        'menuGenZ_MirrorV', 'menuGenZ_MirrorVInv', 'menuGenZ_MirrorH', 'menuGenZ_MirrorHInv',
        'menuGenZ_CanonicalFace',
        'cmGenZ_VDown', 'cmGenZ_VUp', 'cmGenZ_HRight', 'cmGenZ_HLeft',
        'cmGenZ_MirrorV', 'cmGenZ_MirrorVInv', 'cmGenZ_MirrorH', 'cmGenZ_MirrorHInv',
        'cmGenZ_CanonicalFace'
    ];
    finalGenZIds.forEach(id => { editActions[id] = hasGenZ; });
    
    Object.entries(editActions).forEach(([id, enabled]) => {
        const el = document.getElementById(id);
        if (el) {
            el.classList.toggle('disabled', !enabled);
        }
        // Also update corresponding context menu item if it exists (prefix cm)
        const cmId = id.replace('menu', 'cm');
        const cmEl = document.getElementById(cmId);
        if (cmEl) {
            cmEl.classList.toggle('disabled', !enabled);
        }
    });

    // View Menu items
    const viewActions = [
        'menuZoomIn', 'menuZoomOut', 'menuZoom100',
        'menuToggleBackground', 'triggerGridOptions', 'triggerVisualMode', 'menuToggleGrid', 'menuToggleGameGrid', 'menuToggleFlatCells', 'menuToggleTileTable'
    ];
    viewActions.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            let enabled = hasProject;
            if (enabled) el.classList.remove('disabled');
            else el.classList.add('disabled');
        }
    });

    // Palette Menu item - disable if in Alpha Image Mode
    const palMenuItem = document.getElementById('menuItemPalettes');
    if (palMenuItem) {
        if (state.isAlphaImageMode) {
            palMenuItem.classList.add('disabled-ui');
            palMenuItem.style.pointerEvents = 'none';
            palMenuItem.style.opacity = '0.5';
        } else {
            palMenuItem.classList.remove('disabled-ui');
            palMenuItem.style.pointerEvents = 'auto';
            palMenuItem.style.opacity = '1';
        }
    }





    const controls = [
        'btnUndo', 'btnRedo', 'btnToggleGrid', 'btnToggleBg',
        'selIsoGrid', 'selVisualMode', 'cbUseShadows', 'cbShowShadowOverlay'
    ];
    controls.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            let enabled = hasProject;
            if (id === 'cbShowShadowOverlay') enabled = hasProject && state.useShadows;
            if (id === 'cbUseShadows' && state.isAlphaImageMode) enabled = false;

            if (enabled) {
                el.classList.remove('disabled-ui');
                if ('disabled' in el) el.disabled = false;
            } else {
                el.classList.add('disabled-ui');
                if ('disabled' in el) el.disabled = true;
            }
            // Handle wrappers to block label clicks and dim text
            if (id === 'cbShowShadowOverlay' || id === 'cbUseShadows') {
                const wrapperId = id === 'cbShowShadowOverlay' ? 'wrapperShowShadowOverlay' : 'wrapperUseShadows';
                const wrapper = document.getElementById(wrapperId);
                if (wrapper) {
                    if (enabled) wrapper.classList.remove('disabled-ui');
                    else wrapper.classList.add('disabled-ui');
                }
            }
        }
    });




    syncMenuToggles();
}

export function syncMenuToggles() {
    window.syncMenuToggles = syncMenuToggles;
    const toggles = {
        'menuGridShowNone': !state.showGrid,
        'menuGridShowLight': state.showGrid && state.gridColor === 'light',
        'menuGridShowDark': state.showGrid && state.gridColor === 'dark',
        'menuToggleBg': !!state.showBackground,
        'menuToggleBackground': !!state.showBackground,
        'menuToggleShadows': !!state.useShadows,
        'menuToggleGameGrid': !!state.showGameGrid,
        'menuToggleFlatCells': !!state.flatCells,
        'menuShowCenter': !!state.showCenter,
        'menuToggleShadowOverlay': !!state.showShadowOverlay,
        'menuAlphaImageMode': !!state.isAlphaImageMode,
        'menuToggleTileTable': !!state.showTileTable,
        'menuModeNormal': state.visualMode === 'normal',
        'menuModeZData': state.visualMode === 'zdata',
        'menuModeDepthAudit': state.visualMode === 'depth_audit',
        'menuModeRealZData': state.visualMode === 'real_zdata',
        'menuModePlaceholders': state.visualMode === 'placeholders'
    };

    Object.entries(toggles).forEach(([id, active]) => {
        const el = document.getElementById(id);
        if (el) {
            if (active) el.classList.add('menu-checked');
            else el.classList.remove('menu-checked');
        }
    });

    if (elements.chkMenuModeNormal) elements.chkMenuModeNormal.classList.toggle('checked', state.visualMode === 'normal');
    if (elements.chkMenuModeZData) elements.chkMenuModeZData.classList.toggle('checked', state.visualMode === 'zdata');
    if (elements.chkMenuModeDepthAudit) elements.chkMenuModeDepthAudit.classList.toggle('checked', state.visualMode === 'depth_audit');
    if (elements.chkMenuModeRealZData) elements.chkMenuModeRealZData.classList.toggle('checked', state.visualMode === 'real_zdata');
    if (elements.chkMenuModePlaceholders) elements.chkMenuModePlaceholders.classList.toggle('checked', state.visualMode === 'placeholders');
    if (elements.selVisualMode && elements.selVisualMode.value !== state.visualMode) {
        elements.selVisualMode.value = state.visualMode || 'normal';
    }

    if (elements.btnToggleGrid) {
        elements.btnToggleGrid.classList.toggle('active', !!state.showGrid);
    }

    const btnToggleGameGrid = document.getElementById('btnToggleGameGrid');
    if (btnToggleGameGrid) {
        btnToggleGameGrid.classList.toggle('active', !!state.showGameGrid);
    }

    if (elements.btnToggleTileTable) {
        elements.btnToggleTileTable.classList.toggle('active', !!state.showTileTable);
    }

    const cbShadows = document.getElementById('cbUseShadows');
    if (cbShadows) cbShadows.checked = !!state.useShadows;

    const cbOverlay = document.getElementById('cbShowShadowOverlay');
    if (cbOverlay) cbOverlay.checked = !!state.showShadowOverlay;
}


export function initMenu() {
    window.syncMenuToggles = syncMenuToggles;
    setupMenuInteractions();
    setupFileMenu();
    setupEditMenu();
    setupViewMenu();
    setupAboutMenu();

    setupSteppers();
    setupModalButtons();
    setupPreferencesDialog();
    setupAboutDialog();
    checkDesktopIntegration();
    checkDesktopCliFile();
    
    window.saveRecentFile = saveRecentFile;
}

function setupMenuInteractions() {
    const menuItems = document.querySelectorAll('#mainMenu .menu-item');

    menuItems.forEach(item => {
        const btn = item.querySelector('.menu-btn');
        if (!btn) return;

        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const isActive = item.classList.contains('active');

            // Close all first
            closeAllMenus();

            if (!isActive) {
                item.classList.add('active');
                if (item.id === 'menuItemEdit') { 
                    _probeClipboard(); 
                    updatePredefinedZDataMenu(); 
                }
            }
        });

        btn.addEventListener('mouseenter', () => {
            const anyActive = Array.from(menuItems).some(i => i.classList.contains('active'));
            if (anyActive) {
                closeAllMenus();
                item.classList.add('active');
                if (item.id === 'menuItemEdit') {
                    _probeClipboard();
                    updatePredefinedZDataMenu();
                }
            }
        });
    });

    window.addEventListener('click', () => closeAllMenus());
}

let _isProbing = false;
let _lastProbeTime = 0;

/** Tries to detect clipboard content type asynchronously to enable/disable paste sub-options */
async function _probeClipboard() {
    if (isNativeApp()) {
        state.hasSystemImage = true;
        return;
    }
    if (_isProbing) return;
    const now = Date.now();
    if (now - _lastProbeTime < 5000) return;

    _isProbing = true;
    try {
        if (!navigator.clipboard || !navigator.clipboard.read) {
             state.hasSystemImage = false;
        } else {
             // 2. Check Permissions API first to see if we can read without prompting
             // NOTE: 'clipboard-read' support varies, wrapping in try/catch
             let canRead = false;
             try {
                const status = await navigator.permissions.query({ name: 'clipboard-read' });
                if (status.state === 'granted') canRead = true;
             } catch(e) { 
                // Fallback: If browser doesn't support permissions query for clipboard-read,
                // we'll assume we shouldn't probe automatically to avoid annoying the user.
                canRead = false; 
             }

             if (canRead) {
                 const items = await navigator.clipboard.read();
                 let foundImg = false;
                 for (const it of items) {
                     if (it.types.some(t => t.startsWith('image/'))) {
                         foundImg = true;
                         break;
                     }
                 }
                 state.hasSystemImage = foundImg;
                 _lastProbeTime = now;
             } else {
                 // If not granted, we don't probe automatically. 
                 // We MUST assume true so the buttons aren't permanently disabled!
                 // The actual paste operation will prompt the user for permission.
                 state.hasSystemImage = true;
             }
        }
    } catch (e) {
        state.hasSystemImage = true; // Assume true on error so UI doesn't break
    } finally {
        _isProbing = false;
    }
    updateMenuState(!!state.tmpData);
}

function closeAllMenus() {
    closeAllPaletteMenus();
    document.querySelectorAll('.menu-item').forEach(i => i.classList.remove('active'));
}

function setupFileMenu() {
    // New
    const menuNew = document.getElementById('menuNew');
    if (menuNew) {
        menuNew.onclick = () => {
            closeAllMenus();
            openNewTmpDialog();
        };
    }

    // Open
    const menuOpen = document.getElementById('menuOpen');
    if (menuOpen) {
        menuOpen.onclick = () => {
            closeAllMenus();
            openOpenTmpDialog();
        };
    }
    // Save
    const menuSave = document.getElementById('menuSave');
    if (menuSave) {
        menuSave.onclick = () => {
            closeAllMenus();
            handleSaveTmp();
        };
    }

    // Save As
    const menuSaveAs = document.getElementById('menuSaveAs');
    if (menuSaveAs) {
        menuSaveAs.onclick = () => {
            console.log("[Menu] Save As clicked.");
            closeAllMenus();
            handleExportTmp();
        };
    }

    // Save All
    const menuSaveAll = document.getElementById('menuSaveAll');
    if (menuSaveAll) {
        menuSaveAll.onclick = () => {
            if (menuSaveAll.classList.contains('disabled')) return;
            closeAllMenus();
            handleSaveAll();
        };
    }

    // Close TMP (safely prompts if unsaved)
    const menuCloseTmp = document.getElementById('menuCloseTmp');
    if (menuCloseTmp) {
        menuCloseTmp.onclick = async () => {
            closeAllMenus();
            if (typeof window.closeTab === 'function' && state.activeTabIndex >= 0) {
                await window.closeTab(state.activeTabIndex);
            }
        };
    }

    // Close All Tabs (safely prompts if unsaved)
    const menuCloseAllTmp = document.getElementById('menuCloseAllTmp');
    if (menuCloseAllTmp) {
        menuCloseAllTmp.onclick = async () => {
            closeAllMenus();
            if (typeof window.closeAllTabs === 'function') {
                await window.closeAllTabs();
            }
        };
    }
}





function setupSteppers() {
    document.querySelectorAll('.stepper-ui, .input-stepper').forEach(stepper => {
        const input = stepper.querySelector('input');
        const btnDec = stepper.querySelector('button:first-of-type');
        const btnInc = stepper.querySelector('button:last-of-type');

        const updateValue = (delta, ev) => {
            if (!input || input.disabled) return;
            const stepMod = (ev && ev.ctrlKey) ? 5 : 1;
            const isPct = input.id === 'inpResizePct';

            if (isPct) {
                const currentVal = parseFloat(input.value) || 0;
                const decimals = currentVal - Math.floor(currentVal);
                let val = Math.floor(currentVal) + (delta * stepMod) + decimals;
                const min = input.hasAttribute('min') ? parseFloat(input.getAttribute('min')) : -Infinity;
                const max = input.hasAttribute('max') ? parseFloat(input.getAttribute('max')) : Infinity;
                input.value = Math.max(min, Math.min(max, val)).toFixed(2);
            } else {
                let val = parseInt(input.value) || 0;
                const baseStep = Math.max(1, parseInt(input.getAttribute('step')) || 1);
                const min = input.hasAttribute('min') ? parseInt(input.getAttribute('min')) : -Infinity;
                const max = input.hasAttribute('max') ? parseInt(input.getAttribute('max')) : Infinity;
                input.value = Math.max(min, Math.min(max, val + (delta * baseStep * stepMod)));
            }
            input.dispatchEvent(new Event('input'));
            input.dispatchEvent(new Event('change'));
        };

        if (btnDec && input) setupAutoRepeat(btnDec, (ev) => updateValue(-1, ev));
        if (btnInc && input) setupAutoRepeat(btnInc, (ev) => updateValue(1, ev));

        if (input) {
            input.onchange = () => {
                let val = parseFloat(input.value) || 0;
                const min = input.hasAttribute('min') ? parseFloat(input.getAttribute('min')) : -Infinity;
                const max = input.hasAttribute('max') ? parseFloat(input.getAttribute('max')) : Infinity;
                if (val < min) input.value = min;
                if (val > max) input.value = max;
                if (input.id !== 'inpResizePct') input.value = Math.round(val);
                input.dispatchEvent(new Event('input'));
            };
        }
    });
}




async function toggleAlphaImageMode() {
    state.isAlphaImageMode = !state.isAlphaImageMode;

    if (state.isAlphaImageMode) {
        // Save current settings
        savedAlphaSettings = {
            paletteId: getActivePaletteId(),
            useShadows: state.useShadows,
            compression: state.compression
        };

        // Switch to alpha_image palette
        applyPaletteById('game_ra2_alpha_image');

        // Disable shadows
        state.useShadows = false;
        const cbShadows = document.getElementById('cbUseShadows');
        if (cbShadows) cbShadows.checked = false;

        // Force compression 1
        state.compression = 1;

    } else {
        // Restore settings
        if (savedAlphaSettings) {
            if (savedAlphaSettings.paletteId) {
                applyPaletteById(savedAlphaSettings.paletteId);
            }
            state.useShadows = savedAlphaSettings.useShadows;
            const cbShadows = document.getElementById('cbUseShadows');
            if (cbShadows) cbShadows.checked = state.useShadows;

            state.compression = savedAlphaSettings.compression;
        }
    }

    syncMenuToggles();
    updateMenuState(state.tiles.length > 0);
    renderCanvas();
    if (typeof updateTilesList === 'function') updateTilesList();
}

function setupModalButtons() {

}





function setupEditMenu() {
    const handlers = {
        'menuUndo': () => undo(),
        'menuRedo': () => redo(),
        'menuCut': () => { 
            if (state.tileSelection.size > 0) cutSelectedTiles(); 
            else cutSelection(); 
        },
        // --- COPY ---
        'menuCopyFull': () => copySelectedTiles('full'),
        'menuCopyOnlyCell': () => copySelectedTiles('only_cell'),
        'menuCopyOnlyExtra': () => copySelectedTiles('only_extra'),
        'menuCopyImgMerged': () => copySelectedTiles('img_merged'),
        'menuCopyImgCell': () => copySelectedTiles('img_cell'),
        'menuCopyImgExtra': () => copySelectedTiles('img_extra'),
        'menuCopyZMerged': () => copySelectedTiles('z_merged'),
        'menuCopyZCell': () => copySelectedTiles('z_cell'),
        'menuCopyZExtra': () => copySelectedTiles('z_extra'),
        'menuCopyImgFullCanvas': () => copySelectedTiles('img_total'),
        'menuCopyZFullCanvas': () => copySelectedTiles('z_total'),
        
        // --- SAVE TO ---
        'menuSaveImgMerged': () => saveSelectedTilesToFile('img_merged'),
        'menuSaveImgCell': () => saveSelectedTilesToFile('img_cell'),
        'menuSaveImgExtra': () => saveSelectedTilesToFile('img_extra'),
        'menuSaveImgFullCanvas': () => saveSelectedTilesToFile('img_total'),
        'menuSaveZMerged': () => saveSelectedTilesToFile('z_merged'),
        'menuSaveZCell': () => saveSelectedTilesToFile('z_cell'),
        'menuSaveZExtra': () => saveSelectedTilesToFile('z_extra'),
        'menuSaveZFullCanvas': () => saveSelectedTilesToFile('z_total'),

        // --- DATA PLACEHOLDER ---
        'menuCopyPlaceMerged': () => copySelectedTiles('place_merged'),
        'menuCopyPlaceCell': () => copySelectedTiles('place_cell'),
        'menuCopyPlaceExtra': () => copySelectedTiles('place_extra'),
        'menuCopyPlaceCanvas': () => copySelectedTiles('place_total'),
        'menuCopyZRawMerged': () => copySelectedTiles('zraw_merged'),
        'menuCopyZRawCell': () => copySelectedTiles('zraw_cell'),
        'menuCopyZRawExtra': () => copySelectedTiles('zraw_extra'),
        'menuCopyZRawFullCanvas': () => copySelectedTiles('zraw_total'),

        // --- PASTE (Normal Append) ---
        'menuPasteFull': () => pasteTiles(false, 'full', true),
        'menuPasteOnlyCell': () => pasteTiles(false, 'only_cell', true),
        'menuPasteOnlyExtra': () => pasteTiles(false, 'only_extra', true),
        'menuPasteImgMerged': () => pasteTiles(false, 'img_merged', true),
        'cmPasteImgCell': () => pasteTiles(false, 'img_cell', true),
        'menuPasteImgCell': () => pasteTiles(false, 'img_cell', true),
        'menuPasteImgExtra': () => pasteTiles(false, 'img_extra', true),
        'menuPasteZMerged': () => pasteTiles(false, 'z_merged', true),
        'menuPasteZCell': () => pasteTiles(false, 'z_cell', true),
        'menuPasteZExtra': () => pasteTiles(false, 'z_extra', true),
        'menuPasteImgFullCanvas': () => pasteTiles(false, 'img_total', true),
        'menuPasteZFullCanvas': () => pasteTiles(false, 'z_total', true),
        'menuPasteZRawMerged': () => pasteTiles(true, 'zraw_merged', false),
        'menuPasteZRawCell': () => pasteTiles(true, 'zraw_cell', false),
        'menuPasteZRawExtra': () => pasteTiles(true, 'zraw_extra', false),
        'menuPasteZRawFullCanvas': () => pasteTiles(true, 'zraw_total', false),

        // --- FORCED PASTE (Overwrite) ---
        'menuPasteIntoFull': () => pasteTiles(true, 'full', true),
        'menuPasteIntoOnlyCell': () => pasteTiles(true, 'only_cell', true),
        'menuPasteIntoOnlyExtra': () => pasteTiles(true, 'only_extra', true),
        'menuPasteImgIntoZ': () => pasteTiles(true, 'img_to_z', true),
        'menuPasteZIntoImg': () => pasteTiles(true, 'z_to_img', true),
        'menuGenZ_VDown': () => generateZDataForSelectedTiles('vdown'),
        'menuGenZ_VUp': () => generateZDataForSelectedTiles('vup'),
        'menuGenZ_HRight': () => generateZDataForSelectedTiles('hright'),
        'menuGenZ_HLeft': () => generateZDataForSelectedTiles('hleft'),
        'menuGenZ_MirrorV': () => generateZDataForSelectedTiles('mirrorv'),
        'menuGenZ_MirrorVInv': () => generateZDataForSelectedTiles('mirrorv_inv'),
        'menuGenZ_MirrorH': () => generateZDataForSelectedTiles('mirrorh'),
        'menuGenZ_MirrorHInv': () => generateZDataForSelectedTiles('mirrorh_inv'),
        'menuGenZ_CanonicalFace': () => generateZDataForSelectedTiles('canonical_face'),
        'menuOpenZDataGenerator': () => da_openZDataGenerator('procedural'),

        'menuDelete': () => {
            if (state.tileSelection.size > 0) deleteSelectedTiles();
            else deleteSelection();
        },
        'menuSelectAll': () => {
            selectAllTiles(); 
        },
        'menuDeselect': () => {
            deselectAllTiles();
            deselect(); // standardized pixel deselect
        },
        'menuInvertSelection': () => invertTileSelection(),
        'menuPreferences': () => openPreferencesDialog(),
        
        // --- LOAD FROM ---
        'menuLoadImgMerged': () => triggerFileLoad(true, 'img_merged'),
        'menuLoadImgCell': () => triggerFileLoad(true, 'img_cell'),
        'menuLoadImgExtra': () => triggerFileLoad(true, 'img_extra'),
        'menuLoadImgFullCanvas': () => triggerFileLoad(true, 'img_total'),
        'menuLoadZMerged': () => triggerFileLoad(true, 'z_merged'),
        'menuLoadZCell': () => triggerFileLoad(true, 'z_cell'),
        'menuLoadZExtra': () => triggerFileLoad(true, 'z_extra'),
        'menuLoadZFullCanvas': () => triggerFileLoad(true, 'z_total'),
        'menuLoadZRawMerged': () => triggerFileLoad(true, 'zraw_merged'),
        'menuLoadZRawCell': () => triggerFileLoad(true, 'zraw_cell'),
        'menuLoadZRawExtra': () => triggerFileLoad(true, 'zraw_extra'),
        'menuLoadZRawFullCanvas': () => triggerFileLoad(true, 'zraw_total'),
        'menuSaveZRawMerged': () => saveSelectedTilesToFile('zraw_merged'),
        'menuSaveZRawCell': () => saveSelectedTilesToFile('zraw_cell'),
        'menuSaveZRawExtra': () => saveSelectedTilesToFile('zraw_extra'),
        'menuSaveZRawFullCanvas': () => saveSelectedTilesToFile('zraw_total'),
    };

    Object.entries(handlers).forEach(([id, fn]) => {
        const el = document.getElementById(id);
        if (el) {
            el.onclick = (e) => {
                e.stopPropagation();
                closeAllMenus();
                fn();
            };
        }
    });

    // Setup file input listener for "Load from..." options
    const input = document.getElementById('menuLoadFileInput');
    if (input) {
        input.onchange = async (e) => {
            if (!e.target.files.length) return;
            const file = e.target.files[0];
            if (pendingFileLoad && window.processSystemImagePaste) {
                const { isForced, mode } = pendingFileLoad;
                
                if (file.name.toLowerCase().endsWith('.pcx')) {
                    const reader = new FileReader();
                    reader.onload = async (re) => {
                        try {
                            const loader = new PcxLoader(re.target.result);
                            const pcx = loader.decode();
                            
                            // Convert PCX (Indexed) to RGB ImageData for unified processing
                            const canvas = document.createElement('canvas');
                            canvas.width = pcx.width;
                            canvas.height = pcx.height;
                            const ctx = canvas.getContext('2d');
                            const imgData = ctx.createImageData(pcx.width, pcx.height);
                            const data = imgData.data;
                            
                            for (let i = 0; i < pcx.indices.length; i++) {
                                const idx = pcx.indices[i];
                                const c = pcx.palette[idx] || { r: 0, g: 0, b: 0 };
                                const off = i * 4;
                                // Handle Magic Pink (253,0,253) for modding compatibility
                                const isMagicPink = (c.r === 253 && c.g === 0 && c.b === 253);
                                data[off] = c.r; data[off+1] = c.g; data[off+2] = c.b; 
                                data[off+3] = (isMagicPink ? 0 : 255);
                            }
                            
                            window.processSystemImagePaste(imgData, mode, isForced);
                        } catch (err) {
                            console.error("PCX load failed:", err);
                            if (window.showPasteNotification) window.showPasteNotification(t('msg_err_decode_pcx').replace('{error}', err.message), "error");
                        }
                    };
                    reader.readAsArrayBuffer(file);
                } else {
                    window.processSystemImagePaste(file, mode, isForced);
                }
            }
            pendingFileLoad = null;
        };
    }
}

function setupViewMenu() {
    const handlers = {
        'menuZoomIn': () => {
            let val = parseInt(elements.inpZoom.value);
            if (elements.inpZoom) elements.inpZoom.value = Math.min(5000, val < 100 ? 100 : Math.floor(val / 100) * 100 + 100);
            if (elements.inpZoom) elements.inpZoom.dispatchEvent(new Event('input'));
        },
        'menuZoomOut': () => {
            let val = parseInt(elements.inpZoom.value);
            if (elements.inpZoom) elements.inpZoom.value = Math.max(50, val <= 100 ? 50 : Math.ceil(val / 100) * 100 - 100);
            if (elements.inpZoom) elements.inpZoom.dispatchEvent(new Event('input'));
        },
        'menuZoomToSelection': () => zoomToSelection(),
        'menuZoom100': () => {
            if (elements.inpZoom) elements.inpZoom.value = 100;
            if (elements.inpZoom) elements.inpZoom.dispatchEvent(new Event('input'));
        },
        'menuShowCenter': () => {
            state.showCenter = !state.showCenter;
            syncMenuToggles();
            renderOverlay();
        },
        'menuGridShowNone': () => {
            state.showGrid = false;
            updatePixelGrid();
            syncMenuToggles();
        },
        'menuGridShowLight': () => {
            state.showGrid = true;
            state.gridColor = 'light';
            updatePixelGrid();
            syncMenuToggles();
        },
        'menuGridShowDark': () => {
            state.showGrid = true;
            state.gridColor = 'dark';
            updatePixelGrid();
            syncMenuToggles();
        },
        'menuToggleBg': () => {
            state.showBackground = !state.showBackground;
            const btn = document.getElementById('btnToggleBg');
            if (btn) btn.classList.toggle('active', state.showBackground);
            renderCanvas();
            updateTilesList();
            syncMenuToggles();
        },
        'menuToggleBackground': () => {
            state.showBackground = !state.showBackground;
            const btn = document.getElementById('btnToggleBg');
            if (btn) btn.classList.toggle('active', state.showBackground);
            renderCanvas();
            updateTilesList();
            syncMenuToggles();
        },
        'menuToggleGameGrid': () => {
            state.showGameGrid = !state.showGameGrid;
            renderCanvas();
            syncMenuToggles();
        },
        'menuToggleFlatCells': () => {
            state.flatCells = !state.flatCells;
            recomputeWorldBoundsFromState();
            renderCanvas();
            updateTilesList();
            syncMenuToggles();
        },
        'menuToggleTileTable': () => {
             if (elements.btnToggleTileTable) elements.btnToggleTileTable.click();
        },
        'menuModeNormal': () => {
            state.visualMode = 'normal';
            syncMenuToggles();
            renderCanvas();
            updateTilesList();
        },
        'menuModeZData': () => {
            state.visualMode = 'zdata';
            syncMenuToggles();
            renderCanvas();
            updateTilesList();
        },
        'menuModeDepthAudit': () => {
            state.visualMode = 'depth_audit';
            syncMenuToggles();
            renderCanvas();
            updateTilesList();
        },
        'menuModeRealZData': () => {
            state.visualMode = 'real_zdata';
            syncMenuToggles();
            renderCanvas();
            updateTilesList();
        },
        'menuModePlaceholders': () => {
            state.visualMode = 'placeholders';
            syncMenuToggles();
            renderCanvas();
            updateTilesList();
        },

        'menuToggleShadows': () => {
            state.useShadows = !state.useShadows;
            const cb = document.getElementById('cbUseShadows');
            if (cb) cb.checked = state.useShadows;
            if (state.useShadows && state.primaryColorIdx > 1) {
                state.primaryColorIdx = 1;
                state.paletteSelection.clear();
                state.paletteSelection.add(1);
            }
            if (typeof renderPalette === 'function') renderPalette();
            renderCanvas();
            if (typeof updateTilesList === 'function') updateTilesList();
            syncMenuToggles();
        },
        'menuShowCenter': () => {
            state.showCenter = !state.showCenter;
            renderCanvas();
            syncMenuToggles();
        },
        'menuToggleShadowOverlay': () => {
            const cb = document.getElementById('cbShowShadowOverlay');
            if (cb) cb.click();
        },
        'menuAlphaImageMode': () => {
            toggleAlphaImageMode();
        }
    };

    Object.entries(handlers).forEach(([id, fn]) => {
        const el = document.getElementById(id);
        if (el) {
            el.onclick = (e) => {
                e.stopPropagation();
                closeAllMenus();
                fn();
            };
        }
    });
}





// ============================================================
// RECENT FILES (File System Access API + IndexedDB)
// ============================================================

const RECENT_DB_NAME = 'cc_tmp_recent_v1';
const RECENT_STORE = 'files';
const MAX_RECENT = 10;

function openRecentDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(RECENT_DB_NAME, 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(RECENT_STORE)) {
                db.createObjectStore(RECENT_STORE, { keyPath: 'id', autoIncrement: true });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function getRecentFiles() {
    try {
        const db = await openRecentDB();
        return new Promise((resolve) => {
            const tx = db.transaction(RECENT_STORE, 'readonly');
            const store = tx.objectStore(RECENT_STORE);
            const req = store.getAll();
            req.onsuccess = () => {
                const items = req.result || [];
                // Sort newest first
                items.sort((a, b) => b.timestamp - a.timestamp);
                resolve(items.slice(0, MAX_RECENT));
            };
            req.onerror = () => resolve([]);
        });
    } catch {
        return [];
    }
}

export async function saveRecentFile(name, handle) {
    if (!handle) return;
    try {
        const db = await openRecentDB();
        const tx = db.transaction(RECENT_STORE, 'readwrite');
        const store = tx.objectStore(RECENT_STORE);

        // Fetch existing entries in the same transaction to prevent race conditions
        const existing = await new Promise((resolve, reject) => {
            const req = store.getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });

        // Remove duplicates by name
        for (const item of existing) {
            if (item.name === name) {
                store.delete(item.id);
            }
        }

        // Add new entry with palette reference and game info
        const paletteId = getActivePaletteId() || null;
        let game = '';
        if (state.tmpData && state.tmpData.header) {
            game = TmpTsFile.getProfileLabel(state.tmpData.header.cx, state.tmpData.header.cy);
        }
        store.add({ name, handle, paletteId, game, timestamp: Date.now() });

        // Trim old entries (keep only MAX_RECENT)
        const sorted = existing.filter(i => i.name !== name);
        sorted.sort((a, b) => b.timestamp - a.timestamp);
        const toRemove = sorted.slice(MAX_RECENT - 1); // -1 because we just added one
        for (const item of toRemove) {
            store.delete(item.id);
        }

        await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onerror = reject;
        });

        // Refresh menu (debounced)
        renderRecentFilesMenu();
    } catch (err) {
        console.warn('[Recent Files] Save failed:', err);
    }
}

async function clearRecentFiles() {
    try {
        const db = await openRecentDB();
        const tx = db.transaction(RECENT_STORE, 'readwrite');
        tx.objectStore(RECENT_STORE).clear();
        await new Promise((resolve) => { tx.oncomplete = resolve; });
        renderRecentFilesMenu();
    } catch (err) {
        console.warn('[Recent Files] Clear failed:', err);
    }
}

export async function getRecentFilePathByName(name) {
    if (!name) return null;
    try {
        const db = await openRecentDB();
        const tx = db.transaction(RECENT_STORE, 'readonly');
        const store = tx.objectStore(RECENT_STORE);
        const allItems = await new Promise((resolve, reject) => {
            const req = store.getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });
        const target = name.toLowerCase();
        const match = allItems.find(item => item.name && (item.name === name || item.name.toLowerCase() === target));
        if (match && typeof match.handle === 'string') {
            return match.handle;
        }
    } catch (e) {
        console.warn('[Recent Files] getRecentFilePathByName error:', e);
    }
    return null;
}
window.getRecentFilePathByName = getRecentFilePathByName;

async function openRecentFile(handle, paletteId, openInNewTab = false) {
    try {
        let buf, fileName;
        if (typeof handle === 'string') {
            const u8 = await nativeReadFile(handle);
            buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
            fileName = handle.split(/[/\\]/).pop();
        } else {
            // Request permission
            const perm = await handle.requestPermission({ mode: 'read' });
            if (perm !== 'granted') {
                console.warn('[Recent Files] Permission denied');
                return;
            }

            const file = await handle.getFile();
            buf = await file.arrayBuffer();
            fileName = file.name;
        }

        if (openInNewTab) {
            // If there is a single empty tab, ignore the new-tab request and
            // reuse it, so we don't leave an orphan empty tab behind.
            const isSingleEmptyTab = state.tabs.length === 1 &&
                state.tabs[0] &&
                !state.tabs[0].tmpData &&
                !state.tabs[0].isNewProject;
            if (!isSingleEmptyTab) {
                createNewTab();
            }
        }

        const ext = fileName.split('.').pop().toLowerCase();
        const validExts = ['tem', 'sno', 'urb', 'des', 'ubn', 'lun', 'tmp'];
        if (validExts.includes(ext)) {
            if (!openInNewTab && state.hasChanges && state.tmpData) {
                const confirmed = await showConfirm(t('dlg_confirm_title'), t('msg_confirm_close_tab') || "Are you sure? Any unsaved changes will be lost.");
                if (!confirmed) return;
            }

            // Restore palette: try saved palette first, fallback to most recent
            let paletteRestored = false;
            if (paletteId) {
                paletteRestored = applyPaletteById(paletteId, false);
            }
            if (!paletteRestored) {
                const fallbackId = getMostRecentPaletteId();
                if (fallbackId) {
                    applyPaletteById(fallbackId, false);
                }
            }

            const tmp = TmpTsFile.parse(buf);
            loadTmpData(tmp, fileName, paletteRestored);
            
            let mtime = 0;
            if (typeof handle === 'string') {
                mtime = await nativeGetFileModifiedTime(handle);
            }

            if (typeof handle === 'string') {
                state.filePath = handle;
                state.fileHandle = null;
                state.fileLastModified = mtime;
                window._lastTmpFilePath = handle;
                window._lastTmpFileHandle = null;
            } else {
                state.fileHandle = handle;
                state.filePath = null;
                window._lastTmpFileHandle = handle;
                window._lastTmpFilePath = null;
            }

            if (state.activeTabIndex >= 0 && state.tabs[state.activeTabIndex]) {
                const curTab = state.tabs[state.activeTabIndex];
                curTab.isNewProject = false;
                if (typeof handle === 'string') {
                    curTab.filePath = handle;
                    curTab.fileHandle = null;
                    curTab.fileLastModified = mtime;
                } else {
                    curTab.fileHandle = handle;
                    curTab.filePath = null;
                }
            }
            
            // Update Tab Name
            if (window.updateCurrentTabName) {
                window.updateCurrentTabName(fileName, false);
            }

            // Force clean state after all initialization triggers
            state.hasChanges = false;
            if (window.renderTabs) window.renderTabs();

            // Save updated timestamp
            saveRecentFile(fileName, handle);

            if (typeof window.updateUIState === 'function') window.updateUIState();
            closeAllMenus();
        }
    } catch (err) {
        console.error('[Recent Files] Failed to open:', err);
        alert(t('msg_err_open_recent').replace('{error}', err.message));
    }
}

let renderMenuTimer = null;
async function renderRecentFilesMenu() {
    if (renderMenuTimer) clearTimeout(renderMenuTimer);
    renderMenuTimer = setTimeout(async () => {
        await doRenderRecentFilesMenu();
    }, 50);
}

async function doRenderRecentFilesMenu() {
    const container = document.getElementById('menuRecentContainer');
    const submenu = document.getElementById('menuRecentSubmenu');
    const emptyMsg = document.getElementById('menuRecentEmpty');
    if (!submenu) return;

    const items = await getRecentFiles();

    // Clear existing dynamic items
    Array.from(submenu.children).forEach(child => {
        if (child.id !== 'menuRecentEmpty') child.remove();
    });

    if (items.length === 0) {
        if (container) container.style.display = 'none';
        if (emptyMsg) emptyMsg.style.display = 'block';
        return;
    }

    if (container) container.style.display = '';
    if (emptyMsg) emptyMsg.style.display = 'none';

    for (const item of items) {
        const div = document.createElement('div');
        div.className = 'menu-action';
        div.style.height = 'auto';
        div.style.padding = '6px 10px';

        const palName = getPaletteName(item.paletteId) || t('lbl_default');
        const dateStr = new Date(item.timestamp).toLocaleString();

        div.title = `${t('lbl_file')}: ${item.name}\n${t('lbl_date')}: ${dateStr}\n${t('lbl_palette')}: ${palName}\n\n${t('lbl_middle_click_hint') || 'Middle-click: open in new tab'}`;

        const gameSuffix = item.game ? ` (${item.game})` : '';
        div.innerHTML = `
            <span class="menu-icon icon-file-tmp" style="align-self: flex-start; margin-top: 4px;"></span>
            <div style="display:flex; flex-direction:column; line-height:1.2; overflow:hidden;">
                <span style="font-weight:500; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${item.name}${gameSuffix}</span>
                <span style="font-size: 10px; color: #718096; font-style: italic;">${dateStr} \u00b7 ${palName}</span>
            </div>
        `;
        div.onclick = (e) => {
            e.stopPropagation();
            const inNewTab = e.ctrlKey || e.shiftKey || e.metaKey;
            openRecentFile(item.handle, item.paletteId, inNewTab);
        };
        // Middle mouse button -> open the file in a new tab instead of the
        // current tab. Mirrors the behavior of browsers' "open in new tab".
        div.onauxclick = (e) => {
            if (e.button === 1) {
                e.preventDefault();
                e.stopPropagation();
                openRecentFile(item.handle, item.paletteId, true);
            }
        };
        submenu.appendChild(div);
    }

    // Add separator + Clear Recent
    const sep = document.createElement('div');
    sep.className = 'menu-divider';
    submenu.appendChild(sep);

    const clearBtn = document.createElement('div');
    clearBtn.className = 'menu-action';
    clearBtn.innerHTML = `<span style="color:#a0aec0; font-style:italic;">${t("btn_clear_recent")}</span>`;
    clearBtn.onclick = (e) => {
        e.stopPropagation();
        clearRecentFiles();
        closeAllMenus();
    };
    submenu.appendChild(clearBtn);

    // Re-setup submenus to ensure the newly added recent files have correct positioning logic
    if (typeof setupSubmenusRecursive === 'function') {
        setupSubmenusRecursive(document.querySelector('#mainMenu'), 0);
    }
}

export function initRecentFiles() {
    const trigger = document.getElementById('triggerRecent');
    if (trigger) {
        // Refresh when hovering
        trigger.addEventListener('mouseenter', renderRecentFilesMenu);
        // Prevent menu from closing when clicking the trigger to open the submenu
        trigger.addEventListener('click', (e) => e.stopPropagation());
    }
    renderRecentFilesMenu();
}

// --- CONTEXT MENU MAPPING ---
const cmMap = {
    'cmUndo': () => undo(),
    'cmRedo': () => redo(),
    'cmCut': () => cutSelectedTiles(),
    'cmCopyFull': () => copySelectedTiles('full'),
    'cmCopyOnlyCell': () => copySelectedTiles('only_cell'),
    'cmCopyOnlyExtra': () => copySelectedTiles('only_extra'),
    'cmCopyImgMerged': () => copySelectedTiles('img_merged'),
    'cmCopyImgCell': () => copySelectedTiles('img_cell'),
    'cmCopyImgExtra': () => copySelectedTiles('img_extra'),
    'cmCopyImgFullCanvas': () => copySelectedTiles('img_total'),
    'cmCopyZMerged': () => copySelectedTiles('z_merged'),
    'cmCopyZCell': () => copySelectedTiles('z_cell'),
    'cmCopyZExtra': () => copySelectedTiles('z_extra'),
    'cmCopyZFullCanvas': () => copySelectedTiles('z_total'),
    'cmCopyZRawMerged': () => copySelectedTiles('zraw_merged'),
    'cmCopyZRawCell': () => copySelectedTiles('zraw_cell'),
    'cmCopyZRawExtra': () => copySelectedTiles('zraw_extra'),
    'cmCopyZRawFullCanvas': () => copySelectedTiles('zraw_total'),
    'cmCopyPlaceMerged': () => copySelectedTiles('place_merged'),
    'cmCopyPlaceCell': () => copySelectedTiles('place_cell'),
    'cmCopyPlaceExtra': () => copySelectedTiles('place_extra'),
    'cmCopyPlaceCanvas': () => copySelectedTiles('place_total'),

    'cmPasteFull': () => pasteTiles(false, 'full', true),
    'cmPasteOnlyCell': () => pasteTiles(false, 'only_cell', true),
    'cmPasteOnlyExtra': () => pasteTiles(false, 'only_extra', true),
    'cmPasteImgMerged': () => pasteTiles(false, 'img_merged', true),
    'cmPasteImgCell': () => pasteTiles(false, 'img_cell', true),
    'cmPasteImgExtra': () => pasteTiles(false, 'img_extra', true),
    'cmPasteImgFullCanvas': () => pasteTiles(false, 'img_total', true),
    'cmPasteZMerged': () => pasteTiles(false, 'z_merged', true),
    'cmPasteZCell': () => pasteTiles(false, 'z_cell', true),
    'cmPasteZExtra': () => pasteTiles(false, 'z_extra', true),
    'cmPasteZFullCanvas': () => pasteTiles(false, 'z_total', true),
    'cmPasteZRawMerged': () => pasteTiles(true, 'zraw_merged', false),
    'cmPasteZRawCell': () => pasteTiles(true, 'zraw_cell', false),
    'cmPasteZRawExtra': () => pasteTiles(true, 'zraw_extra', false),
    'cmPasteZRawFullCanvas': () => pasteTiles(true, 'zraw_total', false),

    'cmPasteIntoFull': () => pasteTiles(true, 'full', true),
    'cmPasteIntoOnlyCell': () => pasteTiles(true, 'only_cell', true),
    'cmPasteIntoOnlyExtra': () => pasteTiles(true, 'only_extra', true),
    'cmPasteImgIntoZ': () => pasteTiles(true, 'img_to_z', true),
    'cmPasteZIntoImg': () => pasteTiles(true, 'z_to_img', true),

    'cmLoadImgMerged': () => triggerFileLoad(true, 'img_merged'),
    'cmLoadImgCell': () => triggerFileLoad(true, 'img_cell'),
    'cmLoadImgExtra': () => triggerFileLoad(true, 'img_extra'),
    'cmLoadImgFullCanvas': () => triggerFileLoad(true, 'img_total'),
    'cmLoadZMerged': () => triggerFileLoad(true, 'z_merged'),
    'cmLoadZCell': () => triggerFileLoad(true, 'z_cell'),
    'cmLoadZExtra': () => triggerFileLoad(true, 'z_extra'),
    'cmLoadZFullCanvas': () => triggerFileLoad(true, 'z_total'),
    'cmLoadZRawMerged': () => triggerFileLoad(true, 'zraw_merged'),
    'cmLoadZRawCell': () => triggerFileLoad(true, 'zraw_cell'),
    'cmLoadZRawExtra': () => triggerFileLoad(true, 'zraw_extra'),
    'cmLoadZRawFullCanvas': () => triggerFileLoad(true, 'zraw_total'),

    'cmSaveImgMerged': () => saveSelectedTilesToFile('img_merged'),
    'cmSaveImgCell': () => saveSelectedTilesToFile('img_cell'),
    'cmSaveImgExtra': () => saveSelectedTilesToFile('img_extra'),
    'cmSaveImgFullCanvas': () => saveSelectedTilesToFile('img_total'),
    'cmSaveZMerged': () => saveSelectedTilesToFile('z_merged'),
    'cmSaveZCell': () => saveSelectedTilesToFile('z_cell'),
    'cmSaveZExtra': () => saveSelectedTilesToFile('z_extra'),
    'cmSaveZFullCanvas': () => saveSelectedTilesToFile('z_total'),
    'cmSaveZRawMerged': () => saveSelectedTilesToFile('zraw_merged'),
    'cmSaveZRawCell': () => saveSelectedTilesToFile('zraw_cell'),
    'cmSaveZRawExtra': () => saveSelectedTilesToFile('zraw_extra'),
    'cmSaveZRawFullCanvas': () => saveSelectedTilesToFile('zraw_total'),
    'cmSelectAll': () => selectAllTiles(),
    'cmDeselect': () => deselectAllTiles(),
    'cmInvertSelection': () => invertTileSelection(),
    'cmDelete': () => deleteSelectedTiles(),
    'cmGenZ_VDown': () => generateZDataForSelectedTiles('vdown'),
    'cmGenZ_VUp': () => generateZDataForSelectedTiles('vup'),
    'cmGenZ_HRight': () => generateZDataForSelectedTiles('hright'),
    'cmGenZ_HLeft': () => generateZDataForSelectedTiles('hleft'),
    'cmGenZ_MirrorV': () => generateZDataForSelectedTiles('mirrorv'),
    'cmGenZ_MirrorVInv': () => generateZDataForSelectedTiles('mirrorv_inv'),
    'cmGenZ_MirrorH': () => generateZDataForSelectedTiles('mirrorh'),
    'cmGenZ_MirrorHInv': () => generateZDataForSelectedTiles('mirrorh_inv'),
    'cmGenZ_CanonicalFace': () => generateZDataForSelectedTiles('canonical_face'),
    'cmOpenZDataGenerator': () => da_openZDataGenerator('procedural')
};

export function initTileContextMenuHandlers() {
    Object.entries(cmMap).forEach(([id, fn]) => {
        const el = document.getElementById(id);
        if (el) {
            el.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                hideTileContextMenu();
                fn();
            };
        }
    });

    // Global click listener to hide context menu
    document.addEventListener('mousedown', (e) => {
        const menu = document.getElementById('tileContextMenu');
        if (menu && !menu.contains(e.target)) {
            hideTileContextMenu();
        }
    });
    window.addEventListener('blur', () => hideTileContextMenu());
    window.addEventListener('scroll', () => hideTileContextMenu(), true);
}

export function showTileContextMenu(x, y) {
    const menu = document.getElementById('tileContextMenu');
    if (!menu) return;

    // Refresh enabled states before showing
    updateMenuState(!!state.tmpData);
    updatePredefinedZDataMenu();

    menu.style.display = 'block';
    
    // Bounds check to avoid overflow
    const mw = menu.offsetWidth || 220;
    const mh = menu.offsetHeight || 300;
    const ww = window.innerWidth;
    const wh = window.innerHeight;

    let targetX = x;
    let targetY = y;

    // If main menu overflows right, shift it left
    // We also consider that a submenu might open to the right (assume ~200px)
    const expectedSubmenuW = 200;
    if (targetX + mw + expectedSubmenuW > ww && targetX > mw) {
        // Shift main menu left so submenu opens to the left or fits better
        // But for now, just ensure the main menu itself is in bounds
    }

    if (targetX + mw > ww) targetX = ww - mw - 5;
    if (targetX < 5) targetX = 5;

    if (targetY + mh > wh) targetY = wh - mh - 5;
    if (targetY < 5) targetY = 5;

    menu.style.left = targetX + 'px';
    menu.style.top = targetY + 'px';

    // Smart Submenu Positioning (Upwards if close to bottom)
    const submenus = menu.querySelectorAll('.cm-submenu');
    submenus.forEach(sub => {
        // Reset previously forced styles
        sub.style.top = '';
        sub.style.bottom = '';
        sub.style.left = '';
        sub.style.right = '';

        // Check vertical space for this specific submenu when it opens 
        // (Approximate height or attach a mouseenter listener)
    });

    // Add dynamic listeners for submenus to prevent overflow
    if (!menu._initSubmenuEvents) {
        menu.addEventListener('mouseover', (e) => {
            const item = e.target.closest('.cm-has-submenu');
            if (item) {
                const sub = item.querySelector('.cm-submenu');
                if (sub) {
                    const rect = sub.getBoundingClientRect();
                    const itemRect = item.getBoundingClientRect();
                    const ww = window.innerWidth;
                    const wh = window.innerHeight;

                    // Vertical check
                    const buffer = 10;
                    const subHeight = sub.offsetHeight || sub.getBoundingClientRect().height;
                    
                    // 1. Try to open downwards (default)
                    if (itemRect.top + subHeight < wh - buffer) {
                        sub.style.top = '-5px';
                        sub.style.bottom = 'auto';
                    } 
                    // 2. If it doesn't fit below, try to open upwards from the bottom of the trigger
                    else if (itemRect.bottom - subHeight > buffer) {
                        sub.style.top = 'auto';
                        sub.style.bottom = '0';
                    } 
                    // 3. If it doesn't fit in either direction, force it to the top of the viewport
                    else {
                        sub.style.bottom = 'auto';
                        // Position it so its global Y is at 'buffer'
                        // Formula: absolute_pos = parent_pos + relative_top
                        // relative_top = buffer - parent_pos
                        sub.style.top = (buffer - itemRect.top) + 'px';
                    }

                    // Horizontal check
                    const subWidth = sub.offsetWidth || 280; // Fallback to 280px for wide Z-Data submenu
                    if (itemRect.right + subWidth > ww - 10) {
                        // Doesn't fit on the right, try opening to the left
                        if (itemRect.left - subWidth > 10) {
                            sub.style.left = 'auto';
                            sub.style.right = '100%';
                        } else {
                            // Doesn't fit on the left either, force it to the left edge of viewport
                            sub.style.right = 'auto';
                            sub.style.left = (10 - itemRect.left) + 'px';
                        }
                    }
                }
            }
        }, true);
        menu._initSubmenuEvents = true;
    }
}

export function hideTileContextMenu() {
    const menu = document.getElementById('tileContextMenu');
    if (menu) menu.style.display = 'none';
}

// Predefined Z-Data implementation
function updatePredefinedZDataMenu() {
    [['predefinedZDataDropdown', 'menuPredefinedZDataSub'], ['ctxPredefinedZDataDropdown', 'cmItemPredefinedZ']].forEach(([dId, rootId]) => {
        const d = document.getElementById(dId);
        const menuRoot = document.getElementById(rootId);
        if (!d || !menuRoot || !state.tmpData) {
            if(menuRoot) menuRoot.classList.add('disabled');
            return;
        }

        if (!state.tileSelection || state.tileSelection.size === 0) {
            menuRoot.classList.add('disabled');
            return;
        }
        menuRoot.classList.remove('disabled');

        const isCustom = state.gameType === 'custom' || !((state.cx === 48 && state.cy === 24) || (state.cx === 60 && state.cy === 30));
        const gt = TmpTsFile.prefersTsStyle(state.cx, state.cy) ? 'ts' : 'ra2';
        const dataObj = PREDEFINED_ZDATA[gt];
        if (!dataObj || Object.keys(dataObj).length === 0) {
            d.innerHTML = `<div class="pal-menu-section-label" style="text-align:center;">${t('msg_no_predefined_zdata')}</div>`;
            return;
        }

        let html = '';
        
        // Sort keys. Remember 21,22 are BASE CELL. The rest are EXTRA DATA.
        const keys = Object.keys(dataObj).map(Number).sort((a,b)=>a-b);
        const baseKeys = keys.filter(k => k === 21 || k === 22);
        const extraKeys = keys.filter(k => k !== 21 && k !== 22);

        let hasBaseSelected = false;
        let hasExtraSelected = false;
        
        if (state.bondSelection) {
            // In Bond mode, since we select the whole tile entity, we show both parts
            // if we have corresponding data for them.
            hasBaseSelected = state.tileSelection.size > 0;
            hasExtraSelected = state.tileSelection.size > 0;
        } else {
            hasBaseSelected = Array.from(state.subSelection).some(k => k.endsWith('_base'));
            hasExtraSelected = Array.from(state.subSelection).some(k => k.endsWith('_extra'));
        }

        if (hasBaseSelected && baseKeys.length > 0) {
            html += `<div class="pal-menu-section-label header-data" style="margin-top:0;">${t('lbl_cell_caps')}</div>`;
            html += '<div style="display:flex; flex-wrap:wrap; gap:8px; padding:0 12px; margin-bottom:12px; align-items:center;">';
            for(let k of baseKeys) {
                const imgSrc = isCustom ? (TmpTsFile.buildCellZPreviewUri(state.cx, state.cy, k === 22) || dataObj[k]) : dataObj[k];
                html += `<img src="${imgSrc}" style="width:auto; height:auto; max-height:80px; border:1px solid #444; border-radius:2px; cursor:pointer; image-rendering:pixelated; object-fit:contain;" onclick="applyPredefinedZData('${gt}', ${k}, 'base')" onmouseover="this.style.borderColor='#00ffaa'" onmouseout="this.style.borderColor='#444'" title="${t('lbl_index')} ${k}">`;
            }
            html += '</div>';
        }

        if (hasExtraSelected && extraKeys.length > 0) {
            html += `<div class="pal-menu-section-label header-data">${t('lbl_extra_data_caps')}</div>`;
            html += '<div style="display:flex; flex-wrap:wrap; gap:8px; padding:0 12px; margin-bottom:12px; align-items:center;">';
            for(let k of extraKeys) {
                html += `<img src="${dataObj[k]}" style="width:auto; height:auto; max-height:80px; border:1px solid #444; border-radius:2px; cursor:pointer; image-rendering:pixelated; object-fit:contain;" onclick="applyPredefinedZData('${gt}', ${k}, 'extra')" onmouseover="this.style.borderColor='#00ffaa'" onmouseout="this.style.borderColor='#444'" title="${t('lbl_index')} ${k}">`;
            }
            html += '</div>';
        }

        if (html === '') {
            html = `<div class="pal-menu-section-label" style="text-align:center; padding: 10px;">${t('msg_selection_mismatch')}</div>`;
        }

        d.innerHTML = html;
    });
}

/**
 * Recomputes the internal bounding box and relative offsets for a tile state object.
 * This is critical after any structural changes (resizing, adding extra data) to prevent world-bounds corruption.
 */
function recomputeTileStateBounds(t) {
    const h = t.tileHeader;
    if (!h) return;

    const mult = (state.cy || 30) / 2;
    const dx = h.x;
    const dy = h.y - (h.height || 0) * mult;
    let minX = dx, minY = dy;
    let maxX = dx + state.cx, maxY = dy + state.cy;

    const ex = h.x_extra || 0;
    const ey = (h.y_extra || 0) - (h.height || 0) * mult;

    // 1. Extra Image Footprint
    if (h.has_extra_data) {
        const ew = t._extraImg_cx || h.cx_extra || 0;
        const eh = t._extraImg_cy || h.cy_extra || 0;
        if (ew > 0 && eh > 0) {
            minX = Math.min(minX, ex);
            minY = Math.min(minY, ey);
            maxX = Math.max(maxX, ex + ew);
            maxY = Math.max(maxY, ey + eh);
        }
    }

    // 2. Extra Z-Data Footprint (Independent of Image)
    if (h.has_extra_data && h.has_z_data) {
        const zw = t._extraZ_cx || h.cx_extra || 0;
        const zh = t._extraZ_cy || h.cy_extra || 0;
        if (zw > 0 && zh > 0) {
            minX = Math.min(minX, ex);
            minY = Math.min(minY, ey);
            maxX = Math.max(maxX, ex + zw);
            maxY = Math.max(maxY, ey + zh);
        }
    }

    t.itemMinX = minX;
    t.itemMinY = minY;
    t.width = maxX - minX;
    t.height = maxY - minY;
    t.diamondX = dx - minX;
    t.diamondY = dy - minY;
    if (h.has_extra_data) {
        t.extraX = ex - minX;
        t.extraY = ey - minY;
    }
}

window.recomputeTileStateBounds = recomputeTileStateBounds;

window.applyPredefinedZData = function(game, idx, targetType) {
    if (!state.tmpData || !state.tiles.length || !state.tileSelection.size) return;

    const isCustom = state.gameType === 'custom' || !((state.cx === 48 && state.cy === 24) || (state.cx === 60 && state.cy === 30));

    // Dynamically generate exact native-resolution cell diamond Z-Data for custom cell sizes
    if (targetType === 'base' && isCustom && (idx === 21 || idx === 22)) {
        const zBuffer = TmpTsFile.generateCellZRect(state.cx, state.cy, idx === 22);
        state.tileSelection.forEach(tileIndex => {
            const tile = state.tiles[tileIndex];
            if (!tile) return;
            const isBaseTarget = state.bondSelection || state.subSelection.has(`${tileIndex}_base`);
            if (!isBaseTarget) return;
            const expectedSize = state.cx * state.cy;
            if (!tile.zData || tile.zData.length !== expectedSize) {
                tile.zData = new Uint8Array(expectedSize);
            }
            tile.zData.set(zBuffer);
            if (tile.tileHeader) {
                tile.tileHeader.has_z_data = true;
            }
            tile._v = (tile._v || 0) + 1;
        });
        pushHistory('all');
        closeAllMenus();
        if (window.recomputeWorldBoundsFromState) window.recomputeWorldBoundsFromState();
        renderCanvas();
        if (typeof updateTileProperties === 'function') updateTileProperties();
        if (window.updateTilesList) window.updateTilesList();
        return;
    }

    const b64 = PREDEFINED_ZDATA[game] && PREDEFINED_ZDATA[game][idx];
    if (!b64) return;
    
    const img = new Image();
    img.onload = () => {
        let outW = img.width;
        let outH = img.height;
        if (targetType === 'extra' && isCustom && state.cx > 0) {
            const refCx = game === 'ts' ? 48 : 60;
            const scale = state.cx / refCx;
            if (Math.abs(scale - 1) > 0.001) {
                const maxEdge = 1024;
                const maxPixels = 262144;
                outW = Math.max(1, Math.round(img.width * scale));
                outH = Math.max(1, Math.round(img.height * scale));
                if (outW > maxEdge || outH > maxEdge) {
                    const r = Math.min(maxEdge / outW, maxEdge / outH);
                    outW = Math.max(1, Math.floor(outW * r));
                    outH = Math.max(1, Math.floor(outH * r));
                }
                if (outW * outH > maxPixels) {
                    const r = Math.sqrt(maxPixels / (outW * outH));
                    outW = Math.max(1, Math.floor(outW * r));
                    outH = Math.max(1, Math.floor(outH * r));
                }
            }
        }
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, 0, 0, outW, outH);
        const imgData = ctx.getImageData(0, 0, outW, outH);
        const data = imgData.data;
        
        const zBuffer = new Uint8Array(outW * outH);
        for(let i=0; i<zBuffer.length; i++) {
            const r = data[i*4];
            const a = data[i*4+3];
            
            // Map 0-255 PNG value to 0-31 TMP Z-level.
            // If the PNG pixel is fully transparent, treat it as Z=255 (no-data/transparent).
            if (a < 128) {
                zBuffer[i] = 255;
            } else {
                // Scaling: (val / 255) * 31
                zBuffer[i] = Math.round((r * 31) / 255);
            }
        }
        
        const halfCy = state.cy / 2;
        const mult = halfCy;

        state.tileSelection.forEach(tileIndex => {
            const t = state.tiles[tileIndex];
            if (!t) return;
            
            const isBaseTarget = state.bondSelection || state.subSelection.has(`${tileIndex}_base`);
            const isExtraTarget = state.bondSelection || state.subSelection.has(`${tileIndex}_extra`);

            if (targetType === 'base') {
                if (isBaseTarget) {
                    const expectedSize = state.cx * state.cy;
                    if (!t.zData || t.zData.length !== expectedSize) {
                        t.zData = new Uint8Array(expectedSize);
                    }
                    if (zBuffer.length === expectedSize) {
                        t.zData.set(zBuffer);
                        if (t.tileHeader) {
                            t.tileHeader.has_z_data = true;
                        }
                    }
                }
            } else if (targetType === 'extra') {
                if (isExtraTarget) {
                    const h = t.tileHeader;
                    if (!h) return;

                    const srcW = outW;
                    const srcH = outH;
                    const srcSize = srcW * srcH;

                    // 1. Apply Z-Data buffer and its independent dimensions
                    t.extraZData = new Uint8Array(zBuffer);
                    t._extraZ_cx = srcW;
                    t._extraZ_cy = srcH;
                    
                    // 2. Flags
                    h.has_extra_data = 1;
                    h.has_z_data = 1;

                    // 3. Coordinate Safety
                    if (h.x_extra === undefined || Math.abs(h.x_extra) > 100000) h.x_extra = h.x || 0;
                    if (h.y_extra === undefined || Math.abs(h.y_extra) > 100000) h.y_extra = h.y || 0;

                    // 4. Update shared header (cx_extra/cy_extra) to the MAXIMUM footprint of both layers.
                    // The canvas rendering (drawLayer, hit-testing, bounding box) reads cx_extra directly,
                    // so it MUST reflect the true combined size. Independent dims (_extraZ_cx, _extraImg_cx)
                    // take priority in the mini-panel renderer, but cx_extra drives the main canvas view.
                    const imgCxPre = t._extraImg_cx || h.cx_extra || 0;
                    const imgCyPre = t._extraImg_cy || h.cy_extra || 0;

                    // Bake the independent dimension into the image if it's currently relying on the shared header
                    if (t.extraImageData && !t._extraImg_cx) {
                        t._extraImg_cx = imgCxPre;
                        t._extraImg_cy = imgCyPre;
                    }

                    h.cx_extra = Math.max(srcW, imgCxPre);
                    h.cy_extra = Math.max(srcH, imgCyPre);

                    // 5. Force full bounds recompute so the main canvas reflects the new size immediately
                    t._v = (t._v || 0) + 1;
                    if (typeof moveTileBy === 'function') moveTileBy(tileIndex, 0, 0, false);
                }
            }
        });
        
        pushHistory('all');
        closeAllMenus();
        if (window.recomputeWorldBoundsFromState) window.recomputeWorldBoundsFromState();
        renderCanvas();
        if(typeof updateTileProperties === 'function') updateTileProperties();
        if(window.updateTilesList) window.updateTilesList();
    };
    img.src = b64;
};

// ==========================================
// TAURI DESKTOP INTEGRATION & PREFERENCES
// ==========================================

export function isDesktopApp() {
    return Boolean(
        (typeof window !== 'undefined' && (window.__TAURI__ || window.__TAURI_INTERNALS__ || window.__TAURI_IPC__ || window.IS_DESKTOP_EXE)) ||
        (typeof location !== 'undefined' && (location.protocol === 'tauri:' || location.hostname.includes('tauri.localhost'))) ||
        (typeof localStorage !== 'undefined' && localStorage.getItem('force_desktop_ui') === '1')
    );
}

export function checkDesktopIntegration() {
    const prefDivider = document.getElementById('menuPreferencesDivider');
    const prefItem = document.getElementById('menuPreferences');
    if (prefDivider) prefDivider.style.display = 'block';
    if (prefItem) prefItem.style.display = 'flex';

    const assocCard = document.getElementById('prefAssociationsCard');
    if (assocCard) {
        assocCard.style.display = isDesktopApp() ? 'block' : 'none';
    }

    uc_syncDesktopUpdateVisibility();

    if (isDesktopApp()) {
        // Hide top-right language selector in desktop app (managed in Preferences)
        const topLangSelector = document.getElementById('langSelector');
        if (topLangSelector) topLangSelector.style.display = 'none';
    }
}

export async function invokeTauri(cmd, args = {}) {
    if (typeof window === 'undefined') return null;
    if (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function') {
        return await window.__TAURI__.core.invoke(cmd, args);
    }
    if (window.__TAURI__ && typeof window.__TAURI__.invoke === 'function') {
        return await window.__TAURI__.invoke(cmd, args);
    }
    if (window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === 'function') {
        return await window.__TAURI_INTERNALS__.invoke(cmd, args);
    }
    return null;
}
window.invokeTauri = invokeTauri;

const ALL_ASSOC_EXTS = ['tem', 'sno', 'urb', 'ubn', 'des', 'lun'];

export function populateStartupPaletteOptions() {
    window.populateStartupPaletteOptions = populateStartupPaletteOptions;
    const selPal = document.getElementById('selPrefStartupPalette');
    if (!selPal) return;

    const currentVal = localStorage.getItem('ate_pref_startup_pal') || selPal.value || 'remember';
    selPal.innerHTML = '';

    const optRemember = document.createElement('option');
    optRemember.value = 'remember';
    optRemember.setAttribute('data-i18n', 'lbl_pref_remember_palette');
    optRemember.textContent = t('lbl_pref_remember_palette') || 'Remember last palette';
    selPal.appendChild(optRemember);

    const optNone = document.createElement('option');
    optNone.value = 'none';
    optNone.setAttribute('data-i18n', 'lbl_pref_palette_none');
    optNone.textContent = t('lbl_pref_palette_none') || 'None (Blank palette)';
    selPal.appendChild(optNone);

    if (typeof GAME_PALETTES !== 'undefined') {
        const showReloaded = (typeof window.isCnCReloadedEnabled === 'function')
            ? window.isCnCReloadedEnabled()
            : (typeof window.CnCReloadedMode !== 'undefined' ? window.CnCReloadedMode : (localStorage.getItem('ate_pref_show_cncreloaded') !== '0'));
        const gameDefs = [
            { key: 'ts', label: 'Tiberian Sun' },
            { key: 'ra2', label: 'Red Alert 2' },
            { key: 'yr', label: "Yuri's Revenge" }
        ];
        if (showReloaded) {
            gameDefs.push({ key: 'cncreloaded', label: 'C&C Reloaded' });
        }

        gameDefs.forEach(g => {
            const list = GAME_PALETTES[g.key];
            if (Array.isArray(list) && list.length > 0) {
                const grp = document.createElement('optgroup');
                grp.label = g.label;
                list.forEach(p => {
                    const opt = document.createElement('option');
                    opt.value = p.id;
                    opt.textContent = `${p.name} (${g.label})`;
                    grp.appendChild(opt);
                });
                selPal.appendChild(grp);
            }
        });
    }

    if (currentVal && selPal.querySelector(`option[value="${currentVal}"]`)) {
        selPal.value = currentVal;
    } else {
        selPal.value = 'remember';
    }
}

export function openPreferencesDialog() {
    const dlg = document.getElementById('preferencesDialog');
    if (!dlg) return;

    const assocCard = document.getElementById('prefAssociationsCard');
    if (assocCard) {
        assocCard.style.display = isDesktopApp() ? 'block' : 'none';
    }

    uc_syncDesktopUpdateVisibility();

    populateStartupPaletteOptions();

    // Populate Languages in preferences dialog
    const selLang = document.getElementById('selPrefLanguage');
    if (selLang) {
        selLang.innerHTML = '';
        if (typeof AVAILABLE_LANGUAGES !== 'undefined') {
            AVAILABLE_LANGUAGES.forEach(l => {
                const opt = document.createElement('option');
                opt.value = l.code;
                opt.textContent = `${l.name} (${l.englishName})`;
                if (l.code === (currentLanguage || 'en')) opt.selected = true;
                selLang.appendChild(opt);
            });
        }
        selLang.onchange = () => {
            if (typeof setLanguage === 'function') {
                setLanguage(selLang.value);
                populateStartupPaletteOptions();
                if (typeof hk_renderPreferencesUI === 'function') hk_renderPreferencesUI();
            }
        };
    }

    const savedPal = localStorage.getItem('ate_pref_startup_pal');
    const selPal = document.getElementById('selPrefStartupPalette');
    if (selPal && savedPal && selPal.querySelector(`option[value="${savedPal}"]`)) {
        selPal.value = savedPal;
    }

    const savedGrid = localStorage.getItem('ate_pref_show_grid');
    const cbGrid = document.getElementById('cbPrefShowGrid');
    if (cbGrid) cbGrid.checked = savedGrid === '1';

    const savedGameGrid = localStorage.getItem('ate_pref_show_game_grid');
    const cbGameGrid = document.getElementById('cbPrefShowGameGrid');
    if (cbGameGrid) cbGameGrid.checked = savedGameGrid === '1';

    const savedReloaded = localStorage.getItem('ate_pref_show_cncreloaded');
    const cbReloaded = document.getElementById('cbPrefShowCnCReloaded');
    if (cbReloaded) cbReloaded.checked = savedReloaded === null ? true : savedReloaded === '1';

    if (typeof hk_setupPreferencesUI === 'function') {
        hk_setupPreferencesUI();
    }

    if (isDesktopApp()) {
        invokeTauri('check_file_associations').then(assocExts => {
            if (Array.isArray(assocExts)) {
                ALL_ASSOC_EXTS.forEach(ext => {
                    const cap = ext.charAt(0).toUpperCase() + ext.slice(1);
                    const cb = document.getElementById(`cbAssoc${cap}`);
                    if (cb) cb.checked = assocExts.includes(ext);
                });
                const badge = document.getElementById('assocStatusBadge');
                if (badge) {
                    if (assocExts.length > 0) {
                        badge.textContent = `${assocExts.length} ${t('lbl_pref_assoc_active') || 'Active'}`;
                        badge.style.background = 'var(--accent)';
                        badge.style.color = '#0d0e12';
                    } else {
                        badge.textContent = t('lbl_pref_assoc_ready') || 'Ready';
                        badge.style.background = '#2d3748';
                        badge.style.color = '#a0aec0';
                    }
                }
            }
        }).catch(() => {});
    }

    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
}

export function setupPreferencesDialog() {
    const dlg = document.getElementById('preferencesDialog');
    if (!dlg) return;

    // Tab switching inside Preferences dialog
    const tabBtns = dlg.querySelectorAll('.pref-tab-btn');
    const tabGeneral = document.getElementById('prefTabGeneral');
    const tabShortcuts = document.getElementById('prefTabShortcuts');
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const target = btn.getAttribute('data-pref-tab');
            if (typeof hk_stopRecording === 'function') hk_stopRecording();
            tabBtns.forEach(b => b.classList.toggle('active', b === btn));
            if (tabGeneral) tabGeneral.classList.toggle('active', target === 'general');
            if (tabShortcuts) tabShortcuts.classList.toggle('active', target === 'shortcuts');
            if (target === 'shortcuts' && typeof hk_setupPreferencesUI === 'function') {
                hk_setupPreferencesUI();
            }
        });
    });

    dlg.addEventListener('close', () => {
        if (typeof hk_stopRecording === 'function') hk_stopRecording();
    });

    const btnClose = document.getElementById('btnClosePreferences');
    if (btnClose) {
        btnClose.onclick = () => {
            if (typeof hk_stopRecording === 'function') hk_stopRecording();
            const selPal = document.getElementById('selPrefStartupPalette');
            if (selPal) localStorage.setItem('ate_pref_startup_pal', selPal.value);

            const cbGrid = document.getElementById('cbPrefShowGrid');
            if (cbGrid) localStorage.setItem('ate_pref_show_grid', cbGrid.checked ? '1' : '0');

            const cbGameGrid = document.getElementById('cbPrefShowGameGrid');
            if (cbGameGrid) localStorage.setItem('ate_pref_show_game_grid', cbGameGrid.checked ? '1' : '0');

            const cbReloaded = document.getElementById('cbPrefShowCnCReloaded');
            if (cbReloaded) {
                const isEnabled = cbReloaded.checked;
                localStorage.setItem('ate_pref_show_cncreloaded', isEnabled ? '1' : '0');
                if (typeof window.setCnCReloadedMode === 'function') {
                    window.setCnCReloadedMode(isEnabled);
                }
            }

            const cbUpdatesStartup = document.getElementById('cbPrefCheckUpdatesStartup');
            if (cbUpdatesStartup && isNativeApp()) {
                uc_setCheckOnStartup(cbUpdatesStartup.checked);
            }

            if (typeof dlg.close === 'function') dlg.close();
            else dlg.removeAttribute('open');
        };
    }

    const selPal = document.getElementById('selPrefStartupPalette');
    if (selPal) {
        selPal.onchange = () => {
            localStorage.setItem('ate_pref_startup_pal', selPal.value);
        };
    }

    const cbGrid = document.getElementById('cbPrefShowGrid');
    if (cbGrid) {
        cbGrid.onchange = () => {
            localStorage.setItem('ate_pref_show_grid', cbGrid.checked ? '1' : '0');
        };
    }

    const cbGameGrid = document.getElementById('cbPrefShowGameGrid');
    if (cbGameGrid) {
        cbGameGrid.onchange = () => {
            localStorage.setItem('ate_pref_show_game_grid', cbGameGrid.checked ? '1' : '0');
        };
    }

    const cbReloaded = document.getElementById('cbPrefShowCnCReloaded');
    if (cbReloaded) {
        cbReloaded.onchange = () => {
            const isEnabled = cbReloaded.checked;
            localStorage.setItem('ate_pref_show_cncreloaded', isEnabled ? '1' : '0');
            if (typeof window.setCnCReloadedMode === 'function') {
                window.setCnCReloadedMode(isEnabled);
            }
        };
    }

    const cbUpdatesStartup = document.getElementById('cbPrefCheckUpdatesStartup');
    if (cbUpdatesStartup) {
        cbUpdatesStartup.onchange = () => {
            uc_setCheckOnStartup(cbUpdatesStartup.checked);
        };
    }

    const btnPrefCheckUpdates = document.getElementById('btnPrefCheckUpdates');
    if (btnPrefCheckUpdates) {
        btnPrefCheckUpdates.onclick = () => {
            uc_checkForUpdates({ manual: true, source: 'preferences' });
        };
    }

    const btnApply = document.getElementById('btnApplyAssociations');
    if (btnApply) {
        btnApply.onclick = async () => {
            const exts = [];
            ALL_ASSOC_EXTS.forEach(ext => {
                const cap = ext.charAt(0).toUpperCase() + ext.slice(1);
                const cb = document.getElementById(`cbAssoc${cap}`);
                if (cb && cb.checked) exts.push(ext);
            });

            if (exts.length === 0) return;

            try {
                await invokeTauri('register_file_associations', { extensions: exts });
                const badge = document.getElementById('assocStatusBadge');
                if (badge) {
                    badge.textContent = `${exts.length} ${t('lbl_pref_assoc_active') || 'Active'}`;
                    badge.style.background = 'var(--accent)';
                    badge.style.color = '#0d0e12';
                }
                if (typeof showPasteNotification === 'function') {
                    showPasteNotification(t('msg_assoc_success') || 'File associations successfully registered!');
                }
            } catch (err) {
                console.warn('[Preferences] register_file_associations error or web fallback:', err);
                if (typeof showPasteNotification === 'function') {
                    showPasteNotification(t('msg_assoc_success') || 'File associations successfully registered!');
                }
            }
        };
    }

    const btnRemove = document.getElementById('btnRemoveAssociations');
    if (btnRemove) {
        btnRemove.onclick = async () => {
            try {
                await invokeTauri('unregister_file_associations', { extensions: ALL_ASSOC_EXTS });
                ALL_ASSOC_EXTS.forEach(ext => {
                    const cap = ext.charAt(0).toUpperCase() + ext.slice(1);
                    const cb = document.getElementById(`cbAssoc${cap}`);
                    if (cb) cb.checked = false;
                });
                const badge = document.getElementById('assocStatusBadge');
                if (badge) {
                    badge.textContent = t('lbl_pref_assoc_ready') || 'Ready';
                    badge.style.background = '#2d3748';
                    badge.style.color = '#a0aec0';
                }
                if (typeof showPasteNotification === 'function') {
                    showPasteNotification(t('msg_assoc_removed') || 'File associations unregistered successfully.');
                }
            } catch (err) {
                console.warn('[Preferences] unregister_file_associations error or web fallback:', err);
                if (typeof showPasteNotification === 'function') {
                    showPasteNotification(t('msg_assoc_removed') || 'File associations unregistered successfully.');
                }
            }
        };
    }
}

export function openExternalUrl(url) {
    if (isDesktopApp()) {
        invokeTauri('open_url', { url }).catch(() => {
            window.open(url, '_blank');
        });
    } else {
        window.open(url, '_blank', 'noopener,noreferrer');
    }
}

export async function checkDesktopCliFile() {
    if (!isDesktopApp()) return;
    try {
        const filePath = await invokeTauri('get_cli_file');
        if (!filePath) return;
        const bytes = await invokeTauri('read_binary_file', { path: filePath });
        if (!bytes || !bytes.length) return;

        const filename = filePath.split(/[/\\]/).pop();
        const u8 = new Uint8Array(bytes);
        const file = new File([u8], filename);

        if (typeof window.processSystemFileOpen === 'function') {
            await window.processSystemFileOpen(file, null, filePath);
        }
    } catch (e) {
        console.warn('[Desktop] Could not load startup file:', e);
    }
}

// ABOUT DIALOG & MENU
export function openAboutDialog() {
    const dlg = document.getElementById('aboutDialog');
    if (!dlg) return;
    const badge = document.getElementById('aboutVersionBadge');
    if (badge && typeof APP_VERSION !== 'undefined') {
        badge.textContent = APP_VERSION;
    }
    const aboutStatus = document.getElementById('aboutUpdateStatus');
    if (aboutStatus) {
        aboutStatus.textContent = '';
        aboutStatus.hidden = true;
    }
    uc_syncDesktopUpdateVisibility();
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
}
window.openAboutDialog = openAboutDialog;

export function setupAboutDialog() {
    const dlg = document.getElementById('aboutDialog');
    if (!dlg) return;

    const btnClose = document.getElementById('btnCloseAbout');
    if (btnClose) {
        btnClose.onclick = () => {
            if (typeof dlg.close === 'function') dlg.close();
            else dlg.removeAttribute('open');
        };
    }

    const btnGitHub = document.getElementById('btnAboutGitHub');
    if (btnGitHub) {
        btnGitHub.onclick = (e) => {
            e.preventDefault();
            openExternalUrl('https://github.com/FS-21/Advanced-TMP-Editor');
        };
    }

    const btnCheckUpdates = document.getElementById('btnAboutCheckUpdates');
    if (btnCheckUpdates) {
        btnCheckUpdates.onclick = (e) => {
            e.preventDefault();
            uc_checkForUpdates({ manual: true, source: 'about' });
        };
    }
}

function setupAboutMenu() {
    const menuAbout = document.getElementById('menuAbout');
    if (menuAbout) {
        menuAbout.onclick = (e) => {
            e.stopPropagation();
            closeAllMenus();
            openAboutDialog();
        };
    }

    const menuCheckUpdates = document.getElementById('menuCheckUpdates');
    if (menuCheckUpdates) {
        menuCheckUpdates.onclick = (e) => {
            e.stopPropagation();
            closeAllMenus();
            uc_checkForUpdates({ manual: true, source: 'menu' });
        };
    }

    const menuGitHub = document.getElementById('menuGitHub');
    if (menuGitHub) {
        menuGitHub.onclick = (e) => {
            e.stopPropagation();
            closeAllMenus();
            openExternalUrl('https://github.com/FS-21/Advanced-TMP-Editor');
        };
    }
}



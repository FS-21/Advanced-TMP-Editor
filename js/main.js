/**
 * Advanced TMP Editor
 * Copyright (C) 2026 FS-21
 * 
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Lesser General Public License as published
 * by the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 * 
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Lesser General Public License for more details.
 * 
 * You should have received a copy of the GNU Lesser General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import { state, generateId } from './state.js';
import { elements } from './constants.js';
import {
    initMenu, updateMenuState, initRecentFiles, syncMenuToggles,
    initTileContextMenuHandlers, showTileContextMenu, hideTileContextMenu,
    getRecentFilePathByName
} from './menu_handlers.js';
import {
    renderCanvas, renderOverlay, updateCanvasSize, updateTilesList, setupTooltips,
    setupSubmenusRecursive, setupPaletteMenu, updateMismatchNotification, renderPalette, initHistoryHooks,
    selectAllTiles, deselectAllTiles, invertTileSelection, selectTileAt, selectTilesInRect,
    copySelectedTiles, cutSelectedTiles, pasteTiles, pasteTilesAtEnd, deleteSelectedTiles, updateTileProperties, updateExtraBtnState, updateTileDataTable,
    showPasteNotification, showConfirm, showChoice, toggleMoveMode, navigateTiles, updatePixelGrid, zoomToSelection
} from './ui.js';
import { redo, undo, pushHistory, resetHistoryForFreshOpen } from './history.js';
import { t, initLanguageSelector } from './translations.js';
import { initImportTmp, initExportTmp, loadTmpData, parsePaletteBuffer, handleSaveTmp, handleExportTmp, handleSaveAll } from './file_io.js';
import { setupColorShiftUIListeners } from './tools.js';
import { initTabs, updateCurrentTabName, createNewTab, closeTab, switchTab, createBackgroundTabForFile, renderTabs } from './tabs.js';
import { TmpTsFile } from './tmp_format.js';
import {
    getActivePaletteId, getLib, findNodeById, updatePaletteSelectorUI, base64ToBuffer,
    setActivePaletteId, applyPaletteById, getMostRecentPaletteId, setCnCReloadedMode, isCnCReloadedEnabled
} from './palette_menu.js';
import { isNativeApp, nativeReadFile, nativeGetCliArgs, nativeListenEvent, nativeExitApp, nativeReadClipboardImage, nativeOpenUrl, nativeGetFileModifiedTime, nativeResolveDroppedFiles } from './native_bridge.js';
import {
    hk_initHotkeys, hk_syncMenuShortcuts, hk_matchEvent, hk_getBinding,
    hk_isRecording, hk_isTextInput, hk_hasOpenModal, hk_renderPreferencesUI
} from './hotkeys.js';
import {
    da_initBindings, da_syncBarUi, da_syncRealZBarUi, da_updateHover, da_clearHover,
    da_handleRealZHover, da_handleRealZLeave, da_handleRealZClick, da_notifyGeneratorRefresh
} from './depth_audit.js';
import { uc_initUpdateChecker } from './update_checker.js';

// Toggle UI visibility based on whether project is loaded
function updateUIState() {
    const hasProject = !!state.tmpData;

    // Get elements
    const topBarControls = document.getElementById('topBarControls');
    const toolProperties = document.getElementById('toolProperties');
    const headerToolProperties = document.getElementById('headerToolProperties');
    const panelRight = document.querySelector('.panel-right');
    const toolsBar = document.getElementById('toolsBar');
    const statusBar = document.querySelector('.status-bar');

    // Toggle visibility
    if (topBarControls) {
        topBarControls.style.display = hasProject ? 'flex' : 'none';
    }
    if (panelRight) {
        panelRight.style.display = hasProject ? 'flex' : 'none';
    }
    const panelLeft = document.querySelector('.panel-left') || elements.panelLeft;
    if (panelLeft) {
        panelLeft.style.display = hasProject ? 'flex' : 'none';
    }
    if (toolProperties) toolProperties.style.display = 'none';
    if (headerToolProperties) headerToolProperties.style.display = 'none';
    if (elements.btnToggleTileTable) elements.btnToggleTileTable.disabled = !hasProject;
    if (elements.selVisualMode) {
        elements.selVisualMode.disabled = !hasProject;
        elements.selVisualMode.value = state.visualMode || 'normal';
    }

    // Update menu state (enabled/disabled actions)
    updateMenuState(hasProject);
    
    // Check for mismatches in current project
    if (hasProject) {
        updateMismatchNotification();
    }

    // Update tabs visual state
    if (window.renderTabs) window.renderTabs();
    if (window.renderTabList) window.renderTabList();

    // Disable Undo/Redo if no more history steps
    if (elements.btnUndo) {
        elements.btnUndo.disabled = (state.historyPtr <= 0);
        elements.btnUndo.classList.toggle('disabled', state.historyPtr <= 0);
    }
    if (elements.btnRedo) {
        elements.btnRedo.disabled = (state.historyPtr >= state.history.length - 1);
        elements.btnRedo.classList.toggle('disabled', state.historyPtr >= state.history.length - 1);
    }
}


function init() {
    window.updateUIState = updateUIState;
    window.undo = undo;
    window.redo = redo;
    try {
        initTabs(); // Initialize Chrome-like tabs
        console.log("TRACE: init started");

        initLanguageSelector(); // Init translations

        // Refresh UI when language changes (for dynamically rendered components)
        window.addEventListener('languagechange', () => {
            updateTilesList();
            renderPalette();
            updateUIState();
            da_syncBarUi();
            da_syncRealZBarUi();
            da_notifyGeneratorRefresh();
            if (typeof refreshPalettesMenuDynamic === 'function') refreshPalettesMenuDynamic();
            if (typeof hk_syncMenuShortcuts === 'function') hk_syncMenuShortcuts();
            if (typeof hk_renderPreferencesUI === 'function') hk_renderPreferencesUI();
        });
        da_initBindings();
        if (elements.selVisualMode) {
            elements.selVisualMode.onchange = () => {
                state.visualMode = elements.selVisualMode.value || 'normal';
                syncMenuToggles();
                renderCanvas();
                updateTilesList();
            };
        }

        // Initialize Circular Dependencies Hooks
        initHistoryHooks(
            () => { // onRestore callback
                renderCanvas();
                renderOverlay(); // Ensure overlay is rendered on history restore
                if (state.selection) startAnts(); // Refresh ants if selection exists
                if (typeof renderPalette === 'function') renderPalette();
                updateTilesList();
            },
            updateTilesList, startAnts, stopAnts, updateUIState,
            updateTileProperties, updateTileDataTable,
            updateCanvasSize, recomputeWorldBoundsFromState
        );

        console.log("TRACE: Hooks initialized");
        renderPalette();
        console.log("TRACE: Palette rendered");
        setupZoomOptions();
        console.log("TRACE: Zoom options setup");
        setupEventListeners();
        console.log("TRACE: Event listeners setup");
        initMenu();

        console.log("TRACE: Menu initialized");

        initNewTmpDialog();
        initImportTmp(handleConfirmImport);
        initExportTmp();
        console.log("TRACE: project created");

        updateCanvasSize(); // Ensure wrapper is hidden initially
        console.log("TRACE: Canvas size updated");

        setupPaletteMenu();
        console.log("TRACE: Palette Menu initialized");

        // Apply saved startup preferences
        try {
            if (typeof setCnCReloadedMode === 'function') {
                setCnCReloadedMode(isCnCReloadedEnabled());
            }
            if (localStorage.getItem('ate_pref_show_grid') === '1') {
                state.showGrid = true;
                if (!state.gridColor) state.gridColor = 'light';
            }
            if (localStorage.getItem('ate_pref_show_game_grid') === '1') {
                state.showGameGrid = true;
            }
            const startupPal = localStorage.getItem('ate_pref_startup_pal') || 'remember';
            if (startupPal === 'remember') {
                const recentId = getMostRecentPaletteId();
                if (recentId) applyPaletteById(recentId, false);
            } else if (startupPal && startupPal !== 'none') {
                applyPaletteById(startupPal, false);
            }
            if (state.activeTabIndex >= 0 && state.tabs && state.tabs[state.activeTabIndex]) {
                state.saveToTab(state.tabs[state.activeTabIndex]);
            }
        } catch (prefErr) {
            console.warn('[Preferences] Failed to apply startup preferences:', prefErr);
        }

        initRecentFiles();
        console.log("TRACE: Recent Files initialized");
        
        if (typeof initTileContextMenuHandlers === 'function') initTileContextMenuHandlers();
        hk_initHotkeys();
        uc_initUpdateChecker();
        updatePixelGrid();
        syncMenuToggles();

        renderOverlay(); // Initialize selection button states
        updateUIState(); // Set initial state (disabled menus if no project)
        setupColorShiftUIListeners();
        
        setupTooltips(); // Initialize Advanced Tooltips
        setupSubmenusRecursive(); // Initialize Menu Hover logic
        
        console.log("TRACE: init finished");

        // Splash Screen Logic
        setTimeout(() => {
            const splash = document.getElementById('splashScreen');
            if (splash) {
                splash.classList.add('hidden');
                setTimeout(() => splash.remove(), 1000); // Remove from DOM after transition
            }
        }, 1500);

        // PWA File Handling
        if ('launchQueue' in window) {
            window.launchQueue.setConsumer(async (launchParams) => {
                if (!launchParams.files.length) return;
                for (const handle of launchParams.files) {
                    const file = await handle.getFile();
                    if (typeof processSystemFileOpen === 'function') {
                        await processSystemFileOpen(file, handle);
                    }
                }
            });
        }

        // Native CLI argument loading (file association double click / command line)
        if (isNativeApp()) {
            nativeGetCliArgs().then(args => {
                if (args && args.length > 0) {
                    const filePaths = args.filter(a => !a.startsWith('-') && !a.startsWith('/'));
                    if (filePaths.length > 0) {
                        console.log('[Native CLI] Launching with files:', filePaths);
                        openNativePaths(filePaths);
                    }
                }
            }).catch(err => {
                console.warn('[Native CLI] Error reading CLI args:', err);
            });
        }

        // Initialize UI state visibility
        updateUIState();

        // Responsive resize listener
        window.addEventListener('resize', () => {
            updateCanvasSize();
            renderCanvas();
        });

        // Disable native right-click context menu globally, but show custom one for certain areas
        window.addEventListener('contextmenu', (e) => {
            const canvasWrapper = elements.canvasWrapper || document.getElementById('canvasWrapper');
            const tilesList = elements.tilesList || document.getElementById('tilesList');
            const dataTable = document.getElementById('tileDataTablePanel');

            if ((canvasWrapper && canvasWrapper.contains(e.target)) || 
                (tilesList && tilesList.contains(e.target)) || 
                (dataTable && dataTable.contains(e.target))) {
                
                e.preventDefault();

                if (typeof showTileContextMenu === 'function') {
                    showTileContextMenu(e.clientX, e.clientY);
                }
            } else {
                e.preventDefault();
                if (typeof hideTileContextMenu === 'function') hideTileContextMenu();
            }
        });



    } catch (err) {
        console.error("Critical Init Error:", err);
        alert(t('msg_err_init').replace('{{error}}', err.message).replace('{{stack}}', err.stack));
    }
}

// Global logger to catch early errors
window.onerror = function (msg, url, lineNo, columnNo, error) {
    alert(t('msg_err_global').replace('{{error}}', msg).replace('{{url}}', url).replace('{{line}}', lineNo).replace('{{col}}', columnNo));
    return false;
};

window.addEventListener('keydown', (e) => {
    if (e.key === 'Control') state.isCtrlPressed = true;
});
window.addEventListener('keyup', (e) => {
    if (e.key === 'Control') state.isCtrlPressed = false;
});

let isDraggingTiles = false;
let dragTilesMoved = false;
let dragTilesStart = null;
let lastDragTilesPos = null;

function setupEventListeners() {
    // Shortcuts (dispatched through js/hotkeys.js)
    window.addEventListener('keydown', async (e) => {
        if (!e.key) return;
        if (hk_isRecording()) return;
        if (hk_hasOpenModal()) return;
        if (hk_isTextInput(e.target)) return;

        const k = e.key.toLowerCase();
        const ctrl = e.ctrlKey || e.metaKey;

        // Desktop F5 / Ctrl+R protection when unsaved changes exist
        if (isNativeApp() && (e.key === 'F5' || (ctrl && k === 'r'))) {
            const hasUnsaved = state.tabs && state.tabs.some(tb => tb.hasChanges);
            if (hasUnsaved) {
                e.preventDefault();
                console.log('[App] F5/Ctrl+R blocked due to unsaved changes');
                return;
            }
        }

        const matchedAction = hk_matchEvent(e);
        if (matchedAction) {
            const id = matchedAction.id;
            const hasProject = !!state.tmpData;

            if (!matchedAction.allowInEmpty && !hasProject) {
                return;
            }

            // Allow native paste event when Paste Full remains on Ctrl+V
            if (id === 'edit.pasteFull' && hk_getBinding('edit.pasteFull') === 'Ctrl+V') {
                return;
            }

            e.preventDefault();

            switch (id) {
                case 'file.new':
                    openNewTmpDialog();
                    return;
                case 'file.open': {
                    const btnOpen = document.getElementById('menuOpen');
                    if (btnOpen) btnOpen.click();
                    else openOpenTmpDialog();
                    return;
                }
                case 'file.save':
                    if (typeof handleSaveTmp === 'function') handleSaveTmp();
                    return;
                case 'file.saveAs':
                    if (typeof handleExportTmp === 'function') handleExportTmp();
                    return;
                case 'file.saveAll':
                    if (typeof handleSaveAll === 'function') handleSaveAll();
                    return;
                case 'file.closeTab':
                    if (typeof closeTab === 'function') closeTab(state.activeTabIndex);
                    return;
                case 'file.nextTab':
                    if (state.tabs && state.tabs.length > 1) {
                        switchTab((state.activeTabIndex + 1) % state.tabs.length);
                    }
                    return;
                case 'file.prevTab':
                    if (state.tabs && state.tabs.length > 1) {
                        switchTab((state.activeTabIndex - 1 + state.tabs.length) % state.tabs.length);
                    }
                    return;

                case 'edit.undo':
                    undo();
                    return;
                case 'edit.redo':
                    redo();
                    return;
                case 'edit.cut':
                    cutSelectedTiles();
                    return;
                case 'edit.copyFull':
                    copySelectedTiles('full');
                    return;
                case 'edit.pasteFull':
                    pasteTiles(false, 'full', true);
                    return;
                case 'edit.pasteIntoFull':
                    pasteTiles(true, 'full', true);
                    return;
                case 'edit.delete':
                    deleteSelectedTiles();
                    return;

                case 'copy.onlyCell': copySelectedTiles('only_cell'); return;
                case 'copy.onlyExtra': copySelectedTiles('only_extra'); return;
                case 'copy.imgCell': copySelectedTiles('img_cell'); return;
                case 'copy.imgExtra': copySelectedTiles('img_extra'); return;
                case 'copy.imgMerged': copySelectedTiles('img_merged'); return;
                case 'copy.imgTotal': copySelectedTiles('img_total'); return;
                case 'copy.zCell': copySelectedTiles('z_cell'); return;
                case 'copy.zExtra': copySelectedTiles('z_extra'); return;
                case 'copy.zMerged': copySelectedTiles('z_merged'); return;
                case 'copy.zTotal': copySelectedTiles('z_total'); return;

                case 'paste.imgCell': pasteTiles(false, 'img_cell', true); return;
                case 'paste.imgExtra': pasteTiles(false, 'img_extra', true); return;
                case 'paste.imgMerged': pasteTiles(false, 'img_merged', true); return;
                case 'paste.imgTotal': pasteTiles(false, 'img_total', true); return;
                case 'paste.zCell': pasteTiles(false, 'z_cell', true); return;
                case 'paste.zExtra': pasteTiles(false, 'z_extra', true); return;
                case 'paste.zMerged': pasteTiles(false, 'z_merged', true); return;
                case 'paste.zTotal': pasteTiles(false, 'z_total', true); return;

                case 'sel.all': selectAllTiles(); return;
                case 'sel.deselect': deselectAllTiles(); return;
                case 'sel.invert': invertTileSelection(); return;
                case 'sel.zoomTo': zoomToSelection(); return;

                case 'view.zoomIn': {
                    const b = document.getElementById('menuZoomIn');
                    if (b) b.click();
                    return;
                }
                case 'view.zoomOut': {
                    const b = document.getElementById('menuZoomOut');
                    if (b) b.click();
                    return;
                }
                case 'view.zoom100': {
                    const b = document.getElementById('menuZoom100');
                    if (b) b.click();
                    return;
                }
                case 'view.toggleGrid':
                    state.showGrid = !state.showGrid;
                    if (state.showGrid && !state.gridColor) state.gridColor = 'light';
                    updatePixelGrid();
                    syncMenuToggles();
                    return;
                case 'view.gridLight':
                    if (state.showGrid && state.gridColor === 'light') {
                        state.showGrid = false;
                    } else {
                        state.showGrid = true;
                        state.gridColor = 'light';
                    }
                    updatePixelGrid();
                    syncMenuToggles();
                    return;
                case 'view.gridDark':
                    if (state.showGrid && state.gridColor === 'dark') {
                        state.showGrid = false;
                    } else {
                        state.showGrid = true;
                        state.gridColor = 'dark';
                    }
                    updatePixelGrid();
                    syncMenuToggles();
                    return;
                case 'view.toggleGameGrid':
                    state.showGameGrid = !state.showGameGrid;
                    recomputeWorldBoundsFromState();
                    renderCanvas();
                    syncMenuToggles();
                    return;
                case 'view.toggleFlatCells': {
                    const b = document.getElementById('menuToggleFlatCells');
                    if (b) b.click();
                    return;
                }
                case 'view.toggleTileTable': {
                    const b = document.getElementById('menuToggleTileTable');
                    if (b) b.click();
                    return;
                }
                case 'view.toggleBackground': {
                    const b = document.getElementById('menuToggleBackground');
                    if (b) b.click();
                    return;
                }

                case 'tiles.moveMode':
                    toggleMoveMode();
                    return;
                case 'tiles.prev':
                    navigateTiles(-1);
                    return;
                case 'tiles.next':
                    navigateTiles(1);
                    return;
            }
        }

        if (k === 'backspace' && state.selection) {
            e.preventDefault();
            fillSelection();
            return;
        }

        // Keyboard Nudge & Tile List Navigation (Arrow Keys)
        if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
            if (state.moveMode && state.selection) {
                e.preventDefault();
                if (!state.isMovingSelection && !state.floatingSelection) {
                    state.isMovingSelection = true;
                    startMovingSelectionPixels();
                    state.isMovingSelection = false;
                }

                if (state.floatingSelection) {
                    const step = e.shiftKey ? 10 : 1;
                    if (k === 'arrowleft') state.floatingSelection.x -= step;
                    if (k === 'arrowright') state.floatingSelection.x += step;
                    if (k === 'arrowup') state.floatingSelection.y -= step;
                    if (k === 'arrowdown') state.floatingSelection.y += step;

                    state.selection.x = state.floatingSelection.x;
                    state.selection.y = state.floatingSelection.y;

                    pushHistory([state.currentTileIdx]);
                    renderCanvas();
                    renderOverlay();
                    updateActiveLayerPreview();
                    try { updateTilesList(); } catch (err) { }
                }
            } else if (!state.moveMode && (k === 'arrowup' || k === 'arrowdown')) {
                e.preventDefault();
                const dir = (k === 'arrowup') ? -1 : 1;
                navigateTiles(dir);
            }
        }
    });


    // Shortcuts
    // Shortcuts
    // elements.btnNew.onclick handled by initNewTmpDialog

    // Generic element guards for toolbar/topbar buttons (some might be hidden/removed)


    // Export Dialog handled via menu_handlers.js now.
    // btnSaveTmp and btnOpenTmp are not in the DOM anymore.

    // Save Dialog Buttons
    if (elements.btnCancelExpTmp) {
        if (elements.btnCancelExpTmp) elements.btnCancelExpTmp.onclick = () => {
            if (elements.exportTmpDialog) elements.exportTmpDialog.close();
        };
    }
    if (elements.btnConfirmExpTmp) {
        if (elements.btnConfirmExpTmp) elements.btnConfirmExpTmp.onclick = handleExportTmp;
    }


    if (elements.fileInTmp) elements.fileInTmp.onchange = async (e) => {
        if (!e.target.files || !e.target.files.length) return;
        const files = Array.from(e.target.files);
        try {
            const filePaths = files.map(f => f.path || null);
            await openFilesBatch(files, null, filePaths);
        } catch (err) {
            console.error("Failed to load TMP batch:", err);
            alert(t('msg_err_load_tmp') ? t('msg_err_load_tmp').replace('{{error}}', err.message) : err.message);
        } finally {
            if (elements.fileInTmp) elements.fileInTmp.value = '';
        }
    };
    
    if (elements.fileInZData) elements.fileInZData.onchange = (e) => {
        const file = e.target.files[0];
        if (file && window._pendingZType && window._pendingZIdx !== undefined) {
            importZData(file, window._pendingZType, window._pendingZIdx);
        }
        e.target.value = ''; // Reset
    };

    if (elements.fileInSurfaceData) elements.fileInSurfaceData.onchange = (e) => {
        const file = e.target.files[0];
        if (file && window._pendingImportIdx !== undefined) {
            importSurfaceData(file, 'base', window._pendingImportIdx);
        }
        e.target.value = ''; // Reset
    };

    if (elements.fileInExtraData) elements.fileInExtraData.onchange = (e) => {
        const file = e.target.files[0];
        if (file && window._pendingImportIdx !== undefined) {
            importSurfaceData(file, 'extra', window._pendingImportIdx);
        }
        e.target.value = ''; // Reset
    };

    if (elements.btnUndo) {
        elements.btnUndo.onclick = (e) => {
            e.stopPropagation();
            undo();
        };
    }
    if (elements.btnRedo) {
        elements.btnRedo.onclick = (e) => {
            e.stopPropagation();
            redo();
        };
    }




    // View Options
    // View Options
    // View Options logic updated to professional brush size control


    // --- TOOLS ---


    /* Removed in TMP Editor
    const btnOpenPreview = document.getElementById('btnOpenPreview');
    if (btnOpenPreview) {
        btnOpenPreview.onclick = () => openPreview();
    }
    */

    // Tool Properties
    // Old brushSize listener removed

    // --- TOOLS ---
    // Drawing tools were removed from the UI in TMP adaptation.
    // Basic interaction for selection/picking remains in ui.js.


    // --- SELECTION & INTERACTION ---
    if (elements.chkFlatCells) {
        elements.chkFlatCells.onchange = (e) => {
            state.flatCells = e.target.checked;
            recomputeWorldBoundsFromState();
            renderCanvas();
        };
    }
    const toggleTileTable = () => {
        const panel = elements.tileDataTablePanel;
        if (!panel) return;
        
        state.showTileTable = !state.showTileTable;
        panel.style.display = state.showTileTable ? 'flex' : 'none';
        
        if (elements.btnToggleTileTable) elements.btnToggleTileTable.classList.toggle('active', state.showTileTable);
        if (elements.chkMenuTileTable) elements.chkMenuTileTable.checked = state.showTileTable;
        
        if (state.showTileTable) updateTileDataTable();
    };

    if (elements.btnToggleTileTable) elements.btnToggleTileTable.onclick = toggleTileTable;
    if (elements.menuToggleTileTable) elements.menuToggleTileTable.onclick = toggleTileTable;
    if (elements.chkBondSelection) {
        elements.chkBondSelection.onchange = (e) => {
            const nowBond = e.target.checked;
            const wasBond = state.bondSelection;
            state.bondSelection = nowBond;

            if (!nowBond && wasBond) {
                // Switching Bond → Unbond: populate subSelection from the current tileSelection
                // so the selection is preserved visually in decoupled mode.
                state.subSelection.clear();
                Array.from(state.tileSelection).forEach(idx => {
                    const numIdx = parseInt(idx, 10);
                    state.subSelection.add(`${numIdx}_base`);
                    const tile = state.tiles[numIdx];
                    if (tile && tile.tileHeader && tile.tileHeader.has_extra_data && tile.extraImageData) {
                        state.subSelection.add(`${numIdx}_extra`);
                    }
                    state.currentTileKey = `${numIdx}_base`;
                });
            } else if (nowBond && !wasBond) {
                // Switching Unbond → Bond: rebuild tileSelection from subSelection
                state.tileSelection.clear();
                Array.from(state.subSelection).forEach(k => {
                    const pid = parseInt(k.split('_')[0], 10);
                    if (!isNaN(pid)) state.tileSelection.add(pid);
                });
                state.subSelection.clear();
                state.currentTileKey = null;
                if (state.tileSelection.size > 0) {
                    state.currentTileIdx = Array.from(state.tileSelection)[0];
                }
            }

            updateTilesList();
            renderCanvas();
            updateExtraBtnState();
        };
    }




    // --- SELECTION & INTERACTION ---
    // Core selection logic is maintained in ui.js via context menus or automatic tools.

    // Canvas Interaction
    const scArea = elements.canvasScrollArea;
    let sprayInterval = null;

    const stopSpraying = () => {
        if (sprayInterval) {
            clearInterval(sprayInterval);
            sprayInterval = null;
        }
    };

    window.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return; // Only handle Left Clicks for workspace tools/selection
        
        const workspace = elements.canvasScrollArea || elements.canvasArea;
        if (!workspace) return;

        // Broad detection: Is the click anywhere in the center panel area?
        if (!workspace.contains(e.target)) return;

        // Ignore UI components specifically
        if (e.target.closest('.toolbar-horizontal') || e.target.closest('.panel-header') || e.target.closest('button') || e.target.closest('select') || e.target.closest('input')) {
            return;
        }

        // Avoid blocking scrollbar clicks
        if (e.target === elements.canvasScrollArea) {
            if (e.offsetX > e.target.clientWidth || e.offsetY > e.target.clientHeight) {
                return;
            }
        }

        const { x, y } = getPos(e);
        e.preventDefault(); // Prevent text selection/native dragging

        if (state.visualMode === 'real_zdata' && da_handleRealZClick(x, y)) {
            return;
        }

        if (state.moveMode && state.tileSelection.size > 0) {
            const hitIdx = pickTileIndexAt(x, y);
            if (hitIdx !== -1 && state.tileSelection.has(hitIdx)) {
                isDraggingTiles = true;
                dragTilesMoved = false;
                dragTilesStart = { x, y };
                lastDragTilesPos = { x, y };
                return;
            }
        }

        // 2. Move Selection Logic

        // Feature: Auto-select entire layer if calling Move without selection
        if (activeTool === 'movePixels' && !state.selection) {
            const frame = state.tiles[state.currentTileIdx];
            if (frame) {
                state.selection = {
                    type: 'rect',
                    x: 0, y: 0, w: frame.width, h: frame.height
                };
                // We don't need renderCanvas here necessarily as startMoving will handle preview
            }
        }

        // Handle scaling/rotation check
        if (activeTool === 'movePixels' && state.selection && !state.isMovingSelection) {
            const handleIdx = getSelectionHandleAt(x, y, state.selection, state.zoom);
            if (handleIdx !== null) {
                if (!state.floatingSelection) {
                    startMovingSelectionPixels();
                }
                if (state.floatingSelection) {
                    if (handleIdx === 8) {
                        state.isRotatingSelection = true;
                        const s = state.selection;
                        const cx = s.x + s.w / 2;
                        const cy = s.y + s.h / 2;
                        state.rotationStartAngle = Math.atan2(y - cy, x - cx);
                        state.rotationBaseAngle = 0; // Start fresh for this drag
                    } else {
                        state.isScalingSelection = true;
                        state.scaleHandleIdx = handleIdx;
                    }

                    state.dragStart = { x, y };
                    state.dragStartFloating = {
                        x: state.floatingSelection.x,
                        y: state.floatingSelection.y,
                        w: state.floatingSelection.w,
                        h: state.floatingSelection.h
                    };
                    setIsDrawing(true);
                    return;
                }
            }
        }

        if ((activeTool === 'movePixels' || activeTool === 'moveSelectionArea') && state.selection) {
            if (activeTool === 'movePixels' && !state.floatingSelection) {
                startMovingSelectionPixels();
            }
            if (activeTool === 'movePixels') {
                // Crash Fix: Ensure floatingSelection exists (it might fail if layer is hidden)
                if (state.floatingSelection) {
                    state.isMovingSelection = true;
                    state.dragStartFloating = { x: state.floatingSelection.x, y: state.floatingSelection.y };
                }
            } else { // This else is for activeTool === 'moveSelectionArea'
                state.isMovingSelectionArea = true;
                state.dragStartFloating = { x: state.selection.x, y: state.selection.y };
            }

            state.dragStart = { x, y };
            setIsDrawing(true);
            setLastPos({ x, y });
            return;
        }

        setIsDrawing(true);
        setLastPos({ x, y });
        state.currentX = x;
        state.currentY = y;
        if (!activeTool) {
            return;
        }

        if (activeTool === 'picker') {
            const idx = pickColor(x, y, e.ctrlKey);
            setIsDrawing(false);
            // Default Picker behavior (Primary Color)
            return;
        }

        // --- TMP CELL SELECTION (MARQUEE) ---
        if (activeTool === 'select' || !activeTool) {
            state.isSelecting = true;
            state.startSel = { x, y };
            state.ctrlHeld = e.ctrlKey;
            state.shiftHeld = e.shiftKey;
            renderOverlay();
        }
    });

    window.addEventListener('mousemove', (e) => {
        // Optimization: Skip if mouse is NOT over the workspace area
        const scArea = elements.canvasScrollArea;
        const isOverWorkspace = scArea && (e.target === scArea || scArea.contains(e.target));
        
        // Forbid calculation if over UI elements specifically
        const isOverUI = e.target.closest('.toolbar-horizontal, .panel-header, button, select, input, .properties-panel, .ui-tooltip, #topBar, .status-bar, #tileDataTablePanel, #panelRight, #panelLeft');

        if (!isOverWorkspace || isOverUI) {
            if (elements.coordsDisplay) elements.coordsDisplay.innerText = "";
            da_clearHover();
            da_handleRealZLeave();
            const tooltip = document.getElementById('uiTooltip');
            // Hide specific Game Grid tooltip if visible
            if (tooltip && tooltip.classList.contains('active')) {
                tooltip.classList.remove('active');
                tooltip.style.display = 'none';
            }
            return;
        }


        const { x, y } = getPos(e);
        if (state.isSelecting) {
            renderOverlay(x, y, activeTool, state.startSel);
        }

        if (elements.coordsDisplay) {
            const viewBounds = state.viewBounds || state.worldBounds || { minX: 0, minY: 0 };
            const halfCx = state.cx / 2;
            const halfCy = state.cy / 2;
            const absX = x + viewBounds.minX;
            const absY = y + viewBounds.minY;
            
            // Try ground projection for coordinates
            const hitTile = findTileAt(x, y);
            const elevation = hitTile ? (hitTile.tileHeader.height * halfCy) : 0;
            
            const wx = Math.round(absX - halfCx);
            const wy = Math.round(absY + elevation);
            elements.coordsDisplay.innerText = `${wx}, ${wy}`;
        }
        state.currentX = x;
        state.currentY = y;
        if (state.visualMode === 'depth_audit') {
            da_updateHover(x, y);
        } else if (state.visualMode === 'real_zdata') {
            da_handleRealZHover(x, y);
        }

        const tooltip = document.getElementById('uiTooltip');
        
        // Game Grid Tooltip
        if (state.showGameGrid && activeTool !== 'picker') {
            const cx = state.cx;
            const cy = state.cy;
            const halfCx = cx / 2;
            const halfCy = cy / 2;
            
            // Try Hit-test first to get actual tile coordinates if we're over a tile
            const hitTile = findTileAt(x, y);
            let finalX, finalY;
            
            if (hitTile) {
                // Return its technical base coordinates from header
                finalX = Math.round(hitTile.tileHeader.x);
                finalY = Math.round(hitTile.tileHeader.y);
            } else {
                // Calculate ground projection relative to origin
                const viewBounds = state.viewBounds || state.worldBounds || { minX: 0, minY: 0 };
                const absX = x + viewBounds.minX - halfCx;
                const absY = y + viewBounds.minY;
                
                const gx = Math.floor((absY / halfCy + absX / halfCx) / 2);
                const gy = Math.floor((absY / halfCy - absX / halfCx) / 2);
                
                finalX = Math.round(halfCx * (gx - gy));
                finalY = Math.round(halfCy * (gx + gy));
            }
            
            if (tooltip) {
                tooltip.innerHTML = `
                    <div style="font-size:11px; color:#00ffaa; font-weight:bold; padding:2px 4px;">POS: ${finalX}, ${finalY}</div>
                `;
                tooltip.style.left = (e.clientX + 15) + 'px';
                tooltip.style.top = (e.clientY + 15) + 'px';
                tooltip.classList.add('active');
                tooltip.style.display = 'block';
            }
        }

        // Picker Tool Feedback: Show tooltip and highlight palette cell
        if (activeTool === 'picker') {
            const frame = state.tiles[state.currentTileIdx];
            if (frame) {
                let foundIdx = null;
                const activeLayer = getActiveLayer();

                if (activeLayer && activeLayer.visible && x >= 0 && x < activeLayer.width && y >= 0 && y < activeLayer.height) {
                    const idx = activeLayer.data[y * activeLayer.width + x];
                    if (idx !== TRANSPARENT_COLOR) {
                        foundIdx = idx;
                    }
                }

                if (foundIdx !== null) {
                    const c = state.palette[foundIdx];
                    if (tooltip && c) {
                        tooltip.innerHTML = `<div class="tooltip-index">${foundIdx}</div><div class="tooltip-rgb">${t('tt_rgb')}: ${c.r}, ${c.g}, ${c.b}</div>`;
                        tooltip.style.left = (e.clientX + 15) + 'px';
                        tooltip.style.top = (e.clientY + 15) + 'px';
                        tooltip.classList.add('active');
                        tooltip.style.display = 'block';
                    }
                    document.querySelectorAll('.pal-cell').forEach(cell => {
                        cell.classList.toggle('picker-highlight', parseInt(cell.dataset.idx) === foundIdx);
                    });
                } else {
                    if (!state.showGameGrid) {
                        if (tooltip) {
                            tooltip.classList.remove('active');
                            tooltip.style.display = 'none';
                        }
                    }
                    document.querySelectorAll('.pal-cell').forEach(cell => cell.classList.remove('picker-highlight'));
                }
            }
        } else if (!state.showGameGrid) {
            if (tooltip) {
                tooltip.classList.remove('active');
                tooltip.style.display = 'none';
            }
            document.querySelectorAll('.pal-cell').forEach(cell => cell.classList.remove('picker-highlight'));
        }

        // Drawing/Selection disabled in TMP Editor
        // renderOverlay(x, y, activeTool, null);

        if (isDraggingTiles) {
            const dx = x - lastDragTilesPos.x;
            const dy = y - lastDragTilesPos.y;
            if (dx !== 0 || dy !== 0) {
                dragTilesMoved = true;
                if (state.bondSelection) {
                    const selected = Array.from(state.tileSelection);
                    for (const idx of selected) {
                        moveTileBy(idx, dx, dy, true);
                    }
                } else {
                    for (const key of state.subSelection) {
                        const [idxStr, subType] = key.split('_');
                        const idx = parseInt(idxStr);
                        if (subType === 'base') {
                            moveTileBy(idx, dx, dy, false);
                        } else if (subType === 'extra') {
                            moveExtraBy(idx, dx, dy);
                        }
                    }
                }
                lastDragTilesPos = { x, y };
                recomputeWorldBoundsFromState();
                renderCanvas();
                updateTileProperties();
            }
            return;
        }
    });

    const workspace = elements.canvasScrollArea || elements.canvasArea;
    if (workspace) {
        workspace.addEventListener('mousedown', (e) => {
            if (e.target !== elements.mainCanvas && e.target !== elements.overlayCanvas && e.target !== workspace && e.target !== elements.canvasWrapper && e.target !== elements.pixelGridOverlay && e.target.id !== 'canvasResizePreview' && e.target.tagName !== 'CANVAS' && e.target !== elements.canvasArea) {
                return; // Clicking on dialogs or scrollbars
            }
            document.querySelectorAll('.pal-cell').forEach(cell => cell.classList.remove('picker-highlight'));
        });
        workspace.addEventListener('mouseleave', () => {
            const tooltip = document.getElementById('uiTooltip');
            if (tooltip) {
                tooltip.classList.remove('active');
                tooltip.style.display = 'none';
            }
            // Clear pixel coordinates when leaving the canvas area
            if (elements.coordsDisplay) elements.coordsDisplay.innerText = '';
            da_clearHover();
            da_handleRealZLeave();
            document.querySelectorAll('.pal-cell').forEach(cell => cell.classList.remove('picker-highlight'));
        });
    }

    window.onmouseup = (e) => {
        stopSpraying();

        const { x, y } = getPos(e);
        state.currentX = x;
        state.currentY = y;

        if (isDraggingTiles) {
            const didMove = dragTilesMoved;
            isDraggingTiles = false;
            dragTilesMoved = false;
            dragTilesStart = null;
            lastDragTilesPos = null;
            if (didMove) {
                pushHistory('all');
                updateTileDataTable();
                updateTilesList();
            }
            return;
        }

        if (!isDrawing) return;

        // Handle Moving Selection (Pixels or Area), Scaling or Rotating
        if (state.isMovingSelection || state.isMovingSelectionArea || state.isScalingSelection || state.isRotatingSelection) {
            let hasChanged = false;

            // Check if actual movement/scaling/rotating occurred
            if (state.isScalingSelection || state.isRotatingSelection) {
                hasChanged = true;
            } else if ((state.isMovingSelection || state.isMovingSelectionArea) && state.dragStartFloating && state.selection) {
                if (state.selection.x !== state.dragStartFloating.x || state.selection.y !== state.dragStartFloating.y) {
                    hasChanged = true;
                }
            }

            if (state.isRotatingSelection && state.floatingSelection) {
                // Commit the rotation to originalData so future scales/rotates build on this
                const fs = state.floatingSelection;
                fs.originalData = new Uint8Array(fs.data);
                fs.originalW = fs.w;
                fs.originalH = fs.h;
                if (fs.maskData) {
                    fs.originalMaskData = new Uint8Array(fs.maskData);
                }
            } else if (state.isScalingSelection && state.floatingSelection) {
                // Commit scale to originalData
                const fs = state.floatingSelection;
                fs.originalData = new Uint8Array(fs.data);
                fs.originalW = fs.w;
                fs.originalH = fs.h;
                if (fs.maskData) {
                    fs.originalMaskData = new Uint8Array(fs.maskData);
                }
            }

            state.isMovingSelection = false;
            state.isMovingSelectionArea = false;
            state.isScalingSelection = false;
            state.isRotatingSelection = false;
            state.scaleHandleIdx = null;
            state.rotationStartAngle = 0;
            state.rotationBaseAngle = 0;
            state.dragStart = null;
            state.dragStartFloating = null;
            setIsDrawing(false);
            if (hasChanged) {
                pushHistory(); // Capture the new position, scale, or rotation
            }
            updateTilesList();
            updateTilesList();
            return;
        }

        if (!isDrawing) return;

        // Handle Finishing Selection (Rectangle or Lasso)
        if (state.isSelecting) {
            state.isSelecting = false;
            const { x, y } = getPos(e);

            if (activeTool === 'select') {
                const sx = state.startSel.x;
                const sy = state.startSel.y;
                const w = x - sx;
                const h = y - sy;
                const wasCtrlHeld = state.ctrlHeld;
                state.ctrlHeld = false; // Reset

                // Threshold to differentiate between click and marquee
                const dist = Math.sqrt(w * w + h * h);
                if (dist < 4) {
                    selectTileAt(sx, sy, wasCtrlHeld, state.shiftHeld);
                } else {
                    selectTilesInRect(sx, sy, x, y, wasCtrlHeld);
                }

                state.isSelecting = false;
                state.startSel = null;
                renderOverlay();

            } else if (activeTool === 'lasso') {
                const wasCtrlHeld = state.ctrlHeld;
                state.ctrlHeld = false;

                if (state.startSel.length < 3) {
                    if (wasCtrlHeld && state.startSel.length === 1) {
                        const { x, y } = state.startSel[0];
                        togglePixelSelection(x, y);
                        if (state.selection) startAnts();
                        renderCanvas();
                        return;
                    }

                    const points = state.startSel;
                    const w = state.canvasW;
                    const h = state.canvasH;
                    const pixels = new Set();
                    for (let i = 0; i < points.length; i++) {
                        const p1 = points[i];
                        const p2 = points[(i + 1) % points.length];
                        const line = bresenham(p1.x, p1.y, p2.x, p2.y);
                        line.forEach(p => pixels.add(p.y * w + p.x));
                    }

                    if (pixels.size === 0) {
                        state.selection = null;
                        stopAnts();
                        renderCanvas();
                        renderOverlay();
                        return;
                    }

                    let minX = w, maxX = -1, minY = h, maxY = -1;
                    pixels.forEach(idx => {
                        const x = idx % w;
                        const y = Math.floor(idx / w);
                        if (x < minX) minX = x; if (x > maxX) maxX = x;
                        if (y < minY) minY = y; if (y > maxY) maxY = y;
                    });

                    const rw = maxX - minX + 1;
                    const rh = maxY - minY + 1;
                    const maskData = new Uint8Array(rw * rh);
                    pixels.forEach(idx => {
                        const x = idx % w;
                        const y = Math.floor(idx / w);
                        maskData[(y - minY) * rw + (x - minX)] = 1;
                    });

                    const newSel = { type: 'mask', x: minX, y: minY, w: rw, h: rh, maskData };
                    const effectiveMode = wasCtrlHeld ? 'add' : state.selectionMode;

                    if (effectiveMode === 'new' || !state.selection) {
                        state.selection = newSel;
                    } else {
                        state.selection = combineSelection(state.selection, newSel, effectiveMode);
                    }

                    startAnts();
                    renderCanvas();
                    renderOverlay();
                    state.startSel = null;
                    return;
                }

                const originalMode = state.selectionMode;
                if (wasCtrlHeld) state.selectionMode = 'add';
                finishLassoSelection();
                if (wasCtrlHeld) state.selectionMode = originalMode;

                if (state.selection) startAnts();
                renderCanvas();
                renderOverlay();
            }
            state.startSel = null;
            setIsDrawing(false);
            return;
        }

        // Update sidebar thumbnails if something was drawn
        // Use a local flag or check before resetting state
        // Update sidebar thumbnails if something was drawn
        if (isDrawing) {
            try { updateTilesList(); } catch (e) { console.error("Layers update failed", e); }
            try { updateTilesList(); } catch (e) { console.error("Frames list update failed", e); }
        }
        setIsDrawing(false);
        updateUIState();
    };

    // Frames controls
    // Tiles Controls
    if (elements.btnAddTile) elements.btnAddTile.onclick = () => addTile();
    if (elements.btnNewExtra) elements.btnNewExtra.onclick = () => createExtraDataForSelected();
    if (elements.btnDuplicateTile) elements.btnDuplicateTile.onclick = () => {
        const selected = Array.from(state.tileSelection).sort((a, b) => a - b);
        if (selected.length === 0) return;
        const newTiles = [];
        for (const idx of selected) {
            const tile = state.tiles[idx];
            if (!tile) continue;
            newTiles.push({
                ...tile,
                id: generateId(),
                tileHeader: tile.tileHeader ? { ...tile.tileHeader } : null,
                data: tile.data ? new Uint8Array(tile.data) : null,
                zData: tile.zData ? new Uint8Array(tile.zData) : null,
                extraImageData: tile.extraImageData ? new Uint8Array(tile.extraImageData) : null,
                extraZData: tile.extraZData ? new Uint8Array(tile.extraZData) : null,
                damagedData: tile.damagedData ? new Uint8Array(tile.damagedData) : null,
                _v: (tile._v || 0) + 1
            });
        }
        if (newTiles.length === 0) return;
        const insertAt = selected[selected.length - 1] + 1;
        state.tiles.splice(insertAt, 0, ...newTiles);

        // Update selection to new tiles
        state.tileSelection.clear();
        for (let i = 0; i < newTiles.length; i++) state.tileSelection.add(insertAt + i);
        state.currentTileIdx = insertAt;

        pushHistory('all');
        updateTilesList();
        renderCanvas();
    };
    if (elements.btnDeleteTile) elements.btnDeleteTile.onclick = () => deleteSelectedTiles();
    if (elements.btnMoveTilesUp) elements.btnMoveTilesUp.onclick = () => moveSelectedTilesUp();
    if (elements.btnMoveTilesDown) elements.btnMoveTilesDown.onclick = () => moveSelectedTilesDown();

    // Play button removed

    // Clear overlay on mouse out
    if (elements.canvasArea) {
        if (elements.canvasArea) elements.canvasArea.addEventListener('mouseout', () => {
            stopSpraying();
            renderOverlay(undefined, undefined, null, null);
        });
    }

    window.addEventListener('blur', stopSpraying);

    // --- SIDE PANEL EXTRA TOGGLE ---
    // --- GLOBAL TOOLTIP SYSTEM ---
    // `#pixelTooltip` logic was here, removed to unify with `ui.js` system.

    // --- SIDE PANEL EXTRA TOGGLE ---


    // --- ZOOM CONTROLS ---
    // Selection Tools actions



    if (elements.btnZoomMinus) {
        setupAutoRepeat(elements.btnZoomMinus, (ev) => {
            let val = parseInt(elements.inpZoom.value);
            if (ev && ev.ctrlKey) {
                val = val - 5;
            } else {
                if (val <= 100) val = 50;
                else val = Math.ceil(val / 100) * 100 - 100;
            }
            const min = parseInt(elements.inpZoom.min || 50);
            if (elements.inpZoom) elements.inpZoom.value = Math.max(min, val);
            if (elements.inpZoom) elements.inpZoom.dispatchEvent(new Event('input'));
        });
    }

    if (elements.btnZoomPlus) {
        setupAutoRepeat(elements.btnZoomPlus, (ev) => {
            let val = parseInt(elements.inpZoom.value);
            if (ev && ev.ctrlKey) {
                val = val + 5;
            } else {
                if (val < 100) val = 100;
                else val = Math.floor(val / 100) * 100 + 100;
            }
            const max = parseInt(elements.inpZoom.max || 5000);
            if (elements.inpZoom) elements.inpZoom.value = Math.min(max, val);
            if (elements.inpZoom) elements.inpZoom.dispatchEvent(new Event('input'));
        });
    }

    if (elements.btnToggleGrid) {
        if (elements.btnToggleGrid) elements.btnToggleGrid.onclick = () => {
            state.showGrid = !state.showGrid;
            elements.btnToggleGrid.classList.toggle('active', state.showGrid);
            updatePixelGrid();
        };
        // Initial sync
        elements.btnToggleGrid.classList.toggle('active', state.showGrid);
    }

    // Toggle Background
    const btnToggleBg = document.getElementById('btnToggleBg');
    if (btnToggleBg) {
        btnToggleBg.onclick = () => {
            state.showBackground = !state.showBackground;
            btnToggleBg.classList.toggle('active', state.showBackground);
            renderCanvas();
        };
        // Initial sync
        btnToggleBg.classList.toggle('active', state.showBackground);
    }

    // Game Grid (Automated TS/RA2)
    const btnToggleGameGrid = document.getElementById('btnToggleGameGrid');
    if (btnToggleGameGrid) {
        btnToggleGameGrid.onclick = () => {
             state.showGameGrid = !state.showGameGrid;
             recomputeWorldBoundsFromState(); // Force dimension update for background and grid
             renderCanvas();
             syncMenuToggles();
        };
    }
}

function parseColorRef(str) {
    if (!str) return null;
    str = str.trim();
    // Index? Ensure it's ONLY a number
    if (/^\d+$/.test(str)) {
        const idx = parseInt(str);
        if (idx >= 0 && idx <= 255) {
            const c = state.palette[idx];
            if (c) return { r: c.r, g: c.g, b: c.b, idx: idx };
            // Even if color is null in palette, we might allow the index? 
            // Better to return the index.
            return { r: 0, g: 0, b: 0, idx: idx };
        }
    }
    return null;
}


function handleConfirmImport(impTmpData, impTmpPalette, paletteSelectedManually, paletteNodeId) {
    if (!impTmpData) return;

    // Synchronize Palette
    if (impTmpPalette) {
        state.palette = impTmpPalette.map(c => c ? { ...c } : null);
        state.paletteVersion++;
        renderPalette();
    }

    if (paletteSelectedManually) {
        state.paletteSelectedManually = true;
    }

    // Track palette ID so it survives dialog reopens
    if (paletteNodeId) {
        setActivePaletteId(paletteNodeId);
    }

    // Bind native filePath or web fileHandle BEFORE loading data and updating tab name
    const activeTab = (state.activeTabIndex >= 0 && state.tabs && state.tabs[state.activeTabIndex]) ? state.tabs[state.activeTabIndex] : null;
    const resolvedPath = (impTmpData && impTmpData.filePath) || window._lastTmpFilePath;
    if (resolvedPath) {
        state.filePath = resolvedPath;
        state.fileHandle = null;
        window._lastTmpFilePath = resolvedPath;
        if (activeTab) {
            activeTab.filePath = resolvedPath;
            activeTab.fileHandle = null;
            activeTab.isNewProject = false;
        }
        if (impTmpData.filename) {
            saveRecentFile(impTmpData.filename, resolvedPath);
        }
        if (isNativeApp()) {
            nativeGetFileModifiedTime(resolvedPath).then(mtime => {
                state.fileLastModified = mtime;
                if (activeTab) activeTab.fileLastModified = mtime;
            }).catch(() => {});
        }
    } else if (window._lastTmpFileHandle) {
        state.fileHandle = window._lastTmpFileHandle;
        state.filePath = null;
        if (activeTab) {
            activeTab.fileHandle = window._lastTmpFileHandle;
            activeTab.filePath = null;
            activeTab.isNewProject = false;
        }
        if (impTmpData.filename) {
            saveRecentFile(impTmpData.filename, window._lastTmpFileHandle);
        }
    }

    // Load TMP data via native loader
    loadTmpData(impTmpData, impTmpData.filename || '', true);
    if (resolvedPath && state.tmpData) {
        state.tmpData.filePath = resolvedPath;
    }

    // Update Tab Name
    if (impTmpData.filename) {
        updateCurrentTabName(impTmpData.filename, false);
    }

    // Update UI and reset history for fresh open
    resetHistoryForFreshOpen();

    // Update UI element visibility
    updateUIState();
}

async function openNewTmpDialog() {
    const dialog = document.getElementById('newTmpDialog');
    if (!dialog) return;

    // If there ARE changes, ask first
    if (state.hasChanges && state.tmpData) {
        const confirmed = await showConfirm(t('dlg_confirm_title'), t('msg_confirm_close_tab') || "Are you sure? Any unsaved changes will be lost.");
        if (!confirmed) return;
    }

    // Pre-select active palette if one is loaded; otherwise reset to default
    const activeId = getActivePaletteId();
    if (activeId) {
        const lib = getLib();
        const node = findNodeById(lib.custom, activeId);
        if (node && node.b64) {
            const buf = base64ToBuffer(node.b64);
            const palArray = parsePaletteBuffer(buf);
            window.tempNewTmpPalette = palArray;
            window._tempNewTmpPaletteId = activeId;

            updatePaletteSelectorUI('menuItemNewPalettes', node);

            const info = document.getElementById('newTmpPalInfo');
            if (info) info.innerText = t('lbl_selected_item').replace('{name}', node.name);

            if (typeof renderPaletteSimple === 'function') {
                renderPaletteSimple(palArray, document.getElementById('newTmpPalPreview'));
            }

            const btnCreate = document.getElementById('btnCreateNewTmp');
            if (btnCreate) {
                btnCreate.disabled = false;
                btnCreate.removeAttribute('disabled');
                btnCreate.style.opacity = '1';
                btnCreate.style.cursor = 'pointer';
                btnCreate.style.pointerEvents = 'auto';
            }
        }
    } else {
        // No active palette — reset to default
        window.tempNewTmpPalette = null;
        window._tempNewTmpPaletteId = null;
        const btnCreate = document.getElementById('btnCreateNewTmp');
        if (btnCreate) {
            btnCreate.disabled = true;
            btnCreate.setAttribute('disabled', 'true');
        }
        const info = document.getElementById('newTmpPalInfo');
        if (info) info.innerText = (t('btn_select_palette') || 'SELECT PALETTE') + '...';
        const previewGrid = document.getElementById('newTmpPalPreview');
        if (previewGrid) {
            previewGrid.innerHTML = '';
            for (let i = 0; i < 256; i++) {
                const d = document.createElement('div');
                d.className = 'pal-cell ' + (i % 2 === 0 ? 'empty-p1' : 'empty-p2');
                previewGrid.appendChild(d);
            }
        }

        const el = document.getElementById('menuItemNewPalettes');
        if (el) {
            const btn = el.querySelector('.menu-btn');
            if (btn) {
                let iconContainer = btn.querySelector('.menu-icon');
                if (iconContainer) iconContainer.innerText = '🎨';
                const nameSpan = btn.querySelector('span:not(.menu-icon):not(.arrow)');
                if (nameSpan) {
                    nameSpan.innerText = t('btn_select_palette') || 'SELECT PALETTE';
                    nameSpan.setAttribute('data-i18n', 'btn_select_palette');
                }
            }
        }
    }

    if (typeof window.validateNewTmpDialog === 'function') {
        window.validateNewTmpDialog();
    }

    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
}

async function openOpenTmpDialog() {
    const dialog = document.getElementById('importTmpDialog');
    if (!dialog) return;

    // If there ARE changes, ask first
    if (state.hasChanges && state.tmpData) {
        const confirmed = await showConfirm(t('dlg_confirm_title'), t('msg_confirm_close_tab') || "Are you sure? Any unsaved changes will be lost.");
        if (!confirmed) return;
    }

    if (typeof resetImportState === 'function') resetImportState();
    if (typeof syncImporterPalette === 'function') syncImporterPalette(state.palette);

    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
}

function initNewTmpDialog() {
    const dialog = document.getElementById('newTmpDialog');
    const btnCancel = document.getElementById('btnCancelNewTmp');
    const btnCreate = document.getElementById('btnCreateNewTmp');

    if (!dialog) return;

    const close = () => {
        if (typeof updateUIState === 'function') updateUIState();
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
    };

    // EXPOSE UTILS FOR CONTEXT MENU
    window._uiUtils = { getPos, pickTileIndexAt, selectTileAt };

    if (btnCancel) btnCancel.onclick = close;

    const customWrap = document.getElementById('newTmpCustomSizeWrap');
    const customWIn = document.getElementById('newTmpCustomW');
    const customHIn = document.getElementById('newTmpCustomH');
    const blocksXIn = document.getElementById('newTmpBlocksX');
    const blocksYIn = document.getElementById('newTmpBlocksY');
    const sizeErrEl = document.getElementById('newTmpSizeError');
    const profileRadios = dialog.querySelectorAll('input[name="newTmpProfile"]');

    const getSelectedNewTmpDims = () => {
        const bx = parseInt(blocksXIn?.value, 10);
        const by = parseInt(blocksYIn?.value, 10);
        const profile = dialog.querySelector('input[name="newTmpProfile"]:checked')?.value || 'ra2';
        let tileW = profile === 'ra2' ? 60 : 48;
        let tileH = profile === 'ra2' ? 30 : 24;
        if (profile === 'custom') {
            tileW = parseInt(customWIn?.value, 10);
            tileH = parseInt(customHIn?.value, 10);
        }
        return { bx, by, profile, tileW, tileH };
    };

    const validateNewTmpDialog = () => {
        const { bx, by, profile, tileW, tileH } = getSelectedNewTmpDims();
        if (customWrap) customWrap.style.display = (profile === 'custom') ? 'block' : 'none';

        let errMsg = '';
        if (!Number.isInteger(bx) || bx < 1 || bx > 512 || !Number.isInteger(by) || by < 1 || by > 512 || (bx * by) > 65536) {
            errMsg = t('err_tmp_canvas_limit');
        } else if (profile === 'custom' && !TmpTsFile.isValidIsometricSize(tileW, tileH)) {
            errMsg = t('err_custom_tmp_size');
        } else {
            const span = bx + by;
            const estW = Math.floor(tileW / 2) * span;
            const estH = Math.floor(tileH / 2) * span;
            if (estW > 8192 || estH > 8192 || (estW * estH) > 16777216) {
                errMsg = t('err_tmp_canvas_limit');
            }
        }

        if (sizeErrEl) {
            sizeErrEl.textContent = errMsg;
            sizeErrEl.style.display = errMsg ? 'block' : 'none';
        }

        const hasPalette = Boolean(window.tempNewTmpPalette && window.tempNewTmpPalette.length === 256);
        const canCreate = hasPalette && !errMsg;
        if (btnCreate) {
            btnCreate.disabled = !canCreate;
            if (canCreate) {
                btnCreate.removeAttribute('disabled');
                btnCreate.style.opacity = '1';
                btnCreate.style.cursor = 'pointer';
                btnCreate.style.pointerEvents = 'auto';
            } else {
                btnCreate.setAttribute('disabled', 'true');
                btnCreate.style.opacity = '0.5';
                btnCreate.style.cursor = 'not-allowed';
                btnCreate.style.pointerEvents = 'none';
            }
        }
        return canCreate;
    };
    window.validateNewTmpDialog = validateNewTmpDialog;

    if (customWIn && customHIn) {
        const syncHeightFromWidth = () => {
            const w = parseInt(customWIn.value, 10);
            if (Number.isInteger(w) && w >= TmpTsFile.MIN_ISO_WIDTH && w <= TmpTsFile.MAX_ISO_WIDTH && (w % 4) === 0) {
                customHIn.value = String(w / 2);
            }
            validateNewTmpDialog();
        };
        const syncWidthFromHeight = () => {
            const h = parseInt(customHIn.value, 10);
            if (Number.isInteger(h) && h >= TmpTsFile.MIN_ISO_HEIGHT && h <= TmpTsFile.MAX_ISO_HEIGHT && (h % 2) === 0) {
                customWIn.value = String(h * 2);
            }
            validateNewTmpDialog();
        };
        customWIn.addEventListener('input', syncHeightFromWidth);
        customWIn.addEventListener('change', syncHeightFromWidth);
        customHIn.addEventListener('input', syncWidthFromHeight);
        customHIn.addEventListener('change', syncWidthFromHeight);
    }

    profileRadios.forEach((r) => r.addEventListener('change', validateNewTmpDialog));
    if (blocksXIn) {
        blocksXIn.addEventListener('input', validateNewTmpDialog);
        blocksXIn.addEventListener('change', validateNewTmpDialog);
    }
    if (blocksYIn) {
        blocksYIn.addEventListener('input', validateNewTmpDialog);
        blocksYIn.addEventListener('change', validateNewTmpDialog);
    }

    if (btnCreate) {
        btnCreate.onclick = async () => {
            if (!validateNewTmpDialog()) return;
            const { bx, by, tileW, tileH } = getSelectedNewTmpDims();

            const confirmed = true;
            // Redundant confirmation removed because it opens in a new tab now

            if (confirmed) {
                // Update global state immediately before creation
                state.cx = tileW;
                state.cy = tileH;
                state.gameType = TmpTsFile.getGameType(tileW, tileH);

                // Use selected palette or fallback to current state palette if valid
                const finalPal = window.tempNewTmpPalette || (state.palette && state.palette.length === 256 && state.palette[0] !== null ? state.palette.map(c => c ? { ...c } : null) : null);

                createNewProject(tileW, tileH, finalPal, 3, true);

                if (window.tempNewTmpPalette) {
                    for (let i = 0; i < 256; i++) {
                        state.palette[i] = window.tempNewTmpPalette[i];
                    }
                    state.paletteVersion++;
                    window.tempNewTmpPalette = null; // Clean up
                }
                if (window._tempNewTmpPaletteId) {
                    setActivePaletteId(window._tempNewTmpPaletteId);
                    window._tempNewTmpPaletteId = null;
                }

                state.tmpData = {
                    header: {
                        cblocks_x: bx,
                        cblocks_y: by,
                        cx: tileW,
                        cy: tileH
                    },
                    tiles: Array(bx * by).fill(null)
                };

                // Populate state.tiles with default tiles for the whole grid (bx * by)
                state.tiles = [];
                const halfCx = tileW / 2;
                const halfCy = tileH / 2;
                let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                for (let i = 0; i < bx * by; i++) {
                    const gx = i % bx;
                    const gy = Math.floor(i / bx);
                    const tx = halfCx * (gx - gy);
                    const ty = halfCy * (gx + gy);
                    minX = Math.min(minX, tx); minY = Math.min(minY, ty);
                    maxX = Math.max(maxX, tx + tileW); maxY = Math.max(maxY, ty + tileH);
                    state.tiles.push({
                        id: generateId(),
                        width: tileW, height: tileH,
                        itemMinX: tx, itemMinY: ty,
                        data: new Uint8Array(tileW * tileH).fill(0),
                        zData: TmpTsFile.decodeTileDiamond(TmpTsFile.generateDefaultZData(tileW, tileH), tileW, tileH),
                        tileHeader: {
                            x: tx, y: ty, extra_ofs: 0, z_ofs: 0, extra_z_ofs: 0,
                            x_extra: 0, y_extra: 0, cx_extra: 0, cy_extra: 0,
                            flags: 2, height: 0, land_type: 0, ramp_type: 0,
                            has_z_data: true, has_extra_data: false, has_damaged_data: false,
                            radar_red_left: 128, radar_green_left: 128, radar_blue_left: 128,
                            radar_red_right: 128, radar_green_right: 128, radar_blue_right: 128
                        },
                        visible: true, _v: 0
                    });
                }
                state.canvasW = Math.ceil(maxX - minX);
                state.canvasH = Math.ceil(maxY - minY);
                state.worldBounds = { minX, minY, maxX, maxY, width: state.canvasW, height: state.canvasH, hasTiles: true };
                state.currentTileIdx = 0;
                state.tileSelection.clear();
                state.tileSelection.add(0);

                state.newFileCounter++;
                updateCurrentTabName(t('lbl_new_file_num').replace('{num}', String(state.newFileCounter)), true);

                // SYNC STATE TO TAB IMMEDIATELY
                if (state.activeTabIndex !== -1) {
                    state.saveToTab(state.tabs[state.activeTabIndex]);
                }

                // Initial history state for the whole grid
                resetHistoryForFreshOpen();

                updateCanvasSize();
                updateTilesList();
                renderTabs();
                renderCanvas();
                updateExtraBtnState();
                close();
                showEditorInterface();
            }
        };
    }
}

window.addEventListener('paste', async (e) => {
    // Only handle image paste if we are not in an input
    if (['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;

    // We check the system clipboard for our "Internal Marker":
    let isInternal = false;
    if (e.clipboardData) {
        if (e.clipboardData.types.includes('text/plain')) {
            if (e.clipboardData.getData('text/plain') === '__TMP_TILES_DATA__') isInternal = true;
        }
        if (!isInternal && e.clipboardData.types.includes('text/html')) {
            if (e.clipboardData.getData('text/html').includes('__TMP_TILES_DATA__')) isInternal = true;
        }
    }

    if (isInternal) {
        const internalTiles = localStorage.getItem('tmp_tile_clipboard');
        if (internalTiles) {
            e.preventDefault();
            let mode = 'full';
            try {
                const parsed = JSON.parse(internalTiles);
                if (parsed.metadata && parsed.metadata.mode) {
                    mode = parsed.metadata.mode;
                }
            } catch (err) {}
            pasteTiles(e.shiftKey, mode, true);
            return;
        }
    }

    // Native app clipboard check (Tauri desktop)
    if (isNativeApp()) {
        const nativeImg = await nativeReadClipboardImage();
        if (nativeImg && nativeImg.width && nativeImg.height && nativeImg.rgba) {
            e.preventDefault();
            const pasteSettings = window.pendingSystemPaste || { 
                mode: state.tileSelection?.size > 0 ? 'img_merged' : 'img_total', 
                isForced: state.tileSelection?.size > 0 
            };
            window.pendingSystemPaste = null;
            if (window.processSystemImagePaste) {
                const imgData = new ImageData(nativeImg.rgba, nativeImg.width, nativeImg.height);
                window.processSystemImagePaste(imgData, pasteSettings.mode, pasteSettings.isForced);
            }
            return;
        }
    }

    let hasImage = false;
    if (e.clipboardData && e.clipboardData.items) {
        for (const item of e.clipboardData.items) {
            if (item.type.indexOf('image') !== -1) {
                const imgBlob = item.getAsFile();
                if (imgBlob) {
                    hasImage = true;
                    e.preventDefault();
                    
                    const pasteSettings = window.pendingSystemPaste || { 
                        mode: state.tileSelection?.size > 0 ? 'img_merged' : 'img_total', 
                        isForced: state.tileSelection?.size > 0 
                    };
                    window.pendingSystemPaste = null; // Clear it

                    if (window.processSystemImagePaste) {
                        window.processSystemImagePaste(imgBlob, pasteSettings.mode, pasteSettings.isForced);
                    }
                    break;
                }
            }
        }
    }
    
    // Fallback to traditional tile paste
    if (!hasImage) {
        pasteTiles(e.shiftKey, 'full');
    }
});

window.onload = init;

function setupColorShiftUIListeners() {
    if (!elements.btnColorShiftPlus) return;

    if (elements.btnColorShiftPlus) elements.btnColorShiftPlus.onclick = () => shiftColorIndex(state.toolSettings.colorShiftAmount);
    if (elements.btnColorShiftMinus) elements.btnColorShiftMinus.onclick = () => shiftColorIndex(-state.toolSettings.colorShiftAmount);

    if (elements.colorShiftAmount) {
        if (elements.colorShiftAmount) elements.colorShiftAmount.oninput = (e) => {
            const val = parseInt(e.target.value);
            state.toolSettings.colorShiftAmount = val;
            if (elements.colorShiftAmtVal) elements.colorShiftAmtVal.innerText = val;
            if (elements.colorShiftBar) elements.colorShiftBar.style.width = (val / 10 * 100) + '%';
        };
    }

    if (elements.btnColorShiftAmtMinus) {
        setupAutoRepeat(elements.btnColorShiftAmtMinus, (ev) => {
            const step = (ev && ev.ctrlKey) ? 5 : 1;
            const val = Math.max(1, state.toolSettings.colorShiftAmount - step);
            state.toolSettings.colorShiftAmount = val;
            if (elements.colorShiftAmount) elements.colorShiftAmount.value = val;
            if (elements.colorShiftAmtVal) elements.colorShiftAmtVal.innerText = val;
            if (elements.colorShiftBar) elements.colorShiftBar.style.width = (val / 10 * 100) + '%';
        });
    }

    if (elements.btnColorShiftAmtPlus) {
        setupAutoRepeat(elements.btnColorShiftAmtPlus, (ev) => {
            const step = (ev && ev.ctrlKey) ? 5 : 1;
            const val = Math.min(10, state.toolSettings.colorShiftAmount + step);
            state.toolSettings.colorShiftAmount = val;
            if (elements.colorShiftAmount) elements.colorShiftAmount.value = val;
            if (elements.colorShiftAmtVal) elements.colorShiftAmtVal.innerText = val;
            if (elements.colorShiftBar) elements.colorShiftBar.style.width = (val / 10 * 100) + '%';
        });
    }

    if (elements.radColorShiftScope) {
        if (elements.radColorShiftScope) elements.radColorShiftScope.forEach(rad => {
            rad.onchange = (e) => {
                state.toolSettings.colorShiftScope = e.target.value;
            };
        });
    }

    if (elements.chkIgnoreColor0) {
        if (elements.chkIgnoreColor0) elements.chkIgnoreColor0.onchange = (e) => {
            state.toolSettings.ignoreColor0 = e.target.checked;
        };
    }

    if (elements.chkCycleShiftPalette) {
        if (elements.chkCycleShiftPalette) elements.chkCycleShiftPalette.onchange = (e) => {
            state.toolSettings.cycleShiftPalette = e.target.checked;
        };
    }
}

// Global zoom prevention (Ctrl+Wheel and Ctrl++/Ctrl+-)
window.addEventListener('wheel', (e) => {
    if (e.ctrlKey) {
        e.preventDefault();
    }
}, { passive: false });

window.addEventListener('keydown', (e) => {
    if (!e.key) return;
    if (hk_isRecording()) return;
    if (hk_hasOpenModal() || hk_isTextInput(e.target)) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === '+' || k === '=' || k === '-' || k === '0' || e.code === 'Equal' || e.code === 'Minus' || e.code === 'NumpadAdd' || e.code === 'NumpadSubtract')) {
        // Prevent browser native zoom while allowing application hotkeys to handle zoom
        e.preventDefault();
    }
}, { capture: true, passive: false });

// --- DRAG AND DROP HANDLERS ---
let dragCounter = 0;

function showsDrop() {
    const dz = elements.dropZoneOverlay;
    if (dz) {
        dz.style.display = 'flex';
        // Small delay to ensure display is applied before opacity for transition (if any)
        requestAnimationFrame(() => {
            dz.style.opacity = '1';
            dz.style.visibility = 'visible';
        });
    }
}

function hidesDrop() {
    const dz = elements.dropZoneOverlay;
    if (dz) {
        dz.style.opacity = '0';
        dz.style.visibility = 'hidden';
        // After transition (0.3s as defined in index.html), set display none
        setTimeout(() => {
            if (dz.style.opacity === '0') dz.style.display = 'none';
        }, 300);
    }
}

document.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
    }
});

document.addEventListener('dragenter', (e) => {
    e.preventDefault();
    if (e.dataTransfer.types && e.dataTransfer.types.includes('Files')) {
        dragCounter++;
        showsDrop();
    }
});

document.addEventListener('dragleave', (e) => {
    e.preventDefault();
    if (e.dataTransfer.types && e.dataTransfer.types.includes('Files')) {
        dragCounter--;
        if (dragCounter <= 0) {
            hidesDrop();
        }
    }
});

export async function processSystemFileOpen(file, handle = null, filePath = null) {
    try {
        const buffer = await file.arrayBuffer();
        const tmpData = TmpTsFile.parse(buffer);

        let targetFilePath = filePath || (file && file.path) || null;
        if (!targetFilePath && isNativeApp() && file && file.name) {
            const recent = await getRecentFilePathByName(file.name);
            if (recent) {
                try {
                    const checkMtime = await nativeGetFileModifiedTime(recent);
                    if (checkMtime) {
                        targetFilePath = recent;
                    }
                } catch (e) {}
            }
            if (!targetFilePath) {
                const lastDir = window._lastNativeDirectory || localStorage.getItem('last_native_directory');
                if (lastDir) {
                    const candidate = lastDir.replace(/[/\\]+$/, '') + '\\' + file.name;
                    try {
                        const checkMtime = await nativeGetFileModifiedTime(candidate);
                        if (checkMtime) {
                            targetFilePath = candidate;
                        }
                    } catch (e) {}
                }
            }
        }

        if (targetFilePath) {
            const dir = targetFilePath.substring(0, Math.max(targetFilePath.lastIndexOf('/'), targetFilePath.lastIndexOf('\\')));
            if (dir) {
                window._lastNativeDirectory = dir;
                try { localStorage.setItem('last_native_directory', dir); } catch (e) {}
            }
        }

        const fileName = targetFilePath ? targetFilePath.split(/[/\\]/).pop() : (handle ? handle.name : file.name);

        let mtime = 0;
        if (targetFilePath && isNativeApp()) {
            mtime = await nativeGetFileModifiedTime(targetFilePath);
        }

        // Determine if current tab can be reused (only if completely empty and untouched)
        const curTab = (state.activeTabIndex >= 0 && state.tabs && state.tabs[state.activeTabIndex]) ? state.tabs[state.activeTabIndex] : null;
        const isCurrentTabEmpty = curTab && (!state.tiles || state.tiles.length === 0) && !state.hasChanges && !curTab.fileName && !curTab.filePath && !curTab.fileHandle;

        let activeTab = curTab;
        if (!isCurrentTabEmpty && typeof createNewTab === 'function') {
            activeTab = createNewTab();
        }

        if (activeTab) {
            activeTab.isNewProject = false;
            activeTab.fileName = fileName;
            activeTab.idName = fileName;
            if (targetFilePath) {
                activeTab.filePath = targetFilePath;
                activeTab.fileHandle = null;
                activeTab.fileLastModified = mtime;
            } else if (handle) {
                activeTab.fileHandle = handle;
                activeTab.filePath = null;
            }
        }
        
        if (targetFilePath) {
            state.filePath = targetFilePath;
            state.fileHandle = null;
            state.fileLastModified = mtime;
            window._lastTmpFilePath = targetFilePath;
            window._lastTmpFileHandle = null;
        } else if (handle) {
            state.fileHandle = handle;
            state.filePath = null;
            window._lastTmpFileHandle = handle;
            window._lastTmpFilePath = null;
        }

        if (typeof loadTmpData === 'function') loadTmpData(tmpData, fileName);
        if (typeof updateCurrentTabName === 'function') updateCurrentTabName(fileName, false);
        
        state.savedHistoryPtr = state.historyPtr; 
        state.hasChanges = false;
        
        if (typeof saveRecentFile === 'function') {
            saveRecentFile(fileName, targetFilePath || handle);
        }

        console.log(`[FileOpen] Loaded TMP: ${fileName} ${targetFilePath ? '(Native Direct Save Enabled)' : handle ? '(Direct Save Enabled)' : ''}`);
        return true;
    } catch (err) {
        console.warn(`[FileOpen] Ignoring invalid or failed file: ${file.name}`, err);
        return false;
    }
}
window.processSystemFileOpen = processSystemFileOpen;

export async function openFilesBatch(files, fileHandles = [], filePaths = []) {
    if (!files || files.length === 0) return;

    const batchDialog = document.getElementById('batchLoadingDialog');
    const batchCount = document.getElementById('batchLoadingCount');
    const batchCurrentFile = document.getElementById('batchLoadingCurrentFile');
    const batchProgressFill = document.getElementById('batchLoadingProgressFill');
    const batchPercent = document.getElementById('batchLoadingPercent');

    const isBatch = files.length >= 2;
    if (isBatch && batchDialog) {
        if (batchProgressFill) batchProgressFill.style.width = '0%';
        if (batchPercent) batchPercent.textContent = '0%';
        if (batchCount) batchCount.textContent = `0 / ${files.length}`;
        if (batchCurrentFile) {
            batchCurrentFile.textContent = (t('lbl_batch_reading_file') || 'Reading {current} of {total}: {filename}')
                .replace('{current}', '1')
                .replace('{total}', String(files.length))
                .replace('{filename}', files[0].name);
        }
        if (typeof batchDialog.showModal === 'function') {
            if (!batchDialog.open) batchDialog.showModal();
        } else {
            batchDialog.setAttribute('open', '');
        }
        // Immediate yield to let browser paint modal instantly
        await new Promise(resolve => setTimeout(resolve, 0));
    }

    // Scan files and collect all valid TMP files with progress reporting
    const validEntries = [];
    let lastParseError = '';
    for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const handle = (fileHandles && fileHandles[i]) || null;
        let filePath = (filePaths && filePaths[i]) || (file && file.path) || null;

        if (!filePath && isNativeApp() && file && file.name) {
            try {
                const resolved = await nativeResolveDroppedFiles([file]);
                if (resolved && resolved[0]) {
                    filePath = resolved[0];
                }
            } catch (e) {}
            if (!filePath) {
                const recent = await getRecentFilePathByName(file.name);
                if (recent) {
                    try {
                        const checkMtime = await nativeGetFileModifiedTime(recent);
                        if (checkMtime) {
                            filePath = recent;
                        }
                    } catch (e) {}
                }
            }
            if (!filePath) {
                const lastDir = window._lastNativeDirectory || localStorage.getItem('last_native_directory');
                if (lastDir) {
                    const candidate = lastDir.replace(/[/\\]+$/, '') + '\\' + file.name;
                    try {
                        const checkMtime = await nativeGetFileModifiedTime(candidate);
                        if (checkMtime) {
                            filePath = candidate;
                        }
                    } catch (e) {}
                }
            }
        }

        if (filePath) {
            const dir = filePath.substring(0, Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\')));
            if (dir) {
                window._lastNativeDirectory = dir;
                try { localStorage.setItem('last_native_directory', dir); } catch (e) {}
            }
        }

        if (isBatch && batchDialog) {
            const currentNum = i + 1;
            const pct = Math.round((currentNum / (files.length * 2)) * 100);
            if (batchCount) batchCount.textContent = `${currentNum} / ${files.length}`;
            if (batchProgressFill) batchProgressFill.style.width = `${pct}%`;
            if (batchPercent) batchPercent.textContent = `${pct}%`;
            if (batchCurrentFile) {
                batchCurrentFile.textContent = (t('lbl_batch_reading_file') || 'Reading {current} of {total}: {filename}')
                    .replace('{current}', String(currentNum))
                    .replace('{total}', String(files.length))
                    .replace('{filename}', file.name);
            }
            await new Promise(resolve => setTimeout(resolve, 0));
        }

        try {
            const buffer = await file.arrayBuffer();
            try {
                const tmpData = TmpTsFile.parse(buffer);
                if (tmpData && tmpData.header) {
                    validEntries.push({ file, handle, filePath, buffer, tmpData });
                }
            } catch (pErr) {
                lastParseError = (pErr && pErr.message) ? pErr.message : String(pErr);
                console.warn(`[openFilesBatch] Skipping non-TMP file: ${file.name}`, pErr);
            }
        } catch (err) {
            lastParseError = (err && err.message) ? err.message : String(err);
            console.error("Error reading file in selection:", file.name, err);
        }
    }

    if (validEntries.length === 0) {
        if (isBatch && batchDialog) {
            if (typeof batchDialog.close === 'function') batchDialog.close();
            else batchDialog.removeAttribute('open');
        }
        const detail = lastParseError || t('msg_err_no_valid_tmp');
        alert(t('msg_err_parse_tmp').replace('{{error}}', detail).replace('{error}', detail));
        return;
    }

    // Determine if the current tab can be reused (only if completely empty and untouched)
    const curTab = (state.activeTabIndex >= 0 && state.tabs[state.activeTabIndex]) ? state.tabs[state.activeTabIndex] : null;
    const isCurrentTabEmpty = curTab && (!state.tiles || state.tiles.length === 0) && !state.hasChanges && !curTab.fileName && !curTab.isNewProject;

    if (validEntries.length === 1) {
        const { file, handle, filePath, tmpData } = validEntries[0];
        const fn = filePath ? filePath.split(/[/\\]/).pop() : (handle ? handle.name : file.name);
        let mtime = 0;
        if (filePath) {
            mtime = await nativeGetFileModifiedTime(filePath);
        }

        if (isCurrentTabEmpty) {
            curTab.isNewProject = false;
            if (filePath) {
                curTab.filePath = filePath;
                curTab.fileHandle = null;
                curTab.fileLastModified = mtime;
                state.filePath = filePath;
                state.fileHandle = null;
                state.fileLastModified = mtime;
                window._lastTmpFilePath = filePath;
                window._lastTmpFileHandle = null;
            } else if (handle) {
                curTab.fileHandle = handle;
                curTab.filePath = null;
                state.fileHandle = handle;
                state.filePath = null;
                window._lastTmpFileHandle = handle;
                window._lastTmpFilePath = null;
            }
            if (filePath && tmpData) tmpData.filePath = filePath;
            loadTmpData(tmpData, fn);
            if (filePath && state.tmpData) state.tmpData.filePath = filePath;
            updateCurrentTabName(fn, false);
            state.savedHistoryPtr = state.historyPtr;
            state.hasChanges = false;
            if (typeof saveRecentFile === 'function') {
                saveRecentFile(fn, filePath || handle);
            }
        } else {
            const newTab = createNewTab();
            if (newTab) {
                newTab.isNewProject = false;
                if (filePath) {
                    newTab.filePath = filePath;
                    newTab.fileHandle = null;
                    newTab.fileLastModified = mtime;
                    state.filePath = filePath;
                    state.fileHandle = null;
                    state.fileLastModified = mtime;
                    window._lastTmpFilePath = filePath;
                    window._lastTmpFileHandle = null;
                } else if (handle) {
                    newTab.fileHandle = handle;
                    newTab.filePath = null;
                    state.fileHandle = handle;
                    state.filePath = null;
                    window._lastTmpFileHandle = handle;
                    window._lastTmpFilePath = null;
                }
            }
            if (filePath && tmpData) tmpData.filePath = filePath;
            loadTmpData(tmpData, fn);
            if (filePath && state.tmpData) state.tmpData.filePath = filePath;
            updateCurrentTabName(fn, false);
            state.savedHistoryPtr = state.historyPtr;
            state.hasChanges = false;
            if (typeof saveRecentFile === 'function') {
                saveRecentFile(fn, filePath || handle);
            }
        }
        return;
    }

    // MULTIPLE FILES (> 1 file): Keep current active tab!
    let startIndex = 0;
    if (isCurrentTabEmpty) {
        const { file, handle, filePath, tmpData } = validEntries[0];
        const fn = filePath ? filePath.split(/[/\\]/).pop() : (handle ? handle.name : file.name);
        let mtime = 0;
        if (filePath) {
            mtime = await nativeGetFileModifiedTime(filePath);
        }
        curTab.isNewProject = false;
        if (filePath) {
            curTab.filePath = filePath;
            curTab.fileHandle = null;
            curTab.fileLastModified = mtime;
            state.filePath = filePath;
            state.fileHandle = null;
            state.fileLastModified = mtime;
            window._lastTmpFilePath = filePath;
            window._lastTmpFileHandle = null;
        } else if (handle) {
            curTab.fileHandle = handle;
            curTab.filePath = null;
            state.fileHandle = handle;
            state.filePath = null;
            window._lastTmpFileHandle = handle;
            window._lastTmpFilePath = null;
        }
        if (filePath && tmpData) tmpData.filePath = filePath;
        loadTmpData(tmpData, fn);
        if (filePath && state.tmpData) state.tmpData.filePath = filePath;
        updateCurrentTabName(fn, false);
        state.savedHistoryPtr = state.historyPtr;
        state.hasChanges = false;
        if (typeof saveRecentFile === 'function') {
            saveRecentFile(fn, filePath || handle);
        }
        startIndex = 1;
    }

    for (let i = startIndex; i < validEntries.length; i++) {
        const entry = validEntries[i];
        const { file, handle, filePath, tmpData } = entry;
        const currentNum = i + 1;
        const fn = filePath ? filePath.split(/[/\\]/).pop() : (handle ? handle.name : file.name);

        if (isBatch && batchDialog) {
            const pct = Math.round(50 + (currentNum / validEntries.length) * 50);
            if (batchCount) batchCount.textContent = `${currentNum} / ${validEntries.length}`;
            if (batchProgressFill) batchProgressFill.style.width = `${pct}%`;
            if (batchPercent) batchPercent.textContent = `${pct}%`;
            if (batchCurrentFile) {
                batchCurrentFile.textContent = (t('lbl_batch_loading_file') || 'Opening {current} of {total}: {filename}')
                    .replace('{current}', String(currentNum))
                    .replace('{total}', String(validEntries.length))
                    .replace('{filename}', file.name);
            }
            await new Promise(resolve => setTimeout(resolve, 0));
        }

        let mtime = 0;
        if (filePath) {
            mtime = await nativeGetFileModifiedTime(filePath);
        }

        const bgTab = createBackgroundTabForFile({ file, handle, filePath, tmpData, mtime });
        state.tabs.push(bgTab);
        if (typeof saveRecentFile === 'function') {
            saveRecentFile(fn, filePath || handle);
        }
    }

    renderTabs();

    if (isBatch && batchDialog) {
        if (batchProgressFill) batchProgressFill.style.width = '100%';
        if (batchPercent) batchPercent.textContent = '100%';
        await new Promise(resolve => setTimeout(resolve, 150));
        if (typeof batchDialog.close === 'function') batchDialog.close();
        else batchDialog.removeAttribute('open');

        const successMsg = (t('msg_batch_loading_success') || '✅ Opened {count} file(s) successfully')
            .replace('{count}', String(validEntries.length));
        showPasteNotification(successMsg, 'success', 2500);
    }
}
window.openFilesBatch = openFilesBatch;

export async function openNativePaths(paths) {
    if (!paths || paths.length === 0) return;
    const files = [];
    const filePaths = [];
    for (const p of paths) {
        try {
            const u8 = await nativeReadFile(p);
            const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
            const name = p.split(/[/\\]/).pop();
            files.push({
                name,
                path: p,
                arrayBuffer: async () => buf
            });
            filePaths.push(p);
        } catch (err) {
            console.error('[Native File Load] Failed to read:', p, err);
        }
    }
    if (files.length > 0) {
        await openFilesBatch(files, [], filePaths);
    }
}

// Listen to native Tauri file drop events if in native desktop app
if (isNativeApp()) {
    nativeListenEvent('tauri://drag-drop', async (event) => {
        const payload = event?.payload;
        const paths = (payload && Array.isArray(payload.paths)) ? payload.paths
                    : (Array.isArray(payload)) ? payload
                    : (payload && typeof payload === 'object' && Array.isArray(payload.files)) ? payload.files
                    : null;
        if (Array.isArray(paths) && paths.length > 0) {
            await openNativePaths(paths);
        }
    });
}

// Web mode unsaved warning before tab/window close
window.addEventListener('beforeunload', (e) => {
    if (state.activeTabIndex >= 0 && state.tabs && state.tabs[state.activeTabIndex]) {
        state.saveToTab(state.tabs[state.activeTabIndex]);
    }
    const hasUnsaved = state.tabs && state.tabs.some(t => t.hasChanges);
    if (hasUnsaved) {
        e.preventDefault();
        e.returnValue = '';
        return '';
    }
});

// Intercept external links so desktop WebView2 doesn't navigate away from editor UI
document.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (a && a.href && (a.href.startsWith('http://') || a.href.startsWith('https://') || a.href.startsWith('mailto:'))) {
        if (isNativeApp()) {
            e.preventDefault();
            nativeOpenUrl(a.href);
        }
    }
});

// File Watcher on window focus (detect external file changes on disk)
window.addEventListener('focus', async () => {
    if (!isNativeApp()) return;
    const curTab = (state.activeTabIndex >= 0 && state.tabs && state.tabs[state.activeTabIndex]) ? state.tabs[state.activeTabIndex] : null;
    if (!curTab || !curTab.filePath || !curTab.fileLastModified) return;

    const diskMtime = await nativeGetFileModifiedTime(curTab.filePath);
    if (diskMtime && diskMtime > curTab.fileLastModified + 2000) {
        curTab.fileLastModified = diskMtime;
        const fileName = curTab.fileName || t('lbl_file');
        const promptMsg = t('msg_file_modified_disk').replace('{file}', fileName);
        const reloadConfirmed = await showConfirm(
            t('dlg_reload_file_title'),
            promptMsg
        );
        if (reloadConfirmed) {
            try {
                const fileBytes = await nativeReadFile(curTab.filePath);
                if (!fileBytes || fileBytes.length < 16) return;
                const buf = fileBytes.buffer.slice(fileBytes.byteOffset, fileBytes.byteOffset + fileBytes.byteLength);
                const tmp = TmpTsFile.parse(buf);
                loadTmpData(tmp, fileName);
                curTab.fileLastModified = await nativeGetFileModifiedTime(curTab.filePath);
                curTab.hasChanges = false;
                state.hasChanges = false;
                if (window.renderTabs) window.renderTabs();
            } catch (err) {
                console.error('[File Watcher] Failed to reload file:', err);
            }
        }
    }
});

document.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragCounter = 0;
    hidesDrop();
    
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length === 0) return;

    const items = Array.from(e.dataTransfer?.items || []);

    // Capture file system handles IMMEDIATELY before any async operations detach DataTransferItems
    const fileHandles = await Promise.all(
        files.map(async (f, idx) => {
            try {
                if (items[idx] && typeof items[idx].getAsFileSystemHandle === 'function') {
                    return await items[idx].getAsFileSystemHandle();
                }
            } catch (err) {
                console.warn('[Drop] Failed to obtain handle for item:', f.name, err);
            }
            return null;
        })
    );

    let filePaths = files.map(f => f.path || null);
    if (isNativeApp()) {
        try {
            const lastDir = window._lastNativeDirectory || localStorage.getItem('last_native_directory') || null;
            const resolved = await nativeResolveDroppedFiles(files, lastDir);
            if (Array.isArray(resolved) && resolved.length === files.length) {
                filePaths = resolved.map((p, idx) => p || filePaths[idx] || null);
            }
        } catch (err) {
            console.warn('[Drop] Failed to resolve dropped files:', err);
        }
    }
    await openFilesBatch(files, fileHandles, filePaths);
});




/**
 * Depth Audit (0-255), Real Z-Data Test, and Draggable Live-Preview Z-Data Generator
 * Pure Canvas2D diagnostic and procedural depth tooling for Advanced TMP Editor.
 */
import { state } from './state.js';
import { TmpTsFile } from './tmp_format.js';
import { t } from './translations.js';

const _DA_REAL_DEPTH_ORIGIN = 32768;

const _DA_ST_HAS_MAIN = 1 << 0;
const _DA_ST_HAS_MAIN_Z = 1 << 1;
const _DA_ST_HAS_EXTRA_PX = 1 << 2;
const _DA_ST_HAS_EXTRA_Z = 1 << 3;
const _DA_ST_MAIN_ROW_REPEAT = 1 << 4;
const _DA_ST_SEAM_EQUAL_Z = 1 << 5;
const _DA_ST_EXTRA_BEHIND = 1 << 6;
const _DA_ST_MASK_GAP = 1 << 7;
const _DA_EX_EXTRA_WINS = 1 << 0;

const _DA_HEAT_STOPS = Object.freeze([
    [0.0, 12, 16, 48],
    [0.2, 26, 78, 178],
    [0.4, 24, 176, 198],
    [0.6, 84, 214, 108],
    [0.8, 245, 206, 44],
    [1.0, 238, 64, 52]
]);

const _DA_Z_PRESETS = Object.freeze([
    { id: 'slope_n', labelKey: 'zpreset_slope_n' },
    { id: 'slope_s', labelKey: 'zpreset_slope_s' },
    { id: 'slope_w', labelKey: 'zpreset_slope_w' },
    { id: 'slope_e', labelKey: 'zpreset_slope_e' },
    { id: 'slope_nw', labelKey: 'zpreset_slope_nw' },
    { id: 'slope_ne', labelKey: 'zpreset_slope_ne' },
    { id: 'slope_se', labelKey: 'zpreset_slope_se' },
    { id: 'slope_sw', labelKey: 'zpreset_slope_sw' },
    { id: 'flat', labelKey: 'zpreset_flat' },
    { id: 'cell_full', labelKey: 'zpreset_cell_full' },
    { id: 'cell_half', labelKey: 'zpreset_cell_half' },
    { id: 'peak', labelKey: 'zpreset_peak' },
    { id: 'valley', labelKey: 'zpreset_valley' },
    { id: 'cone', labelKey: 'zpreset_cone' },
    { id: 'cliff_left', labelKey: 'zpreset_cliff_left' },
    { id: 'cliff_right', labelKey: 'zpreset_cliff_right' },
    { id: 'mirror_peak', labelKey: 'zpreset_mirror_peak' },
    { id: 'mirror_valley', labelKey: 'zpreset_mirror_valley' },
    { id: 'clear_void', labelKey: 'zpreset_clear_void' }
]);

const _DA_EXTRA_MODES = Object.freeze([
    { id: 'vdown', labelKey: 'opt_genz_vdown', grad: 'linear-gradient(180deg,#222,#ddd)' },
    { id: 'vup', labelKey: 'opt_genz_vup', grad: 'linear-gradient(0deg,#222,#ddd)' },
    { id: 'hright', labelKey: 'opt_genz_hright', grad: 'linear-gradient(90deg,#222,#ddd)' },
    { id: 'hleft', labelKey: 'opt_genz_hleft', grad: 'linear-gradient(270deg,#222,#ddd)' },
    { id: 'mirrorv', labelKey: 'menu_genz_mirrorv', grad: 'linear-gradient(180deg,#ddd,#222,#ddd)' },
    { id: 'mirrorv_inv', labelKey: 'menu_genz_mirrorvinv', grad: 'linear-gradient(180deg,#222,#ddd,#222)' },
    { id: 'mirrorh', labelKey: 'menu_genz_mirrorh', grad: 'linear-gradient(90deg,#ddd,#222,#ddd)' },
    { id: 'mirrorh_inv', labelKey: 'menu_genz_mirrorhinv', grad: 'linear-gradient(90deg,#222,#ddd,#222)' },
    { id: 'canonical_face', labelKey: 'opt_genz_canonical_face', grad: 'linear-gradient(90deg,#444,#eee,#444)' }
]);

const _daSpriteCache = new Map();

let _daAuditState = {
    subMode: 'true_depth',
    scale: 'cell',
    refProfile: 'flat',
    width: 0,
    height: 0,
    blockW: 60,
    blockH: 30,
    st: null,
    exFlags: null,
    slot: null,
    tileH: null,
    mainZ: null,
    extraZ: null,
    effZ: null,
    finalDepth: null,
    localX: null,
    localY: null,
    relExtraX: null,
    stats: null,
    hoverX: -1,
    hoverY: -1
};

let _daRealZ = {
    sprite: 'infantry',
    bg: 'normal',
    autoHeight: true,
    height: 0,
    zAdjust: 0,
    gradient: 'deg90',
    pinned: false,
    active: false,
    autoPlaced: false,
    footX: 0,
    footY: 0,
    width: 0,
    heightPx: 0,
    depth: null,
    elev: null,
    kind: null
};

let _daZGen = {
    tab: 'procedural',
    preset: 'slope_n',
    procMin: 0,
    procMax: 29,
    invert: false,
    livePreview: true,
    extraMin: 15,
    extraMax: 30,
    extraHoverMode: 'canonical_face',
    lastPos: null,
    popEl: null,
    refreshFn: null,
    preview: null
};

let _daBindingsDone = false;

function _daEscapeHtml(str) {
    return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function _daHex2(v) {
    return `#${Math.max(0, Math.min(255, Math.round(Number(v) || 0))).toString(16).toUpperCase().padStart(2, '0')}`;
}

function _daFmtNum(n) {
    return (Number(n) || 0).toLocaleString();
}

function _daHeatColor(tNorm, outRgb) {
    const clamped = Math.max(0, Math.min(1, tNorm));
    for (let i = 0; i < _DA_HEAT_STOPS.length - 1; i++) {
        const a = _DA_HEAT_STOPS[i];
        const b = _DA_HEAT_STOPS[i + 1];
        if (clamped <= b[0] || i === _DA_HEAT_STOPS.length - 2) {
            const f = b[0] > a[0] ? (clamped - a[0]) / (b[0] - a[0]) : 0;
            outRgb[0] = Math.round(a[1] + (b[1] - a[1]) * f);
            outRgb[1] = Math.round(a[2] + (b[2] - a[2]) * f);
            outRgb[2] = Math.round(a[3] + (b[3] - a[3]) * f);
            return;
        }
    }
}

function _daExpectedMainZ(localY, blockH, refProfile) {
    const flatExp = Math.max(0, (blockH - 1) - localY);
    if (refProfile === 'capped') {
        return Math.min(Math.floor(blockH / 2), flatExp);
    }
    return flatExp;
}

function _daExpectedFaceZ(relExtraX, blockW, blockH) {
    const maxX = Math.max(0, blockW - 1);
    const clamped = Math.max(0, Math.min(maxX, relExtraX));
    const edgeDist = Math.min(clamped, maxX - clamped);
    return Math.floor(blockH / 2) + Math.floor(edgeDist / 2);
}

function _daActiveStripes() {
    if (!_daAuditState.stats) return 0;
    return _daAuditState.refProfile === 'capped'
        ? _daAuditState.stats.countStripesCapped
        : _daAuditState.stats.countStripesFlat;
}

export function da_defaultExtraZRange(cx, cy) {
    if (cx === 48 && cy === 24) return { min: 13, max: 24 };
    if (cx === 60 && cy === 30) return { min: 15, max: 30 };
    const safeCy = Math.max(2, Number(cy) || 30);
    return {
        min: Math.min(254, Math.floor(safeCy / 2)),
        max: Math.min(254, Math.max(1, safeCy - 1))
    };
}

export function da_evalPresetByte(preset, u, v, minVal, maxVal, invert) {
    const key = String(preset || '').trim().toLowerCase();
    if (key === 'clear_void') return 255;
    const ca = Math.max(0, Math.min(254, Math.round(Number(minVal) || 0)));
    const cb = Math.max(0, Math.min(254, Math.round(Number(maxVal) || 0)));
    const lo = Math.min(ca, cb);
    const hi = Math.max(ca, cb);
    let tv = 0;
    if (key === 'flat') tv = 0;
    else if (key === 'slope_n' || key === 'cell_full') tv = 1 - v;
    else if (key === 'cell_half') tv = Math.min(1 - v, 0.5);
    else if (key === 'slope_s') tv = v;
    else if (key === 'slope_w') tv = 1 - u;
    else if (key === 'slope_e') tv = u;
    else if (key === 'slope_nw') tv = 1 - 0.5 * (u + v);
    else if (key === 'slope_ne') tv = 0.5 * (u + (1 - v));
    else if (key === 'slope_se') tv = 0.5 * (u + v);
    else if (key === 'slope_sw') tv = 0.5 * ((1 - u) + v);
    else if (key === 'peak') tv = Math.max(0, Math.min(1, 1 - (Math.abs(u - 0.5) + Math.abs(v - 0.5))));
    else if (key === 'valley') tv = Math.max(0, Math.min(1, Math.abs(u - 0.5) + Math.abs(v - 0.5)));
    else if (key === 'cone') tv = Math.max(0, Math.min(1, 1 - Math.hypot(u - 0.5, v - 0.5) * 2));
    else if (key === 'cliff_left') tv = Math.max(0, Math.min(1, 1 - Math.max(0, Math.min(1, (u - 0.35) / 0.3))));
    else if (key === 'cliff_right') tv = Math.max(0, Math.min(1, (u - 0.35) / 0.3));
    else if (key === 'mirror_peak') tv = Math.max(0, Math.min(1, 1 - 2 * Math.abs(u - 0.5)));
    else if (key === 'mirror_valley') tv = Math.max(0, Math.min(1, 2 * Math.abs(u - 0.5)));
    if (invert) tv = 1 - tv;
    return Math.max(0, Math.min(254, Math.round(lo + (hi - lo) * Math.max(0, Math.min(1, tv)))));
}

export function da_evalExtraZByte(mode, px, py, ew, eh, minVal, maxVal, relExtraOffsetX, bw, bh) {
    const key = String(mode || '').trim().toLowerCase();
    const safeBw = Math.max(4, Number(bw) || 60);
    const safeBh = Math.max(2, Number(bh) || 30);
    if (key === 'canonical_face') {
        const maxRelX = Math.max(0, safeBw - 1);
        const relX = px + relExtraOffsetX;
        const clamped = Math.max(0, Math.min(maxRelX, relX));
        const edgeDist = Math.min(clamped, maxRelX - clamped);
        return Math.max(0, Math.min(254, Math.floor(safeBh / 2) + Math.floor(edgeDist / 2)));
    }
    const ca = Math.max(0, Math.min(254, Math.round(Number(minVal) || 0)));
    const cb = Math.max(0, Math.min(254, Math.round(Number(maxVal) || 0)));
    const lo = Math.min(ca, cb);
    const hi = Math.max(ca, cb);
    const wDen = ew > 1 ? (ew - 1) : 0;
    const hDen = eh > 1 ? (eh - 1) : 0;
    const midX = wDen * 0.5;
    const midY = hDen * 0.5;
    let factor = 0;
    if (key === 'vdown') factor = hDen > 0 ? py / hDen : 0;
    else if (key === 'vup') factor = hDen > 0 ? 1 - (py / hDen) : 0;
    else if (key === 'hright') factor = wDen > 0 ? px / wDen : 0;
    else if (key === 'hleft') factor = wDen > 0 ? 1 - (px / wDen) : 0;
    else if (key === 'mirrorv') factor = midY > 0 ? Math.min(1, Math.abs(py - midY) / midY) : 0;
    else if (key === 'mirrorv_inv') factor = midY > 0 ? Math.max(0, Math.min(1, 1 - Math.abs(py - midY) / midY)) : 0;
    else if (key === 'mirrorh') factor = midX > 0 ? Math.min(1, Math.abs(px - midX) / midX) : 0;
    else if (key === 'mirrorh_inv') factor = midX > 0 ? Math.max(0, Math.min(1, 1 - Math.abs(px - midX) / midX)) : 0;
    const curved = Math.pow(Math.max(0, Math.min(1, factor)), 0.9);
    return Math.max(lo, Math.min(hi, Math.floor(lo + curved * (hi - lo))));
}

function _daComputeAuditBuffer(w, h) {
    const pixelCount = w * h;
    const bw = Math.max(4, Number(state.cx) || 60);
    const bh = Math.max(2, Number(state.cy) || 30);
    const halfW = Math.floor(bw / 2);
    const halfH = Math.floor(bh / 2);
    const viewBounds = state.viewBounds || state.worldBounds || { minX: 0, minY: 0 };
    const minX = Math.round(viewBounds.minX || 0);
    const minY = Math.round(viewBounds.minY || 0);

    const hasMainArr = new Uint8Array(pixelCount);
    const hasMainZArr = new Uint8Array(pixelCount);
    const mainSlotArr = new Uint16Array(pixelCount).fill(0xFFFF);
    const mainTileHArr = new Uint8Array(pixelCount);
    const mainZArr = new Uint8Array(pixelCount).fill(255);
    const mainDepthArr = new Uint16Array(pixelCount).fill(0xFFFF);
    const mainLocXArr = new Uint16Array(pixelCount).fill(0xFFFF);
    const mainLocYArr = new Uint16Array(pixelCount).fill(0xFFFF);
    const mainRepArr = new Uint8Array(pixelCount);

    const hasExtraPxArr = new Uint8Array(pixelCount);
    const hasExtraZArr = new Uint8Array(pixelCount);
    const extraSlotArr = new Uint16Array(pixelCount).fill(0xFFFF);
    const extraTileHArr = new Uint8Array(pixelCount);
    const extraZArr = new Uint8Array(pixelCount).fill(255);
    const extraDepthArr = new Uint16Array(pixelCount).fill(0xFFFF);
    const extraRelXArr = new Int16Array(pixelCount).fill(-32768);
    const inExtraBBoxZero = new Uint8Array(pixelCount);
    const lastIsExtra = new Uint8Array(pixelCount);

    const tiles = Array.isArray(state.tiles) ? state.tiles : [];
    for (let slot = 0; slot < tiles.length; slot++) {
        const tile = tiles[slot];
        if (!tile || !tile.tileHeader) continue;
        const th = tile.tileHeader;
        const tileHeight = Math.max(0, Math.min(255, Number(th.height) || 0));
        const elev = state.flatCells ? 0 : tileHeight * halfH;
        const lx = Math.round((Number(th.x) || 0) - minX);
        const ly = Math.round((Number(th.y) || 0) - elev - minY);
        const baseDepth = _DA_REAL_DEPTH_ORIGIN - ly - bh - elev;
        const zBuf = (th.has_z_data && tile.zData && tile.zData.length >= bw * bh)
            ? tile.zData
            : (tile.zData && tile.zData.length >= bw * bh ? tile.zData : null);
        const slotU16 = Math.min(0xFFFE, slot);

        let prevXOff = 0;
        let prevRowW = 0;
        for (let row = 0; row < bh; row++) {
            const ry = row < halfH ? row : (bh - 2 - row);
            if (ry < 0) continue;
            const xOff = halfW - (ry + 1) * 2;
            const rowW = (ry + 1) * 4;
            const py = ly + row;
            if (py >= 0 && py < h) {
                const rowBase = py * w;
                const srcRow = row * bw;
                for (let j = 0; j < rowW; j++) {
                    const localX = xOff + j;
                    const px = lx + localX;
                    if (px < 0 || px >= w) continue;
                    const pIdx = rowBase + px;
                    if (zBuf) {
                        const zVal = zBuf[srcRow + localX];
                        const pDepth = Math.max(0, Math.min(0xFFFE, baseDepth + zVal));
                        if (!hasMainZArr[pIdx] || mainDepthArr[pIdx] >= pDepth) {
                            let isRep = 0;
                            if (row > 0 && prevRowW > 0 && localX >= prevXOff && localX < prevXOff + prevRowW) {
                                if (zBuf[(row - 1) * bw + localX] === zVal) isRep = 1;
                            }
                            hasMainArr[pIdx] = 1;
                            hasMainZArr[pIdx] = 1;
                            mainSlotArr[pIdx] = slotU16;
                            mainTileHArr[pIdx] = tileHeight;
                            mainZArr[pIdx] = zVal;
                            mainDepthArr[pIdx] = pDepth;
                            mainLocXArr[pIdx] = localX;
                            mainLocYArr[pIdx] = row;
                            mainRepArr[pIdx] = isRep;
                            lastIsExtra[pIdx] = 0;
                        }
                    } else if (!hasMainZArr[pIdx]) {
                        hasMainArr[pIdx] = 1;
                        mainSlotArr[pIdx] = slotU16;
                        mainTileHArr[pIdx] = tileHeight;
                        mainLocXArr[pIdx] = localX;
                        mainLocYArr[pIdx] = row;
                        mainRepArr[pIdx] = 0;
                        lastIsExtra[pIdx] = 0;
                    }
                }
            }
            prevXOff = xOff;
            prevRowW = rowW;
        }

        if (th.has_extra_data && tile.extraImageData) {
            const ew = tile._extraImg_cx || th.cx_extra || 0;
            const eh = tile._extraImg_cy || th.cy_extra || 0;
            const ezw = tile._extraZ_cx || th.cx_extra || ew;
            const ezh = tile._extraZ_cy || th.cy_extra || eh;
            const ezBuf = (tile.extraZData && tile.extraZData.length > 0) ? tile.extraZData : null;
            const elx = Math.round((Number(th.x_extra) || 0) - minX);
            const ely = Math.round((Number(th.y_extra) || 0) - elev - minY);
            const relBaseX = (Number(th.x_extra) || 0) - (Number(th.x) || 0);

            for (let ey = 0; ey < eh; ey++) {
                const py = ely + ey;
                if (py < 0 || py >= h) continue;
                const rowBase = py * w;
                const eRow = ey * ew;
                for (let ex = 0; ex < ew; ex++) {
                    const px = elx + ex;
                    if (px < 0 || px >= w) continue;
                    const pIdx = rowBase + px;
                    const cIdx = tile.extraImageData[eRow + ex] || 0;
                    if (cIdx === 0) {
                        inExtraBBoxZero[pIdx] = 1;
                        continue;
                    }
                    const relExtraX = Math.max(-32767, Math.min(32767, ex + relBaseX));
                    const hasEzAtPx = Boolean(ezBuf && ex < ezw && ey < ezh && (ey * ezw + ex) < ezBuf.length);
                    if (hasEzAtPx) {
                        const ezVal = ezBuf[ey * ezw + ex];
                        const pDepth = Math.max(0, Math.min(0xFFFE, baseDepth + ezVal));
                        if (!hasExtraZArr[pIdx] || extraDepthArr[pIdx] >= pDepth) {
                            hasExtraPxArr[pIdx] = 1;
                            hasExtraZArr[pIdx] = 1;
                            extraSlotArr[pIdx] = slotU16;
                            extraTileHArr[pIdx] = tileHeight;
                            extraZArr[pIdx] = ezVal;
                            extraDepthArr[pIdx] = pDepth;
                            extraRelXArr[pIdx] = relExtraX;
                            lastIsExtra[pIdx] = 1;
                        }
                    } else if (!hasExtraZArr[pIdx]) {
                        hasExtraPxArr[pIdx] = 1;
                        extraSlotArr[pIdx] = slotU16;
                        extraTileHArr[pIdx] = tileHeight;
                        extraRelXArr[pIdx] = relExtraX;
                        lastIsExtra[pIdx] = 1;
                    }
                }
            }
        }
    }

    const stArr = new Uint8Array(pixelCount);
    const exFlagsArr = new Uint8Array(pixelCount);
    const slotArr = new Uint16Array(pixelCount).fill(0xFFFF);
    const tileHArr = new Uint8Array(pixelCount);
    const effZArr = new Uint8Array(pixelCount).fill(255);
    const finalDepthArr = new Uint16Array(pixelCount).fill(0xFFFF);

    let hasAnyZ = false;
    let hasNonVoidZ = false;
    let minNonVoidZ = 255;
    let maxNonVoidZ = 0;
    let minAllZ = 255;
    let maxAllZ = 0;
    let totalOpaque = 0;
    let countGt31 = 0;
    let countStripesFlat = 0;
    let countStripesCapped = 0;
    let countRepeats = 0;
    let countSeams = 0;
    let countBehind = 0;
    let countGaps = 0;
    let countNoZ = 0;

    for (let y = 0; y < h; y++) {
        const rowBase = y * w;
        for (let x = 0; x < w; x++) {
            const idx = rowBase + x;
            const hm = hasMainArr[idx] !== 0;
            const hmz = hasMainZArr[idx] !== 0;
            const hep = hasExtraPxArr[idx] !== 0;
            const hez = hasExtraZArr[idx] !== 0;
            let st = 0;
            let exf = 0;

            if (hm) st |= _DA_ST_HAS_MAIN;
            if (hmz) {
                st |= _DA_ST_HAS_MAIN_Z;
                if (mainRepArr[idx]) st |= _DA_ST_MAIN_ROW_REPEAT;
            }
            if (hep) st |= _DA_ST_HAS_EXTRA_PX;
            if (hez) st |= _DA_ST_HAS_EXTRA_Z;

            let extraWins = false;
            let winSlot = 0xFFFF;
            let winH = 0;
            let effZ = 255;
            let fDepth = 0xFFFF;

            if (hmz && hez) {
                if (extraDepthArr[idx] <= mainDepthArr[idx]) {
                    if (extraDepthArr[idx] === mainDepthArr[idx]) st |= _DA_ST_SEAM_EQUAL_Z;
                    extraWins = true;
                    winSlot = extraSlotArr[idx];
                    winH = extraTileHArr[idx];
                    effZ = extraZArr[idx];
                    fDepth = extraDepthArr[idx];
                } else {
                    st |= _DA_ST_EXTRA_BEHIND;
                    winSlot = mainSlotArr[idx];
                    winH = mainTileHArr[idx];
                    effZ = mainZArr[idx];
                    fDepth = mainDepthArr[idx];
                }
            } else if (hez) {
                extraWins = true;
                winSlot = extraSlotArr[idx];
                winH = extraTileHArr[idx];
                effZ = extraZArr[idx];
                fDepth = extraDepthArr[idx];
            } else if (hmz) {
                winSlot = mainSlotArr[idx];
                winH = mainTileHArr[idx];
                effZ = mainZArr[idx];
                fDepth = mainDepthArr[idx];
            } else if (hep && (!hm || lastIsExtra[idx])) {
                extraWins = true;
                winSlot = extraSlotArr[idx];
                winH = extraTileHArr[idx];
            } else if (hm) {
                winSlot = mainSlotArr[idx];
                winH = mainTileHArr[idx];
            }

            if (extraWins) exf |= _DA_EX_EXTRA_WINS;

            if (!hm && !hep && inExtraBBoxZero[idx]) {
                let adjM = false;
                let adjE = false;
                if (x > 0) {
                    adjM = adjM || hasMainArr[idx - 1] !== 0;
                    adjE = adjE || hasExtraPxArr[idx - 1] !== 0;
                }
                if (x + 1 < w) {
                    adjM = adjM || hasMainArr[idx + 1] !== 0;
                    adjE = adjE || hasExtraPxArr[idx + 1] !== 0;
                }
                if (y > 0) {
                    adjM = adjM || hasMainArr[idx - w] !== 0;
                    adjE = adjE || hasExtraPxArr[idx - w] !== 0;
                }
                if (y + 1 < h) {
                    adjM = adjM || hasMainArr[idx + w] !== 0;
                    adjE = adjE || hasExtraPxArr[idx + w] !== 0;
                }
                if (adjM && adjE) {
                    st |= _DA_ST_MASK_GAP;
                    countGaps++;
                }
            }

            stArr[idx] = st;
            exFlagsArr[idx] = exf;
            slotArr[idx] = winSlot;
            tileHArr[idx] = winH;
            effZArr[idx] = effZ;
            finalDepthArr[idx] = fDepth;

            if (!hm && !hep) continue;
            totalOpaque++;
            if ((hm && !hmz) || (hep && !hez)) countNoZ++;
            if (st & _DA_ST_MAIN_ROW_REPEAT) countRepeats++;
            if (st & _DA_ST_SEAM_EQUAL_Z) countSeams++;
            if (st & _DA_ST_EXTRA_BEHIND) countBehind++;

            if (hmz || hez) {
                hasAnyZ = true;
                if (effZ < minAllZ) minAllZ = effZ;
                if (effZ > maxAllZ) maxAllZ = effZ;
                if (effZ < 255) {
                    hasNonVoidZ = true;
                    if (effZ < minNonVoidZ) minNonVoidZ = effZ;
                    if (effZ > maxNonVoidZ) maxNonVoidZ = effZ;
                    if (effZ > 31) countGt31++;
                }
            }
            if (hmz && mainLocYArr[idx] !== 0xFFFF) {
                const expFlat = Math.max(0, (bh - 1) - mainLocYArr[idx]);
                const expCap = Math.min(halfH, expFlat);
                if (mainZArr[idx] < expFlat) countStripesFlat++;
                if (mainZArr[idx] < expCap) countStripesCapped++;
            }
        }
    }

    _daAuditState.width = w;
    _daAuditState.height = h;
    _daAuditState.blockW = bw;
    _daAuditState.blockH = bh;
    _daAuditState.st = stArr;
    _daAuditState.exFlags = exFlagsArr;
    _daAuditState.slot = slotArr;
    _daAuditState.tileH = tileHArr;
    _daAuditState.mainZ = mainZArr;
    _daAuditState.extraZ = extraZArr;
    _daAuditState.effZ = effZArr;
    _daAuditState.finalDepth = finalDepthArr;
    _daAuditState.localX = mainLocXArr;
    _daAuditState.localY = mainLocYArr;
    _daAuditState.relExtraX = extraRelXArr;
    _daAuditState.stats = {
        hasAnyZ,
        minZ: hasNonVoidZ ? minNonVoidZ : (hasAnyZ ? minAllZ : 0),
        maxZ: hasNonVoidZ ? maxNonVoidZ : (hasAnyZ ? maxAllZ : 0),
        totalOpaque,
        countGt31,
        countStripesFlat,
        countStripesCapped,
        countRepeats,
        countSeams,
        countBehind,
        countGaps,
        countNoZ
    };
    if (_daAuditState.hoverX >= w || _daAuditState.hoverY >= h) {
        _daAuditState.hoverX = -1;
        _daAuditState.hoverY = -1;
    }
}

export function da_renderDepthAuditToImageData(dst, w, h) {
    _daComputeAuditBuffer(w, h);
    const da = _daAuditState;
    if (!da.st || !da.stats) return;

    const subMode = da.subMode || 'true_depth';
    const scale = da.scale || 'cell';
    const refProfile = da.refProfile || 'flat';
    const blockW = Math.max(4, da.blockW || 60);
    const blockH = Math.max(2, da.blockH || 30);
    const cellDenom = Math.max(1, blockH - 1);
    const autoMin = da.stats.minZ;
    const autoSpan = da.stats.maxZ - autoMin;
    const heatMax = Math.max(cellDenom, da.stats.maxZ);
    const halfBh = Math.floor(blockH / 2);
    const heatRgb = [0, 0, 0];

    for (let y = 0; y < h; y++) {
        const rowBase = y * w;
        for (let x = 0; x < w; x++) {
            const idx = rowBase + x;
            const pOff = idx * 4;
            const st = da.st[idx];
            const hasMain = (st & _DA_ST_HAS_MAIN) !== 0;
            const hasMainZ = (st & _DA_ST_HAS_MAIN_Z) !== 0;
            const hasExtraPx = (st & _DA_ST_HAS_EXTRA_PX) !== 0;
            const hasExtraZ = (st & _DA_ST_HAS_EXTRA_Z) !== 0;

            if (subMode === 'seams' && (st & _DA_ST_MASK_GAP) !== 0) {
                dst[pOff] = 255; dst[pOff + 1] = 48; dst[pOff + 2] = 200; dst[pOff + 3] = 255;
                continue;
            }
            if (!hasMain && !hasExtraPx) continue;

            if (!hasMainZ && !hasExtraZ) {
                const checker = ((x >> 1) + (y >> 1)) & 1;
                dst[pOff] = checker ? 185 : 95;
                dst[pOff + 1] = 24;
                dst[pOff + 2] = checker ? 135 : 70;
                dst[pOff + 3] = 255;
                continue;
            }

            const extraWins = (da.exFlags[idx] & _DA_EX_EXTRA_WINS) !== 0;
            const effZ = da.effZ[idx];

            if (subMode === 'true_depth') {
                if (scale === 'literal') {
                    dst[pOff] = effZ; dst[pOff + 1] = effZ; dst[pOff + 2] = effZ;
                } else if (scale === 'auto') {
                    const normAuto = autoSpan > 0
                        ? Math.max(0, Math.min(1, (effZ - autoMin) / autoSpan))
                        : Math.max(0, Math.min(1, effZ / cellDenom));
                    const v = Math.round(normAuto * 255);
                    dst[pOff] = v; dst[pOff + 1] = v; dst[pOff + 2] = v;
                } else if (scale === 'heat') {
                    _daHeatColor(effZ / heatMax, heatRgb);
                    dst[pOff] = heatRgb[0]; dst[pOff + 1] = heatRgb[1]; dst[pOff + 2] = heatRgb[2];
                } else {
                    if (effZ <= cellDenom) {
                        const v = Math.round((effZ / cellDenom) * 255);
                        dst[pOff] = v; dst[pOff + 1] = v; dst[pOff + 2] = v;
                    } else {
                        const over = Math.min(1, (effZ - cellDenom) / Math.max(1, 255 - cellDenom));
                        dst[pOff] = Math.round(165 - over * 75);
                        dst[pOff + 1] = Math.round(215 - over * 35);
                        dst[pOff + 2] = 255;
                    }
                }
                dst[pOff + 3] = 255;
            } else if (subMode === 'overlay_check') {
                if (hasExtraZ && (extraWins || !hasMainZ)) {
                    const relExtraX = da.relExtraX[idx];
                    if (relExtraX !== -32768) {
                        const faceExp = _daExpectedFaceZ(relExtraX, blockW, blockH);
                        const fDelta = da.extraZ[idx] - faceExp;
                        if (fDelta === 0) {
                            dst[pOff] = 58; dst[pOff + 1] = 134; dst[pOff + 2] = 114;
                        } else if (fDelta < 0) {
                            dst[pOff] = 186; dst[pOff + 1] = 112; dst[pOff + 2] = 86;
                        } else {
                            dst[pOff] = 82; dst[pOff + 1] = 118; dst[pOff + 2] = 176;
                        }
                    } else {
                        dst[pOff] = 96; dst[pOff + 1] = 110; dst[pOff + 2] = 132;
                    }
                    dst[pOff + 3] = 255;
                } else if (hasMainZ) {
                    const localY = da.localY[idx];
                    if (localY !== 0xFFFF) {
                        const flatExp = Math.max(0, cellDenom - localY);
                        const exp = refProfile === 'capped' ? Math.min(halfBh, flatExp) : flatExp;
                        const delta = da.mainZ[idx] - exp;
                        const isRep = (st & _DA_ST_MAIN_ROW_REPEAT) !== 0;
                        if (delta <= -2) {
                            dst[pOff] = 232; dst[pOff + 1] = 68; dst[pOff + 2] = 76;
                        } else if (delta === -1 || isRep) {
                            dst[pOff] = 245; dst[pOff + 1] = 180; dst[pOff + 2] = 32;
                        } else if (delta > 0) {
                            dst[pOff] = 46; dst[pOff + 1] = 178; dst[pOff + 2] = 224;
                        } else {
                            dst[pOff] = 38; dst[pOff + 1] = 178; dst[pOff + 2] = 102;
                        }
                    } else {
                        dst[pOff] = 96; dst[pOff + 1] = 110; dst[pOff + 2] = 132;
                    }
                    dst[pOff + 3] = 255;
                } else {
                    const checker = ((x >> 1) + (y >> 1)) & 1;
                    dst[pOff] = checker ? 185 : 95;
                    dst[pOff + 1] = 24;
                    dst[pOff + 2] = checker ? 135 : 70;
                    dst[pOff + 3] = 255;
                }
            } else {
                if ((st & _DA_ST_SEAM_EQUAL_Z) !== 0) {
                    dst[pOff] = 255; dst[pOff + 1] = 204; dst[pOff + 2] = 24;
                } else if ((st & _DA_ST_EXTRA_BEHIND) !== 0) {
                    dst[pOff] = 235; dst[pOff + 1] = 64; dst[pOff + 2] = 80;
                } else if (effZ === 0) {
                    dst[pOff] = 56; dst[pOff + 1] = 214; dst[pOff + 2] = 255;
                } else if (effZ === 255) {
                    dst[pOff] = 148; dst[pOff + 1] = 86; dst[pOff + 2] = 232;
                } else if (hasExtraZ && hasMainZ && extraWins) {
                    dst[pOff] = 34; dst[pOff + 1] = 197; dst[pOff + 2] = 150;
                } else {
                    const norm = Math.max(0, Math.min(1, effZ / cellDenom));
                    const v = Math.round(28 + norm * 88);
                    dst[pOff] = v; dst[pOff + 1] = v; dst[pOff + 2] = v;
                }
                dst[pOff + 3] = 255;
            }
        }
    }
    da_syncBarUi();
}

function _daRenderReadout() {
    const el = document.getElementById('depthAuditReadout');
    if (!el) return;
    const da = _daAuditState;
    const hx = da.hoverX;
    const hy = da.hoverY;
    if (!da.st || hx < 0 || hy < 0 || hx >= da.width || hy >= da.height) {
        el.innerHTML = `<span class="da-hint">${_daEscapeHtml(t('audit_hover_hint'))}</span>`;
        return;
    }
    const idx = hy * da.width + hx;
    const st = da.st[idx];
    const hasMain = (st & _DA_ST_HAS_MAIN) !== 0;
    const hasMainZ = (st & _DA_ST_HAS_MAIN_Z) !== 0;
    const hasExtraPx = (st & _DA_ST_HAS_EXTRA_PX) !== 0;
    const hasExtraZ = (st & _DA_ST_HAS_EXTRA_Z) !== 0;
    const isRepeat = (st & _DA_ST_MAIN_ROW_REPEAT) !== 0;
    const isSeam = (st & _DA_ST_SEAM_EQUAL_Z) !== 0;
    const isBehind = (st & _DA_ST_EXTRA_BEHIND) !== 0;
    const isGap = (st & _DA_ST_MASK_GAP) !== 0;

    if (!hasMain && !hasExtraPx && !isGap) {
        el.innerHTML = `<span class="da-hint">(${hx},${hy}) · ${_daEscapeHtml(t('audit_hover_hint'))}</span>`;
        return;
    }
    if (isGap) {
        el.innerHTML = `<span class="da-rd-item">(${hx},${hy})</span>`
            + `<span class="da-tags"><span class="da-tag is-magenta">${_daEscapeHtml(t('audit_tag_gap'))}</span></span>`;
        return;
    }

    const slot = da.slot[idx];
    const tileH = da.tileH[idx];
    const mainZ = da.mainZ[idx];
    const extraZ = da.extraZ[idx];
    const effZ = da.effZ[idx];
    const finalDepth = da.finalDepth[idx];
    const localX = da.localX[idx];
    const localY = da.localY[idx];
    const relExtraX = da.relExtraX[idx];
    const fmtDelta = (v) => (v > 0 ? `+${v}` : String(v));

    const items = [];
    if (slot !== 0xFFFF) {
        items.push(_daEscapeHtml(t('audit_rd_tile').replace('{{slot}}', slot).replace('{{h}}', tileH)));
    }
    if (hasMain && localX !== 0xFFFF && localY !== 0xFFFF) {
        items.push(`(${localX},${localY})`);
    } else {
        items.push(`(${hx},${hy})`);
    }
    if (hasMainZ) {
        items.push(_daEscapeHtml(t('audit_rd_main').replace('{{z}}', mainZ).replace('{{hex}}', _daHex2(mainZ))));
    }
    if (hasExtraZ) {
        items.push(_daEscapeHtml(t('audit_rd_extra').replace('{{z}}', extraZ).replace('{{hex}}', _daHex2(extraZ))));
    }
    if (finalDepth !== 0xFFFF) {
        items.push(_daEscapeHtml(t('audit_rd_final').replace('{{depth}}', finalDepth)));
    }

    let mainDelta = null;
    if (hasMainZ && localY !== 0xFFFF && da.blockH > 0) {
        const exp = _daExpectedMainZ(localY, da.blockH, da.refProfile);
        mainDelta = mainZ - exp;
        items.push(_daEscapeHtml(t('audit_rd_exp').replace('{{exp}}', exp).replace('{{delta}}', fmtDelta(mainDelta))));
    }
    if (hasExtraZ && relExtraX !== -32768 && da.blockW > 0 && da.blockH > 0) {
        const faceExp = _daExpectedFaceZ(relExtraX, da.blockW, da.blockH);
        const faceDelta = extraZ - faceExp;
        items.push(_daEscapeHtml(t('audit_rd_face').replace('{{exp}}', faceExp).replace('{{delta}}', fmtDelta(faceDelta))));
    }

    const tags = [];
    if ((hasMain && !hasMainZ) || (hasExtraPx && !hasExtraZ)) {
        tags.push({ cls: 'is-danger', text: t('audit_tag_noz') });
    }
    if (isBehind) tags.push({ cls: 'is-danger', text: t('audit_tag_behind') });
    if (isSeam) tags.push({ cls: 'is-warn', text: t('audit_tag_seam') });
    if (isRepeat) tags.push({ cls: 'is-warn', text: t('audit_tag_repeat') });
    if (mainDelta !== null) {
        if (mainDelta <= -2) tags.push({ cls: 'is-danger', text: t('audit_tag_stripe') });
        else if (mainDelta === -1) tags.push({ cls: 'is-warn', text: t('audit_tag_closer') });
        else if (mainDelta > 0) tags.push({ cls: 'is-info', text: t('audit_tag_deeper') });
    }
    if (effZ === 0 && (hasMainZ || hasExtraZ)) tags.push({ cls: 'is-cyan', text: t('audit_tag_z0') });
    else if (effZ === 255 && (hasMainZ || hasExtraZ)) tags.push({ cls: 'is-violet', text: t('audit_tag_z255') });
    if (tags.length === 0) tags.push({ cls: 'is-ok', text: t('audit_tag_ok') });

    const itemsHtml = items.map((txt) => `<span class="da-rd-item">${txt}</span>`).join('<span class="da-rd-sep">·</span>');
    const tagsHtml = tags.map((tg) => `<span class="da-tag ${tg.cls}">${_daEscapeHtml(tg.text)}</span>`).join('');
    el.innerHTML = `${itemsHtml}<span class="da-tags">${tagsHtml}</span>`;
}

export function da_syncBarUi() {
    const bar = document.getElementById('depthAuditBar');
    const active = Boolean(state.tmpData && state.visualMode === 'depth_audit');
    if (bar) bar.hidden = !active;
    if (!active) return;

    const da = _daAuditState;
    bar.querySelectorAll('[data-da-sub]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-da-sub') === da.subMode);
    });
    const scaleSel = document.getElementById('daScaleSel');
    if (scaleSel) {
        scaleSel.hidden = da.subMode !== 'true_depth';
        if (scaleSel.value !== da.scale) scaleSel.value = da.scale;
    }
    const refSel = document.getElementById('daRefSel');
    if (refSel) {
        refSel.hidden = da.subMode !== 'overlay_check';
        if (refSel.value !== da.refProfile) refSel.value = da.refProfile;
    }
    const chipsEl = document.getElementById('depthAuditChips');
    if (chipsEl) {
        const st = da.stats;
        if (!st) {
            chipsEl.innerHTML = '';
        } else {
            const chips = [];
            if (st.hasAnyZ) {
                chips.push(`<span class="da-chip">${_daEscapeHtml(t('audit_chip_range').replace('{{min}}', st.minZ).replace('{{max}}', st.maxZ))}</span>`);
            }
            if (st.countGt31 > 0) {
                chips.push(`<span class="da-chip is-info">${_daEscapeHtml(t('audit_chip_gt31').replace('{{count}}', _daFmtNum(st.countGt31)))}</span>`);
            }
            const stripes = _daActiveStripes();
            if (stripes > 0) {
                chips.push(`<span class="da-chip is-warn">${_daEscapeHtml(t('audit_chip_stripes').replace('{{count}}', _daFmtNum(stripes)))}</span>`);
            }
            if (st.countRepeats > 0) {
                chips.push(`<span class="da-chip is-warn">${_daEscapeHtml(t('audit_chip_repeats').replace('{{count}}', _daFmtNum(st.countRepeats)))}</span>`);
            }
            if (st.countSeams > 0) {
                chips.push(`<span class="da-chip is-warn">${_daEscapeHtml(t('audit_chip_seams').replace('{{count}}', _daFmtNum(st.countSeams)))}</span>`);
            }
            if (st.countBehind > 0) {
                chips.push(`<span class="da-chip is-danger">${_daEscapeHtml(t('audit_chip_behind').replace('{{count}}', _daFmtNum(st.countBehind)))}</span>`);
            }
            if (st.countGaps > 0) {
                chips.push(`<span class="da-chip is-magenta">${_daEscapeHtml(t('audit_chip_gaps').replace('{{count}}', _daFmtNum(st.countGaps)))}</span>`);
            }
            if (st.countNoZ > 0) {
                chips.push(`<span class="da-chip is-danger">${_daEscapeHtml(t('audit_chip_noz').replace('{{count}}', _daFmtNum(st.countNoZ)))}</span>`);
            }
            if (st.totalOpaque > 0 && stripes === 0 && st.countRepeats === 0 && st.countSeams === 0
                && st.countBehind === 0 && st.countGaps === 0 && st.countNoZ === 0) {
                chips.push(`<span class="da-chip is-ok">${_daEscapeHtml(t('audit_chip_clean'))}</span>`);
            }
            chipsEl.innerHTML = chips.join('');
        }
    }
    _daRenderReadout();
}

export function da_updateHover(x, y) {
    if (state.visualMode !== 'depth_audit') return;
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (_daAuditState.hoverX === px && _daAuditState.hoverY === py) return;
    _daAuditState.hoverX = px;
    _daAuditState.hoverY = py;
    _daRenderReadout();
}

export function da_clearHover() {
    if (_daAuditState.hoverX === -1 && _daAuditState.hoverY === -1) return;
    _daAuditState.hoverX = -1;
    _daAuditState.hoverY = -1;
    if (state.visualMode === 'depth_audit') _daRenderReadout();
}

function _daGetZTestSprite(kind, bw, bh) {
    if (kind === 'overlay') {
        const ow = Math.max(16, Math.min(128, Math.round(Number(bw) || 60)));
        const oh = Math.max(8, Math.min(64, Math.round(Number(bh) || 30)));
        const cacheKey = `overlay:${ow}x${oh}`;
        const cached = _daSpriteCache.get(cacheKey);
        if (cached) return cached;
        const pixels = new Uint8ClampedArray(ow * oh * 4);
        const put = (x, y, r, g, b) => {
            if (x < 0 || x >= ow || y < 0 || y >= oh) return;
            const off = (y * ow + x) * 4;
            pixels[off] = r; pixels[off + 1] = g; pixels[off + 2] = b; pixels[off + 3] = 255;
        };
        const cx = (ow - 1) * 0.5;
        const cy = (oh - 1) * 0.5;
        const rx = Math.max(4, ow * 0.5 - 1);
        const ry = Math.max(2, oh * 0.5 - 0.5);
        for (let y = 0; y < oh; y++) {
            const ny = Math.abs(y - cy) / ry;
            for (let x = 0; x < ow; x++) {
                const nx = Math.abs(x - cx) / rx;
                const d = nx + ny;
                if (d > 0.96) continue;
                if (d > 0.84) put(x, y, 16, 46, 26);
                else {
                    const chk = ((x + y) & 1) === 0;
                    put(x, y, chk ? 22 : 18, chk ? 74 : 62, chk ? 38 : 32);
                }
            }
        }
        const crystals = [
            { ux: 0.0, uy: -0.05, s: 1.0 }, { ux: -0.34, uy: 0.06, s: 0.78 },
            { ux: 0.34, uy: 0.02, s: 0.82 }, { ux: -0.14, uy: -0.34, s: 0.68 },
            { ux: 0.18, uy: -0.30, s: 0.66 }, { ux: -0.16, uy: 0.32, s: 0.72 },
            { ux: 0.20, uy: 0.30, s: 0.70 }
        ];
        const baseH = Math.max(4, Math.round(oh * 0.28));
        const baseW = Math.max(2, Math.round(ow * 0.065));
        for (let i = 0; i < crystals.length; i++) {
            const c = crystals[i];
            const bx = Math.round(cx + c.ux * rx);
            const by = Math.round(cy + c.uy * ry);
            const ch = Math.max(3, Math.round(baseH * c.s));
            const cwHalf = Math.max(1, Math.round(baseW * c.s));
            for (let sx = -cwHalf; sx <= cwHalf + 1; sx++) put(bx + sx, by + 1, 10, 32, 18);
            for (let dy = 0; dy < ch; dy++) {
                const py = by - dy;
                const frac = dy / Math.max(1, ch - 1);
                const halfSpan = Math.max(0, Math.round(cwHalf * (1 - frac * 0.82)));
                for (let sx = -halfSpan; sx <= halfSpan; sx++) {
                    const px = bx + sx;
                    if (Math.abs(px - cx) / rx + Math.abs(py - cy) / ry > 0.96) continue;
                    if (sx === 0 && frac >= 0.25 && frac <= 0.88) put(px, py, 206, 255, 186);
                    else if (sx <= 0) put(px, py, 74, 242, 104);
                    else put(px, py, 28, 178, 72);
                }
            }
        }
        const sprite = { w: ow, h: oh, footX: Math.floor(ow / 2), footY: Math.floor(oh / 2), pixels };
        _daSpriteCache.set(cacheKey, sprite);
        return sprite;
    }
    const key = (kind === 'vehicle' || kind === 'pillar') ? kind : 'infantry';
    const cached = _daSpriteCache.get(key);
    if (cached) return cached;
    const w = key === 'vehicle' ? 30 : (key === 'pillar' ? 14 : 12);
    const h = key === 'pillar' ? 54 : 22;
    const pixels = new Uint8ClampedArray(w * h * 4);
    const put = (x, y, r, g, b) => {
        if (x < 0 || x >= w || y < 0 || y >= h) return;
        const off = (y * w + x) * 4;
        pixels[off] = r; pixels[off + 1] = g; pixels[off + 2] = b; pixels[off + 3] = 255;
    };
    const fillRect = (x0, y0, rw, rh, fill, border) => {
        for (let y = y0; y < y0 + rh; y++) {
            for (let x = x0; x < x0 + rw; x++) {
                const isEdge = x === x0 || x === x0 + rw - 1 || y === y0 || y === y0 + rh - 1;
                const col = (isEdge && border) ? border : fill;
                put(x, y, col[0], col[1], col[2]);
            }
        }
    };
    const ol = [10, 18, 28];
    if (key === 'infantry') {
        fillRect(4, 1, 4, 4, [250, 214, 165], ol);
        fillRect(3, 5, 6, 8, [0, 235, 160], ol);
        fillRect(1, 6, 2, 6, [0, 190, 132], ol);
        fillRect(9, 6, 2, 6, [0, 190, 132], ol);
        fillRect(3, 13, 3, 8, [56, 189, 248], ol);
        fillRect(6, 13, 3, 8, [56, 189, 248], ol);
        fillRect(2, 20, 4, 2, [245, 158, 11], ol);
        fillRect(6, 20, 4, 2, [245, 158, 11], ol);
    } else if (key === 'vehicle') {
        fillRect(2, 13, 26, 8, [38, 52, 70], ol);
        for (let wx = 4; wx < 25; wx += 4) fillRect(wx, 15, 3, 4, [148, 163, 184], ol);
        fillRect(1, 8, 28, 7, [0, 224, 152], ol);
        fillRect(7, 3, 14, 6, [56, 189, 248], ol);
        fillRect(20, 4, 9, 3, [226, 232, 240], ol);
    } else {
        fillRect(2, 1, 10, 52, [0, 224, 152], ol);
        for (let y = 6; y < 50; y += 6) fillRect(3, y, 8, 2, (y % 12 === 0) ? [56, 189, 248] : [16, 120, 96], null);
        fillRect(1, 1, 12, 3, [245, 158, 11], ol);
        fillRect(1, 50, 12, 3, [245, 158, 11], ol);
    }
    const sprite = { w, h, footX: Math.floor(w / 2), footY: h - 1, pixels };
    _daSpriteCache.set(key, sprite);
    return sprite;
}

export function da_prepareRealZMode(dst, w, h) {
    _daComputeAuditBuffer(w, h);
    const da = _daAuditState;
    const count = w * h;
    const depth = new Uint16Array(count).fill(0xFFFF);
    const elev = new Uint8Array(count);
    const kind = new Uint8Array(count);
    let minZ = 0xFFFF;

    for (let i = 0; i < count; i++) {
        const st = da.st[i];
        const hasMain = (st & _DA_ST_HAS_MAIN) !== 0;
        const hasExtraPx = (st & _DA_ST_HAS_EXTRA_PX) !== 0;
        if (!hasMain && !hasExtraPx) continue;
        if (da.finalDepth[i] !== 0xFFFF) {
            depth[i] = da.finalDepth[i];
            elev[i] = da.tileH[i];
            kind[i] = 1;
            if (depth[i] < minZ) minZ = depth[i];
        } else {
            kind[i] = 2;
        }
    }

    _daRealZ.width = w;
    _daRealZ.heightPx = h;
    _daRealZ.depth = depth;
    _daRealZ.elev = elev;
    _daRealZ.kind = kind;

    if (!_daRealZ.active && !_daRealZ.pinned) {
        let bx0 = w, by0 = h, bx1 = -1, by1 = -1;
        for (let py = 0; py < h; py++) {
            const rb = py * w;
            for (let px = 0; px < w; px++) {
                if (kind[rb + px] === 1) {
                    if (px < bx0) bx0 = px;
                    if (px > bx1) bx1 = px;
                    if (py < by0) by0 = py;
                    if (py > by1) by1 = py;
                }
            }
        }
        _daRealZ.footX = bx1 >= bx0 ? Math.round((bx0 + bx1) / 2) : Math.floor(w / 2);
        _daRealZ.footY = by1 >= by0 ? Math.round((by0 + by1) / 2) : Math.floor(h / 2);
        _daRealZ.active = true;
        _daRealZ.autoPlaced = true;
    }

    if (_daRealZ.bg === 'zbuffer') {
        let maxZ = minZ;
        let clampedMaxZ = minZ;
        let hasInRange = false;
        if (minZ < 0xFFFF) {
            const limit = minZ + 180;
            for (let i = 0; i < count; i++) {
                if (kind[i] !== 1) continue;
                const dv = depth[i];
                if (dv > maxZ) maxZ = dv;
                if (dv <= limit) {
                    if (!hasInRange || dv > clampedMaxZ) clampedMaxZ = dv;
                    hasInRange = true;
                }
            }
        }
        const visMax = hasInRange ? clampedMaxZ : maxZ;
        const span = Math.max(1, visMax - minZ);
        for (let i = 0; i < count; i++) {
            const off = i * 4;
            if (kind[i] === 1) {
                const norm = Math.max(0, Math.min(1, 1 - (depth[i] - minZ) / span));
                const v = Math.round(22 + norm * 228);
                dst[off] = Math.max(0, v - 8);
                dst[off + 1] = v;
                dst[off + 2] = Math.min(255, v + 10);
                dst[off + 3] = 255;
            } else if (kind[i] === 2) {
                const x = i % w;
                const y = Math.floor(i / w);
                const chk = ((x >> 1) + (y >> 1)) & 1;
                dst[off] = chk ? 185 : 95;
                dst[off + 1] = 24;
                dst[off + 2] = chk ? 135 : 70;
                dst[off + 3] = 255;
            }
        }
    }
    da_syncRealZBarUi(null);
}

export function da_isRealZBufferBg() {
    return state.visualMode === 'real_zdata' && _daRealZ.bg === 'zbuffer';
}

export function da_syncRealZBarUi(footZ = null) {
    const bar = document.getElementById('realZTestBar');
    const active = Boolean(state.tmpData && state.visualMode === 'real_zdata');
    if (bar) bar.hidden = !active;
    if (!active) {
        _daRealZ.active = false;
        _daRealZ.autoPlaced = false;
        _daRealZ.pinned = false;
        return;
    }

    const sprSel = document.getElementById('rzSpriteSel');
    const bgSel = document.getElementById('rzBgSel');
    const autoChk = document.getElementById('rzAutoHeight');
    const hIn = document.getElementById('rzHeightIn');
    const adjIn = document.getElementById('rzAdjustIn');
    const gradSel = document.getElementById('rzGradSel');
    const statusEl = document.getElementById('rzStatusChip');

    if (sprSel && sprSel.value !== _daRealZ.sprite) sprSel.value = _daRealZ.sprite;
    if (bgSel && bgSel.value !== _daRealZ.bg) bgSel.value = _daRealZ.bg;
    if (autoChk && autoChk.checked !== _daRealZ.autoHeight) autoChk.checked = _daRealZ.autoHeight;
    if (hIn) {
        const autoDisabled = Boolean(_daRealZ.autoHeight);
        hIn.disabled = autoDisabled;
        if (document.activeElement !== hIn) hIn.value = String(_daRealZ.height);
        const btnHm = document.getElementById('btnRzHeightMinus');
        const btnHp = document.getElementById('btnRzHeightPlus');
        const hWrap = document.getElementById('rzHeightStepper');
        if (btnHm) btnHm.disabled = autoDisabled;
        if (btnHp) btnHp.disabled = autoDisabled;
        if (hWrap) hWrap.classList.toggle('is-disabled', autoDisabled);
    }
    if (adjIn && document.activeElement !== adjIn) adjIn.value = String(_daRealZ.zAdjust);
    if (gradSel) {
        const isOv = _daRealZ.sprite === 'overlay';
        gradSel.disabled = isOv;
        const tgtGrad = isOv ? 'ground' : _daRealZ.gradient;
        if (gradSel.value !== tgtGrad) gradSel.value = tgtGrad;
    }
    if (statusEl) {
        statusEl.classList.toggle('is-pinned', Boolean(_daRealZ.pinned));
        const pinTxt = _daRealZ.pinned ? t('ztest_hint_pinned') : t('ztest_hint_hover');
        const zTxt = Number.isFinite(footZ)
            ? t('ztest_foot_readout').replace('{{z}}', String(footZ - _DA_REAL_DEPTH_ORIGIN))
            : t('ztest_foot_void');
        statusEl.textContent = `${pinTxt} · ${zTxt}`;
    }
}

export function da_renderRealZOverlay() {
    const layer = document.getElementById('ztestOverlayCanvas');
    const mainCv = document.getElementById('mainCanvas');
    if (!layer || !mainCv) return;
    const cw = mainCv.width || 0;
    const ch = mainCv.height || 0;
    if (state.visualMode !== 'real_zdata' || !_daRealZ.active || cw <= 0 || ch <= 0 || !_daRealZ.depth
        || _daRealZ.width !== cw || _daRealZ.heightPx !== ch) {
        layer.hidden = true;
        da_syncRealZBarUi(null);
        return;
    }

    const footX = Math.max(0, Math.min(cw - 1, Math.round(_daRealZ.footX)));
    const footY = Math.max(0, Math.min(ch - 1, Math.round(_daRealZ.footY)));
    const footIdx = footY * cw + footX;
    if (_daRealZ.autoHeight && _daRealZ.kind && _daRealZ.kind[footIdx] === 1) {
        _daRealZ.height = _daRealZ.elev[footIdx];
    }

    const bw = Math.max(4, Number(state.cx) || 60);
    const bh = Math.max(2, Number(state.cy) || 30);
    const halfBh = Math.floor(bh / 2);
    const spriteElev = state.flatCells ? 0 : (_daRealZ.height * halfBh);
    const bottomZ = _DA_REAL_DEPTH_ORIGIN - footY - spriteElev + _daRealZ.zAdjust;
    const isOverlay = _daRealZ.sprite === 'overlay';
    const sprite = _daGetZTestSprite(_daRealZ.sprite, bw, bh);

    if (layer.width !== cw || layer.height !== ch) {
        layer.width = cw;
        layer.height = ch;
    }
    layer.hidden = false;

    const g = layer.getContext('2d');
    if (!g) return;
    const out = g.createImageData(cw, ch);
    const dst = out.data;
    const startX = footX - sprite.footX;
    const startY = footY - sprite.footY;

    for (let sy = 0; sy < sprite.h; sy++) {
        const cy = startY + sy;
        if (cy < 0 || cy >= ch) continue;
        const dy = sprite.footY - sy;
        let rowZ = bottomZ;
        if (isOverlay) rowZ = _DA_REAL_DEPTH_ORIGIN - cy - spriteElev + _daRealZ.zAdjust;
        else if (_daRealZ.gradient === 'deg90') rowZ = bottomZ - Math.floor(dy / 3);
        else if (_daRealZ.gradient === 'deg45') rowZ = bottomZ + Math.floor((dy * 2) / 3);
        else rowZ = bottomZ + dy;

        const rowBase = cy * cw;
        const srcRow = sy * sprite.w;
        for (let sx = 0; sx < sprite.w; sx++) {
            const cx = startX + sx;
            if (cx < 0 || cx >= cw) continue;
            const sOff = (srcRow + sx) * 4;
            if (sprite.pixels[sOff + 3] === 0) continue;
            const pIdx = rowBase + cx;
            const dOff = pIdx * 4;
            const occluded = _daRealZ.kind[pIdx] === 1
                && (isOverlay ? (rowZ >= _daRealZ.depth[pIdx]) : (rowZ > _daRealZ.depth[pIdx]));
            if (occluded) {
                if (((cx + cy) & 1) === 0) {
                    dst[dOff] = 255; dst[dOff + 1] = 72; dst[dOff + 2] = 108; dst[dOff + 3] = 104;
                }
            } else {
                dst[dOff] = sprite.pixels[sOff];
                dst[dOff + 1] = sprite.pixels[sOff + 1];
                dst[dOff + 2] = sprite.pixels[sOff + 2];
                dst[dOff + 3] = 255;
            }
        }
    }

    for (let ox = -2; ox <= 2; ox++) {
        const cx = footX + ox;
        if (cx < 0 || cx >= cw) continue;
        const dOff = (footY * cw + cx) * 4;
        dst[dOff] = 255; dst[dOff + 1] = 230; dst[dOff + 2] = 64; dst[dOff + 3] = 230;
    }
    g.putImageData(out, 0, 0);
    da_syncRealZBarUi(bottomZ);
}

export function da_handleRealZHover(x, y) {
    if (state.visualMode !== 'real_zdata' || _daRealZ.pinned) return;
    if (x < 0 || y < 0 || x >= _daRealZ.width || y >= _daRealZ.heightPx) {
        if (!_daRealZ.autoPlaced) {
            _daRealZ.active = false;
            da_renderRealZOverlay();
        }
        return;
    }
    _daRealZ.autoPlaced = false;
    _daRealZ.active = true;
    _daRealZ.footX = x;
    _daRealZ.footY = y;
    da_renderRealZOverlay();
}

export function da_handleRealZLeave() {
    if (state.visualMode !== 'real_zdata' || _daRealZ.pinned || _daRealZ.autoPlaced) return;
    _daRealZ.active = false;
    da_renderRealZOverlay();
}

export function da_handleRealZClick(x, y) {
    if (state.visualMode !== 'real_zdata') return false;
    if (x < 0 || y < 0 || x >= _daRealZ.width || y >= _daRealZ.heightPx) return false;
    _daRealZ.autoPlaced = false;
    _daRealZ.pinned = !_daRealZ.pinned;
    _daRealZ.active = true;
    _daRealZ.footX = x;
    _daRealZ.footY = y;
    da_renderRealZOverlay();
    return true;
}

function _daMapPreviewColor(z, x, y, cellDenom, refMax, outRgb) {
    const mode = state.visualMode || 'normal';
    if (z === 255) {
        if (mode === 'zdata') {
            outRgb[0] = 0; outRgb[1] = 0; outRgb[2] = 0;
            return;
        }
        if (mode === 'depth_audit' && _daAuditState.subMode === 'seams') {
            outRgb[0] = 148; outRgb[1] = 86; outRgb[2] = 232;
            return;
        }
        const chk = (((x >> 1) + (y >> 1)) & 1) === 0;
        outRgb[0] = chk ? 132 : 64; outRgb[1] = 22; outRgb[2] = chk ? 110 : 54;
        return;
    }
    if (mode === 'zdata') {
        if (z < 32) {
            const g = Math.round((z * 255) / 31);
            outRgb[0] = g; outRgb[1] = g; outRgb[2] = g;
        } else {
            outRgb[0] = 255; outRgb[1] = 0; outRgb[2] = 0;
        }
        return;
    }
    if (mode === 'depth_audit') {
        const sc = _daAuditState.scale || 'cell';
        if (sc === 'literal') {
            outRgb[0] = z; outRgb[1] = z; outRgb[2] = z;
            return;
        }
        if (sc === 'heat') {
            _daHeatColor(z / Math.max(1, refMax), outRgb);
            return;
        }
        if (sc === 'auto') {
            const v = Math.round(Math.max(0, Math.min(1, z / Math.max(1, refMax))) * 255);
            outRgb[0] = v; outRgb[1] = v; outRgb[2] = v;
            return;
        }
        if (z <= cellDenom) {
            const v = Math.round((z / Math.max(1, cellDenom)) * 255);
            outRgb[0] = v; outRgb[1] = v; outRgb[2] = v;
        } else {
            const over = Math.min(1, (z - cellDenom) / Math.max(1, 255 - cellDenom));
            outRgb[0] = Math.round(165 - over * 75);
            outRgb[1] = Math.round(215 - over * 35);
            outRgb[2] = 255;
        }
        return;
    }
    const denom = Math.max(1, cellDenom, refMax);
    const v = Math.round(Math.max(0, Math.min(1, z / denom)) * 255);
    outRgb[0] = v; outRgb[1] = v; outRgb[2] = v;
}

function _daGetSelectedTargets() {
    const out = [];
    if (!state.tmpData || !state.tileSelection || state.tileSelection.size === 0) return out;
    const sorted = Array.from(state.tileSelection).sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i++) {
        const slot = sorted[i];
        const tile = state.tiles[slot];
        if (!tile || !tile.tileHeader) continue;
        const hasExtra = Boolean(tile.tileHeader.has_extra_data);
        const doBase = state.bondSelection || state.subSelection.has(`${slot}_base`);
        const doExtra = hasExtra && (state.bondSelection || state.subSelection.has(`${slot}_extra`));
        if (doBase || doExtra) {
            out.push({ slot, doBase, doExtra });
        }
    }
    return out;
}

export function da_renderZPreviewOverlay() {
    const layer = document.getElementById('zpreviewOverlayCanvas');
    const mainCv = document.getElementById('mainCanvas');
    if (!layer || !mainCv) return;
    const zp = _daZGen.preview;
    const cw = mainCv.width || 0;
    const ch = mainCv.height || 0;
    if (!zp || !zp.active || !state.tmpData || cw <= 0 || ch <= 0) {
        layer.hidden = true;
        return;
    }

    const bw = Math.max(4, Number(state.cx) || 60);
    const bh = Math.max(2, Number(state.cy) || 30);
    const halfW = Math.floor(bw / 2);
    const halfH = Math.floor(bh / 2);
    const cellDenom = Math.max(1, bh - 1);
    const uDenom = Math.max(1, bw - 1);
    const vDenom = Math.max(1, bh - 2);
    const viewBounds = state.viewBounds || state.worldBounds || { minX: 0, minY: 0 };
    const minX = Math.round(viewBounds.minX || 0);
    const minY = Math.round(viewBounds.minY || 0);
    const refMax = Math.max(cellDenom, Number(zp.maxZ) || 0, 31);

    if (layer.width !== cw || layer.height !== ch) {
        layer.width = cw;
        layer.height = ch;
    }

    const g = layer.getContext('2d');
    if (!g) {
        layer.hidden = true;
        return;
    }
    const img = g.createImageData(cw, ch);
    const dst = img.data;
    const rgb = [0, 0, 0];
    let paintedAny = false;

    const targets = _daGetSelectedTargets();
    if (zp.kind === 'procedural') {
        const isCellRamp = zp.preset === 'cell_full' || zp.preset === 'cell_half';
        for (let i = 0; i < targets.length; i++) {
            const tgt = targets[i];
            const tile = state.tiles[tgt.slot];
            if (!tile || !tile.tileHeader) continue;
            const th = tile.tileHeader;
            const elev = state.flatCells ? 0 : (Number(th.height) || 0) * halfH;

            if (tgt.doBase) {
                const bx = Math.round((Number(th.x) || 0) - minX);
                const by = Math.round((Number(th.y) || 0) - elev - minY);
                for (let row = 0; row < bh; row++) {
                    const ry = row < halfH ? row : (bh - 2 - row);
                    if (ry < 0) continue;
                    const cy = by + row;
                    if (cy < 0 || cy >= ch) continue;
                    const xOff = halfW - (ry + 1) * 2;
                    const rowW = (ry + 1) * 4;
                    const v = Math.max(0, Math.min(1, row / vDenom));
                    for (let j = 0; j < rowW; j++) {
                        const lx = xOff + j;
                        const cx = bx + lx;
                        if (cx < 0 || cx >= cw) continue;
                        let z;
                        if (isCellRamp) {
                            const raw = TmpTsFile.computeCellZRow(row, bh, zp.preset === 'cell_half');
                            z = zp.invert ? Math.max(0, Math.min(254, bh - 1) - raw) : raw;
                        } else {
                            const u = Math.max(0, Math.min(1, lx / uDenom));
                            z = da_evalPresetByte(zp.preset, u, v, zp.minZ, zp.maxZ, zp.invert);
                        }
                        _daMapPreviewColor(z, cx, cy, cellDenom, refMax, rgb);
                        const dOff = (cy * cw + cx) * 4;
                        dst[dOff] = rgb[0]; dst[dOff + 1] = rgb[1]; dst[dOff + 2] = rgb[2]; dst[dOff + 3] = 255;
                        paintedAny = true;
                    }
                }
            }

            if (tgt.doExtra && tile.extraImageData) {
                const ew = tile._extraImg_cx || th.cx_extra || 0;
                const eh = tile._extraImg_cy || th.cy_extra || 0;
                if (ew > 0 && eh > 0) {
                    const ex = Math.round((Number(th.x_extra) || 0) - minX);
                    const ey = Math.round((Number(th.y_extra) || 0) - elev - minY);
                    const euDen = Math.max(1, ew - 1);
                    const evDen = Math.max(1, eh - 1);
                    for (let py = 0; py < eh; py++) {
                        const cy = ey + py;
                        if (cy < 0 || cy >= ch) continue;
                        const v = Math.max(0, Math.min(1, py / evDen));
                        for (let px = 0; px < ew; px++) {
                            if ((tile.extraImageData[py * ew + px] || 0) === 0) continue;
                            const cx = ex + px;
                            if (cx < 0 || cx >= cw) continue;
                            const u = Math.max(0, Math.min(1, px / euDen));
                            const z = da_evalPresetByte(zp.preset, u, v, zp.minZ, zp.maxZ, zp.invert);
                            _daMapPreviewColor(z, cx, cy, cellDenom, refMax, rgb);
                            const dOff = (cy * cw + cx) * 4;
                            dst[dOff] = rgb[0]; dst[dOff + 1] = rgb[1]; dst[dOff + 2] = rgb[2]; dst[dOff + 3] = 255;
                            paintedAny = true;
                        }
                    }
                }
            }
        }
    } else if (zp.kind === 'extra_image') {
        for (let i = 0; i < targets.length; i++) {
            const tgt = targets[i];
            if (!tgt.doExtra) continue;
            const tile = state.tiles[tgt.slot];
            if (!tile || !tile.tileHeader || !tile.extraImageData) continue;
            const th = tile.tileHeader;
            const ew = tile._extraImg_cx || th.cx_extra || 0;
            const eh = tile._extraImg_cy || th.cy_extra || 0;
            if (ew <= 0 || eh <= 0) continue;
            const elev = state.flatCells ? 0 : (Number(th.height) || 0) * halfH;
            const ex = Math.round((Number(th.x_extra) || 0) - minX);
            const ey = Math.round((Number(th.y_extra) || 0) - elev - minY);
            const relOffX = (Number(th.x_extra) || 0) - (Number(th.x) || 0);
            for (let py = 0; py < eh; py++) {
                const cy = ey + py;
                if (cy < 0 || cy >= ch) continue;
                for (let px = 0; px < ew; px++) {
                    if ((tile.extraImageData[py * ew + px] || 0) === 0) continue;
                    const cx = ex + px;
                    if (cx < 0 || cx >= cw) continue;
                    const z = da_evalExtraZByte(zp.mode, px, py, ew, eh, zp.minZ, zp.maxZ, relOffX, bw, bh);
                    _daMapPreviewColor(z, cx, cy, cellDenom, refMax, rgb);
                    const dOff = (cy * cw + cx) * 4;
                    dst[dOff] = rgb[0]; dst[dOff + 1] = rgb[1]; dst[dOff + 2] = rgb[2]; dst[dOff + 3] = 255;
                    paintedAny = true;
                }
            }
        }
    }

    if (!paintedAny) {
        layer.hidden = true;
        return;
    }
    g.putImageData(img, 0, 0);
    const opaqueMode = state.visualMode === 'zdata' || state.visualMode === 'depth_audit';
    layer.style.opacity = opaqueMode ? '1' : '0.84';
    layer.hidden = false;
}

function _daClearZPreview() {
    if (!_daZGen.preview) return;
    _daZGen.preview = null;
    da_renderZPreviewOverlay();
}

export function da_closeZDataGenerator() {
    if (_daZGen.popEl) {
        _daZGen.popEl.remove();
        _daZGen.popEl = null;
        _daZGen.refreshFn = null;
    }
    _daClearZPreview();
}

export function da_notifyGeneratorRefresh() {
    if (!state.tmpData) {
        da_closeZDataGenerator();
        return;
    }
    if (_daZGen.popEl && typeof _daZGen.refreshFn === 'function') {
        try {
            _daZGen.refreshFn();
        } catch (_) {}
    } else if (_daZGen.preview && _daZGen.preview.active) {
        da_renderZPreviewOverlay();
    }
}

function _daApplyProceduralZToSelection() {
    const targets = _daGetSelectedTargets();
    if (targets.length === 0) return;
    const bw = Math.max(4, Number(state.cx) || 60);
    const bh = Math.max(2, Number(state.cy) || 30);
    const halfW = Math.floor(bw / 2);
    const halfH = Math.floor(bh / 2);
    const uDenom = Math.max(1, bw - 1);
    const vDenom = Math.max(1, bh - 2);
    const preset = _daZGen.preset || 'slope_n';
    const isCellRamp = preset === 'cell_full' || preset === 'cell_half';
    const updated = [];

    for (let i = 0; i < targets.length; i++) {
        const tgt = targets[i];
        const tile = state.tiles[tgt.slot];
        if (!tile || !tile.tileHeader) continue;
        const th = tile.tileHeader;

        if (!tile.zData || tile.zData.length !== bw * bh) {
            tile.zData = new Uint8Array(bw * bh).fill(0);
        }
        th.has_z_data = 1;
        th.flags = (th.flags || 0) | 0x02;

        if (tgt.doBase) {
            for (let row = 0; row < bh; row++) {
                const ry = row < halfH ? row : (bh - 2 - row);
                if (ry < 0) continue;
                const xOff = halfW - (ry + 1) * 2;
                const rowW = (ry + 1) * 4;
                const v = Math.max(0, Math.min(1, row / vDenom));
                const rowBase = row * bw;
                for (let j = 0; j < rowW; j++) {
                    const lx = xOff + j;
                    if (lx < 0 || lx >= bw) continue;
                    let z;
                    if (isCellRamp) {
                        const raw = TmpTsFile.computeCellZRow(row, bh, preset === 'cell_half');
                        z = _daZGen.invert ? Math.max(0, Math.min(254, bh - 1) - raw) : raw;
                    } else {
                        const u = Math.max(0, Math.min(1, lx / uDenom));
                        z = da_evalPresetByte(preset, u, v, _daZGen.procMin, _daZGen.procMax, _daZGen.invert);
                    }
                    tile.zData[rowBase + lx] = z;
                }
            }
        }

        if (tgt.doExtra && th.has_extra_data && tile.extraImageData) {
            const ew = tile._extraImg_cx || th.cx_extra || 0;
            const eh = tile._extraImg_cy || th.cy_extra || 0;
            if (ew > 0 && eh > 0) {
                const nextEz = new Uint8Array(ew * eh).fill(255);
                const euDen = Math.max(1, ew - 1);
                const evDen = Math.max(1, eh - 1);
                for (let py = 0; py < eh; py++) {
                    const v = Math.max(0, Math.min(1, py / evDen));
                    for (let px = 0; px < ew; px++) {
                        const idx = py * ew + px;
                        if ((tile.extraImageData[idx] || 0) === 0) continue;
                        const u = Math.max(0, Math.min(1, px / euDen));
                        nextEz[idx] = da_evalPresetByte(preset, u, v, _daZGen.procMin, _daZGen.procMax, _daZGen.invert);
                    }
                }
                tile.extraZData = nextEz;
                tile._extraZ_cx = ew;
                tile._extraZ_cy = eh;
            }
        }

        tile._v = (tile._v || 0) + 1;
        if (window.recomputeTileStateBounds) window.recomputeTileStateBounds(tile);
        updated.push(tgt.slot);
    }

    if (updated.length > 0) {
        if (typeof window.pushHistory === 'function') window.pushHistory(updated);
        if (typeof window.recomputeWorldBoundsFromState === 'function') window.recomputeWorldBoundsFromState();
        if (typeof window.renderCanvas === 'function') window.renderCanvas();
        if (typeof window.updateTilesList === 'function') window.updateTilesList();
        if (typeof window.updateTileProperties === 'function') window.updateTileProperties();
        if (typeof window.showPasteNotification === 'function') {
            const pDef = _DA_Z_PRESETS.find((p) => p.id === preset);
            const label = pDef ? t(pDef.labelKey) : preset;
            window.showPasteNotification(t('zgen_applied').replace('{{preset}}', label), 'success', 2000);
        }
    }
}

function _daPositionGeneratorPopover(popEl) {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    popEl.style.left = '0px';
    popEl.style.top = '0px';
    popEl.style.visibility = 'hidden';
    const pw = Math.max(320, popEl.offsetWidth || 336);
    const ph = popEl.offsetHeight || 340;
    let left;
    let top;
    if (_daZGen.lastPos && Number.isFinite(_daZGen.lastPos.left) && Number.isFinite(_daZGen.lastPos.top)) {
        left = _daZGen.lastPos.left;
        top = _daZGen.lastPos.top;
    } else {
        const rightPanel = document.getElementById('panelRight');
        const rpRect = (rightPanel && rightPanel.offsetWidth > 0) ? rightPanel.getBoundingClientRect() : null;
        const scArea = document.getElementById('canvasScrollArea');
        const stRect = scArea ? scArea.getBoundingClientRect() : null;
        if (rpRect && rpRect.width > 0) {
            left = Math.max(8, rpRect.left - pw - 12);
            top = Math.max(8, rpRect.top + 8);
        } else if (stRect) {
            left = Math.max(8, stRect.right - pw - 12);
            top = Math.max(8, stRect.top + 8);
        } else {
            left = vw - pw - 16;
            top = 72;
        }
    }
    left = Math.max(8, Math.min(Math.max(8, vw - pw - 8), left));
    top = Math.max(8, Math.min(Math.max(8, vh - ph - 8), top));
    popEl.style.left = `${Math.round(left)}px`;
    popEl.style.top = `${Math.round(top)}px`;
    popEl.style.visibility = '';
}

function _daClampGeneratorPopover() {
    const popEl = _daZGen.popEl;
    if (!popEl) return;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const pw = popEl.offsetWidth || 336;
    const ph = popEl.offsetHeight || 340;
    const curL = Number.parseFloat(popEl.style.left) || 8;
    const curT = Number.parseFloat(popEl.style.top) || 8;
    popEl.style.left = `${Math.round(Math.max(8, Math.min(Math.max(8, vw - pw - 8), curL)))}px`;
    popEl.style.top = `${Math.round(Math.max(8, Math.min(Math.max(8, vh - ph - 8), curT)))}px`;
}

export function da_openZDataGenerator(initialTab = 'procedural') {
    if (!state.tmpData) return;
    da_closeZDataGenerator();

    const bw = Math.max(4, Number(state.cx) || 60);
    const bh = Math.max(2, Number(state.cy) || 30);
    const defExtra = da_defaultExtraZRange(bw, bh);
    _daZGen.tab = initialTab === 'extra' ? 'extra' : 'procedural';
    _daZGen.procMax = Math.min(254, Math.max(1, bh - 1));
    _daZGen.extraMin = defExtra.min;
    _daZGen.extraMax = defExtra.max;

    const presetOpts = _DA_Z_PRESETS.map((p) => (
        `<option value="${p.id}"${p.id === _daZGen.preset ? ' selected' : ''}>${_daEscapeHtml(t(p.labelKey))}</option>`
    )).join('');

    const extraBtns = _DA_EXTRA_MODES.map((m) => (
        `<button type="button" class="da-zimg-btn" data-da-zimg="${m.id}">`
        + `<span class="da-zimg-swatch" style="background:${m.grad};"></span>`
        + `<span>${_daEscapeHtml(t(m.labelKey))}</span>`
        + '</button>'
    )).join('');

    const pop = document.createElement('div');
    pop.className = 'da-zgen-popover';
    pop.id = 'zDataGenFloatingPanel';
    pop.innerHTML = `
        <div class="da-zgen-hdr" data-da-zgen-drag title="${_daEscapeHtml(t('zgen_drag_hint'))}">
            <span class="da-zgen-grip" aria-hidden="true">⋮⋮</span>
            <span class="da-zgen-title">${_daEscapeHtml(t('zgen_title'))}</span>
            <span class="da-zgen-badge">${bw}×${bh}</span>
            <button type="button" class="da-zgen-close" data-da-zgen-close aria-label="${_daEscapeHtml(t('btn_close_about'))}">×</button>
        </div>
        <div class="da-zgen-tabs">
            <button type="button" class="da-zgen-tab${_daZGen.tab === 'procedural' ? ' is-active' : ''}" data-da-zgen-tab="procedural">${_daEscapeHtml(t('zgen_tab_procedural'))}</button>
            <button type="button" class="da-zgen-tab${_daZGen.tab === 'extra' ? ' is-active' : ''}" data-da-zgen-tab="extra">${_daEscapeHtml(t('zgen_tab_extra'))}</button>
        </div>
        <div class="da-zgen-body">
            <div class="da-zgen-preview-box">
                <div class="da-zgen-preview-stage">
                    <canvas class="da-zgen-preview-canvas" data-da-zgen-cv></canvas>
                </div>
                <div class="da-zgen-preview-meta">
                    <span class="da-zgen-range-lbl" data-da-zgen-range></span>
                    <span class="da-zgen-tgts-lbl" data-da-zgen-tgts></span>
                </div>
                <div class="da-zgen-warn" data-da-zgen-warn hidden>${_daEscapeHtml(t('zgen_gt31_warn'))}</div>
            </div>

            <div class="da-zgen-pane" data-da-zgen-pane="procedural"${_daZGen.tab === 'procedural' ? '' : ' hidden'}>
                <label class="da-zgen-field">
                    <span>${_daEscapeHtml(t('zgen_preset'))}</span>
                    <select class="da-zgen-sel" data-da-zgen-preset>${presetOpts}</select>
                </label>
                <div class="da-zgen-row2">
                    <div class="da-zgen-field">
                        <span>${_daEscapeHtml(t('zgen_min'))}</span>
                        <div class="input-stepper da-zgen-stepper" data-da-zgen-step-wrap="pmin">
                            <button type="button" class="step-btn step-btn-minus" data-da-step="-1">−</button>
                            <input type="number" class="input-step da-stepper-input" data-da-zgen-pmin min="0" max="254" step="1" value="${_daZGen.procMin}">
                            <button type="button" class="step-btn step-btn-plus" data-da-step="1">+</button>
                        </div>
                    </div>
                    <div class="da-zgen-field">
                        <span>${_daEscapeHtml(t('zgen_max'))}</span>
                        <div class="input-stepper da-zgen-stepper" data-da-zgen-step-wrap="pmax">
                            <button type="button" class="step-btn step-btn-minus" data-da-step="-1">−</button>
                            <input type="number" class="input-step da-stepper-input" data-da-zgen-pmax min="0" max="254" step="1" value="${_daZGen.procMax}">
                            <button type="button" class="step-btn step-btn-plus" data-da-step="1">+</button>
                        </div>
                    </div>
                </div>
                <div class="da-zgen-checks">
                    <label class="da-zgen-chk">
                        <input type="checkbox" data-da-zgen-inv${_daZGen.invert ? ' checked' : ''}>
                        <span>${_daEscapeHtml(t('zgen_invert'))}</span>
                    </label>
                    <label class="da-zgen-chk">
                        <input type="checkbox" data-da-zgen-live${_daZGen.livePreview ? ' checked' : ''}>
                        <span>${_daEscapeHtml(t('zgen_live_preview'))}</span>
                    </label>
                </div>
                <div class="da-zgen-actions" style="gap:6px;">
                    <button type="button" class="da-zgen-cancel" data-da-zgen-cancel style="padding:5px 10px;border-radius:4px;border:1px solid #4a5568;background:#1e293b;color:#cbd5e1;font-size:11.5px;cursor:pointer;">${_daEscapeHtml(t('btn_cancel'))}</button>
                    <button type="button" class="da-zgen-apply" data-da-zgen-apply>${_daEscapeHtml(t('zgen_apply'))}</button>
                </div>
            </div>

            <div class="da-zgen-pane" data-da-zgen-pane="extra"${_daZGen.tab === 'extra' ? '' : ' hidden'}>
                <div class="da-zgen-row2">
                    <div class="da-zgen-field">
                        <span>${_daEscapeHtml(t('zgen_min'))}</span>
                        <div class="input-stepper da-zgen-stepper">
                            <button type="button" class="step-btn step-btn-minus" data-da-step="-1">−</button>
                            <input type="number" class="input-step da-stepper-input" data-da-zgen-emin min="0" max="254" step="1" value="${_daZGen.extraMin}">
                            <button type="button" class="step-btn step-btn-plus" data-da-step="1">+</button>
                        </div>
                    </div>
                    <div class="da-zgen-field">
                        <span>${_daEscapeHtml(t('zgen_max'))}</span>
                        <div class="input-stepper da-zgen-stepper">
                            <button type="button" class="step-btn step-btn-minus" data-da-step="-1">−</button>
                            <input type="number" class="input-step da-stepper-input" data-da-zgen-emax min="0" max="254" step="1" value="${_daZGen.extraMax}">
                            <button type="button" class="step-btn step-btn-plus" data-da-step="1">+</button>
                        </div>
                    </div>
                </div>
                <div class="da-zgen-hint">${_daEscapeHtml(t('zgen_hover_hint'))}</div>
                <div class="da-zimg-grid">${extraBtns}</div>
            </div>
        </div>
    `;

    const hdrEl = pop.querySelector('[data-da-zgen-drag]');
    const closeBtn = pop.querySelector('[data-da-zgen-close]');
    const prevCv = pop.querySelector('[data-da-zgen-cv]');
    const rangeLbl = pop.querySelector('[data-da-zgen-range]');
    const tgtsLbl = pop.querySelector('[data-da-zgen-tgts]');
    const warnEl = pop.querySelector('[data-da-zgen-warn]');
    const presetSel = pop.querySelector('[data-da-zgen-preset]');
    const pMinIn = pop.querySelector('[data-da-zgen-pmin]');
    const pMaxIn = pop.querySelector('[data-da-zgen-pmax]');
    const invIn = pop.querySelector('[data-da-zgen-inv]');
    const liveIn = pop.querySelector('[data-da-zgen-live]');
    const applyBtn = pop.querySelector('[data-da-zgen-apply]');
    const eMinIn = pop.querySelector('[data-da-zgen-emin]');
    const eMaxIn = pop.querySelector('[data-da-zgen-emax]');

    let stageOverlayActive = _daZGen.livePreview;
    let extraHoverActive = false;

    const readNum = (el, fb) => {
        if (!el) return fb;
        const n = Number.parseInt(String(el.value).trim(), 10);
        return Number.isFinite(n) ? Math.max(0, Math.min(254, n)) : fb;
    };

    const renderInlineCanvas = () => {
        if (!prevCv || !state.tmpData) return;
        const curBw = Math.max(4, Number(state.cx) || 60);
        const curBh = Math.max(2, Number(state.cy) || 30);
        const cellDenom = Math.max(1, curBh - 1);
        const targets = _daGetSelectedTargets();
        const rgb = [0, 0, 0];

        if (_daZGen.tab === 'procedural') {
            const isVoid = _daZGen.preset === 'clear_void';
            const isCellRamp = _daZGen.preset === 'cell_full' || _daZGen.preset === 'cell_half';
            const refMax = Math.max(cellDenom, _daZGen.procMin, _daZGen.procMax, 31);
            const halfW = Math.floor(curBw / 2);
            const halfH = Math.floor(curBh / 2);
            const uDen = Math.max(1, curBw - 1);
            const vDen = Math.max(1, curBh - 2);

            prevCv.width = curBw;
            prevCv.height = curBh;
            const ratio = Math.min(196 / curBw, 84 / curBh);
            const scale = ratio >= 1 ? Math.max(1, Math.min(4, Math.floor(ratio))) : ratio;
            prevCv.style.width = `${Math.max(24, Math.round(curBw * scale))}px`;
            prevCv.style.height = `${Math.max(16, Math.round(curBh * scale))}px`;

            const g = prevCv.getContext('2d');
            const img = g.createImageData(curBw, curBh);
            const dst = img.data;
            let minOut = 255;
            let maxOut = 0;

            for (let row = 0; row < curBh; row++) {
                const ry = row < halfH ? row : (curBh - 2 - row);
                if (ry < 0) continue;
                const xOff = halfW - (ry + 1) * 2;
                const rowW = (ry + 1) * 4;
                const v = Math.max(0, Math.min(1, row / vDen));
                for (let j = 0; j < rowW; j++) {
                    const lx = xOff + j;
                    if (lx < 0 || lx >= curBw) continue;
                    let z;
                    if (isCellRamp) {
                        const raw = TmpTsFile.computeCellZRow(row, curBh, _daZGen.preset === 'cell_half');
                        z = _daZGen.invert ? Math.max(0, Math.min(254, curBh - 1) - raw) : raw;
                    } else {
                        const u = Math.max(0, Math.min(1, lx / uDen));
                        z = da_evalPresetByte(_daZGen.preset, u, v, _daZGen.procMin, _daZGen.procMax, _daZGen.invert);
                    }
                    if (z < minOut) minOut = z;
                    if (z > maxOut) maxOut = z;
                    _daMapPreviewColor(z, lx, row, cellDenom, refMax, rgb);
                    const off = (row * curBw + lx) * 4;
                    dst[off] = rgb[0]; dst[off + 1] = rgb[1]; dst[off + 2] = rgb[2]; dst[off + 3] = 255;
                }
            }
            g.putImageData(img, 0, 0);
            if (minOut > maxOut) { minOut = 0; maxOut = 0; }
            if (rangeLbl) {
                rangeLbl.textContent = isVoid
                    ? `Z: 255 (${_daHex2(255)})`
                    : (minOut === maxOut
                        ? `Z: ${minOut} (${_daHex2(minOut)})`
                        : `Z: ${minOut} (${_daHex2(minOut)}) – ${maxOut} (${_daHex2(maxOut)})`);
            }
            let partCount = 0;
            for (let i = 0; i < targets.length; i++) {
                if (targets[i].doBase) partCount++;
                if (targets[i].doExtra) partCount++;
            }
            if (tgtsLbl) tgtsLbl.textContent = t('zgen_targets').replace('{{count}}', String(partCount));
            if (warnEl) warnEl.hidden = !(state.visualMode === 'zdata' && !isVoid && maxOut > 31);
            if (applyBtn) applyBtn.disabled = targets.length === 0;
            const rangeLocked = isVoid || isCellRamp;
            if (pMinIn) pMinIn.disabled = rangeLocked;
            if (pMaxIn) pMaxIn.disabled = rangeLocked;
            pop.querySelectorAll('[data-da-zgen-step-wrap]').forEach((wrap) => {
                wrap.classList.toggle('is-disabled', rangeLocked);
                wrap.querySelectorAll('button').forEach((b) => { b.disabled = rangeLocked; });
            });
            if (invIn) invIn.disabled = isVoid;

            if (stageOverlayActive && targets.length > 0) {
                _daZGen.preview = {
                    active: true,
                    kind: 'procedural',
                    preset: _daZGen.preset,
                    minZ: _daZGen.procMin,
                    maxZ: _daZGen.procMax,
                    invert: _daZGen.invert
                };
                da_renderZPreviewOverlay();
            } else {
                _daClearZPreview();
            }
        } else {
            let sampleTile = null;
            for (let i = 0; i < targets.length; i++) {
                if (!targets[i].doExtra) continue;
                const tl = state.tiles[targets[i].slot];
                if (tl && tl.tileHeader && tl.extraImageData) {
                    sampleTile = tl;
                    break;
                }
            }
            const rawW = sampleTile ? (sampleTile._extraImg_cx || sampleTile.tileHeader.cx_extra || curBw) : curBw;
            const rawH = sampleTile ? (sampleTile._extraImg_cy || sampleTile.tileHeader.cy_extra || curBh) : Math.max(curBh, Math.round(curBw * 0.7));
            const fit = Math.min(152 / rawW, 74 / rawH, 1);
            const pw = Math.max(12, Math.round(rawW * fit));
            const ph = Math.max(12, Math.round(rawH * fit));
            const relOffX = sampleTile ? ((Number(sampleTile.tileHeader.x_extra) || 0) - (Number(sampleTile.tileHeader.x) || 0)) : 0;

            prevCv.width = pw;
            prevCv.height = ph;
            const dispRatio = Math.min(184 / pw, 76 / ph);
            const dispScale = dispRatio >= 1 ? Math.max(1, Math.min(3, Math.floor(dispRatio))) : dispRatio;
            prevCv.style.width = `${Math.max(24, Math.round(pw * dispScale))}px`;
            prevCv.style.height = `${Math.max(16, Math.round(ph * dispScale))}px`;

            const g = prevCv.getContext('2d');
            const img = g.createImageData(pw, ph);
            const dst = img.data;
            const modeId = _daZGen.extraHoverMode || 'canonical_face';
            const refMax = Math.max(cellDenom, _daZGen.extraMin, _daZGen.extraMax, 31);
            let minOut = 255;
            let maxOut = 0;

            for (let py = 0; py < ph; py++) {
                const sy = Math.min(rawH - 1, Math.floor((py * rawH) / ph));
                for (let px = 0; px < pw; px++) {
                    const sx = Math.min(rawW - 1, Math.floor((px * rawW) / pw));
                    if (sampleTile && (sampleTile.extraImageData[sy * rawW + sx] || 0) === 0) continue;
                    const z = da_evalExtraZByte(modeId, sx, sy, rawW, rawH, _daZGen.extraMin, _daZGen.extraMax, relOffX, curBw, curBh);
                    if (z < minOut) minOut = z;
                    if (z > maxOut) maxOut = z;
                    _daMapPreviewColor(z, px, py, cellDenom, refMax, rgb);
                    const off = (py * pw + px) * 4;
                    dst[off] = rgb[0]; dst[off + 1] = rgb[1]; dst[off + 2] = rgb[2]; dst[off + 3] = 255;
                }
            }
            g.putImageData(img, 0, 0);
            if (minOut > maxOut) { minOut = _daZGen.extraMin; maxOut = _daZGen.extraMax; }
            const mDef = _DA_EXTRA_MODES.find((m) => m.id === modeId);
            if (rangeLbl) rangeLbl.textContent = `Z: ${minOut} (${_daHex2(minOut)}) – ${maxOut} (${_daHex2(maxOut)})`;
            if (tgtsLbl) tgtsLbl.textContent = mDef ? t(mDef.labelKey) : modeId;
            if (warnEl) warnEl.hidden = !(state.visualMode === 'zdata' && maxOut > 31);

            if (extraHoverActive && sampleTile) {
                _daZGen.preview = {
                    active: true,
                    kind: 'extra_image',
                    mode: modeId,
                    minZ: _daZGen.extraMin,
                    maxZ: _daZGen.extraMax
                };
                da_renderZPreviewOverlay();
            } else {
                _daClearZPreview();
            }
        }
    };

    const syncAll = ({ normalize = false, activate = false } = {}) => {
        if (presetSel) _daZGen.preset = presetSel.value || 'slope_n';
        _daZGen.procMin = readNum(pMinIn, _daZGen.procMin);
        _daZGen.procMax = readNum(pMaxIn, _daZGen.procMax);
        _daZGen.extraMin = readNum(eMinIn, _daZGen.extraMin);
        _daZGen.extraMax = readNum(eMaxIn, _daZGen.extraMax);
        if (normalize) {
            if (pMinIn) pMinIn.value = String(_daZGen.procMin);
            if (pMaxIn) pMaxIn.value = String(_daZGen.procMax);
            if (eMinIn) eMinIn.value = String(_daZGen.extraMin);
            if (eMaxIn) eMaxIn.value = String(_daZGen.extraMax);
        }
        if (invIn) _daZGen.invert = Boolean(invIn.checked);
        if (liveIn) _daZGen.livePreview = Boolean(liveIn.checked);
        if (activate) stageOverlayActive = _daZGen.livePreview;
        if (!_daZGen.livePreview) stageOverlayActive = false;
        renderInlineCanvas();
    };

    pop.querySelectorAll('[data-da-zgen-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const nextTab = btn.getAttribute('data-da-zgen-tab') === 'extra' ? 'extra' : 'procedural';
            _daZGen.tab = nextTab;
            pop.querySelectorAll('[data-da-zgen-tab]').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-da-zgen-tab') === nextTab));
            pop.querySelectorAll('[data-da-zgen-pane]').forEach((p) => { p.hidden = p.getAttribute('data-da-zgen-pane') !== nextTab; });
            extraHoverActive = false;
            stageOverlayActive = nextTab === 'procedural' && _daZGen.livePreview;
            renderInlineCanvas();
        });
    });

    if (presetSel) {
        presetSel.addEventListener('input', () => syncAll({ activate: true }));
        presetSel.addEventListener('change', () => syncAll({ normalize: true, activate: true }));
    }
    if (pMinIn) {
        pMinIn.addEventListener('input', () => syncAll({ activate: true }));
        pMinIn.addEventListener('change', () => syncAll({ normalize: true, activate: true }));
    }
    if (pMaxIn) {
        pMaxIn.addEventListener('input', () => syncAll({ activate: true }));
        pMaxIn.addEventListener('change', () => syncAll({ normalize: true, activate: true }));
    }
    if (invIn) invIn.addEventListener('change', () => syncAll({ normalize: true, activate: true }));
    if (liveIn) {
        liveIn.addEventListener('change', () => {
            _daZGen.livePreview = Boolean(liveIn.checked);
            stageOverlayActive = _daZGen.livePreview;
            syncAll();
        });
    }
    if (eMinIn) {
        eMinIn.addEventListener('input', () => syncAll());
        eMinIn.addEventListener('change', () => syncAll({ normalize: true }));
    }
    if (eMaxIn) {
        eMaxIn.addEventListener('input', () => syncAll());
        eMaxIn.addEventListener('change', () => syncAll({ normalize: true }));
    }
    if (applyBtn) {
        applyBtn.addEventListener('click', () => {
            syncAll({ normalize: true });
            stageOverlayActive = false;
            _daClearZPreview();
            _daApplyProceduralZToSelection();
        });
    }

    pop.addEventListener('pointerover', (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('[data-da-zimg]') : null;
        if (!btn) return;
        const mode = btn.getAttribute('data-da-zimg');
        if (!mode) return;
        _daZGen.extraHoverMode = mode;
        extraHoverActive = true;
        pop.querySelectorAll('[data-da-zimg]').forEach((b) => b.classList.toggle('is-preview', b === btn));
        renderInlineCanvas();
    });
    pop.addEventListener('pointerleave', () => {
        if (_daZGen.tab === 'extra') {
            extraHoverActive = false;
            pop.querySelectorAll('[data-da-zimg].is-preview').forEach((b) => b.classList.remove('is-preview'));
            _daClearZPreview();
        }
    });
    pop.addEventListener('click', (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('[data-da-zimg]') : null;
        if (!btn) return;
        const mode = btn.getAttribute('data-da-zimg');
        if (!mode) return;
        syncAll({ normalize: true });
        extraHoverActive = false;
        _daClearZPreview();
        if (typeof window.generateZDataForSelectedTiles === 'function') {
            window.generateZDataForSelectedTiles(mode, { minZ: _daZGen.extraMin, maxZ: _daZGen.extraMax });
        }
    });

    if (closeBtn) {
        closeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        closeBtn.addEventListener('click', () => da_closeZDataGenerator());
    }
    const cancelBtn = pop.querySelector('[data-da-zgen-cancel]');
    if (cancelBtn) {
        cancelBtn.addEventListener('click', () => da_closeZDataGenerator());
    }
    if (hdrEl) {
        let dragPtr = null;
        let sx = 0, sy = 0, sl = 0, st = 0;
        const stopDrag = (e) => {
            if (dragPtr === null || (e && e.pointerId !== dragPtr)) return;
            const pid = dragPtr;
            dragPtr = null;
            pop.classList.remove('is-dragging');
            try { if (hdrEl.hasPointerCapture(pid)) hdrEl.releasePointerCapture(pid); } catch (_) {}
        };
        hdrEl.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || (e.target && e.target.closest('[data-da-zgen-close]'))) return;
            e.preventDefault();
            const r = pop.getBoundingClientRect();
            dragPtr = e.pointerId;
            sx = e.clientX; sy = e.clientY; sl = r.left; st = r.top;
            pop.classList.add('is-dragging');
            try { hdrEl.setPointerCapture(e.pointerId); } catch (_) {}
        });
        hdrEl.addEventListener('pointermove', (e) => {
            if (dragPtr === null || e.pointerId !== dragPtr) return;
            const vw = window.innerWidth || 1280;
            const vh = window.innerHeight || 720;
            const pw = pop.offsetWidth || 336;
            const ph = pop.offsetHeight || 340;
            const nl = Math.round(Math.max(8, Math.min(Math.max(8, vw - pw - 8), sl + (e.clientX - sx))));
            const nt = Math.round(Math.max(8, Math.min(Math.max(8, vh - ph - 8), st + (e.clientY - sy))));
            pop.style.left = `${nl}px`;
            pop.style.top = `${nt}px`;
            _daZGen.lastPos = { left: nl, top: nt };
        });
        hdrEl.addEventListener('pointerup', stopDrag);
        hdrEl.addEventListener('pointercancel', stopDrag);
        hdrEl.addEventListener('lostpointercapture', stopDrag);
    }

    pop.querySelectorAll('.da-zgen-stepper').forEach((stepper) => {
        const input = stepper.querySelector('input');
        stepper.querySelectorAll('[data-da-step]').forEach((btn) => {
            const delta = Number.parseInt(btn.getAttribute('data-da-step'), 10) || 0;
            let timer = null;
            let delay = 360;
            const applyStep = (ev) => {
                if (!input || input.disabled) return;
                const mod = (ev && ev.ctrlKey) ? 5 : 1;
                const min = input.hasAttribute('min') ? Number.parseInt(input.getAttribute('min'), 10) : 0;
                const max = input.hasAttribute('max') ? Number.parseInt(input.getAttribute('max'), 10) : 254;
                const cur = Number.parseInt(input.value, 10) || 0;
                input.value = String(Math.max(min, Math.min(max, cur + delta * mod)));
                input.dispatchEvent(new Event('input'));
                input.dispatchEvent(new Event('change'));
            };
            const stop = () => {
                if (timer !== null) {
                    clearTimeout(timer);
                    timer = null;
                }
                delay = 360;
            };
            const tick = (ev) => {
                applyStep(ev);
                delay = Math.max(45, Math.round(delay * 0.72));
                timer = setTimeout(() => tick(ev), delay);
            };
            btn.addEventListener('pointerdown', (ev) => {
                if (ev.button !== 0 || btn.disabled) return;
                ev.preventDefault();
                stop();
                tick(ev);
            });
            btn.addEventListener('pointerup', stop);
            btn.addEventListener('pointerleave', stop);
            btn.addEventListener('pointercancel', stop);
        });
    });

    document.body.appendChild(pop);
    _daZGen.popEl = pop;
    _daZGen.refreshFn = () => renderInlineCanvas();
    syncAll({ normalize: true, activate: _daZGen.tab === 'procedural' });
    _daPositionGeneratorPopover(pop);
}

export function da_initBindings() {
    if (_daBindingsDone) return;
    _daBindingsDone = true;

    const auditBar = document.getElementById('depthAuditBar');
    if (auditBar) {
        auditBar.querySelectorAll('[data-da-sub]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const nextSub = btn.getAttribute('data-da-sub');
                if (!nextSub || _daAuditState.subMode === nextSub) return;
                _daAuditState.subMode = nextSub;
                if (typeof window.renderCanvas === 'function') window.renderCanvas();
                da_notifyGeneratorRefresh();
            });
        });
    }
    const scaleSel = document.getElementById('daScaleSel');
    if (scaleSel) {
        scaleSel.addEventListener('change', () => {
            _daAuditState.scale = scaleSel.value || 'cell';
            if (typeof window.renderCanvas === 'function') window.renderCanvas();
            da_notifyGeneratorRefresh();
        });
    }
    const refSel = document.getElementById('daRefSel');
    if (refSel) {
        refSel.addEventListener('change', () => {
            _daAuditState.refProfile = refSel.value === 'capped' ? 'capped' : 'flat';
            if (typeof window.renderCanvas === 'function') window.renderCanvas();
            da_notifyGeneratorRefresh();
        });
    }
    const openGenBtn = document.getElementById('daOpenZGenBtn');
    if (openGenBtn) {
        openGenBtn.addEventListener('click', () => da_openZDataGenerator('procedural'));
    }

    const sprSel = document.getElementById('rzSpriteSel');
    if (sprSel) {
        sprSel.addEventListener('change', () => {
            _daRealZ.sprite = sprSel.value || 'infantry';
            if (_daRealZ.sprite === 'overlay') {
                _daRealZ.zAdjust = -2;
                _daRealZ.gradient = 'ground';
            } else if (_daRealZ.zAdjust === -2 && _daRealZ.gradient === 'ground') {
                _daRealZ.zAdjust = 0;
                _daRealZ.gradient = 'deg90';
            }
            da_syncRealZBarUi();
            da_renderRealZOverlay();
        });
    }
    const bgSel = document.getElementById('rzBgSel');
    if (bgSel) {
        bgSel.addEventListener('change', () => {
            _daRealZ.bg = bgSel.value === 'zbuffer' ? 'zbuffer' : 'normal';
            if (typeof window.renderCanvas === 'function') window.renderCanvas();
        });
    }
    const autoChk = document.getElementById('rzAutoHeight');
    if (autoChk) {
        autoChk.addEventListener('change', () => {
            _daRealZ.autoHeight = Boolean(autoChk.checked);
            da_syncRealZBarUi();
            da_renderRealZOverlay();
        });
    }
    const hIn = document.getElementById('rzHeightIn');
    if (hIn) {
        const applyH = () => {
            const n = Number.parseInt(hIn.value, 10);
            _daRealZ.height = Number.isFinite(n) ? Math.max(0, Math.min(15, n)) : 0;
            da_renderRealZOverlay();
        };
        hIn.addEventListener('input', applyH);
        hIn.addEventListener('change', applyH);
    }
    const adjIn = document.getElementById('rzAdjustIn');
    if (adjIn) {
        const applyAdj = () => {
            const n = Number.parseInt(adjIn.value, 10);
            _daRealZ.zAdjust = Number.isFinite(n) ? Math.max(-64, Math.min(64, n)) : 0;
            da_renderRealZOverlay();
        };
        adjIn.addEventListener('input', applyAdj);
        adjIn.addEventListener('change', applyAdj);
    }
    const gradSel = document.getElementById('rzGradSel');
    if (gradSel) {
        gradSel.addEventListener('change', () => {
            _daRealZ.gradient = gradSel.value || 'deg90';
            da_renderRealZOverlay();
        });
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && _daZGen.popEl) {
            e.preventDefault();
            e.stopPropagation();
            da_closeZDataGenerator();
        }
    }, true);
    window.addEventListener('resize', _daClampGeneratorPopover);

    window.da_openZDataGenerator = da_openZDataGenerator;
    window.da_closeZDataGenerator = da_closeZDataGenerator;
}

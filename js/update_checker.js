/**
 * GitHub Releases Update Checker (Desktop / Tauri Only)
 * Queries the latest published release from GitHub API and notifies desktop users
 * when a newer stable version is available. Inactive in standalone HTML and PWA modes.
 */

import { isNativeApp, nativeOpenUrl } from './native_bridge.js';
import { t } from './translations.js';

const _ucApiLatestUrl = 'https://api.github.com/repos/FS-21/Advanced-TMP-Editor/releases/latest';
const _ucReleasesPageUrl = 'https://github.com/FS-21/Advanced-TMP-Editor/releases';
const _ucStorageKey = 'ate_update_prefs';
const _ucStartupDelayMs = 1800;
const _ucCheckIntervalMs = 4 * 60 * 60 * 1000;
const _ucFetchTimeoutMs = 6000;
const _ucMaxNotesLength = 3500;

let _ucInitialized = false;
let _ucFetchPromise = null;
let _ucCheckingManual = false;
let _ucCurrentRelease = null;
let _ucLastStatus = null;

function _ucGetLocalVersion() {
    if (typeof APP_VERSION !== 'undefined' && APP_VERSION) {
        return String(APP_VERSION).trim();
    }
    if (typeof window !== 'undefined' && window.APP_VERSION) {
        return String(window.APP_VERSION).trim();
    }
    return 'v0.0.0';
}

function _ucStripBuildSuffix(raw) {
    return String(raw || '')
        .trim()
        .replace(/\s+-\s+build\b.*$/i, '')
        .split('+')[0]
        .trim();
}

function _ucParseVersion(raw) {
    const cleaned = _ucStripBuildSuffix(raw).replace(/^[vV]+/, '').trim();
    if (!cleaned) return null;

    const dashIdx = cleaned.indexOf('-');
    const coreStr = dashIdx === -1 ? cleaned : cleaned.slice(0, dashIdx);
    const preStr = dashIdx === -1 ? '' : cleaned.slice(dashIdx + 1).trim();

    if (!coreStr) return null;
    const rawParts = coreStr.split('.');
    const core = [];
    for (let i = 0; i < rawParts.length; i++) {
        if (!/^\d+$/.test(rawParts[i])) return null;
        core.push(parseInt(rawParts[i], 10));
    }

    const prerelease = preStr
        ? preStr.split('.').filter(part => part.length > 0)
        : [];

    return { core, prerelease };
}

/**
 * Compare two semantic version strings (e.g. 'v2.2.1' vs 'v2.2.0').
 * Returns 1 if remoteTag > localVersion, -1 if remoteTag < localVersion, 0 if equal.
 * Strips leading 'v'/'V' and handles SemVer prerelease precedence.
 * @param {string} remoteTag
 * @param {string} localVersion
 * @returns {number}
 */
export function compareVersions(remoteTag, localVersion) {
    const a = _ucParseVersion(remoteTag);
    const b = _ucParseVersion(localVersion);

    if (!a && !b) return 0;
    if (!a) return -1;
    if (!b) return 1;

    const maxLen = Math.max(a.core.length, b.core.length, 3);
    for (let i = 0; i < maxLen; i++) {
        const av = i < a.core.length ? a.core[i] : 0;
        const bv = i < b.core.length ? b.core[i] : 0;
        if (av > bv) return 1;
        if (av < bv) return -1;
    }

    const aHasPre = a.prerelease.length > 0;
    const bHasPre = b.prerelease.length > 0;
    if (!aHasPre && !bHasPre) return 0;
    if (!aHasPre && bHasPre) return 1;
    if (aHasPre && !bHasPre) return -1;

    const preLen = Math.max(a.prerelease.length, b.prerelease.length);
    for (let i = 0; i < preLen; i++) {
        if (i >= a.prerelease.length) return -1;
        if (i >= b.prerelease.length) return 1;

        const ap = a.prerelease[i];
        const bp = b.prerelease[i];
        if (ap === bp) continue;

        const aNum = /^\d+$/.test(ap);
        const bNum = /^\d+$/.test(bp);

        if (aNum && bNum) {
            const diff = parseInt(ap, 10) - parseInt(bp, 10);
            if (diff !== 0) return diff > 0 ? 1 : -1;
        } else if (aNum && !bNum) {
            return -1;
        } else if (!aNum && bNum) {
            return 1;
        } else {
            return ap < bp ? -1 : 1;
        }
    }

    return 0;
}

export const uc_compareVersions = compareVersions;

export function uc_getUpdatePrefs() {
    const defaults = {
        checkOnStartup: true,
        skippedVersion: '',
        lastCheckTs: 0
    };
    try {
        if (typeof localStorage === 'undefined') return defaults;
        const raw = localStorage.getItem(_ucStorageKey);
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

function _ucSaveUpdatePrefs(prefs) {
    try {
        if (typeof localStorage === 'undefined') return;
        const normalized = {
            checkOnStartup: prefs.checkOnStartup !== false,
            skippedVersion: typeof prefs.skippedVersion === 'string' ? prefs.skippedVersion : '',
            lastCheckTs: (typeof prefs.lastCheckTs === 'number' && Number.isFinite(prefs.lastCheckTs))
                ? prefs.lastCheckTs
                : 0
        };
        localStorage.setItem(_ucStorageKey, JSON.stringify(normalized));
    } catch (err) {
        console.warn('[UpdateChecker] Failed to persist preferences:', err);
    }
}

export function uc_setCheckOnStartup(enabled) {
    const prefs = uc_getUpdatePrefs();
    prefs.checkOnStartup = Boolean(enabled);
    _ucSaveUpdatePrefs(prefs);

    if (typeof document !== 'undefined') {
        const cb = document.getElementById('cbPrefCheckUpdatesStartup');
        if (cb) cb.checked = prefs.checkOnStartup;
    }
}

export function uc_clearSkippedVersion() {
    const prefs = uc_getUpdatePrefs();
    prefs.skippedVersion = '';
    _ucSaveUpdatePrefs(prefs);
}

function _ucSetSkippedVersion(tag) {
    const prefs = uc_getUpdatePrefs();
    prefs.skippedVersion = String(tag || '').trim();
    _ucSaveUpdatePrefs(prefs);
}

function _ucTouchLastCheckTs() {
    const prefs = uc_getUpdatePrefs();
    prefs.lastCheckTs = Date.now();
    _ucSaveUpdatePrefs(prefs);
}

function _ucEscapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function _ucIsSafeHttpsUrl(url) {
    return typeof url === 'string' && /^https:\/\//i.test(url.trim());
}

function _ucFormatInlineEscaped(escapedText) {
    return escapedText
        .replace(/`([^`]+)`/g, '<code class="uc-note-code">$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

function _ucRenderReleaseNotesHtml(body) {
    const raw = String(body || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!raw) {
        return `<div class="uc-note-empty">${_ucEscapeHtml(t('lbl_update_no_notes'))}</div>`;
    }

    const truncated = raw.length > _ucMaxNotesLength
        ? raw.slice(0, _ucMaxNotesLength).trimEnd() + '\n...'
        : raw;

    const lines = truncated.split('\n');
    const htmlParts = [];

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) {
            htmlParts.push('<div class="uc-note-spacer"></div>');
            continue;
        }

        const headingMatch = line.match(/^#{1,6}\s+(.+)$/);
        if (headingMatch) {
            const safeHeading = _ucFormatInlineEscaped(_ucEscapeHtml(headingMatch[1]));
            htmlParts.push(`<div class="uc-note-heading">${safeHeading}</div>`);
            continue;
        }

        const bulletMatch = line.match(/^[-*+]\s+(.+)$/);
        if (bulletMatch) {
            const safeBullet = _ucFormatInlineEscaped(_ucEscapeHtml(bulletMatch[1]));
            htmlParts.push(`<div class="uc-note-bullet"><span class="uc-note-dot">&bull;</span><span>${safeBullet}</span></div>`);
            continue;
        }

        const safeLine = _ucFormatInlineEscaped(_ucEscapeHtml(line));
        htmlParts.push(`<div class="uc-note-line">${safeLine}</div>`);
    }

    return htmlParts.join('');
}

function _ucDetectPlatform() {
    if (typeof navigator === 'undefined') return 'unknown';
    const plat = (
        (navigator.userAgentData && navigator.userAgentData.platform) ||
        navigator.platform ||
        ''
    ).toLowerCase();
    const ua = (navigator.userAgent || '').toLowerCase();

    if (plat.includes('win') || ua.includes('windows')) return 'windows';
    if (plat.includes('mac') || ua.includes('mac os') || ua.includes('macintosh')) return 'macos';
    if (plat.includes('linux') || ua.includes('linux')) return 'linux';
    return 'unknown';
}

function _ucSelectPlatformAsset(assets) {
    if (!Array.isArray(assets) || assets.length === 0) return null;

    const validAssets = assets.filter(a =>
        a &&
        typeof a.name === 'string' &&
        _ucIsSafeHttpsUrl(a.browser_download_url)
    );
    if (validAssets.length === 0) return null;

    const platform = _ucDetectPlatform();
    const findByExts = (exts) => {
        for (let i = 0; i < exts.length; i++) {
            const ext = exts[i];
            const found = validAssets.find(a => a.name.toLowerCase().endsWith(ext));
            if (found) return found;
        }
        return null;
    };

    if (platform === 'windows') {
        return findByExts(['.exe', '.msi']);
    }
    if (platform === 'linux') {
        return findByExts(['.appimage', '.deb', '.rpm']);
    }
    if (platform === 'macos') {
        return findByExts(['.dmg', '.app.tar.gz', '.pkg']);
    }
    return null;
}

function _ucFormatPublishedDate(isoString) {
    if (!isoString) return '';
    try {
        const dt = new Date(isoString);
        if (Number.isNaN(dt.getTime())) return '';
        const dateText = dt.toLocaleDateString(undefined, {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        });
        return t('lbl_update_published').replace('{{date}}', dateText);
    } catch (err) {
        return '';
    }
}

function _ucFormatStatusMessage(statusObj) {
    if (!statusObj) return '';
    switch (statusObj.kind) {
        case 'checking':
            return t('msg_update_checking');
        case 'available':
            return t('msg_update_available').replace('{{version}}', statusObj.version || '');
        case 'up_to_date':
            return t('msg_update_up_to_date').replace('{{version}}', statusObj.version || '');
        case 'no_release':
            return t('msg_update_no_release');
        case 'rate_limit':
            return t('msg_update_rate_limit');
        case 'network_error':
            return t('msg_update_network_error');
        default:
            return '';
    }
}

function _ucSetInlineStatus(statusObj, targetScope = 'all') {
    _ucLastStatus = statusObj;
    if (typeof document === 'undefined') return;

    const text = _ucFormatStatusMessage(statusObj);
    const tone = statusObj ? (statusObj.tone || 'info') : '';

    if (targetScope === 'all' || targetScope === 'preferences') {
        const prefStatus = document.getElementById('prefUpdateStatus');
        if (prefStatus) {
            prefStatus.textContent = text;
            prefStatus.className = 'uc-pref-status' + (tone ? ` is-${tone}` : '');
        }
    }

    if (targetScope === 'all' || targetScope === 'about') {
        const aboutStatus = document.getElementById('aboutUpdateStatus');
        if (aboutStatus) {
            if (text && (targetScope === 'about' || !aboutStatus.hidden)) {
                aboutStatus.textContent = text;
                aboutStatus.className = 'uc-inline-status' + (tone ? ` is-${tone}` : '');
                aboutStatus.hidden = false;
            } else if (!text) {
                aboutStatus.textContent = '';
                aboutStatus.hidden = true;
            }
        }
    }
}

function _ucSetManualBusy(busy) {
    if (typeof document === 'undefined') return;
    const btnPref = document.getElementById('btnPrefCheckUpdates');
    const btnAbout = document.getElementById('btnAboutCheckUpdates');
    const menuCheck = document.getElementById('menuCheckUpdates');

    if (btnPref) btnPref.disabled = busy;
    if (btnAbout) btnAbout.disabled = busy;
    if (menuCheck) menuCheck.classList.toggle('disabled', busy);
    if (document.body) {
        document.body.style.cursor = busy ? 'progress' : '';
    }
}

function _ucShowStatusDialog(title, message) {
    if (typeof document === 'undefined') return;
    const dialog = document.getElementById('alertDialog');
    const titleEl = document.getElementById('alertTitle');
    const msgEl = document.getElementById('alertMessage');
    const btnOk = document.getElementById('btnAlertOk');

    if (!dialog || !titleEl || !msgEl || !btnOk) {
        return;
    }

    titleEl.textContent = title;
    msgEl.textContent = message;
    msgEl.style.display = message ? 'block' : 'none';

    btnOk.onclick = () => {
        btnOk.onclick = null;
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
    };

    if (!dialog.open) {
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
    }
}

function _ucCloseUpdateModal() {
    if (typeof document === 'undefined') return;
    const dlg = document.getElementById('updateAvailableDialog');
    if (!dlg) return;
    if (typeof dlg.close === 'function') dlg.close();
    else dlg.removeAttribute('open');
}

function _ucRenderUpdateModal(release) {
    if (typeof document === 'undefined' || !release) return;
    const dlg = document.getElementById('updateAvailableDialog');
    if (!dlg) return;

    const localVersion = _ucGetLocalVersion();
    const remoteTag = String(release.tag_name || '').trim();
    const releaseTitle = String(release.name || '').trim();
    const releaseUrl = _ucIsSafeHttpsUrl(release.html_url) ? release.html_url : _ucReleasesPageUrl;
    const matchedAsset = _ucSelectPlatformAsset(release.assets);

    const curBadge = document.getElementById('ucCurrentVersionBadge');
    const remBadge = document.getElementById('ucRemoteVersionBadge');
    const dateEl = document.getElementById('ucReleaseDate');
    const nameEl = document.getElementById('ucReleaseName');
    const notesEl = document.getElementById('ucReleaseNotes');
    const btnDownload = document.getElementById('btnUcDownloadAsset');
    const btnOpenRelease = document.getElementById('btnUcOpenRelease');
    const btnSkip = document.getElementById('btnUcSkipVersion');
    const btnLater = document.getElementById('btnUcLater');
    const btnCloseX = document.getElementById('btnUcCloseX');

    if (curBadge) curBadge.textContent = _ucStripBuildSuffix(localVersion) || localVersion;
    if (remBadge) remBadge.textContent = remoteTag;

    if (dateEl) {
        const dateLabel = _ucFormatPublishedDate(release.published_at);
        dateEl.textContent = dateLabel;
        dateEl.hidden = !dateLabel;
    }

    if (nameEl) {
        const showTitle = releaseTitle && releaseTitle.toLowerCase() !== remoteTag.toLowerCase();
        nameEl.textContent = showTitle ? releaseTitle : '';
        nameEl.hidden = !showTitle;
    }

    if (notesEl) {
        notesEl.innerHTML = _ucRenderReleaseNotesHtml(release.body);
    }

    if (btnDownload) {
        if (matchedAsset) {
            btnDownload.hidden = false;
            btnDownload.style.display = '';
            btnDownload.textContent = t('btn_update_download_file').replace('{{file}}', matchedAsset.name);
            btnDownload.onclick = () => {
                nativeOpenUrl(matchedAsset.browser_download_url);
            };
        } else {
            btnDownload.hidden = true;
            btnDownload.style.display = 'none';
            btnDownload.onclick = null;
        }
    }

    if (btnOpenRelease) {
        btnOpenRelease.classList.toggle('btn-download', !matchedAsset);
        btnOpenRelease.classList.toggle('uc-btn-release', Boolean(matchedAsset));
        btnOpenRelease.onclick = () => {
            nativeOpenUrl(releaseUrl);
        };
    }

    if (btnSkip) {
        btnSkip.onclick = () => {
            _ucSetSkippedVersion(remoteTag);
            _ucCloseUpdateModal();
        };
    }

    if (btnLater) {
        btnLater.onclick = () => _ucCloseUpdateModal();
    }

    if (btnCloseX) {
        btnCloseX.onclick = () => _ucCloseUpdateModal();
    }
}

function _ucShowUpdateModal(release) {
    if (typeof document === 'undefined' || !release) return;
    _ucCurrentRelease = release;
    _ucRenderUpdateModal(release);

    const dlg = document.getElementById('updateAvailableDialog');
    if (!dlg) return;

    if (!dlg.open) {
        if (typeof dlg.showModal === 'function') dlg.showModal();
        else dlg.setAttribute('open', '');
    }
}

async function _ucFetchLatestRelease() {
    if (_ucFetchPromise) return _ucFetchPromise;

    _ucFetchPromise = (async () => {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), _ucFetchTimeoutMs) : null;

        try {
            const response = await fetch(_ucApiLatestUrl, {
                method: 'GET',
                headers: {
                    'Accept': 'application/vnd.github+json'
                },
                cache: 'no-store',
                signal: controller ? controller.signal : undefined
            });

            _ucTouchLastCheckTs();

            if (response.status === 404) {
                return { ok: false, reason: 'no_release', status: 404 };
            }
            if (response.status === 403 || response.status === 429) {
                return { ok: false, reason: 'rate_limit', status: response.status };
            }
            if (!response.ok) {
                return { ok: false, reason: 'http_error', status: response.status };
            }

            const data = await response.json();
            return { ok: true, data };
        } catch (err) {
            return { ok: false, reason: 'network_error', error: err };
        } finally {
            if (timer) clearTimeout(timer);
            _ucFetchPromise = null;
        }
    })();

    return _ucFetchPromise;
}

export function uc_syncDesktopUpdateVisibility() {
    if (typeof document === 'undefined') return;
    const native = isNativeApp();

    const menuCheck = document.getElementById('menuCheckUpdates');
    if (menuCheck) {
        menuCheck.hidden = !native;
        menuCheck.style.display = native ? '' : 'none';
    }

    const btnAbout = document.getElementById('btnAboutCheckUpdates');
    if (btnAbout) {
        btnAbout.hidden = !native;
        btnAbout.style.display = native ? '' : 'none';
    }

    const aboutStatus = document.getElementById('aboutUpdateStatus');
    if (aboutStatus && !native) {
        aboutStatus.hidden = true;
        aboutStatus.style.display = 'none';
    }

    const prefCard = document.getElementById('prefUpdatesCard');
    if (prefCard) {
        prefCard.hidden = !native;
        prefCard.style.display = native ? '' : 'none';
    }

    if (native) {
        const prefs = uc_getUpdatePrefs();
        const cbStartup = document.getElementById('cbPrefCheckUpdatesStartup');
        if (cbStartup) cbStartup.checked = prefs.checkOnStartup !== false;

        const verBadge = document.getElementById('prefUpdatesVersionBadge');
        if (verBadge) verBadge.textContent = _ucStripBuildSuffix(_ucGetLocalVersion()) || _ucGetLocalVersion();
    }
}

export function uc_refreshLanguageUI() {
    if (_ucLastStatus) {
        _ucSetInlineStatus(_ucLastStatus, 'all');
    }
    if (typeof document !== 'undefined' && _ucCurrentRelease) {
        const dlg = document.getElementById('updateAvailableDialog');
        if (dlg && dlg.open) {
            _ucRenderUpdateModal(_ucCurrentRelease);
        }
    }
}

/**
 * Check GitHub Releases for a newer desktop version.
 * @param {{ manual?: boolean, source?: 'startup'|'menu'|'about'|'preferences' }} options
 */
export async function uc_checkForUpdates(options = {}) {
    if (!isNativeApp()) {
        return { status: 'disabled' };
    }

    const manual = Boolean(options && options.manual);
    const source = (options && options.source) || (manual ? 'menu' : 'startup');
    const prefs = uc_getUpdatePrefs();

    if (!manual) {
        if (prefs.checkOnStartup === false) {
            return { status: 'disabled_by_pref' };
        }
        if ((Date.now() - prefs.lastCheckTs) < _ucCheckIntervalMs) {
            return { status: 'throttled' };
        }
    } else {
        if (_ucCheckingManual) {
            return { status: 'busy' };
        }
        _ucCheckingManual = true;
        _ucSetManualBusy(true);
        if (source === 'preferences') {
            _ucSetInlineStatus({ kind: 'checking', tone: 'info' }, 'preferences');
        } else if (source === 'about') {
            _ucSetInlineStatus({ kind: 'checking', tone: 'info' }, 'about');
        }
    }

    try {
        const res = await _ucFetchLatestRelease();

        if (!res.ok) {
            if (!manual) {
                return { status: res.reason };
            }

            let statusObj;
            if (res.reason === 'no_release') {
                statusObj = { kind: 'no_release', tone: 'info' };
            } else if (res.reason === 'rate_limit') {
                statusObj = { kind: 'rate_limit', tone: 'error' };
            } else {
                statusObj = { kind: 'network_error', tone: 'error' };
            }

            if (source === 'preferences') {
                _ucSetInlineStatus(statusObj, 'preferences');
            } else if (source === 'about') {
                _ucSetInlineStatus(statusObj, 'about');
            } else {
                _ucSetInlineStatus(statusObj, 'preferences');
                _ucShowStatusDialog(t('dlg_update_status_title'), _ucFormatStatusMessage(statusObj));
            }
            return { status: res.reason };
        }

        const release = res.data;
        if (!release || release.draft || release.prerelease || !release.tag_name) {
            if (!manual) {
                return { status: 'ignored_release' };
            }
            const statusObj = { kind: 'no_release', tone: 'info' };
            if (source === 'preferences') {
                _ucSetInlineStatus(statusObj, 'preferences');
            } else if (source === 'about') {
                _ucSetInlineStatus(statusObj, 'about');
            } else {
                _ucSetInlineStatus(statusObj, 'preferences');
                _ucShowStatusDialog(t('dlg_update_status_title'), _ucFormatStatusMessage(statusObj));
            }
            return { status: 'no_release' };
        }

        const localVersion = _ucGetLocalVersion();
        const remoteTag = String(release.tag_name).trim();
        const cmp = compareVersions(remoteTag, localVersion);

        if (cmp > 0) {
            if (!manual && prefs.skippedVersion && prefs.skippedVersion === remoteTag) {
                return { status: 'skipped', version: remoteTag };
            }

            const statusObj = { kind: 'available', version: remoteTag, tone: 'available' };
            _ucSetInlineStatus(statusObj, source === 'about' ? 'all' : 'preferences');
            _ucShowUpdateModal(release);
            return { status: 'update_available', version: remoteTag, release };
        }

        if (!manual) {
            return { status: 'up_to_date', version: localVersion };
        }

        const displayLocal = _ucStripBuildSuffix(localVersion) || localVersion;
        const upToDateStatus = { kind: 'up_to_date', version: displayLocal, tone: 'ok' };

        if (source === 'preferences') {
            _ucSetInlineStatus(upToDateStatus, 'preferences');
        } else if (source === 'about') {
            _ucSetInlineStatus(upToDateStatus, 'about');
        } else {
            _ucSetInlineStatus(upToDateStatus, 'preferences');
            _ucShowStatusDialog(t('dlg_update_status_title'), _ucFormatStatusMessage(upToDateStatus));
        }

        return { status: 'up_to_date', version: displayLocal };
    } finally {
        if (manual) {
            _ucCheckingManual = false;
            _ucSetManualBusy(false);
        }
    }
}

export function uc_initUpdateChecker() {
    uc_syncDesktopUpdateVisibility();

    if (!isNativeApp()) {
        return;
    }

    if (_ucInitialized) return;
    _ucInitialized = true;

    if (typeof window !== 'undefined') {
        window.addEventListener('languagechange', () => {
            uc_refreshLanguageUI();
        });
    }

    const prefs = uc_getUpdatePrefs();
    if (prefs.checkOnStartup !== false && (Date.now() - prefs.lastCheckTs) >= _ucCheckIntervalMs) {
        setTimeout(() => {
            uc_checkForUpdates({ manual: false, source: 'startup' }).catch(() => {});
        }, _ucStartupDelayMs);
    }
}

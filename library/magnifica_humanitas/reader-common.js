/**
 * Knowledge Converter 3-Pane Parallel Reader Logic (reader-common.js)
 * Implements:
 * - Anti-bounce synchronized scrolling with activeDriverPane & milestoneCache
 * - Continuous piecewise-linear anchor mapping (mapPointsPosition)
 * - 3-tier responsive view switching (Desktop 3-col / Tablet 2-col / Mobile 1-col)
 * - Seamless reading-position handoff on mobile single-pane tab switches
 * - Theme / Font / Size persistence shared with story-common.css
 * - Mermaid diagram rendering & footnote jump highlighting
 */

(function () {
  'use strict';

  const STORAGE_KEYS = {
    theme: 'story_theme',
    catalogTheme: 'story_catalog_theme',
    font: 'story_font',
    size: 'story_size',
    viewDesktop: 'kc_reader_view_desktop',
    viewMobile: 'kc_reader_view_mobile',
    sync: 'kc_reader_sync_enabled',
  };

  let allPanes = [];
  let activeDriverPane = null;
  let driverIdleTimer = null;
  let isProgrammaticJump = false;
  let syncEnabled = true;
  let mobileLastView = 'translation';
  let desktopLastView = 'all3';
  const milestoneCache = new Map();

  function getScreenTier() {
    const w = window.innerWidth;
    if (w <= 768) return 'mobile';
    if (w <= 1100) return 'tablet';
    return 'desktop';
  }

  function invalidateMilestoneCache() {
    milestoneCache.clear();
  }

  function getAnchorPoints(pane) {
    if (milestoneCache.has(pane)) return milestoneCache.get(pane);
    const maxScroll = Math.max(0, pane.scrollHeight - pane.clientHeight);
    const sections = Array.from(pane.querySelectorAll('[data-section]'));
    const points = [{ id: '__top__', pos: 0 }];
    for (const el of sections) {
      const pos = Math.min(maxScroll, Math.max(0, el.offsetTop - 12));
      if (pos > points[points.length - 1].pos) {
        points.push({ id: el.getAttribute('data-section'), pos });
      }
    }
    if (maxScroll > points[points.length - 1].pos) {
      points.push({ id: '__bottom__', pos: maxScroll });
    }
    milestoneCache.set(pane, points);
    return points;
  }

  function mapPointsPosition(sPoints, tPoints, sTop, sMaxFallback, tMaxFallback) {
    if (
      !sPoints ||
      !tPoints ||
      sPoints.length < 2 ||
      tPoints.length < 2 ||
      sPoints.length !== tPoints.length
    ) {
      return (sTop / Math.max(1, sMaxFallback)) * Math.max(0, tMaxFallback);
    }

    // Verify matching anchor IDs; fall back to continuous ratio when structures differ (e.g., Guide pane)
    for (let i = 0; i < sPoints.length; i++) {
      if (sPoints[i].id !== tPoints[i].id) {
        return (sTop / Math.max(1, sMaxFallback)) * Math.max(0, tMaxFallback);
      }
    }

    if (sTop <= sPoints[0].pos) return tPoints[0].pos;
    const lastIdx = sPoints.length - 1;
    if (sTop >= sPoints[lastIdx].pos) return tPoints[lastIdx].pos;

    let segIdx = 0;
    for (let i = 0; i < lastIdx; i++) {
      if (sTop >= sPoints[i].pos && sTop <= sPoints[i + 1].pos) {
        segIdx = i;
        break;
      }
    }
    const sStart = sPoints[segIdx].pos;
    const sSpan = sPoints[segIdx + 1].pos - sStart;
    const ratio = sSpan > 0 ? (sTop - sStart) / sSpan : 0;
    const tStart = tPoints[segIdx].pos;
    const tSpan = tPoints[segIdx + 1].pos - tStart;
    return tStart + ratio * tSpan;
  }

  function setDriver(pane) {
    activeDriverPane = pane;
    clearTimeout(driverIdleTimer);
    driverIdleTimer = setTimeout(() => {
      activeDriverPane = null;
    }, 140);
  }

  function updateProgressBar(pane) {
    const bar = document.getElementById('readingProgress');
    if (!bar || !pane) return;
    const maxScroll = Math.max(1, pane.scrollHeight - pane.clientHeight);
    const pct = Math.max(0, Math.min(100, (pane.scrollTop / maxScroll) * 100));
    bar.style.width = pct.toFixed(1) + '%';
  }

  function handlePaneScroll(sourcePane) {
    updateProgressBar(sourcePane);
    if (!syncEnabled || isProgrammaticJump) return;
    if (getScreenTier() === 'mobile') return;
    if (activeDriverPane && activeDriverPane !== sourcePane) return;

    const sTop = sourcePane.scrollTop;
    const sMax = Math.max(1, sourcePane.scrollHeight - sourcePane.clientHeight);
    const sPoints = getAnchorPoints(sourcePane);

    for (const targetPane of allPanes) {
      if (targetPane === sourcePane) continue;
      if (targetPane.offsetParent === null) continue;
      const tMax = Math.max(0, targetPane.scrollHeight - targetPane.clientHeight);
      const tPoints = getAnchorPoints(targetPane);
      const nextTop = mapPointsPosition(sPoints, tPoints, sTop, sMax, tMax);
      if (Math.abs(targetPane.scrollTop - nextTop) > 1) {
        targetPane.scrollTop = nextTop;
      }
    }
  }

  // View Mode Switcher with seamless reading-position transfer
  window.setView = function (viewMode) {
    const tier = getScreenTier();
    if (tier === 'mobile' && (viewMode === 'all3' || viewMode === 'orig-trans' || viewMode === 'trans-guide')) {
      viewMode = mobileLastView || 'translation';
    } else if (tier === 'tablet' && viewMode === 'all3') {
      viewMode = 'trans-guide';
    }

    // 1. Capture current reading position from first visible pane before switching
    const prevPane = allPanes.find((p) => p.offsetParent !== null);
    const prevTop = prevPane ? prevPane.scrollTop : 0;
    const prevMax = prevPane ? Math.max(1, prevPane.scrollHeight - prevPane.clientHeight) : 1;
    const prevPoints = prevPane ? getAnchorPoints(prevPane) : null;

    // 2. Apply view classes
    const container = document.getElementById('panesContainer');
    if (!container) return;
    const allViewClasses = [
      'view-all3',
      'view-orig-trans',
      'view-trans-guide',
      'view-original',
      'view-translation',
      'view-guide',
    ];
    container.classList.remove(...allViewClasses);
    container.classList.add('view-' + viewMode);

    document.querySelectorAll('.view-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewMode);
    });

    if (viewMode === 'original' || viewMode === 'translation' || viewMode === 'guide') {
      mobileLastView = viewMode;
      try { localStorage.setItem(STORAGE_KEYS.viewMobile, viewMode); } catch (e) {}
    } else {
      desktopLastView = viewMode;
      try { localStorage.setItem(STORAGE_KEYS.viewDesktop, viewMode); } catch (e) {}
    }

    // 3. Transfer reading position to newly visible panes
    requestAnimationFrame(() => {
      invalidateMilestoneCache();
      const visiblePanes = allPanes.filter((p) => p.offsetParent !== null);
      if (prevPane && prevPoints && visiblePanes.length > 0) {
        isProgrammaticJump = true;
        visiblePanes.forEach((tp) => {
          if (tp !== prevPane) {
            const tPoints = getAnchorPoints(tp);
            const tMax = Math.max(0, tp.scrollHeight - tp.clientHeight);
            tp.scrollTop = mapPointsPosition(prevPoints, tPoints, prevTop, prevMax, tMax);
          }
        });
        updateProgressBar(visiblePanes[0]);
        requestAnimationFrame(() => {
          isProgrammaticJump = false;
        });
      }
    });
  };

  window.toggleSync = function () {
    syncEnabled = !syncEnabled;
    try { localStorage.setItem(STORAGE_KEYS.sync, syncEnabled ? 'true' : 'false'); } catch (e) {}
    const btn = document.getElementById('btnSyncScroll');
    if (btn) {
      btn.classList.toggle('active', syncEnabled);
      const label = btn.querySelector('.sync-label');
      if (label) label.textContent = syncEnabled ? '連動: ON' : '連動: OFF';
    }
  };

  window.toggleSettingsDrawer = function () {
    const header = document.getElementById('globalHeader');
    const btn = document.getElementById('btnMobileMenu');
    if (!header) return;
    const isOpen = header.classList.toggle('settings-open');
    if (btn) btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  };

  window.closeSettingsDrawer = function () {
    const header = document.getElementById('globalHeader');
    const btn = document.getElementById('btnMobileMenu');
    if (header) header.classList.remove('settings-open');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  };

  window.setTheme = function (theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(STORAGE_KEYS.theme, theme);
      localStorage.setItem(STORAGE_KEYS.catalogTheme, theme);
    } catch (e) {}
    document.querySelectorAll('[data-theme-btn]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeBtn === theme);
    });
  };

  window.setFontFamily = function (font) {
    document.documentElement.setAttribute('data-font', font);
    try { localStorage.setItem(STORAGE_KEYS.font, font); } catch (e) {}
    document.querySelectorAll('[data-font-btn]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.fontBtn === font);
    });
    requestAnimationFrame(invalidateMilestoneCache);
  };

  window.setFontSize = function (size) {
    document.documentElement.setAttribute('data-size', size);
    try { localStorage.setItem(STORAGE_KEYS.size, size); } catch (e) {}
    document.querySelectorAll('[data-size-btn]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.sizeBtn === size);
    });
    requestAnimationFrame(invalidateMilestoneCache);
  };

  window.switchMetaTab = function (tabId) {
    document.querySelectorAll('.meta-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.metaTab === tabId);
    });
    document.querySelectorAll('.meta-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === 'metaPanel-' + tabId);
    });
  };

  window.jumpToAnchor = function (selectEl) {
    const targetId = selectEl.value;
    if (!targetId) return;

    isProgrammaticJump = true;
    const visiblePanes = allPanes.filter((p) => p.offsetParent !== null);
    visiblePanes.forEach((pane) => {
      const target = pane.querySelector(`[data-section="${targetId}"]`);
      if (target) {
        const top = Math.max(0, target.offsetTop - 12);
        pane.scrollTo({ top, behavior: 'smooth' });
        target.classList.add('flash-highlight');
        setTimeout(() => target.classList.remove('flash-highlight'), 1400);
      }
    });

    // Reset select & auto-close drawer on mobile
    selectEl.value = '';
    window.closeSettingsDrawer();
    setTimeout(() => {
      isProgrammaticJump = false;
    }, 500);
  };

  function initFootnoteClicks() {
    document.addEventListener('click', (e) => {
      const link = e.target.closest('a.fn-ref');
      if (!link) return;
      const hash = link.getAttribute('href');
      if (!hash || !hash.startsWith('#')) return;
      const noteEl = document.getElementById(hash.slice(1));
      if (!noteEl) return;
      e.preventDefault();
      const pane = noteEl.closest('.pane-content');
      if (pane) {
        isProgrammaticJump = true;
        pane.scrollTo({ top: Math.max(0, noteEl.offsetTop - 20), behavior: 'smooth' });
        noteEl.classList.add('flash-highlight');
        setTimeout(() => noteEl.classList.remove('flash-highlight'), 1600);
        setTimeout(() => { isProgrammaticJump = false; }, 500);
      }
    });
  }

  function initMermaid() {
    if (typeof window.mermaid === 'undefined') return;
    const theme = document.documentElement.getAttribute('data-theme') || 'porcelain';
    const isDark = theme === 'midnight' || theme === 'obsidian';
    try {
      window.mermaid.initialize({
        startOnLoad: false,
        theme: isDark ? 'dark' : 'neutral',
        securityLevel: 'loose',
      });
      window.mermaid.run({ querySelector: '.mermaid' });
    } catch (e) {
      console.warn('Mermaid init skipped:', e);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    allPanes = Array.from(document.querySelectorAll('.pane-content'));

    // Attach user-input driver listeners & scroll listeners
    allPanes.forEach((pane) => {
      ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'mouseenter'].forEach((evt) => {
        pane.addEventListener(evt, () => setDriver(pane), { passive: true });
      });
      pane.addEventListener('scroll', () => handlePaneScroll(pane), { passive: true });
    });

    // Restore persisted theme/font/size
    const urlTheme = new URLSearchParams(window.location.search).get('theme');
    const savedTheme =
      urlTheme ||
      localStorage.getItem(STORAGE_KEYS.theme) ||
      localStorage.getItem(STORAGE_KEYS.catalogTheme) ||
      'porcelain';
    window.setTheme(savedTheme);

    window.setFontFamily(localStorage.getItem(STORAGE_KEYS.font) || 'serif');
    window.setFontSize(localStorage.getItem(STORAGE_KEYS.size) || 'medium');

    const savedSync = localStorage.getItem(STORAGE_KEYS.sync);
    if (savedSync === 'false') {
      syncEnabled = true; // toggleSync will flip to false and update UI
      window.toggleSync();
    }

    mobileLastView = localStorage.getItem(STORAGE_KEYS.viewMobile) || 'translation';
    desktopLastView = localStorage.getItem(STORAGE_KEYS.viewDesktop) || 'all3';

    const tier = getScreenTier();
    if (tier === 'mobile') {
      window.setView(mobileLastView);
    } else if (tier === 'tablet') {
      window.setView('trans-guide');
    } else {
      window.setView(desktopLastView);
    }

    // Re-evaluate tier & clear anchor cache on resize
    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        invalidateMilestoneCache();
        const nextTier = getScreenTier();
        const container = document.getElementById('panesContainer');
        if (!container) return;
        if (nextTier === 'mobile' && (container.classList.contains('view-all3') || container.classList.contains('view-orig-trans') || container.classList.contains('view-trans-guide'))) {
          window.setView(mobileLastView);
        }
      }, 120);
    });

    // Dismiss settings drawer on Escape
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') window.closeSettingsDrawer();
    });

    initFootnoteClicks();
    initMermaid();
  });
})();

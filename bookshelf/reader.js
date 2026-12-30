(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const GAP = 60; // 页与页之间的横向间距（px），与 column-gap 一致
  const LS_SET = 'bookshelf:settings';
  const LS_PROG = 'bookshelf:progress:';

  const params = new URLSearchParams(location.search);
  const bookId = params.get('book');
  if (!bookId) { location.replace('./'); return; }

  const viewport = $('#viewport');
  const pagesEl = $('#pages');
  const barTitle = $('#barTitle');
  const chLabel = $('#chLabel');
  const slider = $('#slider');
  const pageLabel = $('#pageLabel');
  const tocList = $('#tocList');
  const tocSearch = $('#tocSearch');
  const tocPanel = $('#tocPanel');
  const setPanel = $('#setPanel');
  const mask = $('#mask');
  const toastEl = $('#toast');

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  let toc = null;
  let chapterIdx = 0;
  let chapter = null;
  let page = 0;
  let pages = 1;
  let pageW = 400;
  let packSize = 20;
  const packCache = new Map();

  let settings = { font: 20, lh: 1.85, family: 'serif', theme: 'paper', bold: false };
  try { Object.assign(settings, JSON.parse(localStorage.getItem(LS_SET) || '{}')); } catch (_) {}

  const FONT_STACKS = {
    serif: '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", SimSun, serif',
    kai: '"KaiTi", "STKaiti", "Kaiti SC", "Noto Serif SC", "STSong", serif',
    fang: '"FangSong", "STFangsong", "Noto Serif SC", "STSong", serif',
    sans: '-apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif',
  };

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => toastEl.classList.remove('show'), 1600);
  }

  function applySettings(reflow) {
    document.body.classList.remove('theme-paper', 'theme-sepia', 'theme-eye', 'theme-night');
    document.body.classList.add('theme-' + settings.theme);
    // body.reader-body 自己声明了这几个变量，会盖掉 html 上的同名变量，
    // 所以真正生效的要写在 body 的 inline style 上
    document.body.style.setProperty('--reader-size', settings.font + 'px');
    document.body.style.setProperty('--reader-lh', String(settings.lh));
    document.body.style.setProperty('--reader-font', FONT_STACKS[settings.family] || FONT_STACKS.serif);
    document.body.style.setProperty('--reader-weight', settings.bold ? '700' : '400');
    document.querySelectorAll('[data-fontfamily]').forEach((b) =>
      b.classList.toggle('on', b.dataset.fontfamily === settings.family));
    document.querySelectorAll('[data-theme]').forEach((b) =>
      b.classList.toggle('on', b.dataset.theme === settings.theme));
    document.querySelectorAll('[data-bold]').forEach((b) => {
      b.classList.toggle('on', !!settings.bold);
      b.textContent = '加粗：' + (settings.bold ? '开' : '关');
    });
    const fv = $('#fontVal');
    if (fv) fv.textContent = String(settings.font);
    try { localStorage.setItem(LS_SET, JSON.stringify(settings)); } catch (_) {}
    if (reflow && chapter) {
      const ratio = pages > 1 ? page / (pages - 1) : 0;
      measure();
      page = Math.round(ratio * (pages - 1));
      applyPage(false);
      updateUI();
    }
  }

  function measure() {
    const cs = getComputedStyle(viewport);
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    const padT = parseFloat(cs.paddingTop) || 0;
    const padB = parseFloat(cs.paddingBottom) || 0;
    pageW = Math.max(160, viewport.clientWidth - padL - padR);
    pagesEl.style.transition = 'none';
    pagesEl.style.transform = 'translate3d(0,0,0)';
    // 用内容盒高度，不能用 clientHeight（含上下 padding，会多出 44px，
    // 导致每页最后一行被底部裁掉半行）
    pagesEl.style.height = Math.max(120, viewport.clientHeight - padT - padB) + 'px';
    pagesEl.style.columnWidth = pageW + 'px';
    pagesEl.style.columnGap = GAP + 'px';
    const total = pagesEl.scrollWidth;
    pages = Math.max(1, Math.round((total + GAP) / (pageW + GAP)));
  }

  function applyPage(animate) {
    pagesEl.style.transition = animate === false ? 'none' : 'transform .26s ease';
    pagesEl.style.transform = 'translate3d(' + (-page * (pageW + GAP)) + 'px,0,0)';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function renderChapter() {
    const parts = ['<h2 class="ch-head">' + esc(chapter.t) + '</h2>'];
    for (const p of chapter.p) parts.push('<p>' + esc(p) + '</p>');
    pagesEl.innerHTML = parts.join('');
  }

  async function fetchPack(packIdx) {
    let pack = packCache.get(packIdx);
    if (pack) return pack;
    const r = await fetch(
      './data/books/' + encodeURIComponent(bookId) + '/packs/p' + String(packIdx).padStart(3, '0') + '.json'
    );
    if (!r.ok) throw new Error('章节数据加载失败 (' + r.status + ')');
    pack = await r.json();
    packCache.set(packIdx, pack);
    return pack;
  }

  async function getChapter(idx) {
    const packIdx = Math.floor(idx / packSize);
    const pack = await fetchPack(packIdx);
    return pack[idx - packIdx * packSize];
  }

  function prefetchNextPack(idx) {
    const curPack = Math.floor(idx / packSize);
    const nextPack = curPack + 1;
    if (nextPack * packSize < toc.chapters.length && !packCache.has(nextPack)) {
      fetchPack(nextPack).catch(() => {});
    }
  }

  async function openChapter(idx, ratio, anchor) {
    idx = clamp(idx, 0, toc.chapters.length - 1);
    chapterIdx = idx;
    try {
      chapter = await getChapter(idx);
    } catch (e) {
      toast(e.message);
      return;
    }
    if (!chapter) return;
    renderChapter();
    await nextFrame();
    measure();
    page = anchor != null ? clamp(anchor, 0, pages - 1) : Math.round(clamp(ratio || 0, 0, 1) * (pages - 1));
    applyPage(false);
    updateUI();
    saveProgress();
    prefetchNextPack(idx);
    if (tocPanel.classList.contains('open')) {
      const li = tocList.querySelector('li.cur');
      if (li) li.scrollIntoView({ block: 'center' });
    }
  }

  function nextPage() {
    if (!chapter) return;
    if (page < pages - 1) {
      page++;
      applyPage(true);
      updateUI();
      saveProgress();
    } else if (chapterIdx < toc.chapters.length - 1) {
      openChapter(chapterIdx + 1, 0, 0);
    } else {
      toast('已经是最后一章了');
    }
  }

  function prevPage() {
    if (!chapter) return;
    if (page > 0) {
      page--;
      applyPage(true);
      updateUI();
      saveProgress();
    } else if (chapterIdx > 0) {
      openChapter(chapterIdx - 1, 1, null);
    } else {
      toast('已经是第一章了');
    }
  }

  function updateUI() {
    if (!chapter || !toc) return;
    barTitle.textContent = chapter.t;
    chLabel.textContent = '第 ' + (chapterIdx + 1) + ' 章 / 共 ' + toc.chapters.length + ' 章';
    slider.max = String(pages - 1);
    slider.value = String(page);
    pageLabel.textContent = (page + 1) + '/' + pages;
    if (hudChapter) hudChapter.textContent = chapter.t;
    if (hudPage) hudPage.textContent = (page + 1) + '/' + pages;
    document.title = chapter.t + ' · ' + toc.title;

    const cur = tocList.querySelector('li.cur');
    if (cur) cur.classList.remove('cur');
    const li = tocList.querySelector('li[data-i="' + chapterIdx + '"]');
    if (li) li.classList.add('cur');
  }

  function saveProgress() {
    try {
      localStorage.setItem(LS_PROG + bookId, JSON.stringify({
        ch: chapterIdx,
        pct: pages > 1 ? page / (pages - 1) : 0,
        t: Date.now(),
      }));
    } catch (_) {}
  }

  function renderToc(filter) {
    const q = (filter || '').trim().toLowerCase();
    tocList.innerHTML = '';
    const frag = document.createDocumentFragment();
    toc.chapters.forEach((c, i) => {
      if (q && !c.t.toLowerCase().includes(q)) return;
      const li = document.createElement('li');
      li.dataset.i = String(i);
      li.textContent = c.t;
      if (i === chapterIdx) li.classList.add('cur');
      li.addEventListener('click', () => {
        openChapter(i, 0, 0);
        closePanels();
      });
      frag.appendChild(li);
    });
    tocList.appendChild(frag);
  }

  function openPanel(el) {
    closePanels();
    el.classList.add('open');
    mask.classList.add('show');
  }

  function closePanels() {
    tocPanel.classList.remove('open');
    setPanel.classList.remove('open');
    mask.classList.remove('show');
  }

  // ---------- 事件 ----------
  let suppressClickUntil = 0;
  let wheelLock = 0;
  let touchX = 0, touchY = 0;

  viewport.addEventListener('click', (e) => {
    if (Date.now() < suppressClickUntil) return;
    if (document.body.classList.contains('zen')) {
      document.body.classList.remove('zen');
      return;
    }
    const rect = viewport.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    if (x < 0.32) prevPage();
    else if (x > 0.68) nextPage();
    else document.body.classList.toggle('zen');
  });

  viewport.addEventListener('wheel', (e) => {
    if (Date.now() < wheelLock) { e.preventDefault(); return; }
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(d) < 8) return;
    wheelLock = Date.now() + 320;
    if (d > 0) nextPage(); else prevPage();
    e.preventDefault();
  }, { passive: false });

  viewport.addEventListener('touchstart', (e) => {
    const t = e.changedTouches[0];
    touchX = t.clientX;
    touchY = t.clientY;
  }, { passive: true });

  viewport.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0];
    const dx = t.clientX - touchX;
    const dy = t.clientY - touchY;
    if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      suppressClickUntil = Date.now() + 400;
      if (dx < 0) nextPage(); else prevPage();
    }
  }, { passive: true });

  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
      e.preventDefault();
      nextPage();
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
      e.preventDefault();
      prevPage();
    } else if (e.key === 'Escape') {
      closePanels();
      document.body.classList.remove('zen');
    } else if (e.key === 't' || e.key === 'T') {
      if (tocPanel.classList.contains('open')) closePanels(); else openPanel(tocPanel);
    } else if (e.key === 'a' || e.key === 'A') {
      if (setPanel.classList.contains('open')) closePanels(); else openPanel(setPanel);
    }
  });

  slider.addEventListener('input', () => {
    page = parseInt(slider.value, 10) || 0;
    applyPage(false);
    updateUI();
    saveProgress();
  });

  $('#tocBtn').addEventListener('click', () => {
    if (tocPanel.classList.contains('open')) closePanels(); else openPanel(tocPanel);
  });
  $('#setBtn').addEventListener('click', () => {
    if (setPanel.classList.contains('open')) closePanels(); else openPanel(setPanel);
  });
  tocSearch.addEventListener('input', () => renderToc(tocSearch.value));

  document.querySelectorAll('.panel-close').forEach((b) =>
    b.addEventListener('click', closePanels));
  mask.addEventListener('click', closePanels);

  document.querySelectorAll('[data-font]').forEach((b) =>
    b.addEventListener('click', () => {
      settings.font = clamp(settings.font + (b.dataset.font === '+' ? 1 : -1), 14, 34);
      applySettings(true);
    }));
  document.querySelectorAll('[data-lh]').forEach((b) =>
    b.addEventListener('click', () => {
      settings.lh = clamp(Math.round((settings.lh + (b.dataset.lh === '+' ? 0.08 : -0.08)) * 100) / 100, 1.4, 2.6);
      applySettings(true);
    }));
  document.querySelectorAll('[data-fontfamily]').forEach((b) =>
    b.addEventListener('click', () => {
      settings.family = b.dataset.fontfamily;
      applySettings(true);
    }));
  document.querySelectorAll('[data-bold]').forEach((b) =>
    b.addEventListener('click', () => {
      settings.bold = !settings.bold;
      applySettings(true);
    }));
  document.querySelectorAll('[data-theme]').forEach((b) =>
    b.addEventListener('click', () => {
      settings.theme = b.dataset.theme;
      applySettings(false);
    }));

  $('#backBtn').addEventListener('click', () => { location.href = './'; });

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!chapter) return;
      const ratio = pages > 1 ? page / (pages - 1) : 0;
      measure();
      page = Math.round(ratio * (pages - 1));
      applyPage(false);
      updateUI();
    }, 160);
  });

  // ---------- 启动 ----------
  async function init() {
    applySettings(false);
    let r;
    try {
      r = await fetch('./data/books/' + encodeURIComponent(bookId) + '/toc.json', { cache: 'no-cache' });
    } catch (e) {
      document.body.innerHTML = '<div style="padding:40px;font-family:sans-serif">加载失败：' + esc(e.message) + '</div>';
      return;
    }
    if (!r.ok) {
      document.body.innerHTML = '<div style="padding:40px;font-family:sans-serif">找不到这本书（' + r.status + '）</div>';
      return;
    }
    toc = await r.json();
    packSize = toc.packSize || 20;
    document.title = toc.title + ' · 阅读';
    renderToc('');

    let startCh = 0, ratio = 0, anchor = 0;
    const chp = parseInt(params.get('ch'), 10);
    if (Number.isFinite(chp) && chp > 0) {
      startCh = chp - 1;
      ratio = 0;
      anchor = 0;
    } else {
      try {
        const p = JSON.parse(localStorage.getItem(LS_PROG + bookId) || 'null');
        if (p && typeof p.ch === 'number') {
          startCh = clamp(p.ch, 0, toc.chapters.length - 1);
          ratio = clamp(p.pct || 0, 0, 1);
          anchor = null;
        }
      } catch (_) {}
    }
    await openChapter(startCh, ratio, anchor);
  }

  init();
})();

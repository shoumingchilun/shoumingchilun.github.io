(function () {
  'use strict';

  const booksEl = document.getElementById('books');
  const searchEl = document.getElementById('search');
  const subEl = document.getElementById('shelfSub');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function progressOf(b) {
    try {
      const p = JSON.parse(localStorage.getItem('bookshelf:progress:' + b.id) || 'null');
      if (!p || typeof p.ch !== 'number') return null;
      const pct = Math.min(100, Math.round(((p.ch + (p.pct || 0)) / Math.max(1, b.chapters)) * 100));
      return { ch: p.ch, pct: Math.max(0, pct) };
    } catch (_) {
      return null;
    }
  }

  let books = [];

  function render(list) {
    booksEl.innerHTML = '';
    if (!list.length) {
      booksEl.innerHTML = '<p class="empty">没有匹配的书</p>';
      return;
    }
    for (const b of list) {
      const card = document.createElement('a');
      card.className = 'book-card';
      card.href = 'reader.html?book=' + encodeURIComponent(b.id);
      const pr = progressOf(b);
      let hue = 0;
      for (const ch of b.id) hue += ch.charCodeAt(0);
      hue = hue % 360;
      card.innerHTML =
        '<div class="book-cover" style="background:linear-gradient(160deg,hsl(' + hue + ' 42% 42%),hsl(' + ((hue + 40) % 360) + ' 38% 26%))">' +
        '<span class="ct">' + esc(b.title) + '</span></div>' +
        '<div class="book-title">' + esc(b.title) + '</div>' +
        '<div class="book-meta">' + esc(b.author || '佚名') + ' · ' + b.chapters + ' 章 · ' + ((b.chars || 0) / 10000).toFixed(0) + ' 万字</div>' +
        (pr
          ? '<div class="book-progress"><span style="width:' + pr.pct + '%"></span></div>' +
            '<div class="book-meta">读到第 ' + (pr.ch + 1) + ' 章 · ' + pr.pct + '%</div>'
          : '');
      booksEl.appendChild(card);
    }
  }

  async function init() {
    try {
      const r = await fetch('./data/books.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      books = j.books || [];
    } catch (e) {
      subEl.textContent = '书架数据加载失败';
      booksEl.innerHTML = '<p class="empty">加载失败：' + esc(e.message) + '</p>';
      return;
    }
    const chTotal = books.reduce((a, b) => a + (b.chapters || 0), 0);
    subEl.textContent = '共 ' + books.length + ' 本书 · ' + chTotal + ' 章';
    render(books);
  }

  searchEl.addEventListener('input', () => {
    const q = searchEl.value.trim().toLowerCase();
    render(q ? books.filter((b) => ((b.title || '') + (b.author || '')).toLowerCase().includes(q)) : books);
  });

  init();
})();

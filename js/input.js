'use strict';
// Keyboard state tracking (uses e.code so it works on any keyboard layout).
(function (BB) {
  const keys = new Set();
  const BLOCK = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

  function typing() {
    const el = document.activeElement;
    return el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA');
  }

  window.addEventListener('keydown', (e) => {
    if (typing()) return;
    keys.add(e.code);
    if (BLOCK.has(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => { keys.delete(e.code); });
  window.addEventListener('blur', () => keys.clear());

  BB.input = {
    down: (code) => keys.has(code),
    any: (codes) => codes.some((c) => keys.has(c)),
    clear: () => keys.clear(),
  };
})(window.BB);

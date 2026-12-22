/** Runs before the first paint. Without scripts, every part of the page is visible. */
const root = document.documentElement; root.classList.add('js');
if (matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('still')) root.classList.add('still');
setTimeout(() => root.classList.add('late', 'go'), 3000);  // the page never waits longer than this for its entrance
const plain = () => { if (root.dataset.main === undefined) root.classList.remove('js'); };  // without the main script, the page is the one that people without scripts get
addEventListener('error', (e) => { if (e.target instanceof HTMLScriptElement) plain(); }, true); setTimeout(plain, 9000);
export {};

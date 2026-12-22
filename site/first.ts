/** Runs before the first paint. Without scripts, every part of the page is visible. */
const root = document.documentElement; root.classList.add('js');
if (matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('still')) root.classList.add('still');
setTimeout(() => root.classList.add('late'), 3000);  // the page never waits longer than this for its entrance
export {};

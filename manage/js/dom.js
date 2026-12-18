// Tiny DOM helpers. Data is only ever put on the page with textContent / attributes
// (never innerHTML), so nothing typed into an item can run as code.

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key in el && !key.includes('-') && key !== 'list' && key !== 'form') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

// 24x24 stroke icons. These strings are constants written here, not data.
const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3.2"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M10 11v6M14 11v6"/>',
  more: '<circle cx="12" cy="5" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="19" r="1.6" fill="currentColor"/>',
  refresh: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>',
  star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M10.7 5.1A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-2.4 3.2M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a10 10 0 0 0 5.4-1.6M3 3l18 18"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  download: '<path d="M12 3v12m0 0 4-4m-4 4-4-4M4 21h16"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
};

export function icon(name, className = '') {
  const span = document.createElement('span');
  span.className = `icon ${className}`.trim();
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return span;
}

// The pencil-sketch harp from the website, reused as the app's mark.
let harpCount = 0;
export function harpMark(className = '') {
  const id = `harp-${++harpCount}`;
  const span = document.createElement('span');
  span.className = `harp ${className}`.trim();
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 90 112" fill="none" stroke="currentColor"><defs><filter id="${id}" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency="0.05 0.09" numOctaves="2" seed="4" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="2" xChannelSelector="R" yChannelSelector="G"/></filter></defs><g transform="rotate(-9 45 56) scale(0.97,1)" filter="url(#${id})"><path d="M18,29 C4,35 3,59 8,73 C13,87 25,101 38,104 C41,105.5 49,105.5 52,104 C65,101 77,87 82,73 C87,59 86,35 72,29 C58,36 32,36 18,29 Z" stroke-width="2" opacity="0.9"/><path d="M20,27 C8,27 4,17 8,9 C11,3 20,3 22,10 C23,14 19,17 16,14" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/><path d="M70,27 C82,27 86,17 82,9 C79,3 70,3 68,10 C67,14 71,17 74,14" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/><rect x="14" y="21" width="62" height="12" rx="6" stroke-width="1.8" opacity="0.85"/><ellipse cx="45" cy="53" rx="22" ry="24" stroke-width="1.5" opacity="0.8"/><g stroke-width="0.8" opacity="0.55"><line x1="22" y1="33" x2="27" y2="89"/><line x1="28" y1="33" x2="32" y2="89"/><line x1="34" y1="33" x2="37" y2="89"/><line x1="40" y1="33" x2="42" y2="89"/><line x1="45" y1="33" x2="45" y2="89"/><line x1="50" y1="33" x2="48" y2="89"/><line x1="56" y1="33" x2="53" y2="89"/><line x1="62" y1="33" x2="58" y2="89"/><line x1="68" y1="33" x2="63" y2="89"/></g><rect x="24" y="86" width="42" height="6" rx="3" stroke-width="1.5" opacity="0.85"/></g></svg>`;
  return span;
}

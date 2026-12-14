// Each strand passes over one neighbour and under the next.
const strand = 'M-4 1.85V-6.25a4 4 0 0 1 8 0';
const weave = [45, 135, 225, 315].map(angle =>
  `<path transform="rotate(${angle})" d="${strand}"/>`
).join('');

const icons = {
  mark: `<g transform="translate(12 12) scale(1.12)" stroke-width="2.45" stroke-linecap="butt">${weave}</g>`,
  orders: '<rect x="5" y="3.5" width="15" height="17" rx="3.5"/><path d="M3 9h4m-4 6h4m4-6h5m-5 5h3"/>',
  purchases: '<path d="m10.4 3.2-6 3A2.6 2.6 0 0 0 3 8.5v7a2.6 2.6 0 0 0 1.4 2.3l6 3a3.6 3.6 0 0 0 3.2 0l6-3a2.6 2.6 0 0 0 1.4-2.3v-7a2.6 2.6 0 0 0-1.4-2.3l-6-3a3.6 3.6 0 0 0-3.2 0Z"/><path d="m3.6 7 8.4 4.3L20.4 7M12 11.3v9.5M8 4.5l8.4 4.3"/>',
  receive: '<path d="M18 6 6 18M6 8v10h10"/>',
  pay: '<path d="M6 18 18 6M8 6h10v10"/>',
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m15.6 15.6 5 5"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  chevron: '<path d="m9.5 6.5 5.5 5.5-5.5 5.5"/>',
  file: '<path d="M13 3H8a3.5 3.5 0 0 0-3.5 3.5v11A3.5 3.5 0 0 0 8 21h8a3.5 3.5 0 0 0 3.5-3.5V9.5L13 3Z"/><path d="M13 3v4a2.5 2.5 0 0 0 2.5 2.5h4M9 13h6m-6 3.5h4"/>',
  alert: '<path d="M9.8 4.6 2.9 16.5A2.6 2.6 0 0 0 5.1 20h13.8a2.6 2.6 0 0 0 2.2-3.5L14.2 4.6a2.55 2.55 0 0 0-4.4 0Z"/><path d="M12 9v4m0 3.3v.1"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.7 2.7 5.4-5.5"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  edit: '<path d="m14 5 5 5M4 20l5-1 11-11a3.54 3.54 0 0 0-5-5L5 14Z" transform="translate(1 1) scale(.92)"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M3.5 15.5V17a3.5 3.5 0 0 0 3.5 3.5h10a3.5 3.5 0 0 0 3.5-3.5v-1.5"/>',
  upload: '<path d="M12 15V3M7 8l5-5 5 5M3.5 15.5V17a3.5 3.5 0 0 0 3.5 3.5h10a3.5 3.5 0 0 0 3.5-3.5v-1.5"/>',
  logout: '<path d="M11 3.5H7A3.5 3.5 0 0 0 3.5 7v10A3.5 3.5 0 0 0 7 20.5h4m5-13 4.5 4.5-4.5 4.5M10 12h10"/>',
};

export function icon(name, size = 20) {
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] ?? ''}</svg>`;
}

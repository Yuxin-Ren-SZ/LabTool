/**
 * LabTools — Tool icons (labtools-icons.js)
 * ==========================================
 * The drawn SVG icon for every tool in LABTOOLS_REGISTRY, rendered inline
 * (no extra requests, works from file://). The canonical drawings, the style
 * rules and the reference preview live in docs/design/icons/ (ICON-GUIDE.md);
 * a unit test keeps the bodies below identical to docs/design/icons/tools/*.svg.
 *
 * Plain script with globals and no DOM access, so it loads in node:vm.
 * Load it after labtools-registry.js and before labtools-ui.js.
 *
 * Two optical sizes from one drawing (ICON-GUIDE.md §3):
 *   small — stroke 1, for 16–32 px (hub tile, Tools menu, page title)
 *   large — every stroke × 0.75, for 40 px and up
 *
 * Exposes:
 *   LABTOOLS_TOOL_ICONS             { [toolId]: svg body string (small weight) }
 *   labtoolsToolIconSvg(id, opts)   → '<svg …>' string, or '' for an unknown id
 *     opts.size      px, default 24
 *     opts.weight    'small' | 'large'; default: 'large' when size ≥ 40
 *     opts.className extra class(es) after 'lt-tool-icon'
 *     opts.label     accessible name → role="img"; omitted → aria-hidden
 *   labtoolsHasToolIcon(id)         → boolean
 *
 * The registry's `icon` emoji stays as the text fallback (and for roadmap
 * items, which have no drawn icon).
 */

'use strict';

/** @type {Object<string, string>} */
var LABTOOLS_TOOL_ICONS = {
  'cell-count':
    '<rect x="3" y="3" width="18" height="18" rx="2.5"/>' +
    '<path d="M9 3v18M15 3v18M3 9h18M3 15h18" stroke-width="0.67"/>' +
    '<circle cx="6" cy="6" r="1.6" fill="#c7ebdf" stroke="#009e73" stroke-width="0.8"/>' +
    '<circle cx="11.4" cy="12.6" r="1.6" fill="#c7ebdf" stroke="#009e73" stroke-width="0.8"/>' +
    '<circle cx="6.8" cy="17.6" r="1.6" fill="#c7ebdf" stroke="#009e73" stroke-width="0.8"/>' +
    '<circle cx="12.6" cy="17.9" r="1.6" fill="#c7ebdf" stroke="#009e73" stroke-width="0.8"/>' +
    '<circle cx="17.6" cy="6.4" r="1.7" fill="#37352f" stroke="none"/>',
  'seeding-calc':
    '<path d="M4 10h4v6l-2 4.5L4 16z" fill="#009e73" stroke="none"/>' +
    '<path d="M3.2 3.5h5.6"/>' +
    '<path d="M4 3.5v12.5l2 4.5 2-4.5V3.5"/>' +
    '<path d="M9.5 6.5c2.2-2 4.8-2 7 .5"/>' +
    '<path d="M16.3 5L16.5 7L14.55 6.55"/>' +
    '<rect x="11" y="10" width="11" height="10.5" rx="1.5"/>' +
    '<circle cx="14" cy="13.2" r="1.8" fill="#c7ebdf" stroke="#009e73" stroke-width="0.67"/>' +
    '<circle cx="19" cy="13.2" r="1.8" fill="#c7ebdf" stroke="#009e73" stroke-width="0.67"/>' +
    '<circle cx="14" cy="17.4" r="1.8" fill="#c7ebdf" stroke="#009e73" stroke-width="0.67"/>' +
    '<circle cx="19" cy="17.4" r="1.8" fill="#c7ebdf" stroke="#009e73" stroke-width="0.67"/>',
  'stain-timer':
    '<rect x="3" y="3.5" width="4.5" height="4.5" rx="1"/>' +
    '<path d="M4.2 5.8l1 1 1.7-2" stroke="#009e73" stroke-width="0.87"/>' +
    '<path d="M10 5.75h10"/>' +
    '<rect x="3" y="10" width="4.5" height="4.5" rx="1"/>' +
    '<path d="M4.2 12.3l1 1 1.7-2" stroke="#009e73" stroke-width="0.87"/>' +
    '<path d="M10 12.25h4.5"/>' +
    '<rect x="3" y="16.5" width="4.5" height="4.5" rx="1"/>' +
    '<path d="M10 18.75h1.5"/>' +
    '<circle cx="17.5" cy="16.5" r="4.5" fill="#c7ebdf"/>' +
    '<path d="M17.5 14.2v2.3l1.5 1"/>',
  'rt-calc':
    '<path d="M3.5 6c1.4-1.9 2.85-1.9 4.25 0s2.85 1.9 4.25 0 2.85-1.9 4.25 0 2.85 1.9 4.25 0" stroke="#0072b2"/>' +
    '<path d="M12 9.5v4M10.3 11.8l1.7 1.7 1.7-1.7"/>' +
    '<path d="M6 16v4M9 16v4M12 16v4M15 16v4M18 16v4" stroke-width="0.67"/>' +
    '<path d="M3.5 16h17M3.5 20h17"/>',
  'qpcr-analysis':
    '<path d="M3 3v18h18"/>' +
    '<path d="M3 13h18" stroke-width="0.67" stroke-dasharray="1.5 2"/>' +
    '<path d="M5 19c6 0 6.5-1 7.5-4.5S15 8.5 20 8.5"/>' +
    '<path d="M5 19c3.5 0 4-1 5-4.5S12 6 15.5 6H20" stroke="#0072b2"/>',
  'qpcr-plate-planner':
    '<path d="M6 8V4.5A1.5 1.5 0 0 1 7.5 3h13A1.5 1.5 0 0 1 22 4.5v9a1.5 1.5 0 0 1-1.5 1.5H18"/>' +
    '<rect x="2" y="8" width="16" height="12" rx="1.5"/>' +
    '<circle cx="5" cy="11" r="1.1" fill="#37352f" stroke="none"/>' +
    '<circle cx="5" cy="14" r="1.1" fill="#37352f" stroke="none"/>' +
    '<circle cx="5" cy="17" r="1.1" fill="#37352f" stroke="none"/>' +
    '<circle cx="8.33" cy="11" r="1.1" fill="#0072b2" stroke="none"/>' +
    '<circle cx="11.67" cy="11" r="1.1" fill="#0072b2" stroke="none"/>' +
    '<circle cx="15" cy="11" r="1.1" fill="#0072b2" stroke="none"/>' +
    '<circle cx="8.33" cy="14" r="1.1" fill="#0072b2" stroke="none"/>' +
    '<circle cx="11.67" cy="14" r="1.1" fill="#0072b2" stroke="none"/>' +
    '<circle cx="15" cy="14" r="1.1" fill="#0072b2" stroke="none"/>' +
    '<circle cx="8.33" cy="17" r="1.1" fill="#0072b2" stroke="none"/>' +
    '<circle cx="11.67" cy="17" r="1.1" fill="#0072b2" stroke="none"/>' +
    '<circle cx="15" cy="17" r="1" stroke-width="0.67"/>',
  'bca-assay':
    '<rect x="2" y="5" width="20" height="8" rx="4"/>' +
    '<circle cx="6" cy="9" r="2.1" fill="#d6ecc6" stroke="none"/>' +
    '<circle cx="10" cy="9" r="2.1" fill="#c9b9dc" stroke="none"/>' +
    '<circle cx="14" cy="9" r="2.1" fill="#9a7cc4" stroke="none"/>' +
    '<circle cx="18" cy="9" r="2.1" fill="#6b46a8" stroke="none"/>' +
    '<path d="M3 20.5h18V15z" fill="#f3dbe8"/>',
  'microplate-layout-planner':
    '<path d="M5 4h15a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7z"/>' +
    '<circle cx="5.2" cy="7.5" r="0.95" fill="#e69f00" stroke="none"/>' +
    '<circle cx="7.92" cy="7.5" r="0.95" fill="#e69f00" stroke="none"/>' +
    '<circle cx="10.64" cy="7.5" r="0.95" fill="#37352f" stroke="none"/>' +
    '<circle cx="13.36" cy="7.5" r="0.95" fill="#37352f" stroke="none"/>' +
    '<circle cx="16.08" cy="7.5" r="0.95" fill="#d6d4cf" stroke="none"/>' +
    '<circle cx="18.8" cy="7.5" r="0.95" fill="#d6d4cf" stroke="none"/>' +
    '<circle cx="5.2" cy="10.5" r="0.95" fill="#e69f00" stroke="none"/>' +
    '<circle cx="7.92" cy="10.5" r="0.95" fill="#e69f00" stroke="none"/>' +
    '<circle cx="10.64" cy="10.5" r="0.95" fill="#37352f" stroke="none"/>' +
    '<circle cx="13.36" cy="10.5" r="0.95" fill="#37352f" stroke="none"/>' +
    '<circle cx="16.08" cy="10.5" r="0.95" fill="#d6d4cf" stroke="none"/>' +
    '<circle cx="18.8" cy="10.5" r="0.95" fill="#d6d4cf" stroke="none"/>' +
    '<circle cx="5.2" cy="13.5" r="0.95" fill="#e69f00" stroke="none"/>' +
    '<circle cx="7.92" cy="13.5" r="0.95" fill="#e69f00" stroke="none"/>' +
    '<circle cx="10.64" cy="13.5" r="0.95" fill="#d6d4cf" stroke="none"/>' +
    '<circle cx="13.36" cy="13.5" r="0.95" fill="#d6d4cf" stroke="none"/>' +
    '<circle cx="16.08" cy="13.5" r="0.95" fill="#d6d4cf" stroke="none"/>' +
    '<circle cx="18.8" cy="13.5" r="0.95" fill="#d6d4cf" stroke="none"/>' +
    '<circle cx="5.2" cy="16.5" r="0.95" fill="#e69f00" stroke="none"/>' +
    '<circle cx="7.92" cy="16.5" r="0.95" fill="#e69f00" stroke="none"/>' +
    '<circle cx="10.64" cy="16.5" r="0.95" fill="#d6d4cf" stroke="none"/>' +
    '<circle cx="13.36" cy="16.5" r="0.95" fill="#d6d4cf" stroke="none"/>' +
    '<circle cx="16.08" cy="16.5" r="0.95" fill="#d6d4cf" stroke="none"/>' +
    '<circle cx="18.8" cy="16.5" r="0.95" fill="#d6d4cf" stroke="none"/>',
  'label-generator':
    '<rect x="2.5" y="5" width="19" height="14" rx="2"/>' +
    '<path d="M5.5 9v6h6" stroke-width="0.8"/>' +
    '<g fill="#37352f" stroke="none">' +
    '<rect x="7" y="8.5" width="1" height="1"/>' +
    '<rect x="9" y="8.5" width="1" height="1"/>' +
    '<rect x="10.5" y="10.5" width="1" height="1"/>' +
    '<rect x="10.5" y="12.5" width="1" height="1"/>' +
    '</g>' +
    '<g fill="#e69f00" stroke="none">' +
    '<rect x="7" y="10.6" width="1.3" height="1.3"/>' +
    '<rect x="8.6" y="12" width="1.3" height="1.3"/>' +
    '<rect x="7" y="13" width="1.3" height="1.3"/>' +
    '</g>' +
    '<path d="M14 9.5h5M14 12h3.5M14 14.5h4.5"/>',
  'thermal-to-laser':
    '<rect x="2" y="2.5" width="4.5" height="19" rx="1"/>' +
    '<path d="M2 8.83h4.5M2 15.17h4.5" stroke-width="0.6" stroke-dasharray="1 1"/>' +
    '<rect x="3.1" y="3.7" width="2.3" height="3.9" rx=".4" fill="#e69f00" stroke="none"/>' +
    '<rect x="3.1" y="10.05" width="2.3" height="3.9" rx=".4" fill="#e69f00" stroke="none"/>' +
    '<rect x="3.1" y="16.4" width="2.3" height="3.9" rx=".4" fill="#e69f00" stroke="none"/>' +
    '<path d="M7.4 14.2h2M8.2 13l1.2 1.2-1.2 1.2" stroke-width="0.87"/>' +
    '<rect x="10.5" y="3" width="11.5" height="18" rx="1"/>' +
    '<rect x="11.75" y="4.5" width="4.1" height="3" rx=".4" fill="#e69f00" stroke="none"/>' +
    '<rect x="16.65" y="4.5" width="4.1" height="3" rx=".4" fill="#e69f00" stroke="none"/>' +
    '<rect x="11.75" y="8.6" width="4.1" height="3" rx=".4" fill="#e69f00" stroke="none"/>' +
    '<rect x="16.65" y="8.6" width="4.1" height="3" rx=".4" fill="#e69f00" stroke="none"/>' +
    '<rect x="11.75" y="12.7" width="4.1" height="3" rx=".4" stroke-width="0.6" stroke-dasharray="1 1"/>' +
    '<rect x="16.65" y="12.7" width="4.1" height="3" rx=".4" fill="#d6d4cf" stroke="none"/>' +
    '<rect x="11.75" y="16.8" width="4.1" height="3" rx=".4" fill="#d6d4cf" stroke="none"/>' +
    '<rect x="16.65" y="16.8" width="4.1" height="3" rx=".4" fill="#d6d4cf" stroke="none"/>',
  'drug-dosage':
    '<g transform="rotate(-45 12 12)">' +
    '<path d="M1 12h4"/>' +
    '<rect x="5.75" y="10.25" width="6.25" height="3.5" fill="#d55e00" stroke="none"/>' +
    '<rect x="5" y="9.5" width="12" height="5" rx="1"/>' +
    '<path d="M8 9.5v1.6M10.5 9.5v1.6M13 9.5v1.6" stroke-width="0.67"/>' +
    '<path d="M12 9.9v4.2"/>' +
    '<path d="M17 8v8M17 12h4.5M21.5 9.8v4.4"/>' +
    '</g>',
  'dilution-planner':
    '<path d="M3 12.5h4v6a2 2 0 0 1-4 0z" fill="#56b4e9" stroke="none"/>' +
    '<path d="M10 12.5h4v6a2 2 0 0 1-4 0z" fill="#daeefa" stroke="none"/>' +
    '<path d="M17 12.5h4" stroke-width="0.67"/>' +
    '<path d="M3 8v10.5a2 2 0 0 0 4 0V8M10 8v10.5a2 2 0 0 0 4 0V8M17 8v10.5a2 2 0 0 0 4 0V8"/>' +
    '<path d="M6.5 6.5C7.2 3.6 10.8 3.6 11.5 6.5M10.37 5.67L11.5 6.5l.62-1.25M13.5 6.5C14.2 3.6 17.8 3.6 18.5 6.5M17.37 5.67L18.5 6.5l.62-1.25" stroke-width="0.87"/>',
  'buffer-recipes':
    '<path d="M3.5 13h10v6a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19z" fill="#56b4e9" stroke="none"/>' +
    '<path d="M6.5 6v2.2c0 1.2-3 1.8-3 4V19A1.5 1.5 0 0 0 5 20.5h7a1.5 1.5 0 0 0 1.5-1.5v-6.8c0-2.2-3-2.8-3-4V6"/>' +
    '<rect x="5.75" y="3" width="5.5" height="3" rx="0.75" fill="#daeefa"/>' +
    '<path d="M16.3 17.5c.8-1.4 1.4-3.5 2.5-3.5s1.7 2.1 2.5 3.5z" fill="#daeefa" stroke-width="0.87"/>' +
    '<path d="M15.6 17.5H22l-.9 3h-4.6z"/>',
  'centrifuge-calc':
    '<circle cx="12" cy="12" r="6.5" fill="#e5ceda"/>' +
    '<circle cx="12" cy="7.8" r="1.2" fill="#882255" stroke="none"/>' +
    '<circle cx="15.64" cy="9.9" r="1.2" fill="#882255" stroke="none"/>' +
    '<circle cx="15.64" cy="14.1" r="1.2" fill="#882255" stroke="none"/>' +
    '<circle cx="12" cy="16.2" r="1.2" fill="#882255" stroke="none"/>' +
    '<circle cx="8.36" cy="14.1" r="1.2" fill="#882255" stroke="none"/>' +
    '<circle cx="8.36" cy="9.9" r="1.2" fill="#882255" stroke="none"/>' +
    '<circle cx="12" cy="12" r="1" fill="#37352f" stroke="none"/>' +
    '<path d="M12 3.25A8.75 8.75 0 0 1 20.75 12M19.45 10.7l1.3 1.3 1.2-1.4M12 20.75A8.75 8.75 0 0 1 3.25 12M4.55 13.3L3.25 12l-1.2 1.4" stroke-width="0.87"/>'
};

/**
 * @param {string} id registry id
 * @returns {boolean}
 */
function labtoolsHasToolIcon(id) {
  return Object.prototype.hasOwnProperty.call(LABTOOLS_TOOL_ICONS, id);
}

/**
 * Inline SVG markup for a tool icon.
 *
 * @param {string} id registry id
 * @param {{size?: number, weight?: 'small'|'large', className?: string, label?: string}} [opts]
 * @returns {string} '<svg …>…</svg>' or '' when the id has no icon
 * @example labtoolsToolIconSvg('cell-count')                  // 24 px, small weight, aria-hidden
 * @example labtoolsToolIconSvg('bca-assay', { size: 96 })     // large weight
 */
function labtoolsToolIconSvg(id, opts) {
  if (!labtoolsHasToolIcon(id)) return '';
  var o = opts || {};
  var size = Number(o.size) > 0 ? Number(o.size) : 24;
  var large = o.weight ? o.weight === 'large' : size >= 40;
  var body = LABTOOLS_TOOL_ICONS[id];
  if (large) {
    body = body.replace(/stroke-width="([\d.]+)"/g, function (_, w) {
      return 'stroke-width="' + Math.round(parseFloat(w) * 75) / 100 + '"';
    });
  }
  var esc = function (s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };
  var a11y = o.label
    ? 'role="img" aria-label="' + esc(o.label) + '"'
    : 'aria-hidden="true" focusable="false"';
  return '<svg class="lt-tool-icon' + (o.className ? ' ' + esc(o.className) : '') + '" ' +
    'xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="' + size + '" height="' + size + '" ' +
    'fill="none" stroke="#37352f" stroke-width="' + (large ? 0.75 : 1) + '" ' +
    'stroke-linecap="round" stroke-linejoin="round" ' + a11y + '>' + body + '</svg>';
}

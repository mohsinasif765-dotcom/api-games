/**
 * Speed Racing team emblems: our own artwork (the asset pack's badges are
 * real car-maker logos, which we never ship). Each emblem is an SVG drawn in
 * a 200×200 box: chrome rim, coloured enamel disc, metallic glyph, gloss.
 * Used by scripts/build-speed-racing-assets.mjs.
 */

const RIM = `
  <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#ffffff"/>
    <stop offset="0.35" stop-color="#aeb6c2"/>
    <stop offset="0.55" stop-color="#eef2f6"/>
    <stop offset="1" stop-color="#5e6874"/>
  </linearGradient>
  <linearGradient id="gold" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#fff6b0"/>
    <stop offset="0.45" stop-color="#ffc928"/>
    <stop offset="1" stop-color="#b86a00"/>
  </linearGradient>
  <linearGradient id="silver" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#ffffff"/>
    <stop offset="0.5" stop-color="#c9d1db"/>
    <stop offset="1" stop-color="#6f7a87"/>
  </linearGradient>
  <linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#ffffff" stop-opacity="0.55"/>
    <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
  </linearGradient>
  <filter id="drop" x="-20%" y="-20%" width="140%" height="140%">
    <feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#000" flood-opacity="0.45"/>
  </filter>`;

/** Badge shell: rim + enamel disc (two colours) + the glyph + a gloss cap. */
function badge(inner, outer, glyph, extraDefs = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
  <defs>${RIM}
    <radialGradient id="enamel" cx="0.5" cy="0.38" r="0.7">
      <stop offset="0" stop-color="${inner}"/>
      <stop offset="1" stop-color="${outer}"/>
    </radialGradient>${extraDefs}
  </defs>
  <g filter="url(#drop)">
    <circle cx="100" cy="100" r="92" fill="url(#rim)"/>
    <circle cx="100" cy="100" r="84" fill="#20242c"/>
    <circle cx="100" cy="100" r="81" fill="url(#enamel)"/>
  </g>
  <circle cx="100" cy="100" r="81" fill="none" stroke="#000" stroke-opacity="0.35" stroke-width="2"/>
  <g filter="url(#drop)">${glyph}</g>
  <path d="M30 88 A70 70 0 0 1 170 88 Q100 66 30 88 Z" fill="url(#gloss)"/>
</svg>`;
}

const OUT = 'stroke="#3b2200" stroke-width="3.5" stroke-linejoin="round"';

export const EMBLEMS = {
  // ×45 — crown
  crown: badge('#e8314f', '#5e0617', `
    <path d="M50 124 L42 70 L74 96 L100 54 L126 96 L158 70 L150 124 Z" fill="url(#gold)" ${OUT}/>
    <rect x="48" y="122" width="104" height="22" rx="5" fill="url(#gold)" ${OUT}/>
    <circle cx="42" cy="68" r="8" fill="url(#gold)" ${OUT}/>
    <circle cx="100" cy="52" r="9" fill="url(#gold)" ${OUT}/>
    <circle cx="158" cy="68" r="8" fill="url(#gold)" ${OUT}/>
    <circle cx="100" cy="106" r="9" fill="#e0203f" stroke="#5e0617" stroke-width="3"/>
    <circle cx="97" cy="103" r="3" fill="#ffd0d8"/>
    <circle cx="72" cy="133" r="4.5" fill="#1fb4ff" stroke="#08365a" stroke-width="2"/>
    <circle cx="100" cy="133" r="4.5" fill="#1fb4ff" stroke="#08365a" stroke-width="2"/>
    <circle cx="128" cy="133" r="4.5" fill="#1fb4ff" stroke="#08365a" stroke-width="2"/>`),

  // ×25 — flame
  flame: badge('#3a3f4c', '#0b0d12', `
    <path d="M100 38 C112 66 146 80 142 120 C139 146 120 160 100 160 C80 160 60 146 58 120 C56 98 70 86 78 66 C84 84 90 92 98 96 C104 78 106 60 100 38 Z"
      fill="url(#fl1)" stroke="#5a1200" stroke-width="3.5" stroke-linejoin="round"/>
    <path d="M100 82 C108 100 126 108 124 130 C122 146 112 152 100 152 C88 152 78 146 77 132 C76 118 84 112 88 100 C92 110 96 114 100 116 C103 106 104 96 100 82 Z"
      fill="url(#fl2)"/>`,
    `<linearGradient id="fl1" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffd23a"/><stop offset="0.5" stop-color="#ff7a12"/><stop offset="1" stop-color="#d0200a"/>
    </linearGradient>
    <linearGradient id="fl2" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/><stop offset="0.45" stop-color="#fff07a"/><stop offset="1" stop-color="#ffb21e"/>
    </linearGradient>`),

  // ×15 — diamond (a cut gem)
  diamond: badge('#1d55b8', '#06183f', `
    <path d="M66 70 L134 70 L156 98 L100 156 L44 98 Z" fill="#4fe0ff" stroke="#05325a" stroke-width="3.5" stroke-linejoin="round"/>
    <path d="M66 70 L82 98 L44 98 Z" fill="#b8f6ff"/>
    <path d="M134 70 L156 98 L118 98 Z" fill="#20a8e0"/>
    <path d="M66 70 L100 70 L82 98 Z" fill="#e6fdff"/>
    <path d="M100 70 L134 70 L118 98 Z" fill="#7aeaff"/>
    <path d="M82 98 L100 70 L118 98 Z" fill="#c4f8ff"/>
    <path d="M44 98 L82 98 L100 156 Z" fill="#38c6f0"/>
    <path d="M82 98 L118 98 L100 156 Z" fill="#8ff0ff"/>
    <path d="M118 98 L156 98 L100 156 Z" fill="#1590c8"/>
    <path d="M66 70 L134 70 L156 98 L100 156 L44 98 Z" fill="none" stroke="#05325a" stroke-width="3.5" stroke-linejoin="round"/>
    <path d="M44 98 L156 98 M66 70 L82 98 L100 70 L118 98 L134 70 M82 98 L100 156 L118 98" fill="none" stroke="#05325a" stroke-opacity="0.55" stroke-width="1.6"/>
    <path d="M128 54 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3 Z" fill="#ffffff"/>`),

  // ×10 — lightning bolt
  bolt: badge('#8a3bdc', '#2a0a5a', `
    <path d="M114 36 L62 110 L94 110 L80 164 L140 84 L106 84 L126 36 Z" fill="url(#gold)" ${OUT}/>
    <path d="M112 46 L74 102 L90 102" fill="none" stroke="#fffbe0" stroke-width="3" stroke-linecap="round" stroke-opacity="0.85"/>`),

  // ×5 — checkered flag
  flag: badge('#2bb34f', '#07401a', `
    <defs>
      <pattern id="chk" width="24" height="24" patternUnits="userSpaceOnUse" x="70" y="56">
        <rect width="24" height="24" fill="#ffffff"/>
        <rect width="12" height="12" fill="#15171c"/>
        <rect x="12" y="12" width="12" height="12" fill="#15171c"/>
      </pattern>
      <clipPath id="wave"><path d="M70 58 C88 48 106 66 124 58 C136 53 144 54 152 58 L152 112 C144 108 136 107 124 112 C106 120 88 102 70 112 Z"/></clipPath>
    </defs>
    <rect x="60" y="48" width="9" height="112" rx="4" fill="url(#silver)" stroke="#2a2f36" stroke-width="2.5"/>
    <circle cx="64.5" cy="46" r="7" fill="url(#gold)" stroke="#3b2200" stroke-width="2.5"/>
    <g clip-path="url(#wave)"><rect x="70" y="40" width="90" height="90" fill="url(#chk)"/></g>
    <path d="M70 58 C88 48 106 66 124 58 C136 53 144 54 152 58 L152 112 C144 108 136 107 124 112 C106 120 88 102 70 112 Z" fill="none" stroke="#15171c" stroke-width="3" stroke-linejoin="round"/>`),

  // ×5 — wheel
  wheel: badge('#ff8a1f', '#7a2a00', `
    <circle cx="100" cy="102" r="54" fill="#1c1f25" stroke="#000" stroke-width="3"/>
    <circle cx="100" cy="102" r="54" fill="none" stroke="#3c424c" stroke-width="7" stroke-dasharray="6 6"/>
    <circle cx="100" cy="102" r="36" fill="url(#silver)" stroke="#2a2f36" stroke-width="3"/>
    <g fill="#5d6773" stroke="#2a2f36" stroke-width="1.5">
      <path d="M96 70 L104 70 L103 92 L97 92 Z"/>
      <path d="M96 70 L104 70 L103 92 L97 92 Z" transform="rotate(72 100 102)"/>
      <path d="M96 70 L104 70 L103 92 L97 92 Z" transform="rotate(144 100 102)"/>
      <path d="M96 70 L104 70 L103 92 L97 92 Z" transform="rotate(216 100 102)"/>
      <path d="M96 70 L104 70 L103 92 L97 92 Z" transform="rotate(288 100 102)"/>
    </g>
    <circle cx="100" cy="102" r="11" fill="url(#gold)" stroke="#3b2200" stroke-width="2.5"/>
    <circle cx="100" cy="102" r="4" fill="#3b2200"/>`),

  // ×5 — racing helmet (side view, facing right)
  helmet: badge('#1ac2c8', '#04484f', `
    <path d="M52 122 C50 82 78 54 112 56 C142 58 154 84 152 110 L152 130 L98 130 C90 130 84 134 78 140 L60 140 C55 136 52 130 52 122 Z"
      fill="url(#hel)" stroke="#3a0008" stroke-width="3.5" stroke-linejoin="round"/>
    <path d="M60 106 C72 74 104 66 132 72" fill="none" stroke="#ffffff" stroke-width="9" stroke-linecap="round"/>
    <path d="M60 106 C72 74 104 66 132 72" fill="none" stroke="#ffd23a" stroke-width="3.5" stroke-linecap="round"/>
    <path d="M100 86 L152 86 L152 112 L106 112 C98 112 95 100 100 86 Z" fill="url(#visor)" stroke="#0b0d12" stroke-width="3" stroke-linejoin="round"/>
    <path d="M108 92 L146 92" stroke="#ffffff" stroke-opacity="0.7" stroke-width="3" stroke-linecap="round"/>`,
    `<linearGradient id="hel" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ff6a6a"/><stop offset="0.5" stop-color="#e4141e"/><stop offset="1" stop-color="#8a0010"/>
    </linearGradient>
    <linearGradient id="visor" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#5a6aff"/><stop offset="1" stop-color="#141a52"/>
    </linearGradient>`),

  // ×5 — speedometer
  gauge: badge('#9aa3ae', '#3a414b', `
    <circle cx="100" cy="104" r="56" fill="#15171c" stroke="url(#silver)" stroke-width="6"/>
    <path d="M60.4 143.6 A56 56 0 1 1 139.6 143.6" fill="none" stroke="none"/>
    <path d="M63 136 A48 48 0 0 1 77 62" fill="none" stroke="#2dd36f" stroke-width="7"/>
    <path d="M77 62 A48 48 0 0 1 135 70" fill="none" stroke="#ffd23a" stroke-width="7"/>
    <path d="M135 70 A48 48 0 0 1 137 136" fill="none" stroke="#ff3b30" stroke-width="7"/>
    <g stroke="#ffffff" stroke-width="3" stroke-linecap="round">
      <path d="M100 66 L100 76" transform="rotate(-120 100 104)"/>
      <path d="M100 66 L100 76" transform="rotate(-80 100 104)"/>
      <path d="M100 66 L100 76" transform="rotate(-40 100 104)"/>
      <path d="M100 66 L100 76"/>
      <path d="M100 66 L100 76" transform="rotate(40 100 104)"/>
      <path d="M100 66 L100 76" transform="rotate(80 100 104)"/>
      <path d="M100 66 L100 76" transform="rotate(120 100 104)"/>
    </g>
    <path d="M97 106 L133 76 L103 110 Z" fill="#ff3b30" stroke="#5a0000" stroke-width="1.5" stroke-linejoin="round"/>
    <circle cx="100" cy="106" r="9" fill="url(#silver)" stroke="#2a2f36" stroke-width="2.5"/>`),
};

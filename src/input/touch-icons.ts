// Tactical SVG icons for the touch buttons (no words on action buttons). Steel white strokes on
// dark glass; the FIRE button is signal red, ADS turns cyan while toggled, FURY pulses when full.
export const ICONS: Record<string, string> = {
  // triple-bullet ballistic icon
  fire: `<g fill="currentColor"><path d="M17 40V22c0-6 3-10 5-12 2 2 5 6 5 12v18z"/><path d="M29 42V18c0-6 3-10 5-12 2 2 5 6 5 12v24z"/><path d="M41 40V22c0-6 3-10 5-12 2 2 5 6 5 12v18z"/></g><path d="M15 46h38" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/>`,
  // precision reticle
  ads: `<g fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><circle cx="34" cy="30" r="16"/><path d="M34 6v12M34 42v12M10 30h12M46 30h12"/></g><circle cx="34" cy="30" r="3" fill="currentColor"/>`,
  // double chevron over a boot: jump
  jump: `<g fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M22 22l12-11 12 11"/><path d="M22 32l12-11 12 11"/></g><path d="M24 42h9l3 4h10v6H22z" fill="currentColor"/>`,
  // low sliding soldier: head, leaning body, extended legs, speed lines
  slide: `<circle cx="44" cy="18" r="5" fill="currentColor"/><g fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"><path d="M41 24L30 36l-14 6"/><path d="M30 36l10 8h10"/><path d="M38 28l8 6"/></g><g stroke="currentColor" stroke-width="2.5" stroke-linecap="round" opacity=".6"><path d="M6 32h8M4 40h7M8 48h10"/></g>`,
  // magazine with circular reload arrows
  reload: `<rect x="28" y="20" width="12" height="22" rx="2" fill="currentColor" transform="rotate(8 34 31)"/><g fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"><path d="M52 26a19 19 0 0 0-33-7"/><path d="M16 36a19 19 0 0 0 33 7"/></g><path d="M15 12l3 9 9-3z" fill="currentColor"/><path d="M53 50l-3-9-9 3z" fill="currentColor"/>`,
  // two opposing swap arrows
  swap: `<g fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22h40M42 12l10 10-10 10"/><path d="M56 42H16M26 32L16 42l10 10"/></g>`,
  // M67 frag grenade: body, fuze, spoon, ring
  grenade: `<ellipse cx="32" cy="38" rx="13" ry="15" fill="currentColor"/><rect x="27" y="17" width="10" height="7" rx="1.5" fill="currentColor"/><path d="M37 20l8 5-3 18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="22" cy="18" r="5" fill="none" stroke="currentColor" stroke-width="2.5"/><path d="M22 34h20M22 42h20" stroke="#0b0d10" stroke-width="2" opacity=".5"/>`,
  // karambit: curved claw blade with a finger ring
  melee: `<path d="M18 50c6-2 12-8 16-16 5-10 6-18 14-24-2 9-3 17-7 25-5 9-12 15-23 15z" fill="currentColor"/><circle cx="20" cy="46" r="7" fill="none" stroke="currentColor" stroke-width="3.5"/><path d="M27 40l6-7" stroke="#0b0d10" stroke-width="2" opacity=".55"/>`,
  // flaming skull with an overdrive bolt
  fury: `<path d="M34 6c3 6 9 6 9 14 3-3 4-6 4-9 6 6 9 13 7 21H14c-2-8 1-15 7-21 0 3 1 6 4 9 0-8 6-8 9-14z" fill="currentColor" opacity=".55"/><path d="M34 22c-10 0-16 7-16 15 0 5 3 9 6 11v6h20v-6c3-2 6-6 6-11 0-8-6-15-16-15z" fill="currentColor"/><circle cx="27" cy="37" r="4" fill="#0b0d10"/><circle cx="41" cy="37" r="4" fill="#0b0d10"/><path d="M36 43l-4 5h4l-2 4" fill="none" stroke="#0b0d10" stroke-width="2"/>`,
  pause: `<g fill="currentColor"><rect x="22" y="16" width="8" height="32" rx="2"/><rect x="38" y="16" width="8" height="32" rx="2"/></g>`,
  settings: `<g fill="none" stroke="currentColor" stroke-width="4"><circle cx="34" cy="32" r="8"/><path d="M34 10v7M34 47v7M12 32h7M49 32h7M18 16l5 5M45 43l5 5M18 48l5-5M45 21l5-5" stroke-linecap="round"/></g>`,
  // vehicles: get in (car with an arrow in), pedals with tread grooves, chevron steering, get out
  interact: `<g fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"><path d="M14 40l4-12c1-3 3-4 6-4h20c3 0 5 1 6 4l4 12v8H14z"/><circle cx="23" cy="48" r="4" fill="currentColor"/><circle cx="45" cy="48" r="4" fill="currentColor"/><path d="M34 6v12M28 13l6 6 6-6" stroke="#00E5FF"/></g>`,
  gas: `<g fill="currentColor"><rect x="22" y="8" width="24" height="48" rx="6" opacity=".9"/><g fill="#0b0d10" opacity=".55"><rect x="26" y="14" width="16" height="3" rx="1.5"/><rect x="26" y="22" width="16" height="3" rx="1.5"/><rect x="26" y="30" width="16" height="3" rx="1.5"/><rect x="26" y="38" width="16" height="3" rx="1.5"/><rect x="26" y="46" width="16" height="3" rx="1.5"/></g></g><path d="M34 2l6 6H28z" fill="#00E5FF"/>`,
  brake: `<g fill="currentColor"><rect x="14" y="18" width="40" height="30" rx="6" opacity=".9"/><g fill="#0b0d10" opacity=".55"><rect x="20" y="24" width="28" height="3" rx="1.5"/><rect x="20" y="31" width="28" height="3" rx="1.5"/><rect x="20" y="38" width="28" height="3" rx="1.5"/></g></g><path d="M34 62l6-6H28z" fill="#FF2A3C"/>`,
  steerL: `<path d="M40 12L20 32l20 20" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M52 18L38 32l14 14" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" opacity=".5"/>`,
  steerR: `<path d="M28 12l20 20-20 20" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 18l14 14-14 14" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" opacity=".5"/>`,
  exit: `<g fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"><rect x="12" y="12" width="26" height="40" rx="3"/><path d="M30 32h26M48 24l8 8-8 8" stroke="#00E5FF"/></g>`,
  // two seats with a swap arrow
  seat: `<g fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"><path d="M10 50V28c0-3 2-5 5-5h8v27M10 42h16"/><path d="M58 50V28c0-3-2-5-5-5h-8v27M58 42H42"/><path d="M26 14h16M36 8l6 6-6 6" stroke="#00E5FF"/></g>`,
  // steering wheel inside a windshield frame
  cam: `<g fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"><path d="M8 14h52l-6 18H14z" stroke="#00E5FF"/><circle cx="34" cy="46" r="12"/><path d="M22 46h24M34 46v12"/></g>`,
  // a rocket with its exhaust
  rocket: `<g stroke-linejoin="round" stroke-linecap="round"><path d="M44 12l8 0 0 8-20 20-8-8z" fill="currentColor"/><path d="M24 32l-6 2-4 8 8-2M32 40l-2 6-8 4 2-8" fill="none" stroke="currentColor" stroke-width="3"/><path d="M18 46l-8 8M22 50l-6 6M14 42l-6 6" stroke="#FF8A2A" stroke-width="3.5"/></g>`,
};

export function iconSvg(id: string): string {
  return `<svg viewBox="0 0 68 64" aria-hidden="true">${ICONS[id] ?? ''}</svg>`;
}

import type { Ship } from './ship';

/** How near she has to be to size her up without a glass, in metres. */
export const NAKED_EYE = 200;

/** What an officer could tell by looking at her, worst first. No counts: nobody on another ship knows them. */
export function sizeUp(s: Ship): string[] {
  const out: string[] = [];
  const say = (on: boolean, text: string) => on && out.push(text);
  say(s.status === 'struck', 'Colours struck');
  say(s.status === 'sinking', 'Going down');
  say(s.fire > 0.08, s.fire > 0.4 ? 'Fire out of hand' : 'On fire');
  say(s.flood > 0.12, s.flood > 0.45 ? 'Very low in the water' : 'Settling');
  const down = s.spec.masts.filter((_, i) => !s.masts[i].standing).length;
  say(down > 0, down === s.masts.length ? 'Dismasted' : down > 1 ? 'Two masts down' : 'A mast down');
  say(s.rudderHp < 0.5, 'Steering badly');
  say(!!s.spec.steam && Math.min(s.wheels[-1], s.wheels[1]) <= 0, 'A paddle wheel smashed');
  const guns = [...s.guns[-1], ...s.guns[1]];
  const lost = guns.filter((g) => !g.alive).length / guns.length;
  say(lost > 0.04, lost < 0.18 ? 'A few guns out' : lost < 0.38 ? 'About a quarter of her guns out' : lost < 0.62 ? 'About half her guns out' : 'Most of her guns out');
  const men = s.crew / s.spec.crew;
  say(men < 0.88, men > 0.7 ? 'Some men down' : men > 0.45 ? 'Many men down' : 'Decks nearly cleared');
  say(s.hull < 0.8, s.hull > 0.5 ? 'Sides knocked about' : 'Sides beaten in');
  const rags = s.masts.filter((m) => m.standing);
  say(rags.length > 0 && rags.reduce((a, m) => a + m.sail, 0) / rags.length < 0.65, 'Sails in rags');
  return out.length ? out : ['No damage to be seen'];
}

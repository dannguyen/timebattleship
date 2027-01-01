import { describe } from 'vitest';
import { brawl, match } from './play';

describe('Nelson’s ships', () => {
  match('victory', 'threedecker');
  match('victory', 'victory');
  match('agamemnon', 'seventyfour');
  match('agamemnon', 'heavy');
  brawl('victory', ['seventyfour', 'agamemnon']);
});

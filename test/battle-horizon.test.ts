import { describe } from 'vitest';
import { fleetOf } from '../src/sim/battle';
import { brawl } from './play';

describe('the battleship against a whole fleet', () => {
  brawl('yamato', fleetOf(60), [1], 1300);
});

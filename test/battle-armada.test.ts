import { describe } from 'vitest';
import { brawl } from './play';

describe('an armada', () => {
  brawl('monitor', ['threedecker', 'threedecker', 'seventyfour', 'seventyfour', 'seventyfour', 'seventyfour', 'frigate32', 'frigate32', 'frigate32', 'sloop', 'sloop', 'xebec'], [2, 3], 30 * 60);
});

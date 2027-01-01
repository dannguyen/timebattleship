import { describe } from 'vitest';
import { brawl, match } from './play';

describe('the battleship', () => {
  match('yamato', 'victory', 1);
  match('yamato', 'monitor', 1);
  match('yamato', 'yamato');
  brawl('yamato', ['victory', 'threedecker', 'seventyfour', 'seventyfour', 'seventyfour', 'seventyfour', 'frigate', 'frigate', 'frigate32', 'sloop', 'sloop', 'xebec']);
});

import { describe } from 'vitest';
import { match } from './play';

describe('the 17th century against the next', () => {
  match('seventyfour', 'sovereign');
  match('frigate', 'vasa');
  match('sevenprov', 'sevenprov');
});

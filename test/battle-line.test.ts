import { describe } from 'vitest';
import { match } from './play';

describe('ships of the line', () => {
  match('heavy', 'seventyfour');
  match('seventyfour', 'seventyfour');
  match('seventyfour', 'threedecker');
});

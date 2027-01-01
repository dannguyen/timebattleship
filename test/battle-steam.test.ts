import { describe } from 'vitest';
import { match } from './play';

describe('the Black Ships', () => {
  match('susquehanna', 'threedecker');
  match('susquehanna', 'seventyfour');
  match('mississippi', 'heavy');
  match('saratoga', 'frigate32');
  match('susquehanna', 'susquehanna');
});

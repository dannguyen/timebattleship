import { describe } from 'vitest';
import { match } from './play';

describe('the ironclad', () => {
  match('monitor', 'threedecker');
  match('monitor', 'seventyfour');
  match('monitor', 'heavy');
  match('monitor', 'susquehanna');
  match('monitor', 'monitor');
});

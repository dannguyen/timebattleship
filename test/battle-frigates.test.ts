import { describe } from 'vitest';
import { match } from './play';

describe('frigate actions', () => {
  match('frigate', 'frigate');
  match('frigate', 'heavy');
  match('frigate', 'frigate32');
});

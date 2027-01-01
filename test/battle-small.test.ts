import { describe } from 'vitest';
import { match } from './play';

describe('small ships', () => {
  match('frigate', 'corvette');
  match('corvette', 'sloop');
  match('frigate32', 'xebec');
  match('frigate32', 'frigate32');
});

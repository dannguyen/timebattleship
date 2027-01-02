import { match, brawl } from './play';

match('fletcher', 'victory', 1);
match('fletcher', 'dreadnought', 1);
match('yamato', 'fletcher', 1);
brawl('fletcher', ['victory', 'seventyfour', 'seventyfour', 'frigate', 'frigate', 'sloop', 'sloop', 'heavy'], [1, 2]);

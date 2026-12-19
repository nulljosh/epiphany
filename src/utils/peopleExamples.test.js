import { describe, it, expect } from 'vitest';
import { PEOPLE_EXAMPLES, PHOTOS_URL, parsePhotos } from './peopleExamples';

describe('people examples', () => {
  it('asks Wikipedia for everyone in one call', () => {
    expect(new URL(PHOTOS_URL).searchParams.get('titles').split('|')).toEqual(PEOPLE_EXAMPLES);
  });

  it('keeps only the people with a photo', () => {
    expect(parsePhotos({ query: { pages: { 1: { title: 'Lisa Su', thumbnail: { source: 'https://x/l.jpg' } }, 2: { title: 'No Photo' } } } }))
      .toEqual({ 'Lisa Su': 'https://x/l.jpg' });
    expect(parsePhotos({})).toEqual({});
  });
});

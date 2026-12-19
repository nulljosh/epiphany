// People to try in an empty People search: investors, central bankers and the heads of companies you can look up in
// Markets. Each has a Wikipedia page with a photo. Same list as PeopleExamples in Shared/PeopleExamples.swift.
export const PEOPLE_EXAMPLES = [
  'Warren Buffett', 'Jensen Huang', 'Mark Carney', 'Lisa Su',
  'Tim Cook', 'Christine Lagarde', 'Satya Nadella', 'Cathie Wood',
  'Jamie Dimon', 'Mary Barra', 'Sam Altman', 'Bill Ackman',
];

export const PHOTOS_URL = `https://en.wikipedia.org/w/api.php?action=query&prop=pageimages&pithumbsize=96&format=json&origin=*&redirects=1&titles=${encodeURIComponent(PEOPLE_EXAMPLES.join('|'))}`;

/** Wikipedia's answer as { name: photo URL }. Anyone without a photo is left out. */
export function parsePhotos(json) {
  const pages = Object.values(json?.query?.pages || {});
  return Object.fromEntries(pages.filter((p) => p?.title && p.thumbnail?.source).map((p) => [p.title, p.thumbnail.source]));
}

let pending;
/** One call for everyone, once per visit. */
export function fetchPeoplePhotos() {
  pending ||= fetch(PHOTOS_URL).then((r) => (r.ok ? r.json() : {})).then(parsePhotos).catch((e) => { pending = undefined; throw e; });
  return pending;
}

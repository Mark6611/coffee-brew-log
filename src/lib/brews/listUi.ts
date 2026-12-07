// The brew list's filter and search, kept for the session. The list page is
// rebuilt on every visit, so opening a brew and coming back with "‹ Brews"
// used to drop the Espresso filter or the search the person was working
// through. Module state survives that; a cold start still opens on All.

export type BrewFilter = 'all' | 'espresso' | 'pour-over' | 'favorites' | 'published';

export const brewListUi: { filter: BrewFilter; query: string; searchOpen: boolean } = {
	filter: 'all',
	query: '',
	searchOpen: false
};

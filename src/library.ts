import { api } from './api';
import type { Library, Entry, Character } from './types';

type Change<T> = { updated: T[]; removed: string[] };
type Delta = Pick<Library, 'settings' | 'revision'> & {
  changes: { [K in 'entries' | 'characters' | 'notes' | 'collections']?: Change<Library[K][number]> };
};

function merge<T extends {id: string}>(items: T[], change?: Change<T>, append = false): T[] {
  if (!change) return items;
  const updates = new Map(change.updated.map(item => [item.id, item]));
  const removed = new Set(change.removed);
  const result: T[] = [];
  for (const item of items) {
    if (!removed.has(item.id)) result.push(updates.get(item.id) ?? item);
    updates.delete(item.id);
  }
  return append ? [...result, ...updates.values()] : [...updates.values(), ...result];
}

export async function readLibrary(old: Library | null): Promise<Library> {
  const response = await api<Library | Delta>(old ? '/library?since=' + old.revision : '/library');
  if (!('changes' in response)) return response;
  if (!old) throw new Error('初期データが取得できません。');
  const { changes, revision, settings } = response;
  return { ...old, revision, settings,
    entries: merge(old.entries, changes.entries), characters: merge(old.characters, changes.characters),
    notes: merge(old.notes, changes.notes), collections: merge(old.collections, changes.collections, true) };
}

const searchText = new WeakMap<Entry, string>();
export function indexEntries(entries: Entry[], characters: Map<string, Character>) {
  return new Map(entries.map(entry => {
    let text = searchText.get(entry);
    if (text === undefined) {
      text = [entry.title, entry.prompt, entry.negativePrompt, entry.model, entry.observation, entry.conditions,
        ...entry.tags, ...Object.values(entry.videoSettings), ...(entry.blocks ?? []).map(b => b.label)].join(' ').toLocaleLowerCase();
      searchText.set(entry, text);
    }
    const names = entry.characterIds.map(id => characters.get(id)?.name).join(' ').toLocaleLowerCase();
    return [entry.id, text + ' ' + names];
  }));
}

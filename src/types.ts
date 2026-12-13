export type MediaKind = 'image' | 'video';
export type Asset = { id: string; url: string; originalName: string; mime: string; kind?: MediaKind; size: number; width: number; height: number; duration?: number; posterUrl?: string; role?: string };
export type VideoSettings = { mode: '' | 'text-to-video' | 'image-to-video' | 'frames-to-video' | 'reference-to-video' | 'video-to-video' | 'other'; duration: number | null; fps: number | null; aspectRatio: string; audio: 'unspecified' | 'on' | 'off' };
export type Character = {
  version: number; change?: string; history?: Character[];
  id: string; name: string; summary: string; prompt: string; negativePrompt: string;
  model: string; conditions: string; profile: string; tags: string[];
  favorite: boolean; images: Asset[]; createdAt: string; updatedAt: string;
};
export type Block = { label: string; text: string };
export type Entry = {
  characterVersions?: Record<string, number>; blocks?: Block[];
  id: string; title: string; prompt: string; model: string; collectionId: string; characterIds: string[]; tags: string[];
  favorite: boolean; status: 'unreviewed' | 'keep' | 'retry'; observation: string; conditions: string;
  sourceKind: 'own' | 'found' | 'sample'; sourceUrl: string; parentId: string;
  mediaType: MediaKind; negativePrompt: string; videoSettings: VideoSettings;
  images: Asset[]; references: Asset[]; createdAt: string; updatedAt: string; deletedAt: string | null;
};
export type Insight = {
  id: string; title: string; content: string; model: string; tags: string[];
  status: 'hypothesis' | 'verified'; relatedIds: string[]; createdAt: string; updatedAt: string; isSample?: boolean;
};
export type Collection = { id: string; name: string; color: string };
export type Library = {
  revision: string; schemaVersion: number; entries: Entry[]; characters: Character[]; notes: Insight[]; collections: Collection[];
  settings: { samplesHidden: boolean }; info: { directory: string };
};
export type Notice = (message: string, error?: boolean) => void;
export const statusLabels = { unreviewed: '未評価', keep: '採用', retry: '要改善' };
export const shortDate = (value: string) => new Date(value).toLocaleDateString('ja-JP', { month: '2-digit', day: '2-digit' });
export const longDate = (value: string) => new Date(value).toLocaleString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export const bytesLabel = (bytes: number) => bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(2)} GB`;

declare global {
  interface Window { frameDesktop?: { isDesktop: boolean; openLibrary: () => Promise<string> } }
}

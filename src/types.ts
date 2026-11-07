export type Asset = { id: string; url: string; originalName: string; mime: string; size: number; width: number; height: number };
export type Entry = {
  id: string; title: string; prompt: string; model: string; collectionId: string; tags: string[];
  favorite: boolean; status: 'unreviewed' | 'keep' | 'retry'; observation: string; conditions: string;
  sourceKind: 'own' | 'found' | 'sample'; sourceUrl: string; parentId: string;
  images: Asset[]; references: Asset[]; createdAt: string; updatedAt: string; deletedAt: string | null;
};
export type Insight = {
  id: string; title: string; content: string; model: string; tags: string[];
  status: 'hypothesis' | 'verified'; relatedIds: string[]; createdAt: string; updatedAt: string; isSample?: boolean;
};
export type Collection = { id: string; name: string; color: string };
export type Library = {
  schemaVersion: number; entries: Entry[]; notes: Insight[]; collections: Collection[];
  settings: { samplesHidden: boolean }; info: { directory: string; mediaBytes: number; mediaCount: number };
};
export type Notice = (message: string, error?: boolean) => void;
export const statusLabels = { unreviewed: '未評価', keep: '採用', retry: '要改善' };
export const shortDate = (value: string) => new Date(value).toLocaleDateString('ja-JP', { month: '2-digit', day: '2-digit' });
export const longDate = (value: string) => new Date(value).toLocaleString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export const bytesLabel = (bytes: number) => bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

declare global {
  interface Window { frameDesktop?: { isDesktop: boolean; openLibrary: () => Promise<string> } }
}

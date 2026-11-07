import type { Asset, Entry, MediaKind, VideoSettings } from './types';

export const mediaAccept = 'image/png,image/jpeg,image/webp,image/gif,image/avif,video/mp4,video/quicktime,video/webm,video/x-m4v,.mp4,.mov,.webm,.m4v';
export const assetKind = (asset: Asset): MediaKind => asset.kind === 'video' || asset.mime.startsWith('video/') ? 'video' : 'image';
export const entryKind = (entry: Entry): MediaKind => entry.mediaType === 'video' || entry.images.some(asset => assetKind(asset) === 'video') ? 'video' : 'image';
export function fileKind(file: File): MediaKind | null {
  if (['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(file.type)) return 'image';
  if (['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'].includes(file.type) || /\.(mp4|mov|webm|m4v)$/i.test(file.name)) return 'video';
  return null;
}
export const fileTooLarge = (file: File) => file.size > (fileKind(file) === 'video' ? 1024 ** 3 : 32 * 1024 ** 2);
export const durationLabel = (seconds = 0) => seconds > 0 ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : '動画';
export const defaultVideoSettings = (): VideoSettings => ({ mode: '', duration: null, fps: null, aspectRatio: '', audio: 'unspecified' });
export const videoModes = { 'text-to-video': 'テキストから生成', 'image-to-video': '画像から生成', 'frames-to-video': '開始・終了フレーム', 'reference-to-video': '参照素材から生成', 'video-to-video': '動画から生成・編集', other: 'その他' };

function waitFor(video: HTMLVideoElement, event: string, timeout = 8000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('動画の読み込みがタイムアウトしました')); }, timeout);
    const cleanup = () => { clearTimeout(timer); video.removeEventListener(event, done); video.removeEventListener('error', failed); };
    const done = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error('この環境で再生できない動画です')); };
    video.addEventListener(event, done, { once: true }); video.addEventListener('error', failed, { once: true });
  });
}

export async function inspectVideo(file: File): Promise<{ width: number; height: number; duration: number; poster?: Blob }> {
  const url = URL.createObjectURL(file); const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'auto';
  let result: { width: number; height: number; duration: number; poster?: Blob } = { width: 0, height: 0, duration: 0 };
  try {
    const metadata = waitFor(video, 'loadedmetadata'); video.src = url; await metadata;
    result = { width: video.videoWidth, height: video.videoHeight, duration: Number.isFinite(video.duration) ? video.duration : 0 };
    if (!result.width || !result.height) return result;
    const seek = waitFor(video, 'seeked', 5000); video.currentTime = Math.min(.2, result.duration / 3); await seek;
    const canvas = document.createElement('canvas'); const scale = Math.min(1, 640 / Math.max(result.width, result.height));
    canvas.width = Math.max(1, Math.round(result.width * scale)); canvas.height = Math.max(1, Math.round(result.height * scale));
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    const poster = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', .8));
    if (poster) result.poster = poster;
  } catch { /* Retain original files even when Chromium cannot decode their codec. */ }
  finally { video.pause(); video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); }
  return result;
}

export function videoSettingsLabels(settings: VideoSettings) {
  return [settings.mode && videoModes[settings.mode], settings.duration && `${settings.duration}秒（指定）`, settings.fps && `${settings.fps} FPS`, settings.aspectRatio, settings.audio === 'on' ? '音声あり' : settings.audio === 'off' ? '音声なし' : null].filter(Boolean) as string[];
}

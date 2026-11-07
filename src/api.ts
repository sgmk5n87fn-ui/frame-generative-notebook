export async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${url}`, {
    ...options,
    headers: options.body instanceof FormData ? options.headers : { 'Content-Type': 'application/json', ...options.headers },
  });
  const result = await response.json().catch(() => ({ error: 'サーバーに接続できません。アプリを再起動してください。' }));
  if (!response.ok) throw new Error(result.error || '操作を完了できませんでした。');
  return result as T;
}
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : '操作を完了できませんでした。';

export async function measureImage(file: File): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error(`「${file.name}」を画像として読み込めません。`)); image.src = url; });
    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally { URL.revokeObjectURL(url); }
}

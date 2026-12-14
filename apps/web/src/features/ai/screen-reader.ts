import type { ScreenSource, ScreenWord } from '@heyta/app-host';
import { stableTickTickId } from '@heyta/domain';
import type { ImageAttachment } from './attachments.js';

// Keep the original only as long as the draft exists. It is never spread into model requests.
export const originalImages = new WeakMap<ImageAttachment, File>();

type TextBridge = { postMessage(data: string): Promise<string> };
type BrowserOCR = new () => {
  detect(image: HTMLImageElement): Promise<{ rawValue: string; boundingBox: DOMRectReadOnly }[]>;
};
const platform = globalThis as unknown as {
  webkit?: { messageHandlers?: { heytaRecognizeText?: TextBridge } };
  TextDetector?: BrowserOCR;
};

export function canReadScreen(image: ImageAttachment): boolean {
  return originalImages.has(image) &&
    !!(platform.webkit?.messageHandlers?.heytaRecognizeText || platform.TextDetector);
}

function dataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export async function readScreen(image: ImageAttachment): Promise<ScreenSource> {
  const file = originalImages.get(image);
  if (!file || file.size > 16 * 1024 * 1024) throw new Error('Invalid screenshot');
  const url = await dataUrl(file);
  const encoded = url.slice(url.indexOf(',') + 1);
  const img = new Image();
  img.src = url;
  await img.decode();
  const { naturalWidth: width, naturalHeight: height } = img;
  if (!width || !height || width * height > 24_000_000) throw new Error('Image dimensions exceed limit');
  const bridge = platform.webkit?.messageHandlers?.heytaRecognizeText;
  let words: ScreenWord[];
  if (bridge) words = JSON.parse(await bridge.postMessage(encoded)) as ScreenWord[];
  else if (platform.TextDetector) {
    const blocks = await new platform.TextDetector().detect(img);
    words = blocks.map(({ rawValue, boundingBox: b }) => ({
      x: b.x, y: b.y, w: b.width, h: b.height, text: rawValue,
    }));
  } else throw new Error('Text detection unavailable');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image decoding unavailable');
  ctx.drawImage(img, 0, 0);
  return {
    words, pixels: ctx.getImageData(0, 0, width, height),
    fingerprint: stableTickTickId('original', 'task', encoded),
  };
}

'use client';

import type { CropRegion } from '@/lib/types/review';

export const ACCEPTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const MAX_RECOMMENDED_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MiB
export const MAX_ASSETS_PER_PROJECT = 30;

export function validateImageFile(file: File): string | null {
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type as (typeof ACCEPTED_IMAGE_TYPES)[number])) {
    return `不支持的图片格式 (${file.type || '未知'})，请上传 PNG、JPG 或 WebP 图片。`;
  }
  if (file.size > MAX_RECOMMENDED_IMAGE_BYTES) {
    return `图片大小超过 20 MiB 建议上限（当前 ${(file.size / 1024 / 1024).toFixed(1)} MiB）。`;
  }
  return null;
}

export async function readImageDimensions(
  blob: Blob
): Promise<{ width: number; height: number }> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    return await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        resolve({ width: img.naturalWidth, height: img.naturalHeight });
      };
      img.onerror = () => reject(new Error('无法解析图片尺寸，请检查文件是否损坏'));
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Crops a target detail region (e.g. zipper, stitching, strap joint) from a source image
 * at native resolution before sending to the model, avoiding whole-image downscale loss.
 */
export async function cropImageRegion(
  sourceBlob: Blob,
  region: CropRegion,
  outputMimeType: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png'
): Promise<{ blob: Blob; width: number; height: number }> {
  const objectUrl = URL.createObjectURL(sourceBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('加载原图失败，无法裁剪局部细节'));
      el.src = objectUrl;
    });

    const sx = Math.max(0, Math.round(region.x * img.naturalWidth));
    const sy = Math.max(0, Math.round(region.y * img.naturalHeight));
    const sw = Math.max(16, Math.min(img.naturalWidth - sx, Math.round(region.width * img.naturalWidth)));
    const sh = Math.max(16, Math.min(img.naturalHeight - sy, Math.round(region.height * img.naturalHeight)));

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('浏览器 Canvas 上下文不可用');
    }

    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    const croppedBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error('生成局部裁剪图失败'));
        },
        outputMimeType,
        0.92
      );
    });

    return { blob: croppedBlob, width: sw, height: sh };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Generates a lightweight JPEG copy (longest edge <= maxDim) strictly for model API transport
 * so multi-image requests stay safely under Vercel's 4.5 MB Serverless payload limit.
 * The original high-res Blob remains untouched in IndexedDB and on the tldraw canvas.
 */
export async function compressImageForModel(
  sourceBlob: Blob,
  maxDim = 1400,
  quality = 0.84
): Promise<{ base64: string; mimeType: string; byteLength: number }> {
  const objectUrl = URL.createObjectURL(sourceBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('加载图片失败，无法压缩发送'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const targetW = Math.max(16, Math.round(img.naturalWidth * scale));
    const targetH = Math.max(16, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('浏览器 Canvas 上下文不可用');
    }

    // Fill white background so transparent PNGs convert cleanly to JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const commaIdx = dataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    const byteLength = Math.floor((base64.length * 3) / 4);

    return {
      base64,
      mimeType: 'image/jpeg',
      byteLength,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

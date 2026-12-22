'use client';

import { useEffect, useRef, useState } from 'react';
import { cropImageRegion } from '@/lib/canvas/image-cropper';
import type { CropRegion, ProjectAsset } from '@/lib/types/review';

interface DetailCropModalProps {
  asset: ProjectAsset;
  onClose: () => void;
  onSaved: (cropped: {
    blob: Blob;
    width: number;
    height: number;
    region: CropRegion;
    detailNote: string;
  }) => Promise<void>;
}

export function DetailCropModal({ asset, onClose, onSaved }: DetailCropModalProps) {
  const [imageUrl, setImageUrl] = useState<string>('');
  const [detailNote, setDetailNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Normalized 0~1 crop selection
  const [region, setRegion] = useState<CropRegion>({
    x: 0.25,
    y: 0.25,
    width: 0.5,
    height: 0.5,
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(asset.blob);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [asset.blob]);

  function getRelativePoint(e: React.PointerEvent<HTMLDivElement>): { x: number; y: number } | null {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    return { x, y };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    const pt = getRelativePoint(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = pt;
    setRegion({ x: pt.x, y: pt.y, width: 0.02, height: 0.02 });
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragStartRef.current) return;
    const pt = getRelativePoint(e);
    if (!pt) return;
    const start = dragStartRef.current;
    const x = Math.min(start.x, pt.x);
    const y = Math.min(start.y, pt.y);
    const width = Math.max(0.04, Math.abs(pt.x - start.x));
    const height = Math.max(0.04, Math.abs(pt.y - start.y));
    setRegion({ x, y, width, height });
  }

  function handlePointerUp() {
    dragStartRef.current = null;
  }

  async function handleConfirmCrop() {
    setSaving(true);
    setError(null);
    try {
      const result = await cropImageRegion(asset.blob, region, 'image/png');
      await onSaved({
        ...result,
        region,
        detailNote: detailNote.trim() || `${asset.filename} 局部细节`,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '裁剪局部细节失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl bg-white p-5 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              局部细节裁剪（原图分辨率裁切）
            </h3>
            <p className="text-xs text-slate-500">
              在图片上拖拽框选拉链、缝线或肩带连接等局部区域，发送模型前将保留原图清晰度。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-sm text-slate-400 hover:text-slate-600"
          >
            关闭
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
        )}

        <div className="mt-4 flex flex-1 items-center justify-center overflow-auto rounded-lg bg-slate-100 p-3">
          {imageUrl && (
            <div
              ref={containerRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className="relative inline-block cursor-crosshair select-none touch-none"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imageUrl}
                alt={asset.filename}
                draggable={false}
                className="max-h-[50vh] max-w-full rounded object-contain"
              />
              <div
                style={{
                  left: `${region.x * 100}%`,
                  top: `${region.y * 100}%`,
                  width: `${region.width * 100}%`,
                  height: `${region.height * 100}%`,
                }}
                className="pointer-events-none absolute border-2 border-blue-500 bg-blue-500/20 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]"
              />
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex-1">
            <input
              type="text"
              value={detailNote}
              onChange={(e) => setDetailNote(e.target.value)}
              placeholder="局部区域说明（例如：肩带顶部缝线连接处、主仓拉链头）"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-500">
              选区: {Math.round(region.width * asset.width)}×{Math.round(region.height * asset.height)}px
            </span>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleConfirmCrop}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? '裁剪保存中...' : '保存为局部细节图'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

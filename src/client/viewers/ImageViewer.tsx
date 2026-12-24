import { Download, Minus, Plus, RotateCcw, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { extensionOf } from '../../shared/mime';
import { fileApiUrl } from '../../shared/path';
import type { ImageAskInput } from '../components/ImageActions';

const AI_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);

export interface ImageViewerProps {
  docPath: string;
  aiEnabled?: boolean;
  onAskImage?: (input: ImageAskInput) => void;
  onReady?: () => void;
}

export function ImageViewer({ docPath, aiEnabled = false, onAskImage, onReady }: ImageViewerProps) {
  const [zoom, setZoom] = useState(1);
  const [naturalWidth, setNaturalWidth] = useState<number | null>(null);
  const [loadError, setLoadError] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  const fileName = docPath.slice(docPath.lastIndexOf('/') + 1);
  const src = fileApiUrl(docPath);
  const canAsk = aiEnabled && Boolean(onAskImage) && AI_IMAGE_EXTENSIONS.has(extensionOf(docPath));

  useEffect(() => {
    setZoom(1);
    setNaturalWidth(null);
    setLoadError(false);
    onReadyRef.current?.();
  }, [docPath]);

  const askImage = () => {
    const el = imgRef.current;
    if (!el || !onAskImage) return;
    onAskImage({
      targetType: 'image',
      blockAnchor: 'block-0',
      assetKey: docPath,
      quote: fileName,
      element: el,
    });
  };

  return (
    <div className="image-viewer">
      <div className="image-viewer-toolbar" role="toolbar" aria-label="图片预览控制">
        <span className="image-viewer-name" title={fileName}>
          {fileName}
        </span>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="icon-btn"
          aria-label="缩小"
          title="缩小"
          onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.25) * 100) / 100))}
        >
          <Minus size={16} aria-hidden="true" />
        </button>
        <span className="image-viewer-zoom">{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          className="icon-btn"
          aria-label="放大"
          title="放大"
          onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))}
        >
          <Plus size={16} aria-hidden="true" />
        </button>
        {zoom !== 1 ? (
          <button
            type="button"
            className="icon-btn"
            aria-label="重置缩放"
            title="重置缩放"
            onClick={() => setZoom(1)}
          >
            <RotateCcw size={15} aria-hidden="true" />
          </button>
        ) : null}
        {canAsk ? (
          <button type="button" className="btn-ghost image-viewer-ask" onClick={askImage}>
            <Sparkles size={14} aria-hidden="true" />
            问这张图
          </button>
        ) : null}
        <a className="icon-btn" href={src} download aria-label="下载原图" title="下载原图">
          <Download size={16} aria-hidden="true" />
        </a>
      </div>
      <div className="image-viewer-stage">
        {loadError ? (
          <div className="doc-state error-state">
            <p>图片加载失败</p>
            <a className="btn-ghost" href={src} download>
              下载原文件
            </a>
          </div>
        ) : (
          <img
            ref={imgRef}
            src={src}
            alt={fileName}
            data-r2-key={docPath}
            onLoad={(event) => {
              const img = event.currentTarget;
              if (img.naturalWidth > 0) setNaturalWidth(img.naturalWidth);
            }}
            onError={() => setLoadError(true)}
            style={
              zoom === 1
                ? undefined
                : {
                    width: naturalWidth ? `${Math.round(naturalWidth * zoom)}px` : `${Math.round(zoom * 100)}%`,
                    maxWidth: 'none',
                    maxHeight: 'none',
                  }
            }
          />
        )}
      </div>
    </div>
  );
}

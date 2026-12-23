import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ZoomIn, ZoomOut, MoveHorizontal, Move, Maximize2, Minimize2, RotateCw, ChevronLeft, ChevronRight,
  Loader2, RefreshCw, AlertCircle, PencilLine, X, Check, FileSearch, Flashlight,
} from 'lucide-react';
import { cls, Spinner } from './ui.jsx';

const PT_TO_CSS = 96 / 72;

export default function DocViewer({
  doc, loading = false, error = null, onRetry,
  canEdit = false, onSaveField, saving = false, emptyText = '请选择业务并打开单证预览',
}) {
  const rootRef = useRef(null);
  const viewportRef = useRef(null);
  const stageRef = useRef(null);
  const [viewport, setViewport] = useState({ w: 900, h: 700 });
  const [zoomMode, setZoomMode] = useState('fit-width'); // fit-width | fit-page | actual | custom
  const [customZoom, setCustomZoom] = useState(1);
  const [pageIndex, setPageIndex] = useState(0);
  const [rotation, setRotation] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [editTarget, setEditTarget] = useState(null); // {field,label,rect,value}
  const [editValue, setEditValue] = useState('');
  const [editError, setEditError] = useState('');
  const [localSaving, setLocalSaving] = useState(false);

  const pages = doc?.pages || [];
  const page = pages[Math.min(pageIndex, Math.max(0, pages.length - 1))] || pages[0];

  useEffect(() => {
    setPageIndex(0); setEditTarget(null); setRotation(0);
  }, [doc?.id, doc?.version]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    const measure = () => setViewport({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc?.id]);

  useEffect(() => {
    const onFs = () => {
      const fs = document.fullscreenElement === rootRef.current;
      setIsFullscreen(fs);
      setTimeout(() => {
        const el = viewportRef.current;
        if (el) setViewport({ w: el.clientWidth, h: el.clientHeight });
      }, 60);
    };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => { setEditTarget(null); }, [pageIndex]);

  const baseSize = useMemo(() => {
    if (!page) return { w: 794, h: 1123 };
    return { w: (page.width || 595.28) * PT_TO_CSS, h: (page.height || 841.89) * PT_TO_CSS };
  }, [page?.width, page?.height]);

  const oddRot = rotation === 90 || rotation === 270;
  const visualBase = oddRot ? { w: baseSize.h, h: baseSize.w } : baseSize;

  const fitScale = useMemo(() => {
    const pad = 44;
    const availW = Math.max(160, viewport.w - pad);
    const availH = Math.max(180, viewport.h - pad);
    const fw = availW / visualBase.w;
    const fp = Math.min(availW / visualBase.w, availH / visualBase.h);
    return { fitWidth: fw, fitPage: fp };
  }, [viewport, visualBase.w, visualBase.h]);

  const effectiveScale = zoomMode === 'fit-width' ? fitScale.fitWidth
    : zoomMode === 'fit-page' ? fitScale.fitPage
      : zoomMode === 'actual' ? 1 : customZoom;

  // 渲染内容/缩放/旋转变化时回到页面顶部，避免浏览器 scroll anchoring 停留在底部
  useEffect(() => {
    if (stageRef.current) stageRef.current.scrollTop = 0;
  }, [doc?.id, doc?.version, pageIndex, rotation, zoomMode, customZoom, viewport.w, viewport.h]);

  const displayW = Math.max(80, baseSize.w * effectiveScale);
  const displayH = Math.max(100, baseSize.h * effectiveScale);
  const visualW = oddRot ? displayH : displayW;
  const visualH = oddRot ? displayW : displayH;

  const setCustom = (factor) => {
    const next = Math.min(3.5, Math.max(0.25, factor));
    setCustomZoom(next); setZoomMode('custom');
  };
  const zoomIn = () => setCustom(effectiveScale * 1.16);
  const zoomOut = () => setCustom(effectiveScale / 1.16);
  const rotate = () => setRotation((r) => (r + 90) % 360);
  const goPrev = () => setPageIndex((i) => Math.max(0, i - 1));
  const goNext = () => setPageIndex((i) => Math.min(pages.length - 1, i + 1));
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement === rootRef.current) await document.exitFullscreen();
      else if (rootRef.current?.requestFullscreen) await rootRef.current.requestFullscreen();
    } catch { /* ignore */ }
  };

  const pageHotspots = useMemo(() => {
    if (!doc?.hotspots || !page) return [];
    return doc.hotspots.filter((h) => h.page === page.n);
  }, [doc?.hotspots, page?.n]);

  let contentLeft = 0; let contentTop = 0;
  if (rotation === 90) { contentLeft = displayH; contentTop = 0; }
  else if (rotation === 180) { contentLeft = displayW; contentTop = displayH; }
  else if (rotation === 270) { contentLeft = 0; contentTop = displayW; }

  const openEditor = (h) => {
    if (!canEdit) return;
    const f = (doc?.fields || []).find((x) => x.token === h.field);
    setEditTarget({ ...h, token: h.field });
    setEditValue(f ? String(f.value ?? '') : '');
    setEditError('');
  };

  const saveEdit = async () => {
    if (!editTarget || !onSaveField) return;
    setLocalSaving(true); setEditError('');
    try {
      await onSaveField(editTarget.token, editValue);
      setEditTarget(null);
    } catch (e) {
      setEditError(e?.message || '保存失败');
    } finally { setLocalSaving(false); }
  };

  const currentZoomPercent = Math.round(effectiveScale * 100);
  const multiLine = editTarget ? (String(editTarget.value || '').length > 36 || /\n/.test(String(editTarget.value || ''))) : false;

  const onKeyDown = (e) => {
    if (editTarget) return;
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === 'ArrowLeft') goPrev();
    else if (e.key === 'ArrowRight') goNext();
    else if (e.key === '+' || e.key === '=') zoomIn();
    else if (e.key === '-') zoomOut();
  };

  return (
    <div className={cls('doc-viewer', isFullscreen && 'is-fullscreen')} ref={rootRef} tabIndex={0} onKeyDown={onKeyDown}>
      <div className="dv-toolbar">
        <div className="dv-tools-group">
          <button type="button" className="dv-btn" title="上一页" onClick={goPrev} disabled={pageIndex <= 0 || !pages.length}><ChevronLeft size={17} /></button>
          <span className="dv-page-indicator">{pages.length ? `${pageIndex + 1} / ${pages.length}` : '— / —'}</span>
          <button type="button" className="dv-btn" title="下一页" onClick={goNext} disabled={!pages.length || pageIndex >= pages.length - 1}><ChevronRight size={17} /></button>
        </div>
        <div className="dv-divider" />
        <div className="dv-tools-group">
          <button type="button" className="dv-btn" title="缩小" onClick={zoomOut}><ZoomOut size={17} /></button>
          <span className="dv-zoom-pct">{currentZoomPercent}%</span>
          <button type="button" className="dv-btn" title="放大" onClick={zoomIn}><ZoomIn size={17} /></button>
        </div>
        <div className="dv-divider" />
        <div className="dv-tools-group segmented">
          <button type="button" className={cls('dv-btn text', zoomMode === 'fit-width' && 'active')} title="适应宽度" onClick={() => setZoomMode('fit-width')}><MoveHorizontal size={16} /><span>适应宽度</span></button>
          <button type="button" className={cls('dv-btn text', zoomMode === 'fit-page' && 'active')} title="适应页面" onClick={() => setZoomMode('fit-page')}><Move size={16} /><span>适应页面</span></button>
          <button type="button" className={cls('dv-btn text', zoomMode === 'actual' && 'active')} title="实际大小 100%" onClick={() => setZoomMode('actual')}><span className="onehundred">100%</span></button>
        </div>
        <div className="dv-divider" />
        <div className="dv-tools-group">
          <button type="button" className="dv-btn" title="旋转 90°" onClick={rotate}><RotateCw size={17} /></button>
          <button type="button" className="dv-btn" title={isFullscreen ? '退出全屏' : '全屏'} onClick={toggleFullscreen}>{isFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button>
          {onRetry && <button type="button" className="dv-btn" title="重新渲染当前单证" onClick={onRetry} disabled={loading}><RefreshCw size={16} /></button>}
        </div>
        <div className="dv-toolbar-spacer" />
        {doc && (
          <div className="dv-caption">
            <FileSearch size={14} />
            <span>{doc.label || doc.doc_type}</span>
            <em>v{doc.version}</em>
            {doc.template_file?.layout_version && <small>模板 {doc.template_file.layout_version}</small>}
          </div>
        )}
      </div>

      <div className="dv-viewport" ref={viewportRef}>
        {loading && (
          <div className="dv-state">
            <div className="dv-loader"><Spinner size={26} /></div>
            <strong>正在套填模板并生成 PDF 预览…</strong>
            <p>首次预览需要调用 Office 排版与 PDF 渲染，约需数秒，请稍候。</p>
          </div>
        )}
        {!loading && error && (
          <div className="dv-state dv-error-state">
            <AlertCircle size={30} />
            <strong>单证预览生成失败</strong>
            <p>{typeof error === 'string' ? error : error.message}</p>
            {onRetry && <button type="button" className="btn btn-primary btn-sm" onClick={onRetry}><RefreshCw size={14} />重新生成</button>}
          </div>
        )}
        {!loading && !error && !doc && (
          <div className="dv-state">
            <FileSearch size={30} />
            <strong>暂无预览</strong>
            <p>{emptyText}</p>
          </div>
        )}
        {!loading && !error && doc && page && (
          <div className="dv-stage-scroll" ref={stageRef}>
            <div className="page-rotor" style={{ width: visualW, height: visualH }}>
              <div
                className="page-content"
                style={{
                  width: displayW, height: displayH, left: contentLeft, top: contentTop,
                  transform: `rotate(${rotation}deg)`,
                }}
              >
                <img src={page.url} alt={doc.label || '单证预览'} style={{ width: '100%', height: '100%' }} draggable={false} />
                {canEdit && pageHotspots.map((h, i) => (
                  <button
                    type="button"
                    key={`${h.field}-${i}`}
                    className={cls('hotspot', editTarget?.field === h.field && 'is-editing')}
                    style={{ left: `${h.rect[0] * 100}%`, top: `${h.rect[1] * 100}%`, width: `${(h.rect[2] - h.rect[0]) * 100}%`, height: `${(h.rect[3] - h.rect[1]) * 100}%` }}
                    title={`双击编辑：${h.label || h.field}`}
                    onDoubleClick={(e) => { e.stopPropagation(); openEditor(h); }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="hotspot-tag">{h.label || h.field}</span>
                  </button>
                ))}
                {editTarget && (
                  <div
                    className="hotspot-pop"
                    style={{
                      left: `${Math.min(58, Math.max(1, editTarget.rect[0] * 100))}%`,
                      top: `calc(${Math.min(88, Math.max(0, (editTarget.rect[3]) * 100 + 0.5))}% + 6px)`,
                    }}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <div className="hotspot-pop-head">
                      <PencilLine size={13} />
                      <strong>{editTarget.label || editTarget.token}</strong>
                      <code>{editTarget.token}</code>
                      <button type="button" className="icon-btn ghost" onClick={() => setEditTarget(null)} aria-label="关闭"><X size={14} /></button>
                    </div>
                    {multiLine ? (
                      <textarea autoFocus rows={3} value={editValue} onChange={(e) => setEditValue(e.target.value)} />
                    ) : (
                      <input autoFocus value={editValue} onChange={(e) => setEditValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') setEditTarget(null); }} />
                    )}
                    {editError && <div className="hotspot-pop-error">{editError}</div>}
                    <div className="hotspot-pop-foot">
                      <span>保存后将生成新的单证版本并写入审计日志</span>
                      <button type="button" className="btn btn-ghost btn-xs" onClick={() => setEditTarget(null)}>取消</button>
                      <button type="button" className="btn btn-primary btn-xs" onClick={saveEdit} disabled={localSaving || saving}>{localSaving || saving ? <Spinner size={13} /> : <Check size={13} />}保存新版本</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
            {canEdit && pageHotspots.length > 0 && (
              <div className="dv-edit-hint"><Flashlight size={14} /> 双击页面中带虚线框的字段可直接行内编辑并保存为新版本；也可在右侧「字段校对」中修改任意字段。</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

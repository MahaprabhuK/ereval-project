import React, { useRef, useState, useEffect, useCallback } from "react";
import axios from "axios";
import { Stage, Layer, Image as KImage, Circle, Line, Group } from "react-konva";

/* -------------------------
   Local image loader hook
   ------------------------- */
function useImage(url) {
  const [img, setImg] = useState(null);
  useEffect(() => {
    if (!url) {
      setImg(null);
      return;
    }
    const i = new window.Image();
    i.crossOrigin = "anonymous";
    const onLoad = () => setImg(i);
    const onErr = () => setImg(null);
    i.addEventListener("load", onLoad);
    i.addEventListener("error", onErr);
    i.src = url;
    return () => {
      i.removeEventListener("load", onLoad);
      i.removeEventListener("error", onErr);
    };
  }, [url]);
  return img;
}

/* -------------------------
   Config
   ------------------------- */
const BACKEND_URL = "http://localhost:8000";

/* -------------------------
   Helper: center stage to coords (display coords)
   ------------------------- */
function centerStageTo(stage, x, y, displayW, displayH, scale = 1) {
  if (!stage) return;
  const newX = Math.round(displayW / 2 - x * scale);
  const newY = Math.round(displayH / 2 - y * scale);
  stage.position({ x: newX, y: newY });
  stage.batchDraw();
}

/* -------------------------
   Controls component
   ------------------------- */
function Controls({
  onFileChange,
  uploading,
  onDownload,
  toggles,
  setToggles,
  onReset,
  onHelpOpen,
  onZoomFit,
  onZoom100,
}) {
  return (
    <div className="controls">
      <div className="controls-row">
        <div>
          <h2>Earthquake Layout Evaluator</h2>
          <p className="muted">Upload a floor plan and get a clear visual result: weak zones (red) and suggested beams (orange).</p>
        </div>
        <div className="small-actions">
          <button className="link" onClick={onHelpOpen}>Help</button>
          <button className="link" onClick={onReset}>Reset</button>
        </div>
      </div>

      <input id="file-input" type="file" accept="image/*" onChange={onFileChange} style={{ display: "none" }} />
      <div className="row">
        <button className="primary" onClick={() => document.getElementById("file-input").click()} disabled={uploading}>
          Choose file
        </button>
        <button className="primary" onClick={onDownload} disabled={!toggles.overlayAvailable}>
          Download Overlay
        </button>
      </div>

      <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
        <button className="tiny" onClick={onZoomFit}>Zoom to fit</button>
        <button className="tiny" onClick={onZoom100}>100%</button>
      </div>

      <div className="toggles">
        <label><input type="checkbox" checked={toggles.showHeatmap} onChange={() => setToggles({ ...toggles, showHeatmap: !toggles.showHeatmap })} /> Show heatmap</label>
        <label><input type="checkbox" checked={toggles.showWeak} onChange={() => setToggles({ ...toggles, showWeak: !toggles.showWeak })} /> Show weak nodes</label>
        <label><input type="checkbox" checked={toggles.showSuggest} onChange={() => setToggles({ ...toggles, showSuggest: !toggles.showSuggest })} /> Show suggestions</label>
      </div>

      <div className="info">
        {uploading ? <div className="status">Uploading & analyzing... ⏳</div> : <div className="status">Ready</div>}
      </div>
    </div>
  );
}

/* -------------------------
   Help Modal
   ------------------------- */
function HelpModal({ open, onClose }) {
  if (!open) return null;
  return (
    <div className="help-modal-backdrop" onClick={onClose}>
      <div className="help-modal" onClick={(e) => e.stopPropagation()}>
        <h3>How to use — quick guide</h3>
        <ul>
          <li><strong>Choose file</strong>: upload a clean floorplan (black lines on white works best).</li>
          <li><strong>Heatmap (red)</strong> shows likely weak or unsupported zones (visual heuristic).</li>
          <li><strong>Orange dashed lines</strong> are suggested extra beams — click an item on the left to highlight and center it.</li>
          <li><strong>Red circles</strong> mark weak nodes (possible column/pillar concerns).</li>
          <li>Use mouse wheel to zoom and drag to pan. Toggle layers on the left. Use "Zoom to fit" to fit the plan to the view.</li>
          <li>This is a visual suggestion tool (prototype). Use suggestions as a starting point for inspection, not a construction plan.</li>
        </ul>
        <div style={{ textAlign: "right", marginTop: 12 }}>
          <button className="primary" onClick={onClose}>Got it</button>
        </div>
      </div>
    </div>
  );
}

/* -------------------------
   Main App
   ------------------------- */
export default function App() {
  // state
  const [file, setFile] = useState(null);
  const [imgUrl, setImgUrl] = useState(null);
  const [overlayB64, setOverlayB64] = useState(null);
  const [suggestions, setSuggestions] = useState([]); // each has {from,to,estimated_length,reason, _id, status}
  const [weakNodes, setWeakNodes] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const [toggles, setToggles] = useState({
    showHeatmap: true,
    showWeak: true,
    showSuggest: true,
    overlayAvailable: false,
  });

  // Konva / canvas state
  const stageRef = useRef(null);
  const [origSize, setOrigSize] = useState({ w: 800, h: 600 });
  const [displaySize, setDisplaySize] = useState({ w: 600, h: 400 });
  const [selectedSuggestion, setSelectedSuggestion] = useState(null);
  const [hovered, setHovered] = useState({ nodeId: null, suggestionIdx: null });
  const img = useImage(imgUrl);
  const overlayImg = useImage(overlayB64 ? `data:image/png;base64,${overlayB64}` : null);

  /* -------------------------
     When base image loads: compute display size (allow upscaling)
     ------------------------- */
  useEffect(() => {
    if (!img) return;
    const w = img.width || 800;
    const h = img.height || 600;
    setOrigSize({ w, h });

    // compute available area for right column
    const marginLeft = 420; // adjust to match left column width
    const availW = Math.max(360, window.innerWidth - marginLeft - 60);
    const availH = Math.max(300, window.innerHeight - 120);
    const wRatio = availW / w;
    const hRatio = availH / h;
    // allow upscaling so image fills available space
    const fitRatio = Math.min(wRatio, hRatio);
    setDisplaySize({ w: Math.round(w * fitRatio), h: Math.round(h * fitRatio) });

    // reset stage transform
    const s = stageRef.current;
    if (s) {
      s.position({ x: 0, y: 0 });
      s.scale({ x: 1, y: 1 });
      s.draw();
    }
  }, [img]);

  useEffect(() => setToggles((t) => ({ ...t, overlayAvailable: !!overlayB64 })), [overlayB64]);

  /* -------------------------
     File picker & upload
     ------------------------- */
  const onFileChange = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile(f);
    setImgUrl(URL.createObjectURL(f));
    setOverlayB64(null);
    setSuggestions([]);
    setWeakNodes([]);
    setSelectedSuggestion(null);
  };

  const doUpload = async () => {
    if (!file) return alert("Choose an image first.");
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await axios.post(`${BACKEND_URL}/upload/`, fd, {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 120000,
      });
      const data = res.data || {};
      // normalize suggestions to include id/status
      const normalized = (data.suggestions || []).map((s, idx) => ({
        ...s,
        _id: s.id ?? `s${idx}`,
        status: "pending",
      }));
      setOverlayB64(data.heatmap_b64 || null);
      setSuggestions(normalized);
      setWeakNodes(data.weak_nodes || []);
      setUploading(false);
    } catch (err) {
      console.error("Upload error:", err);
      setUploading(false);
      alert("Upload failed — check backend terminal and browser DevTools.");
    }
  };

  useEffect(() => {
    if (file) doUpload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  /* -------------------------
     Accept/Reject & export
     ------------------------- */
  const setSuggestionStatus = (idx, status) => {
    setSuggestions((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], status };
      return next;
    });
  };

  const exportFinalPlan = () => {
    const final = {
      overlay_b64: overlayB64,
      accepted: suggestions.filter((s) => s.status === "accepted"),
      rejected: suggestions.filter((s) => s.status === "rejected"),
      pending: suggestions.filter((s) => s.status === "pending"),
      weak_nodes: weakNodes,
      timestamp: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(final, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ereval_plan.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  /* -------------------------
     Explain suggestion helper
     ------------------------- */
  function explainSuggestion(s) {
    const length = s.estimated_length || Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y);
    const mid = { x: (s.from.x + s.to.x) / 2, y: (s.from.y + s.to.y) / 2 };

    let confidence = null;
    if (typeof s.confidence === "number") confidence = Math.round(s.confidence * 100);
    else if (typeof s.score === "number") confidence = Math.round(Math.min(1, Math.max(0, s.score)) * 100);
    else {
      const diag = Math.hypot(origSize.w || 800, origSize.h || 600);
      const lenFactor = 1 - Math.min(length / diag, 1);
      const nearNode = weakNodes.reduce((best, n) => {
        const d = Math.hypot(n.x - mid.x, n.y - mid.y);
        return !best || d < best.d ? { node: n, d } : best;
      }, null);
      const nodeScore = nearNode?.node?.score ?? 0.5;
      confidence = Math.round((0.5 * nodeScore + 0.5 * lenFactor) * 100);
    }

    const r = length * 0.5;
    const areaPx = Math.round(Math.PI * r * r);
    const reason = s.reason ? s.reason : `Connects weak region near (${Math.round(mid.x)},${Math.round(mid.y)}) to support.`;

    return { length: Math.round(length), mid, confidence, areaPx, reason };
  }

  /* -------------------------
     Apply accepted beams: flatten accepted beams onto the overlay and download
     ------------------------- */
  const drawImageToCtx = (ctx, src) => new Promise((resolve, reject) => {
    if (!src) return resolve();
    const imgEl = new window.Image();
    imgEl.crossOrigin = "anonymous";
    imgEl.onload = () => {
      ctx.drawImage(imgEl, 0, 0, ctx.canvas.width, ctx.canvas.height);
      resolve();
    };
    imgEl.onerror = (e) => reject(e);
    imgEl.src = src;
  });

  const applyAcceptedBeams = async () => {
    if (!imgUrl && !overlayB64) return alert("No plan or overlay to apply beams to. Upload a plan and generate suggestions first.");

    const W = origSize.w || displaySize.w || 800;
    const H = origSize.h || displaySize.h || 600;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    try {
      if (overlayB64) {
        await drawImageToCtx(ctx, `data:image/png;base64,${overlayB64}`);
      } else if (imgUrl) {
        await drawImageToCtx(ctx, imgUrl);
      }

      const accepted = suggestions.filter((s) => s.status === "accepted");
      accepted.forEach((s) => {
        ctx.save();
        ctx.lineWidth = Math.max(6, 6);
        ctx.strokeStyle = "#36b37e";
        ctx.lineCap = "round";
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(s.from.x, s.from.y);
        ctx.lineTo(s.to.x, s.to.y);
        ctx.stroke();

        ctx.fillStyle = "#36b37e";
        ctx.beginPath();
        ctx.arc(s.from.x, s.from.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(s.to.x, s.to.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });

      const dataUrl = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = "overlay_with_beams.png";
      document.body.appendChild(a);
      a.click();
      a.remove();

      const base64 = dataUrl.split(",")[1];
      setOverlayB64(base64);

      alert(`Applied ${accepted.length} accepted beam(s) and downloaded overlay_with_beams.png`);
    } catch (err) {
      console.error("Failed to apply beams:", err);
      alert("Failed to apply beams — see console for details.");
    }
  };

  /* -------------------------
     Zoom & pan helpers
     ------------------------- */
  const handleWheel = useCallback((e) => {
    e.evt.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;
    const oldScale = stage.scaleX() || 1;
    const pointer = stage.getPointerPosition();
    if (!pointer) return;
    const scaleBy = 1.07;
    const newScale = e.evt.deltaY > 0 ? oldScale / scaleBy : oldScale * scaleBy;
    const mousePointTo = {
      x: (pointer.x - stage.x()) / oldScale,
      y: (pointer.y - stage.y()) / oldScale,
    };
    stage.scale({ x: newScale, y: newScale });
    const newPos = {
      x: pointer.x - mousePointTo.x * newScale,
      y: pointer.y - mousePointTo.y * newScale,
    };
    stage.position(newPos);
    stage.batchDraw();
  }, []);

  const zoomToFit = () => {
    const stage = stageRef.current;
    if (!stage || !img) return;
    stage.scale({ x: 1, y: 1 });
    stage.position({ x: 0, y: 0 });
    stage.batchDraw();
  };

  const zoom100 = () => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.scale({ x: 1, y: 1 });
    stage.batchDraw();
  };

  /* -------------------------
     utility: center on suggestion
     ------------------------- */
  const clickSuggestion = (idx) => {
    setSelectedSuggestion(idx);
    const s = suggestions[idx];
    if (!s || !stageRef.current) return;
    const stage = stageRef.current;
    const midx = ((s.from.x + s.to.x) / 2) * (origSize.w ? displaySize.w / origSize.w : 1);
    const midy = ((s.from.y + s.to.y) / 2) * (origSize.h ? displaySize.h / origSize.h : 1);
    centerStageTo(stage, midx, midy, displaySize.w, displaySize.h, 1);
  };

  const onSuggestionHover = (idx) => setHovered((h) => ({ ...h, suggestionIdx: idx }));
  const onSuggestionLeave = () => setHovered((h) => ({ ...h, suggestionIdx: null }));
  const onNodeHover = (id) => setHovered((h) => ({ ...h, nodeId: id }));
  const onNodeLeave = () => setHovered((h) => ({ ...h, nodeId: null }));

  const downloadOverlay = () => {
    if (!overlayB64) return alert("No overlay available");
    const a = document.createElement("a");
    a.href = `data:image/png;base64,${overlayB64}`;
    a.download = "overlay.png";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const onReset = () => {
    setFile(null);
    setImgUrl(null);
    setOverlayB64(null);
    setSuggestions([]);
    setWeakNodes([]);
    setSelectedSuggestion(null);
  };

  // drawScale
  const drawScale = origSize.w ? displaySize.w / origSize.w : 1;

  return (
    <div className="page">
      <HelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />

      <div className="leftColumn">
        <Controls
          onFileChange={onFileChange}
          uploading={uploading}
          onDownload={downloadOverlay}
          toggles={toggles}
          setToggles={setToggles}
          onReset={onReset}
          onHelpOpen={() => setHelpOpen(true)}
          onZoomFit={zoomToFit}
          onZoom100={zoom100}
        />

        <div className="results">
          <h3>Suggestions ({suggestions.length})</h3>
          {suggestions.length === 0 && <div className="muted">No suggestions yet — upload a plan.</div>}

          <ul className="suggestions-list">
            {suggestions.map((s, i) => {
              const { length, mid, confidence, areaPx, reason } = explainSuggestion(s);
              const cls = s.status === "accepted" ? "suggestion-item accepted" : s.status === "rejected" ? "suggestion-item rejected" : "suggestion-item";
              return (
                <li
                  key={s._id}
                  className={`${cls} ${selectedSuggestion === i ? "selected" : ""}`}
                  onClick={() => clickSuggestion(i)}
                  onMouseEnter={() => onSuggestionHover(i)}
                  onMouseLeave={() => onSuggestionLeave()}
                >
                  <div className="suggest-top">
                    <div className="suggest-title">Beam #{i + 1}</div>
                    <div style={{ fontSize: 12, color: "#6b7280" }}>{confidence}%</div>
                  </div>

                  <div className="suggest-body">
                    <div>From ({Math.round(s.from.x)},{Math.round(s.from.y)}) → To ({Math.round(s.to.x)},{Math.round(s.to.y)})</div>
                    <div className="muted">Length: {length} px • Affected area (est): {areaPx.toLocaleString()} px²</div>
                    <div style={{ marginTop: 6 }}><strong>Why:</strong> {reason}</div>
                  </div>

                  <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
                    <button className="tiny accept" onClick={(ev) => { ev.stopPropagation(); setSuggestionStatus(i, "accepted"); }}>Accept</button>
                    <button className="tiny reject" onClick={(ev) => { ev.stopPropagation(); setSuggestionStatus(i, "rejected"); }}>Reject</button>
                    <button className="tiny" onClick={(ev) => { ev.stopPropagation(); clickSuggestion(i); }}>Center</button>
                  </div>
                </li>
              );
            })}
          </ul>

          <h3 style={{ marginTop: 10 }}>Weak nodes ({weakNodes.length})</h3>
          <ul className="weak-list">
            {weakNodes.map((w) => (
              <li key={w.id} onMouseEnter={() => onNodeHover(w.id)} onMouseLeave={() => onNodeLeave()} className="weak-item">
                {w.id} — ({Math.round(w.x)},{Math.round(w.y)}) — score {Number(w.score).toFixed(2)}
              </li>
            ))}
          </ul>

          <div style={{ marginTop: 10, display: "flex", gap: 8 }}>
            <button className="primary" onClick={exportFinalPlan} disabled={suggestions.length === 0}>Export final plan (JSON)</button>
            <button className="primary" onClick={applyAcceptedBeams} disabled={suggestions.filter(s => s.status === "accepted").length === 0}>
              Apply accepted beams & Download PNG
            </button>
          </div>
        </div>
      </div>

      <div className="rightColumn">
        <div className="canvasWrap">
          {img ? (
            <Stage
              width={displaySize.w}
              height={displaySize.h}
              ref={stageRef}
              draggable
              onWheel={handleWheel}
            >
              {/* base image */}
              <Layer>
                <KImage image={img} x={0} y={0} width={displaySize.w} height={displaySize.h} />
              </Layer>

              {/* heatmap overlay */}
              <Layer visible={toggles.showHeatmap && !!overlayImg}>
                {overlayImg && <KImage image={overlayImg} x={0} y={0} width={displaySize.w} height={displaySize.h} />}
              </Layer>

              {/* weak nodes */}
              <Layer visible={toggles.showWeak}>
                {weakNodes.map((w) => {
                  const isHovered = hovered.nodeId === w.id;
                  return (
                    <Group key={w.id}>
                      <Circle
                        x={w.x * drawScale}
                        y={w.y * drawScale}
                        radius={(isHovered ? 18 : 12) * drawScale}
                        fill={isHovered ? "rgba(255,64,64,0.95)" : "rgba(255,0,0,0.85)"}
                        shadowBlur={8 * drawScale}
                      />
                      <Circle x={w.x * drawScale} y={w.y * drawScale} radius={5 * drawScale} fill="#fff" />
                    </Group>
                  );
                })}
              </Layer>

              {/* suggestion beams (status-aware) */}
              <Layer visible={toggles.showSuggest}>
                {suggestions.map((s, i) => {
                  const isSelected = selectedSuggestion === i;
                  const isHovered = hovered.suggestionIdx === i;
                  let stroke = "#ffb84d";
                  let dash = [12 * drawScale, 8 * drawScale];
                  let strokeWidthVal = 4 * drawScale;
                  if (s.status === "accepted") { stroke = "#36b37e"; dash = []; strokeWidthVal = 6 * drawScale; }
                  if (s.status === "rejected") { stroke = "rgba(120,120,120,0.45)"; dash = [6 * drawScale, 6 * drawScale]; strokeWidthVal = 3 * drawScale; }
                  if (isSelected) stroke = "#ff8c00";
                  if (isHovered) strokeWidthVal = Math.max(strokeWidthVal + 2 * drawScale, 4 * drawScale);

                  return (
                    <Line
                      key={s._id}
                      points={[s.from.x * drawScale, s.from.y * drawScale, s.to.x * drawScale, s.to.y * drawScale]}
                      stroke={stroke}
                      strokeWidth={strokeWidthVal}
                      lineCap="round"
                      dash={dash}
                      onMouseEnter={() => onSuggestionHover(i)}
                      onMouseLeave={() => onSuggestionLeave()}
                    />
                  );
                })}
              </Layer>
            </Stage>
          ) : (
            <div className="placeholder">Upload a blueprint to start analysis</div>
          )}

          {/* Legend box on canvas */}
          <div className="legend">
            <div className="legend-row"><span className="legend-swatch red" /> Weak zone (visual heuristic)</div>
            <div className="legend-row"><span className="legend-swatch blue" /> Strong / supported</div>
            <div className="legend-row"><span className="legend-line" /> Suggested beam (click list to highlight)</div>
          </div>
        </div>
      </div>
    </div>
  );
}

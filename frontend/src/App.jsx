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
   Small helper: center stage to coords (display coords)
   ------------------------- */
function centerStageTo(stage, x, y, displayW, displayH, scale = 1) {
  if (!stage) return;
  // center (x,y) in stage view
  const newX = Math.round(displayW / 2 - x * scale);
  const newY = Math.round(displayH / 2 - y * scale);
  stage.position({ x: newX, y: newY });
  stage.batchDraw();
}

/* -------------------------
   Controls component (with help & reset)
   ------------------------- */
function Controls({
  onFileChange,
  uploading,
  onDownload,
  toggles,
  setToggles,
  onReset,
  onHelpOpen,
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
          <li>Use mouse wheel to zoom and drag to pan. Toggle layers on the left.</li>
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
  const [suggestions, setSuggestions] = useState([]);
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

  // images
  const img = useImage(imgUrl);
  const overlayImg = useImage(overlayB64 ? `data:image/png;base64,${overlayB64}` : null);

  // when base image loads, set sizes
  useEffect(() => {
    if (!img) return;
    const w = img.width || 800;
    const h = img.height || 600;
    setOrigSize({ w, h });

    const marginLeft = 420;
    const availW = Math.max(360, window.innerWidth - marginLeft - 60);
    const availH = Math.max(300, window.innerHeight - 120);
    const wRatio = availW / w;
    const hRatio = availH / h;
    const fitRatio = Math.min(wRatio, hRatio, 1);
    setDisplaySize({ w: Math.round(w * fitRatio), h: Math.round(h * fitRatio) });

    // reset transform
    const s = stageRef.current;
    if (s) {
      s.position({ x: 0, y: 0 });
      s.scale({ x: 1, y: 1 });
      s.draw();
    }
  }, [img]);

  useEffect(() => setToggles((t) => ({ ...t, overlayAvailable: !!overlayB64 })), [overlayB64]);

  // file picker handler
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

  // upload to backend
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
      setOverlayB64(data.heatmap_b64 || null);
      setSuggestions(data.suggestions || []);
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

  // download overlay
  const downloadOverlay = () => {
    if (!overlayB64) return alert("No overlay available");
    const a = document.createElement("a");
    a.href = `data:image/png;base64,${overlayB64}`;
    a.download = "overlay.png";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  // reset everything
  const onReset = () => {
    setFile(null);
    setImgUrl(null);
    setOverlayB64(null);
    setSuggestions([]);
    setWeakNodes([]);
    setSelectedSuggestion(null);
  };

  // zoom handler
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

  // drawScale (orig -> display)
  const drawScale = origSize.w ? displaySize.w / origSize.w : 1;

  // click suggestion (center & highlight)
  const clickSuggestion = (idx) => {
    setSelectedSuggestion(idx);
    const s = suggestions[idx];
    if (!s || !stageRef.current) return;
    const stage = stageRef.current;
    // center on midpoint of suggestion (display coords)
    const midx = ((s.from.x + s.to.x) / 2) * drawScale;
    const midy = ((s.from.y + s.to.y) / 2) * drawScale;
    centerStageTo(stage, midx, midy, displaySize.w, displaySize.h, 1);
  };

  // mouse enter/leave handlers for hover highlights
  const onSuggestionHover = (idx) => setHovered((h) => ({ ...h, suggestionIdx: idx }));
  const onSuggestionLeave = () => setHovered((h) => ({ ...h, suggestionIdx: null }));
  const onNodeHover = (id) => setHovered((h) => ({ ...h, nodeId: id }));
  const onNodeLeave = () => setHovered((h) => ({ ...h, nodeId: null }));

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
        />

        <div className="results">
          <h3>Suggestions ({suggestions.length})</h3>
          {suggestions.length === 0 && <div className="muted">No suggestions yet — upload a plan.</div>}
          <ul className="suggestions-list">
            {suggestions.map((s, i) => (
              <li
                key={i}
                className={`suggestion-item ${selectedSuggestion === i ? "selected" : ""}`}
                onClick={() => clickSuggestion(i)}
                onMouseEnter={() => onSuggestionHover(i)}
                onMouseLeave={() => onSuggestionLeave()}
              >
                <div className="suggest-title">Beam #{i + 1}</div>
                <div className="suggest-body">from ({Math.round(s.from.x)},{Math.round(s.from.y)}) to ({Math.round(s.to.x)},{Math.round(s.to.y)}). <span className="muted">Len {Math.round(s.estimated_length)} px</span></div>
                <div className="muted small">Reason: {s.reason}</div>
              </li>
            ))}
          </ul>

          <h3>Weak nodes ({weakNodes.length})</h3>
          <ul className="weak-list">
            {weakNodes.map((w) => (
              <li
                key={w.id}
                onMouseEnter={() => onNodeHover(w.id)}
                onMouseLeave={() => onNodeLeave()}
                className="weak-item"
              >
                {w.id} — ({Math.round(w.x)},{Math.round(w.y)}) — score {Number(w.score).toFixed(2)}
              </li>
            ))}
          </ul>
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

              {/* suggestion beams */}
              <Layer visible={toggles.showSuggest}>
                {suggestions.map((s, i) => {
                  const hoveredIdx = hovered.suggestionIdx;
                  const isSelected = selectedSuggestion === i;
                  const isHovered = hoveredIdx === i;
                  return (
                    <Line
                      key={i}
                      points={[s.from.x * drawScale, s.from.y * drawScale, s.to.x * drawScale, s.to.y * drawScale]}
                      stroke={isSelected ? "#ff8c00" : "#ffb84d"}
                      strokeWidth={(isSelected || isHovered) ? 6 * drawScale : 4 * drawScale}
                      dash={[12 * drawScale, 8 * drawScale]}
                      lineCap="round"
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

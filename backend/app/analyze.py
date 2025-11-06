# backend/app/analyze.py
import cv2
import numpy as np
import base64
from skimage.morphology import skeletonize
from skimage.util import img_as_ubyte
import networkx as nx
from shapely.geometry import Point, LineString
from io import BytesIO
from PIL import Image
import math

def _read_gray(path):
    img = cv2.imdecode(np.fromfile(path, dtype=np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        img = cv2.imread(path)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    return img, gray

def _binarize(gray):
    # adaptive threshold + morphological clean
    th = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                               cv2.THRESH_BINARY_INV, 21, 7)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (3,3))
    closed = cv2.morphologyEx(th, cv2.MORPH_CLOSE, kernel, iterations=2)
    return closed

def _skeletonize(bin_img):
    # skeletonize expects boolean image
    bw = bin_img > 0
    sk = skeletonize(bw).astype(np.uint8) * 255
    return sk

def _detect_pillars(bin_img, min_area=20, max_area=2000):
    # find connected components (small solid blobs -> pillars)
    num, labels, stats, centroids = cv2.connectedComponentsWithStats(bin_img, connectivity=8)
    pillars = []
    for i in range(1, num):
        area = stats[i, cv2.CC_STAT_AREA]
        if min_area <= area <= max_area:
            cx, cy = centroids[i]
            pillars.append((int(cx), int(cy), int(area)))
    return pillars

def _skeleton_points(sk):
    ys, xs = np.where(sk > 0)
    return list(zip(xs.tolist(), ys.tolist()))

def build_graph_from_skeleton(skel, pillars, max_edge_dist=60):
    pts = _skeleton_points(skel)
    # use pillars as nodes first
    G = nx.Graph()
    for i, (x, y, a) in enumerate(pillars):
        G.add_node(f"P{i}", x=x, y=y, area=a)

    # connect nodes if skeleton path between them exists (approx by distance)
    for i in range(len(pillars)):
        xi, yi, _ = pillars[i]
        for j in range(i+1, len(pillars)):
            xj, yj, _ = pillars[j]
            d = math.hypot(xi-xj, yi-yj)
            if d <= max_edge_dist:
                G.add_edge(f"P{i}", f"P{j}", length=d, weight=1.0/d if d>0 else 1.0)
    return G

def stress_propagation(G):
    # assign initial load on every node; propagate via degree/shortest paths
    loads = {}
    for n in G.nodes:
        loads[n] = 1.0  # unit load at each pillar
    # compute centrality-like stress via closeness or sum of shortest-path inverses
    stress = {}
    for n in G.nodes:
        s = 0.0
        lengths = nx.single_source_dijkstra_path_length(G, n, weight='length') if len(G)>0 else {}
        for m, l in lengths.items():
            if l>0:
                s += 1.0 / l
        stress[n] = s
    # normalize
    vals = np.array(list(stress.values()))
    if len(vals)>0:
        mx = vals.max()
        if mx>0:
            for k in stress:
                stress[k] = float(stress[k] / mx)
    return stress

def propose_beams(G, stress, top_k=3):
    # propose extra beam from weak nodes to nearest stronger node if not connected
    suggestions = []
    # sort nodes by stress ascending (weak first)
    items = sorted(stress.items(), key=lambda x: x[1])
    nodes = list(G.nodes)
    for name, val in items[:top_k]:
        # find nearest node not connected
        x1, y1 = G.nodes[name]['x'], G.nodes[name]['y']
        nearest = None
        nearest_d = 1e9
        for other in nodes:
            if other == name: continue
            if G.has_edge(name, other): continue
            x2, y2 = G.nodes[other]['x'], G.nodes[other]['y']
            d = math.hypot(x1-x2, y1-y2)
            if d < nearest_d:
                nearest_d = d
                nearest = other
        if nearest:
            suggestions.append({
                "from": {"x": x1, "y": y1},
                "to": {"x": G.nodes[nearest]['x'], "y": G.nodes[nearest]['y']},
                "estimated_length": float(nearest_d),
                "reason": "connect weak node to nearby support"
            })
    return suggestions

def make_heatmap_overlay(img_shape, pillars, stress):
    # create a heatmap image based on stress near pillar locations
    h, w = img_shape[:2]
    heat = np.zeros((h, w), dtype=np.float32)
    for key, val in stress.items():
        # key like 'P0' -> index
        idx = int(key[1:])
        if idx < len(pillars):
            x, y, a = pillars[idx]
            # gaussian blob
            rr = int(max(20, 60 * (1 - val)))  # weaker => larger visible red
            cv2.circle(heat, (x,y), rr, val, -1)
    # gaussian blur to smooth
    heat = cv2.GaussianBlur(heat, (0,0), sigmaX=15, sigmaY=15)
    # normalize
    heat = np.clip(heat, 0, 1)
    # convert to RGBA overlay where red channel ~ heat
    cmap = np.zeros((h,w,4), dtype=np.uint8)
    cmap[...,0] = (heat * 255).astype(np.uint8)  # red
    cmap[...,3] = (heat * 200).astype(np.uint8)  # alpha
    return cmap

def png_bytes_from_overlay(base_img, overlay_rgba):
    # overlay onto base image for preview
    base = cv2.cvtColor(base_img, cv2.COLOR_BGR2RGBA)
    alpha = overlay_rgba[...,3:4].astype(np.float32)/255.0
    over_rgb = overlay_rgba[...,:3].astype(np.float32)
    out_rgb = (1-alpha)*base[...,:3].astype(np.float32) + alpha*over_rgb
    out = np.dstack([out_rgb.astype(np.uint8), base[...,3]])
    pil = Image.fromarray(out)
    buf = BytesIO()
    pil.save(buf, format='PNG')
    return buf.getvalue()

def analyze_blueprint(path):
    img_color, gray = _read_gray(path)
    bin_img = _binarize(gray)
    sk = _skeletonize(bin_img)
    pillars = _detect_pillars(bin_img)
    # fallback: if no pillars found, sample corners / large blobs
    if len(pillars) < 2:
        # detect corners as fallback nodes
        corners = cv2.goodFeaturesToTrack(gray, maxCorners=20, qualityLevel=0.01, minDistance=20)
        if corners is not None:
            pillars = [(int(x), int(y), 1) for [[x,y]] in corners]

    G = build_graph_from_skeleton(sk, pillars)
    stress = stress_propagation(G)
    suggestions = propose_beams(G, stress, top_k=4)
    overlay = make_heatmap_overlay(img_color.shape, pillars, stress)
    png = png_bytes_from_overlay(img_color, overlay)
    b64 = base64.b64encode(png).decode('ascii')

    # prepare weak nodes list for frontend markers
    weak_nodes = []
    for n, s in stress.items():
        if s < 0.5:  # threshold: lower normalized stress indicates suspicious isolation in our heuristic
            idx = int(n[1:])
            if idx < len(pillars):
                x,y,a = pillars[idx]
                weak_nodes.append({"id": n, "x": x, "y": y, "score": float(s)})

    return {
        "heatmap_b64": b64,
        "suggestions": suggestions,
        "weak_nodes": weak_nodes
    }

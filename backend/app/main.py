# backend/app/main.py
from fastapi import FastAPI, File, UploadFile
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
import os
from .analyze import analyze_blueprint

app = FastAPI(title="Earthquake Layout Evaluator")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

UPLOAD_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "data")
os.makedirs(UPLOAD_DIR, exist_ok=True)

@app.get("/")
def root():
    return {"status": "ok", "service": "ereval backend"}

@app.post("/upload/")
async def upload(file: UploadFile = File(...)):
    contents = await file.read()
    fname = os.path.join(UPLOAD_DIR, file.filename)
    with open(fname, "wb") as f:
        f.write(contents)

    # analyze returns: {'heatmap_b64': ..., 'suggestions': [...], 'weak_nodes': [...]}
    result = analyze_blueprint(fname)
    return JSONResponse(content=result)

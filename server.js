const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");

const PORT = Number(process.env.PORT || 4173);
const PUBLIC_DIR = path.join(__dirname, "public");
const OUTPUT_DIR = path.join(__dirname, "outputs");
const API_CONFIG_PATH = path.join(__dirname, "api-config.local.json");
const DEFAULT_API_BASE = "https://api.deepseek.com";
const DEFAULT_MODEL = "deepseek-v4-flash";
const DEEPSEEK_FALLBACK_MODELS = [
  "deepseek-v4-flash",
  "deepseek-v4-pro",
  "deepseek-chat",
  "deepseek-reasoner"
];
const PYTHON = process.env.PYTHON_EXE ||
  "C:\\Users\\l2484\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\python\\python.exe";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp"
};

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "content-type"
  });
  res.end(JSON.stringify(payload));
}

async function serveLocalPdf(req, res) {
  const rawUrl = new URL(req.url, `http://${req.headers.host}`);
  const requested = rawUrl.searchParams.get("path") || "";
  const filePath = path.resolve(requested);

  if (!filePath.toLowerCase().endsWith(".pdf")) {
    sendJson(res, 400, { error: "Only PDF files can be imported." });
    return;
  }

  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) {
      sendJson(res, 404, { error: "PDF not found." });
      return;
    }

    const file = await fs.readFile(filePath);
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Length": file.length,
      "Cache-Control": "no-store",
      "X-File-Name": encodeURIComponent(path.basename(filePath))
    });
    res.end(file);
  } catch (error) {
    sendJson(res, 404, { error: error.message });
  }
}

async function parseLocalPdf(req, res) {
  const rawUrl = new URL(req.url, `http://${req.headers.host}`);
  const requested = rawUrl.searchParams.get("path") || "";
  const filePath = path.resolve(requested);

  if (!filePath.toLowerCase().endsWith(".pdf")) {
    sendJson(res, 400, { error: "Only PDF files can be parsed." });
    return;
  }

  try {
    await fs.access(filePath);
  } catch (error) {
    sendJson(res, 404, { error: "PDF not found." });
    return;
  }

  const script = String.raw`
import json
import re
import sys
from pathlib import Path
from pypdf import PdfReader

pdf_path = Path(sys.argv[1])
reader = PdfReader(str(pdf_path))

def normalize(text):
    text = text.replace("\x00", "")
    replacements = {
        "．": ".",
        "，": ",",
        "；": ";",
        "：": ":",
        "（": "(",
        "）": ")",
        "／": "/",
        "—": "-",
        "·": "·",
        "��": ".",
    }
    for old, new in replacements.items():
        text = text.replace(old, new)
    text = re.sub(r"[�]+", ".", text)
    text = text.replace("lO.", "10.").replace("S73K", "873K")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()

def split_segments(text):
    text = normalize(text)
    if not text:
        return []
    raw_parts = []
    for block in re.split(r"\n\s*\n", text):
        block = normalize(block)
        if not block:
            continue
        if len(block) > 900:
            sentences = re.split(r"(?<=[。．.!?])\s+", block)
            current = ""
            for sentence in sentences:
                if len(current) + len(sentence) > 900 and current:
                    raw_parts.append(current.strip())
                    current = sentence
                else:
                    current = (current + " " + sentence).strip()
            if current:
                raw_parts.append(current.strip())
        else:
            raw_parts.append(block)
    return raw_parts

def segment_type(text, seen_references):
    low = text.lower()
    if low.startswith("references") or seen_references:
        return "reference"
    if re.match(r"^(\d+\.?\s+)?(abstract|introduction|experimental|results|discussion|conclusions?|references)\b", low):
        return "heading-2" if len(text) < 120 else "paragraph"
    if len(text) < 150 and re.search(r"\b(Abstract|Introduction|Experimental|Results|Discussion|Conclusion|References)\b", text):
        return "heading-2"
    if re.search(r"[=≈≃≠≤≥∑∫∏√∞∂∇]|\\(frac|sum|int|begin)", text) and len(text) < 260:
        return "formula"
    return "paragraph"

pages = []
segments = []
seen_references = False

for page_index, page in enumerate(reader.pages, start=1):
    text = page.extract_text() or ""
    parts = split_segments(text)
    page_segments = []
    y = 740
    for part_index, part in enumerate(parts, start=1):
        stype = segment_type(part, seen_references)
        if part.lower().startswith("references"):
            seen_references = True
            stype = "heading-2"
        height = max(28, min(120, 18 + (len(part) // 85) * 16))
        segment = {
            "id": f"srv{page_index}-{part_index}",
            "pageNumber": page_index,
            "type": stype,
            "text": part,
            "x": 54,
            "y": max(36, y),
            "width": 504,
            "height": height,
            "fontSize": 12,
            "pageWidth": 612,
            "pageHeight": 792,
            "protectedText": "",
            "tokens": [],
            "translation": ""
        }
        y -= height + 16
        page_segments.append(segment)
        segments.append(segment)
    pages.append({
        "pageNumber": page_index,
        "width": 612,
        "height": 792,
        "segments": page_segments
    })

print(json.dumps({
    "fileName": pdf_path.name,
    "pages": pages,
    "segments": segments
}, ensure_ascii=False))
`;

  const { spawn } = require("node:child_process");
  const child = spawn(PYTHON, ["-", filePath], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true
  });
  child.stdin.end(script);

  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  child.on("close", (code) => {
    if (code !== 0) {
      sendJson(res, 500, { error: "Python PDF parsing failed.", detail: stderr });
      return;
    }

    try {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      });
      res.end(stdout);
    } catch (error) {
      sendJson(res, 500, { error: error.message, detail: stderr });
    }
  });
}

function readBody(req, maxBytes = 2_000_000) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > maxBytes) {
        reject(new Error("Request body is too large."));
        req.destroy();
      }
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function safeFileName(value) {
  const base = path.basename(value || "paper").replace(/\.pdf$/i, "");
  return (
    base
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120) || "paper"
  );
}

async function readApiConfig() {
  const envConfig = {
    apiKey: process.env.OPENAI_API_KEY || process.env.TRANSLATE_API_KEY || "",
    apiBase: process.env.TRANSLATE_API_BASE || DEFAULT_API_BASE,
    model: process.env.TRANSLATE_MODEL || DEFAULT_MODEL
  };

  try {
    const saved = JSON.parse(await fs.readFile(API_CONFIG_PATH, "utf-8"));
    return {
      apiKey: saved.apiKey || envConfig.apiKey,
      apiBase: saved.apiBase || envConfig.apiBase,
      model: saved.model || envConfig.model
    };
  } catch (error) {
    return envConfig;
  }
}

async function apiConfigStatus(req, res) {
  const config = await readApiConfig();
  sendJson(res, 200, {
    configured: Boolean(config.apiKey),
    apiBase: config.apiBase,
    model: config.model,
    keyPreview: config.apiKey ? `${config.apiKey.slice(0, 3)}...${config.apiKey.slice(-4)}` : ""
  });
}

async function saveApiConfig(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req, 100_000));
  } catch (error) {
    sendJson(res, 400, { error: "Invalid API config payload." });
    return;
  }

  const current = await readApiConfig();
  const next = {
    apiKey: payload.apiKey === "__KEEP__" ? current.apiKey : String(payload.apiKey || "").trim(),
    apiBase: String(payload.apiBase || current.apiBase || DEFAULT_API_BASE).trim().replace(/\/$/, ""),
    model: String(payload.model || current.model || DEFAULT_MODEL).trim()
  };

  await fs.writeFile(API_CONFIG_PATH, JSON.stringify(next, null, 2), "utf-8");
  sendJson(res, 200, {
    configured: Boolean(next.apiKey),
    apiBase: next.apiBase,
    model: next.model,
    keyPreview: next.apiKey ? `${next.apiKey.slice(0, 3)}...${next.apiKey.slice(-4)}` : ""
  });
}

function fallbackModelsForBase(apiBase) {
  if (/deepseek\.com/i.test(apiBase)) return DEEPSEEK_FALLBACK_MODELS;
  return [];
}

async function detectModels(req, res) {
  let payload = {};
  try {
    payload = JSON.parse(await readBody(req, 100_000) || "{}");
  } catch (error) {
    sendJson(res, 400, { error: "Invalid model detection payload." });
    return;
  }

  const current = await readApiConfig();
  const apiBase = String(payload.apiBase || current.apiBase || DEFAULT_API_BASE).trim().replace(/\/$/, "");
  const apiKey = payload.apiKey === "__KEEP__" ? current.apiKey : String(payload.apiKey || current.apiKey || "").trim();
  const fallback = fallbackModelsForBase(apiBase);

  if (!apiKey) {
    sendJson(res, 200, {
      ok: false,
      source: fallback.length ? "fallback" : "none",
      warning: fallback.length ? "No API key configured; using known DeepSeek model names." : "API key is required to query /models.",
      models: fallback
    });
    return;
  }

  try {
    const response = await fetch(`${apiBase}/models`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`
      }
    });

    if (!response.ok) {
      const detail = await response.text();
      sendJson(res, 200, {
        ok: false,
        source: fallback.length ? "fallback" : "remote-error",
        warning: detail || `Model endpoint returned ${response.status}.`,
        models: fallback
      });
      return;
    }

    const data = await response.json();
    const models = Array.isArray(data.data)
      ? data.data.map((item) => item.id).filter(Boolean)
      : [];
    sendJson(res, 200, {
      ok: true,
      source: "remote",
      models
    });
  } catch (error) {
    sendJson(res, 200, {
      ok: false,
      source: fallback.length ? "fallback" : "network-error",
      warning: error.message,
      models: fallback
    });
  }
}

async function testApiConfig(req, res) {
  const config = await readApiConfig();
  if (!config.apiKey) {
    sendJson(res, 400, { error: "API key is not configured." });
    return;
  }

  try {
    const response = await fetch(`${config.apiBase.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        messages: [
          { role: "system", content: "Reply with OK only." },
          { role: "user", content: "Connection test." }
        ]
      })
    });

    if (!response.ok) {
      const detail = await response.text();
      sendJson(res, response.status, { error: "API test failed.", detail });
      return;
    }

    sendJson(res, 200, { ok: true });
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
}

async function translateSegments(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (error) {
    sendJson(res, 400, { error: "Invalid JSON payload." });
    return;
  }

  const config = await readApiConfig();
  const apiKey = config.apiKey;
  const apiBase = config.apiBase.replace(/\/$/, "");
  const model = config.model;
  const segments = Array.isArray(payload.segments) ? payload.segments : [];
  const sourceLang = payload.sourceLang || "English";
  const targetLang = payload.targetLang || "Simplified Chinese";
  const customPrompt = payload.prompt || "";

  if (!apiKey) {
    sendJson(res, 200, {
      demo: true,
      reason: "API key is not configured.",
      apiBase,
      model,
      translations: segments.map((segment) => ({
        id: segment.id,
        text: `【演示译文】${segment.protectedText || segment.text || ""}`
      }))
    });
    return;
  }

  try {
    const response = await fetch(`${apiBase}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              `You are an academic translator. Translate academic paper text from ${sourceLang} into precise ${targetLang}. Preserve placeholders like ⟦MATH_001⟧, ⟦REF_001⟧, formulas, citations, figure/table labels, units, and any bracketed labels exactly. Return strict JSON only. ${customPrompt}`
          },
          {
            role: "user",
            content: JSON.stringify({
              task:
                "Translate every segment. Keep formulas, citations, variables, placeholders, section numbers, figure/table labels, and line breaks stable. Do not explain.",
              output_schema: { translations: [{ id: "same id", text: "translated text" }] },
              segments: segments.map(({ id, type, protectedText }) => ({ id, type, text: protectedText }))
            })
          }
        ]
      })
    });

    if (!response.ok) {
      const detail = await response.text();
      sendJson(res, response.status, { error: "Translation API failed.", detail, apiBase, model });
      return;
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || "{}";
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch (error) {
      parsed = { translations: [] };
    }

    sendJson(res, 200, {
      demo: false,
      apiBase,
      model,
      translations: Array.isArray(parsed.translations) ? parsed.translations : []
    });
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
}

async function saveOutput(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req, 20_000_000));
  } catch (error) {
    sendJson(res, 400, { error: "Invalid output payload." });
    return;
  }

  const html = String(payload.html || "");
  if (!html.includes("<html") || html.length < 200) {
    sendJson(res, 400, { error: "Output HTML is empty or invalid." });
    return;
  }

  try {
    await fs.mkdir(OUTPUT_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const fileName = `${safeFileName(payload.fileName)}-translated-${stamp}.html`;
    const filePath = path.join(OUTPUT_DIR, fileName);
    await fs.writeFile(filePath, html, "utf-8");
    sendJson(res, 200, {
      fileName,
      path: filePath,
      url: `/outputs/${encodeURIComponent(fileName)}`
    });
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
}

async function serveOutput(req, res) {
  const rawUrl = new URL(req.url, `http://${req.headers.host}`);
  const fileName = decodeURIComponent(rawUrl.pathname.replace(/^\/outputs\//, ""));
  const filePath = path.join(OUTPUT_DIR, path.basename(fileName));

  if (!filePath.startsWith(OUTPUT_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const file = await fs.readFile(filePath);
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store"
    });
    res.end(file);
  } catch (error) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

async function serveStatic(req, res) {
  const rawUrl = new URL(req.url, `http://${req.headers.host}`);
  const requestedPath = rawUrl.pathname === "/" ? "/index.html" : decodeURIComponent(rawUrl.pathname);
  const normalized = path.normalize(requestedPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(PUBLIC_DIR, normalized);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const file = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    res.end(file);
  } catch (error) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "content-type",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS"
    });
    res.end();
    return;
  }

  if (req.method === "POST" && req.url === "/api/translate") {
    await translateSegments(req, res);
    return;
  }

  if (req.method === "GET" && req.url === "/api/config") {
    await apiConfigStatus(req, res);
    return;
  }

  if (req.method === "POST" && req.url === "/api/config") {
    await saveApiConfig(req, res);
    return;
  }

  if (req.method === "POST" && req.url === "/api/config/test") {
    await testApiConfig(req, res);
    return;
  }

  if (req.method === "POST" && req.url === "/api/config/models") {
    await detectModels(req, res);
    return;
  }

  if (req.method === "POST" && req.url === "/api/save-output") {
    await saveOutput(req, res);
    return;
  }

  if (req.method === "GET" && req.url.startsWith("/api/local-pdf")) {
    await serveLocalPdf(req, res);
    return;
  }

  if (req.method === "GET" && req.url.startsWith("/api/parse-local-pdf")) {
    await parseLocalPdf(req, res);
    return;
  }

  if (req.method === "GET" && req.url.startsWith("/outputs/")) {
    await serveOutput(req, res);
    return;
  }

  if (req.method === "GET") {
    await serveStatic(req, res);
    return;
  }

  res.writeHead(405);
  res.end("Method not allowed");
});

server.listen(PORT, () => {
  console.log(`PaperFlow Translator running at http://localhost:${PORT}`);
});

let pdfjsPromise = null;

async function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.mjs").then((module) => {
      module.GlobalWorkerOptions.workerSrc =
        "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.mjs";
      return module;
    });
  }
  return pdfjsPromise;
}

const state = {
  fileName: "",
  sourcePath: "",
  mode: "server",
  pages: [],
  segments: [],
  tokens: [],
  translations: new Map(),
  translationKind: "none",
  activeView: "translated",
  query: "",
  lastReport: null
};

const LAST_PDF_PATH_KEY = "paperflow:lastPdfPath";
const TRANSLATION_CACHE_KEY = "paperflow:translationCache";

const els = {
  dropzone: document.querySelector("#dropzone"),
  pdfInput: document.querySelector("#pdfInput"),
  translateBtn: document.querySelector("#translateBtn"),
  exportBtn: document.querySelector("#exportBtn"),
  sampleBtn: document.querySelector("#sampleBtn"),
  pageCount: document.querySelector("#pageCount"),
  segmentCount: document.querySelector("#segmentCount"),
  tokenCount: document.querySelector("#tokenCount"),
  statusText: document.querySelector("#statusText"),
  progressBar: document.querySelector("#progressBar"),
  steps: document.querySelector("#steps"),
  importNotice: document.querySelector("#importNotice"),
  translatedView: document.querySelector("#translatedView"),
  layoutView: document.querySelector("#layoutView"),
  tokensView: document.querySelector("#tokensView"),
  translatedTab: document.querySelector("#translatedTab"),
  emptyState: document.querySelector("#emptyState"),
  searchInput: document.querySelector("#searchInput"),
  preserveLineBreaks: document.querySelector("#preserveLineBreaks"),
  translateReferences: document.querySelector("#translateReferences"),
  bilingualMode: document.querySelector("#bilingualMode"),
  enableCache: document.querySelector("#enableCache"),
  fallbackDemo: document.querySelector("#fallbackDemo"),
  sourceLang: document.querySelector("#sourceLang"),
  targetLang: document.querySelector("#targetLang"),
  pageRange: document.querySelector("#pageRange"),
  outputMode: document.querySelector("#outputMode"),
  customProtectPattern: document.querySelector("#customProtectPattern"),
  customPrompt: document.querySelector("#customPrompt"),
  apiStatus: document.querySelector("#apiStatus"),
  apiBaseInput: document.querySelector("#apiBaseInput"),
  apiModelInput: document.querySelector("#apiModelInput"),
  apiKeyInput: document.querySelector("#apiKeyInput"),
  modelOptions: document.querySelector("#modelOptions"),
  saveApiBtn: document.querySelector("#saveApiBtn"),
  testApiBtn: document.querySelector("#testApiBtn"),
  detectModelsBtn: document.querySelector("#detectModelsBtn"),
  clearCacheBtn: document.querySelector("#clearCacheBtn"),
  batchSize: document.querySelector("#batchSize")
};

const FORMULA_PATTERNS = [
  /\$\$[\s\S]*?\$\$/g,
  /\$[^$\n]{1,220}\$/g,
  /\\\[[\s\S]*?\\\]/g,
  /\\\([\s\S]*?\\\)/g,
  /\\begin\{(?:equation|align|gather|multline|array|matrix|cases|split)\*?\}[\s\S]*?\\end\{(?:equation|align|gather|multline|array|matrix|cases|split)\*?\}/g,
  /\b(?:Eq\.?|Equation|Fig\.?|Figure|Table|Algorithm|Theorem|Lemma|Corollary)\s*\(?\d+(?:\.\d+)*\)?/g,
  /\[[0-9,\s-]{1,32}\]/g,
  /\([0-9]{1,3}\)/g
];

const SYMBOL_PATTERN =
  /(?<![A-Za-z])(?:[A-Za-z]\s*[=<>≈≃≠≤≥∈∉⊂⊆]\s*[-+*/^().,\w\sα-ωΑ-Ω]+|[α-ωΑ-Ω][\w^_{}]*)/gu;

function setStatus(text) {
  els.statusText.textContent = text;
}

function setTranslationKind(kind) {
  state.translationKind = kind;
  if (!els.translatedTab) return;
  els.translatedTab.textContent =
    kind === "real" ? "中文译文" : kind === "demo" ? "演示译文" : "原文预览";
}

function showImportNotice(message, type = "success") {
  if (!els.importNotice) return;
  els.importNotice.hidden = false;
  els.importNotice.textContent = message;
  els.importNotice.classList.toggle("warning", type === "warning");
  els.importNotice.classList.toggle("error", type === "error");
}

function clearImportNotice() {
  if (!els.importNotice) return;
  els.importNotice.hidden = true;
  els.importNotice.textContent = "";
  els.importNotice.classList.remove("warning", "error");
}

function setApiStatus(text, stateName = "missing") {
  if (!els.apiStatus) return;
  els.apiStatus.textContent = text;
  els.apiStatus.classList.toggle("ready", stateName === "ready");
  els.apiStatus.classList.toggle("missing", stateName === "missing");
}

async function loadApiConfig() {
  try {
    const response = await fetch("/api/config");
    if (!response.ok) throw new Error(await response.text());
    const config = await response.json();
    els.apiBaseInput.value = config.apiBase || "https://api.deepseek.com";
    els.apiModelInput.value = config.model || "deepseek-v4-flash";
    els.apiKeyInput.value = "";
    setApiStatus(
      config.configured ? `已配置：${config.model} · ${config.keyPreview}` : "未配置 API，当前只能生成演示译文",
      config.configured ? "ready" : "missing"
    );
  } catch (error) {
    setApiStatus(`配置读取失败：${error.message}`, "missing");
  }
}

function setModelOptions(models) {
  if (!els.modelOptions) return;
  els.modelOptions.innerHTML = "";
  models.forEach((model) => {
    const option = document.createElement("option");
    option.value = model;
    els.modelOptions.appendChild(option);
  });
}

async function detectModels() {
  els.detectModelsBtn.disabled = true;
  setApiStatus("正在检测模型列表...", "missing");
  try {
    const response = await fetch("/api/config/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        apiBase: els.apiBaseInput.value,
        apiKey: els.apiKeyInput.value.trim() ? els.apiKeyInput.value.trim() : "__KEEP__"
      })
    });
    if (!response.ok) throw new Error(await response.text());
    const result = await response.json();
    const models = Array.isArray(result.models) ? result.models : [];
    setModelOptions(models);
    if (models.length && !models.includes(els.apiModelInput.value)) {
      els.apiModelInput.value = models[0];
    }
    const message = result.ok
      ? `检测到 ${models.length} 个模型，已更新候选列表。`
      : models.length
        ? `使用默认模型候选：${models.join(", ")}`
        : `未检测到模型：${result.warning || "未知错误"}`;
    setApiStatus(message, models.length ? "ready" : "missing");
    showImportNotice(message, result.ok || models.length ? "success" : "warning");
  } catch (error) {
    setApiStatus(`模型检测失败：${error.message}`, "missing");
    showImportNotice(`模型检测失败：${error.message}`, "error");
  } finally {
    els.detectModelsBtn.disabled = false;
  }
}

async function saveApiConfig() {
  els.saveApiBtn.disabled = true;
  setApiStatus("正在保存配置...", "missing");
  try {
    const response = await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        apiBase: els.apiBaseInput.value,
        model: els.apiModelInput.value,
        apiKey: els.apiKeyInput.value.trim() ? els.apiKeyInput.value.trim() : "__KEEP__"
      })
    });
    if (!response.ok) throw new Error(await response.text());
    const config = await response.json();
    els.apiKeyInput.value = "";
    clearTranslationCache(false);
    state.mode = "server";
    document.querySelectorAll(".segment").forEach((item) => {
      item.classList.toggle("active", item.dataset.mode === "server");
    });
    els.fallbackDemo.checked = false;
    setApiStatus(
      config.configured ? `已配置：${config.model} · ${config.keyPreview}` : "未配置 API，当前只能生成演示译文",
      config.configured ? "ready" : "missing"
    );
    showImportNotice(config.configured ? "API 配置已保存，可执行真实翻译；旧翻译缓存已清空。" : "API 配置已保存，但密钥为空。", config.configured ? "success" : "warning");
  } catch (error) {
    setApiStatus(`保存失败：${error.message}`, "missing");
  } finally {
    els.saveApiBtn.disabled = false;
  }
}

function clearTranslationCache(showMessage = true) {
  localStorage.removeItem(TRANSLATION_CACHE_KEY);
  if (showMessage) showImportNotice("翻译缓存已清空，下一次处理会重新调用接口。");
}

async function testApiConfig() {
  els.testApiBtn.disabled = true;
  setApiStatus("正在测试连接...", "missing");
  try {
    const response = await fetch("/api/config/test", { method: "POST" });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      throw new Error(detail.detail || detail.error || "测试失败");
    }
    setApiStatus(`连接成功：${els.apiModelInput.value || "当前模型"}`, "ready");
    showImportNotice("API 连接测试成功。");
  } catch (error) {
    setApiStatus(`连接失败：${error.message}`, "missing");
    showImportNotice(`API 连接测试失败：${error.message}`, "error");
  } finally {
    els.testApiBtn.disabled = false;
  }
}

function setProgress(percent) {
  els.progressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
}

function setStepProgress(step, percent, label) {
  const item = els.steps.querySelector(`[data-step="${step}"]`);
  if (!item) return;
  const bar = item.querySelector("[data-step-bar]");
  const labelEl = item.querySelector("[data-step-label]");
  if (bar) bar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  if (labelEl && label) labelEl.textContent = label;
}

function setStep(step, stateName) {
  [...els.steps.children].forEach((item) => {
    if (item.dataset.step === step) {
      item.classList.toggle("active", stateName === "active");
      item.classList.toggle("done", stateName === "done");
      if (stateName === "done") setStepProgress(step, 100, item.querySelector("[data-step-label]")?.textContent);
    }
  });
}

function resetSteps() {
  [...els.steps.children].forEach((item) => {
    item.classList.remove("active", "done");
    const label = item.querySelector("[data-step-label]");
    const defaultLabel = item.dataset.step === "parse" ? "等待 PDF" : "待开始";
    if (label) label.textContent = defaultLabel;
    const bar = item.querySelector("[data-step-bar]");
    if (bar) bar.style.width = "0%";
  });
}

function updateSummary() {
  els.pageCount.textContent = state.pages.length;
  els.segmentCount.textContent = state.segments.length;
  els.tokenCount.textContent = state.tokens.length;
  els.translateBtn.disabled = state.segments.length === 0;
  els.exportBtn.disabled = state.segments.length === 0;
}

function parsePageRange(value, maxPage) {
  const trimmed = value.trim();
  if (!trimmed) return new Set(Array.from({ length: maxPage }, (_, index) => index + 1));
  const pages = new Set();
  trimmed.split(",").forEach((part) => {
    const item = part.trim();
    if (!item) return;
    const range = item.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      for (let page = Math.min(start, end); page <= Math.max(start, end); page += 1) {
        if (page >= 1 && page <= maxPage) pages.add(page);
      }
      return;
    }
    const page = Number(item);
    if (Number.isInteger(page) && page >= 1 && page <= maxPage) pages.add(page);
  });
  return pages;
}

function getCustomProtectPatterns() {
  return els.customProtectPattern.value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((pattern) => {
      try {
        return new RegExp(pattern, "g");
      } catch (error) {
        showImportNotice(`保护正则无效，已忽略：${pattern}`, "warning");
        return null;
      }
    })
    .filter(Boolean);
}

function cacheKeyForSegment(segment) {
  return JSON.stringify({
    apiBase: els.apiBaseInput.value.trim(),
    model: els.apiModelInput.value.trim(),
    source: els.sourceLang.value,
    target: els.targetLang.value,
    prompt: els.customPrompt.value,
    text: segment.protectedText
  });
}

function cacheValueToText(value) {
  if (typeof value === "string") return value;
  return value?.text || "";
}

function cacheValueKind(value) {
  if (typeof value === "string") return "demo";
  return value?.kind || "demo";
}

function readTranslationCache() {
  try {
    return JSON.parse(localStorage.getItem(TRANSLATION_CACHE_KEY) || "{}");
  } catch (error) {
    return {};
  }
}

function writeTranslationCache(cache) {
  localStorage.setItem(TRANSLATION_CACHE_KEY, JSON.stringify(cache));
}

function normalizeText(value) {
  return value.replace(/\u0000/g, "").replace(/[ \t]+/g, " ").trim();
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function itemToBox(item) {
  const [a, b, c, d, e, f] = item.transform;
  const width = Math.abs(item.width || 0);
  const height = Math.abs(item.height || Math.hypot(b, d) || Math.abs(d) || 10);
  return {
    x: e,
    y: f - height,
    width,
    height,
    fontSize: Math.abs(d) || Math.abs(a) || height || 10
  };
}

function groupTextItems(items, pageNumber, viewport) {
  const normalizedItems = items
    .map((item) => ({
      text: normalizeText(item.str || ""),
      box: itemToBox(item),
      dir: item.dir,
      fontName: item.fontName
    }))
    .filter((item) => item.text);

  normalizedItems.sort((a, b) => {
    const dy = b.box.y - a.box.y;
    if (Math.abs(dy) > 3) return dy;
    return a.box.x - b.box.x;
  });

  const lines = [];
  for (const item of normalizedItems) {
    const existing = lines.find((line) => Math.abs(line.y - item.box.y) < Math.max(4, item.box.height * 0.45));
    if (existing) {
      existing.items.push(item);
      existing.y = (existing.y + item.box.y) / 2;
      existing.fontSize = Math.max(existing.fontSize, item.box.fontSize);
    } else {
      lines.push({ y: item.box.y, items: [item], fontSize: item.box.fontSize });
    }
  }

  const lineObjects = lines
    .map((line) => {
      line.items.sort((a, b) => a.box.x - b.box.x);
      const gaps = [];
      let text = "";
      let previousRight = null;

      for (const item of line.items) {
        if (previousRight !== null) {
          const gap = item.box.x - previousRight;
          gaps.push(gap);
          if (gap > Math.max(4, line.fontSize * 0.45)) text += " ";
        }
        text += item.text;
        previousRight = item.box.x + item.box.width;
      }

      const xs = line.items.map((item) => item.box.x);
      const ys = line.items.map((item) => item.box.y);
      const rights = line.items.map((item) => item.box.x + item.box.width);
      const bottoms = line.items.map((item) => item.box.y + item.box.height);

      return {
        text: normalizeText(text),
        x: Math.min(...xs),
        y: Math.min(...ys),
        width: Math.max(...rights) - Math.min(...xs),
        height: Math.max(...bottoms) - Math.min(...ys),
        fontSize: line.fontSize,
        pageNumber,
        avgGap: gaps.length ? gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length : 0
      };
    })
    .filter((line) => line.text);

  const fontMedian = median(lineObjects.map((line) => line.fontSize));
  const paragraphs = [];
  let current = null;

  const pushCurrent = () => {
    if (!current) return;
    current.text = normalizeText(current.lines.map((line) => line.text).join(els.preserveLineBreaks.checked ? "\n" : " "));
    if (current.text) paragraphs.push(current);
    current = null;
  };

  lineObjects.forEach((line, index) => {
    const previous = lineObjects[index - 1];
    const verticalGap = previous ? previous.y - line.y - line.height : 0;
    const isHeading = detectHeading(line.text, line.fontSize, fontMedian);
    const isFormula = isFormulaLike(line.text);
    const isNewParagraph =
      !current ||
      isHeading ||
      isFormula ||
      verticalGap > Math.max(9, fontMedian * 0.9) ||
      Math.abs(line.x - current.x) > Math.max(35, fontMedian * 2.5);

    if (isNewParagraph) pushCurrent();

    if (!current) {
      current = {
        id: `p${pageNumber}-${paragraphs.length + 1}`,
        pageNumber,
        type: isFormula ? "formula" : isHeading,
        x: line.x,
        y: line.y,
        width: line.width,
        height: line.height,
        fontSize: line.fontSize,
        lines: []
      };
    }

    current.lines.push(line);
    current.x = Math.min(current.x, line.x);
    current.y = Math.min(current.y, line.y);
    current.width = Math.max(current.width, line.x + line.width - current.x);
    current.height = Math.max(current.height, line.y + line.height - current.y);
    if (isHeading && current.type !== "formula") current.type = isHeading;
    if (isFormula) current.type = "formula";
  });

  pushCurrent();

  return paragraphs.map((paragraph) => ({
    ...paragraph,
    pageWidth: viewport.width,
    pageHeight: viewport.height,
    protectedText: "",
    tokens: [],
    translation: ""
  }));
}

function detectHeading(text, fontSize, bodyFontSize) {
  const shortEnough = text.length <= 110;
  const numberedHeading = /^(\d+|[IVX]+)\.?\s+[A-Z][A-Za-z\s:,-]{2,}$/.test(text);
  const commonHeading = /^(Abstract|Introduction|Related Work|Background|Methods?|Methodology|Experiments?|Results?|Discussion|Conclusion|References|Appendix)\b/i.test(
    text
  );
  const titleLike = shortEnough && fontSize > bodyFontSize * 1.28;

  if (titleLike) return "heading-1";
  if (numberedHeading || commonHeading || (shortEnough && fontSize > bodyFontSize * 1.12)) return "heading-2";
  return "paragraph";
}

function isFormulaLike(text) {
  const compact = text.replace(/\s/g, "");
  if (/\\(?:frac|sum|int|alpha|beta|gamma|theta|lambda|mathbf|mathbb|begin)/.test(text)) return true;
  if (/[=≈≃≠≤≥∑∫∏√∞∂∇]/.test(text) && compact.length < 220) return true;
  if (/^\(?\d+\)?$/.test(compact)) return true;
  return false;
}

function protectText(text, segmentId) {
  const tokens = [];
  let protectedText = text;
  let index = 1;

  const addToken = (value, kind) => {
    const trimmed = value.trim();
    if (!trimmed || trimmed.length < 2) return value;
    const id = `⟦${kind}_${segmentId.replace(/[^A-Z0-9]/gi, "").toUpperCase()}_${String(index).padStart(3, "0")}⟧`;
    index += 1;
    tokens.push({ id, value: trimmed, kind, segmentId });
    return value.replace(trimmed, id);
  };

  for (const pattern of FORMULA_PATTERNS) {
    protectedText = protectedText.replace(pattern, (match) => addToken(match, "MATH"));
  }

  for (const pattern of getCustomProtectPatterns()) {
    protectedText = protectedText.replace(pattern, (match) => addToken(match, "USER"));
  }

  protectedText = protectedText.replace(SYMBOL_PATTERN, (match) => {
    if (match.length > 80 || /\b(the|and|or|is|are|with)\b/i.test(match)) return match;
    return addToken(match, "SYM");
  });

  return { protectedText, tokens };
}

function restoreTokens(text, tokens) {
  let restored = text || "";
  for (const token of tokens) {
    const safeValue = `<span class="math-token">${escapeHtml(token.value)}</span>`;
    restored = restored.split(token.id).join(safeValue);
  }
  return restored;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function typeLabel(type) {
  return (
    {
      "heading-1": "一级标题",
      "heading-2": "章节标题",
      "heading-3": "小标题",
      paragraph: "正文",
      formula: "公式块",
      reference: "参考文献"
    }[type] || "正文"
  );
}

async function parsePdf(file) {
  const pdfjsLib = await loadPdfJs();
  state.fileName = file.name;
  resetStateForNewFile();
  resetSteps();
  setProgress(4);
  setStatus("解析中");
  setStep("parse", "active");
  setStepProgress("parse", 4, "载入文件");

  const data = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const pages = [];
  const allSegments = [];
  setStepProgress("parse", 10, `共 ${pdf.numPages} 页`);

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent({
      includeMarkedContent: true,
      disableCombineTextItems: false
    });
    const segments = groupTextItems(textContent.items, pageNumber, viewport);
    const pageInfo = { pageNumber, width: viewport.width, height: viewport.height, segments };
    pages.push(pageInfo);
    allSegments.push(...segments);
    setProgress(5 + Math.round((pageNumber / pdf.numPages) * 35));
    setStepProgress("parse", 10 + Math.round((pageNumber / pdf.numPages) * 90), `${pageNumber}/${pdf.numPages} 页`);
  }

  state.pages = pages;
  state.segments = classifyReferences(allSegments);

  setStep("parse", "done");
  setStep("protect", "active");
  setStepProgress("parse", 100, `${pdf.numPages} 页完成`);
  setStepProgress("protect", 18, "扫描公式");
  protectSegments();
  setStep("protect", "done");
  setStepProgress("protect", 100, `${state.tokens.length} 个保护项`);
  setProgress(48);
  setStatus("已解析");
  updateSummary();
  renderAll();
}

function loadParsedDocument(parsed) {
  resetStateForNewFile();
  resetSteps();
  state.fileName = parsed.fileName || "paper.pdf";
  state.pages = Array.isArray(parsed.pages) ? parsed.pages : [];
  state.segments = classifyReferences(Array.isArray(parsed.segments) ? parsed.segments : []);
  state.pages.forEach((page) => {
    page.segments = state.segments.filter((segment) => segment.pageNumber === page.pageNumber);
  });
  setStep("parse", "done");
  setStepProgress("parse", 100, `${state.pages.length} 页完成`);
  setStep("protect", "active");
  setStepProgress("protect", 18, "扫描公式");
  protectSegments();
  setStep("protect", "done");
  setStepProgress("protect", 100, `${state.tokens.length} 个保护项`);
  setProgress(48);
  setStatus("已解析");
  updateSummary();
  renderAll();
}

function classifyReferences(segments) {
  let inReferences = false;
  return segments.map((segment) => {
    if (/^references\b/i.test(segment.text)) inReferences = true;
    if (inReferences) return { ...segment, type: segment.type.startsWith("heading") ? segment.type : "reference" };
    return segment;
  });
}

function protectSegments() {
  const allTokens = [];
  state.segments = state.segments.map((segment) => {
    const { protectedText, tokens } = protectText(segment.text, segment.id);
    allTokens.push(...tokens);
    return { ...segment, protectedText, tokens };
  });
  state.tokens = allTokens;
}

function resetStateForNewFile() {
  state.pages = [];
  state.segments = [];
  state.tokens = [];
  state.translations = new Map();
  state.lastReport = null;
  setTranslationKind("none");
  els.translatedView.innerHTML = "";
  els.layoutView.innerHTML = "";
  els.tokensView.innerHTML = "";
  els.emptyState.hidden = false;
  updateSummary();
}

function buildOutputHtml() {
  const content = els.translatedView.innerHTML;
  const documentTitle = `${state.fileName || "paper"} - translated`;
  const report = state.lastReport
    ? `<section class="paper-page"><div class="page-title"><span>Task Report</span><span>${escapeHtml(new Date().toLocaleString())}</span></div>
      <p class="translation">源语言：${escapeHtml(state.lastReport.sourceLang)}；目标语言：${escapeHtml(state.lastReport.targetLang)}；页码范围：${escapeHtml(state.lastReport.pageRange)}；输出模式：${escapeHtml(state.lastReport.outputMode)}；翻译段落：${state.lastReport.translatedCount}；缓存命中：${state.lastReport.cacheHits}。</p>
    </section>`
    : "";
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(documentTitle)}</title>
  <style>
    body { margin: 0; padding: 28px; background: #f5f2eb; color: #161615; font-family: "Microsoft YaHei", Arial, sans-serif; }
    .paper-page { max-width: 880px; margin: 0 auto 20px; padding: 28px; background: white; border: 1px solid #ded8cb; }
    .page-title { display: flex; justify-content: space-between; gap: 10px; margin-bottom: 18px; padding-bottom: 10px; border-bottom: 1px solid #ded8cb; color: #73706a; font-size: 13px; }
    .segment-card { margin-bottom: 16px; padding-bottom: 16px; border-bottom: 1px solid #ece6dc; }
    .segment-meta { display: flex; gap: 8px; margin-bottom: 8px; font-size: 12px; }
    .tag { padding: 3px 8px; border-radius: 999px; background: #dcebe5; color: #154d41; font-weight: 800; }
    .translation { font-size: 16px; line-height: 1.78; white-space: pre-wrap; }
    .source-text { margin-top: 10px; padding-left: 12px; border-left: 3px solid #ded8cb; color: #73706a; font-size: 13px; line-height: 1.62; white-space: pre-wrap; }
    .heading-1 .translation { font-size: 24px; font-weight: 900; line-height: 1.35; }
    .heading-2 .translation { font-size: 20px; font-weight: 850; line-height: 1.45; }
    .math-token { display: inline-block; padding: 1px 5px; border: 1px solid #b7cbbf; border-radius: 4px; background: #f2faf6; color: #154d41; font-family: Consolas, monospace; direction: ltr; }
    @media print { body { background: white; padding: 0; } .paper-page { page-break-after: always; border: 0; margin: 0; } }
  </style>
</head>
<body>${report}${content}</body>
</html>`;
}

async function translateWholePaper() {
  if (!state.segments.length) return;

  setStatus("翻译中");
  setStep("translate", "active");
  setProgress(52);
  setStepProgress("translate", 3, "准备分批");
  state.translations = new Map();
  setTranslationKind("none");

  const shouldTranslateReferences = els.translateReferences.checked;
  const selectedPages = parsePageRange(els.pageRange.value, state.pages.length);
  if (selectedPages.size === 0) {
    showImportNotice("页码范围没有匹配到任何页面，请检查输入。", "error");
    setStatus("页码无效");
    return;
  }
  const cache = els.enableCache.checked ? readTranslationCache() : {};
  let cacheHits = 0;
  const translatable = state.segments.filter((segment) => {
    if (!selectedPages.has(segment.pageNumber)) return false;
    if (segment.type === "formula") return false;
    if (segment.type === "reference" && !shouldTranslateReferences) return false;
    return segment.protectedText.length > 0;
  });
  const pending = [];

  translatable.forEach((segment) => {
    const key = cacheKeyForSegment(segment);
    if (els.enableCache.checked && cache[key]) {
      state.translations.set(segment.id, cacheValueToText(cache[key]));
      if (cacheValueKind(cache[key]) === "real") setTranslationKind("real");
      if (cacheValueKind(cache[key]) === "demo" && state.translationKind !== "real") setTranslationKind("demo");
      cacheHits += 1;
    } else {
      pending.push(segment);
    }
  });

  state.segments.forEach((segment) => {
    if (!selectedPages.has(segment.pageNumber)) {
      state.translations.set(segment.id, segment.protectedText);
    }
  });

  const batchSize = Number(els.batchSize.value || 8);
  const batches = [];
  for (let index = 0; index < pending.length; index += batchSize) {
    batches.push(pending.slice(index, index + batchSize));
  }

  for (let index = 0; index < batches.length; index += 1) {
    let translations;
    try {
      translations = await requestTranslations(batches[index]);
    } catch (error) {
      setStatus("翻译失败");
      setStepProgress("translate", Math.round((index / Math.max(1, batches.length)) * 100), "接口失败");
      showImportNotice(`真实翻译失败：${error.message}。请检查 API Base、模型、Key 或点击“测试连接”。`, "error");
      return;
    }
    translations.forEach((item) => {
      state.translations.set(item.id, item.text || "");
      const segment = batches[index].find((entry) => entry.id === item.id);
      if (segment && els.enableCache.checked) {
        cache[cacheKeyForSegment(segment)] = {
          text: item.text || "",
          kind: state.translationKind
        };
      }
    });
    setProgress(52 + Math.round(((index + 1) / Math.max(1, batches.length)) * 34));
    setStatus(`翻译中 ${index + 1}/${batches.length}`);
    setStepProgress(
      "translate",
      Math.round(((index + 1) / Math.max(1, batches.length)) * 100),
      `${index + 1}/${batches.length} 批`
    );
    renderTranslatedView();
  }

  if (els.enableCache.checked) writeTranslationCache(cache);
  if (translatable.length > 0 && state.translationKind === "none") {
    showImportNotice("没有产生新的真实译文。若缓存被禁用，请检查 API 配置。", "error");
    setStatus("翻译失败");
    return;
  }

  state.segments.forEach((segment) => {
    if (segment.type === "formula") state.translations.set(segment.id, segment.protectedText);
    if (segment.type === "reference" && !shouldTranslateReferences) state.translations.set(segment.id, segment.protectedText);
  });

  state.lastReport = {
    sourceLang: els.sourceLang.value,
    targetLang: els.targetLang.value,
    pageRange: els.pageRange.value.trim() || "全部",
    outputMode: els.outputMode.value === "mono" ? "仅译文" : "双语对照",
    translatedCount: translatable.length,
    cacheHits,
    translationKind: state.translationKind === "real" ? "真实翻译" : "演示译文"
  };

  setStep("translate", "done");
  setStepProgress("translate", 100, `${translatable.length} 段完成`);
  setStep("render", "active");
  setStepProgress("render", 35, "生成页面");
  setStatus("生成预览");
  renderAll();
  setStep("render", "done");
  setStepProgress("render", 100, "预览完成");
  setProgress(100);
  setStatus(state.translationKind === "real" ? "已翻译" : "演示译文");
  showImportNotice(
    state.translationKind === "real"
      ? `处理完成：真实翻译 ${translatable.length} 段，缓存命中 ${cacheHits} 段，页码范围 ${state.lastReport.pageRange}。`
      : `当前未配置真实翻译接口，仅生成演示译文；翻译 ${translatable.length} 段，缓存命中 ${cacheHits} 段。`
  );
}

async function requestTranslations(segments) {
  if (state.mode === "demo") {
    await new Promise((resolve) => setTimeout(resolve, 160));
    setTranslationKind("demo");
    return segments.map((segment) => ({
      id: segment.id,
      text: demoTranslate(segment.protectedText, segment.type)
    }));
  }

  try {
    const response = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceLang: els.sourceLang.value,
        targetLang: els.targetLang.value,
        prompt: els.customPrompt.value,
        segments: segments.map(({ id, type, protectedText }) => ({ id, type, protectedText }))
      })
    });

    if (!response.ok) throw new Error(await response.text());
    const data = await response.json();
    setTranslationKind(data.demo ? "demo" : "real");
    if (data.demo) setStatus("演示译文");
    if (data.demo && !els.fallbackDemo.checked) {
      throw new Error("服务端未使用真实 API，返回了演示译文。请检查 API 配置是否已保存。");
    }
    return Array.isArray(data.translations) ? data.translations : [];
  } catch (error) {
    console.error(error);
    if (!els.fallbackDemo.checked) throw error;
    setTranslationKind("demo");
    showImportNotice(`翻译接口调用失败，已按设置使用演示译文继续输出：${error.message}`, "warning");
    return segments.map((segment) => ({
      id: segment.id,
      text: demoTranslate(segment.protectedText, segment.type)
    }));
  }
}

function demoTranslate(text, type) {
  const dictionary = [
    [/\bAbstract\b/gi, "摘要"],
    [/\bIntroduction\b/gi, "引言"],
    [/\bRelated Work\b/gi, "相关工作"],
    [/\bMethodology\b/gi, "方法"],
    [/\bMethods?\b/gi, "方法"],
    [/\bExperiments?\b/gi, "实验"],
    [/\bResults?\b/gi, "结果"],
    [/\bDiscussion\b/gi, "讨论"],
    [/\bConclusion\b/gi, "结论"],
    [/\bReferences\b/gi, "参考文献"],
    [/\bwe\b/gi, "我们"],
    [/\bpropose\b/gi, "提出"],
    [/\bmodel\b/gi, "模型"],
    [/\bmethod\b/gi, "方法"],
    [/\bpaper\b/gi, "论文"],
    [/\bdata\b/gi, "数据"],
    [/\bresult\b/gi, "结果"],
    [/\bresults\b/gi, "结果"],
    [/\bperformance\b/gi, "性能"],
    [/\bexperiment\b/gi, "实验"],
    [/\bexperiments\b/gi, "实验"],
    [/\blearning\b/gi, "学习"],
    [/\btranslation\b/gi, "翻译"]
  ];

  let translated = text;
  for (const [pattern, replacement] of dictionary) translated = translated.replace(pattern, replacement);
  if (type?.startsWith("heading")) return translated;
  return `【演示译文】${translated}`;
}

function filteredSegments() {
  const query = state.query.trim().toLowerCase();
  if (!query) return state.segments;
  return state.segments.filter((segment) => {
    const translated = state.translations.get(segment.id) || "";
    return [segment.text, segment.protectedText, translated, segment.type].join("\n").toLowerCase().includes(query);
  });
}

function renderAll() {
  els.emptyState.hidden = state.segments.length > 0;
  renderTranslatedView();
  renderLayoutView();
  renderTokensView();
  updateSummary();
}

function renderTranslatedView() {
  const segments = filteredSegments();
  const byPage = Map.groupBy ? Map.groupBy(segments, (segment) => segment.pageNumber) : groupByPage(segments);
  const bilingual = els.outputMode.value === "bilingual" && els.bilingualMode.checked;

  els.translatedView.innerHTML = "";
  for (const [pageNumber, pageSegments] of byPage.entries()) {
    const pageEl = document.createElement("article");
    pageEl.className = "paper-page";
    pageEl.innerHTML = `<div class="page-title"><span>Page ${pageNumber}</span><span>${escapeHtml(state.fileName || "Sample")}</span></div>`;

    pageSegments.forEach((segment) => {
      const translatedText = state.translations.get(segment.id) || segment.protectedText || segment.text;
      const primaryLabel =
        state.translationKind === "none" ? "原文" : state.translationKind === "real" ? "中文译文" : "演示译文";
      const card = document.createElement("section");
      card.className = `segment-card ${segment.type}`;
      card.innerHTML = `
        <div class="segment-meta">
          <span class="tag">${primaryLabel}</span>
          <span class="tag">${typeLabel(segment.type)}</span>
          <span class="tag blue">P${segment.pageNumber}</span>
          ${segment.tokens.length ? `<span class="tag warn">${segment.tokens.length} 个保护项</span>` : ""}
        </div>
        <p class="translation">${restoreTokens(escapeHtml(translatedText), segment.tokens)}</p>
        ${bilingual ? `<p class="source-text">${restoreTokens(escapeHtml(segment.text), segment.tokens)}</p>` : ""}
      `;
      pageEl.appendChild(card);
    });

    els.translatedView.appendChild(pageEl);
  }

  if (!segments.length && state.segments.length) {
    els.translatedView.innerHTML = `<p class="notice">没有匹配的段落。</p>`;
  }
}

function groupByPage(segments) {
  const map = new Map();
  segments.forEach((segment) => {
    if (!map.has(segment.pageNumber)) map.set(segment.pageNumber, []);
    map.get(segment.pageNumber).push(segment);
  });
  return map;
}

function renderLayoutView() {
  els.layoutView.innerHTML = "";
  state.pages.forEach((page) => {
    const pageBox = document.createElement("div");
    pageBox.className = "layout-page";
    pageBox.style.setProperty("--page-ratio", page.width / page.height);
    pageBox.innerHTML = `<span class="layout-box" style="left:8px;top:8px;width:60px;height:18px;">Page ${page.pageNumber}</span>`;

    page.segments.forEach((segment) => {
      const box = document.createElement("div");
      box.className = `layout-box ${segment.type === "formula" ? "formula" : ""}`;
      box.style.left = `${(segment.x / page.width) * 100}%`;
      box.style.top = `${Math.max(0, 100 - ((segment.y + segment.height) / page.height) * 100)}%`;
      box.style.width = `${Math.max(2, (segment.width / page.width) * 100)}%`;
      box.style.height = `${Math.max(1.6, (segment.height / page.height) * 100)}%`;
      box.title = segment.text;
      box.textContent = typeLabel(segment.type);
      pageBox.appendChild(box);
    });

    els.layoutView.appendChild(pageBox);
  });
}

function renderTokensView() {
  const query = state.query.trim().toLowerCase();
  const tokens = query
    ? state.tokens.filter((token) => [token.id, token.value, token.kind].join("\n").toLowerCase().includes(query))
    : state.tokens;

  if (!tokens.length) {
    els.tokensView.innerHTML = state.tokens.length
      ? `<p class="notice">没有匹配的公式或符号保护项。</p>`
      : `<p class="notice">当前文档还没有识别到需要保护的公式、变量或引用编号。</p>`;
    return;
  }

  els.tokensView.innerHTML = `<div class="token-list">${tokens
    .map((token) => {
      const segment = state.segments.find((item) => item.id === token.segmentId);
      return `
        <div class="token-item">
          <div>
            <div class="token-code">${escapeHtml(token.id)}</div>
            <p class="token-context">${escapeHtml(token.kind)} · ${escapeHtml(token.segmentId)}</p>
          </div>
          <div>
            <strong>${escapeHtml(token.value)}</strong>
            <p class="token-context">${escapeHtml(segment?.text || "")}</p>
          </div>
        </div>
      `;
    })
    .join("")}</div>`;
}

async function exportHtml() {
  if (!state.segments.length || !els.translatedView.innerHTML.trim()) {
    showImportNotice("没有可导出的论文内容，请先导入并完成整篇处理。", "error");
    return;
  }
  if (state.translationKind === "none") {
    showImportNotice("当前只有原文解析结果，还没有生成译文。请先点击“开始整篇处理”。", "error");
    return;
  }
  if (state.translationKind === "demo") {
    showImportNotice("当前是演示译文，不是真实中文翻译。配置 OPENAI_API_KEY 后再导出正式译文。", "warning");
  }

  const html = buildOutputHtml();
  const isDemoOutput = state.translationKind === "demo";
  const previousText = els.exportBtn.textContent;
  els.exportBtn.disabled = true;
  els.exportBtn.textContent = "输出中";
  showImportNotice(isDemoOutput ? "正在输出演示稿 HTML，注意这不是正式中文译文..." : "正在输出完整译文 HTML...");

  try {
    const response = await fetch("/api/save-output", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileName: state.fileName, html })
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      throw new Error(detail.error || "保存输出失败");
    }
    const result = await response.json();
    showImportNotice(
      isDemoOutput
        ? `演示稿已输出：${result.path}。当前文件不是正式中文译文；配置 OPENAI_API_KEY 后可输出真实翻译。`
        : `输出成功：${result.path}，浏览器地址可打开 ${location.origin}${result.url}`
    );
  } catch (error) {
    showImportNotice(`输出失败：${error.message}`, "error");
  } finally {
    els.exportBtn.disabled = state.segments.length === 0;
    els.exportBtn.textContent = previousText;
  }
}

function loadSample() {
  resetStateForNewFile();
  resetSteps();
  clearImportNotice();
  state.fileName = "sample-academic-paper.pdf";
  state.sourcePath = "";
  state.pages = [
    { pageNumber: 1, width: 612, height: 792, segments: [] },
    { pageNumber: 2, width: 612, height: 792, segments: [] }
  ];
  state.segments = [
    {
      id: "p1-1",
      pageNumber: 1,
      type: "heading-1",
      text: "A Structure-Preserving Translation Method for Scientific Documents",
      x: 90,
      y: 700,
      width: 430,
      height: 32,
      pageWidth: 612,
      pageHeight: 792,
      tokens: []
    },
    {
      id: "p1-2",
      pageNumber: 1,
      type: "heading-2",
      text: "Abstract",
      x: 72,
      y: 645,
      width: 120,
      height: 20,
      pageWidth: 612,
      pageHeight: 792,
      tokens: []
    },
    {
      id: "p1-3",
      pageNumber: 1,
      type: "paragraph",
      text: "We propose a layout-aware document translation pipeline that protects equations such as $L = \\sum_i y_i \\log p_i$ before calling a language model. The method preserves Figure 1, Table 2, and citations [1, 3-5].",
      x: 72,
      y: 590,
      width: 470,
      height: 72,
      pageWidth: 612,
      pageHeight: 792,
      tokens: []
    },
    {
      id: "p2-1",
      pageNumber: 2,
      type: "heading-2",
      text: "1 Introduction",
      x: 72,
      y: 710,
      width: 180,
      height: 22,
      pageWidth: 612,
      pageHeight: 792,
      tokens: []
    },
    {
      id: "p2-2",
      pageNumber: 2,
      type: "paragraph",
      text: "For a document page x, the renderer estimates reading order and maintains the mapping f: S -> B between text segments and bounding boxes.",
      x: 72,
      y: 652,
      width: 470,
      height: 55,
      pageWidth: 612,
      pageHeight: 792,
      tokens: []
    },
    {
      id: "p2-3",
      pageNumber: 2,
      type: "formula",
      text: "\\[ f(s_i)=b_i, \\quad b_i=(x_i,y_i,w_i,h_i) \\]",
      x: 130,
      y: 590,
      width: 340,
      height: 28,
      pageWidth: 612,
      pageHeight: 792,
      tokens: []
    }
  ];
  state.pages.forEach((page) => {
    page.segments = state.segments.filter((segment) => segment.pageNumber === page.pageNumber);
  });
  protectSegments();
  setStep("parse", "done");
  setStepProgress("parse", 100, `${state.pages.length} 页完成`);
  setStep("protect", "done");
  setStepProgress("protect", 100, `${state.tokens.length} 个保护项`);
  setProgress(48);
  setStatus("示例已载入");
  showImportNotice(`示例文档已载入：${state.pages.length} 页，${state.segments.length} 个段落块。`);
  updateSummary();
  renderAll();
}

function bindEvents() {
  els.pdfInput.addEventListener("change", async (event) => {
    const [file] = event.target.files || [];
    if (!file) return;
    try {
      await parsePdf(file);
      showImportNotice(`导入成功：${file.name}，识别到 ${state.pages.length} 页、${state.segments.length} 个段落块。`);
    } catch (error) {
      console.error(error);
      setStatus("解析失败");
      showImportNotice(`导入失败：${error.message}`, "error");
      els.translatedView.innerHTML = `<p class="notice error">PDF 解析失败：${escapeHtml(error.message)}</p>`;
    }
  });

  ["dragenter", "dragover"].forEach((name) => {
    els.dropzone.addEventListener(name, (event) => {
      event.preventDefault();
      els.dropzone.classList.add("dragging");
    });
  });

  ["dragleave", "drop"].forEach((name) => {
    els.dropzone.addEventListener(name, (event) => {
      event.preventDefault();
      els.dropzone.classList.remove("dragging");
    });
  });

  els.dropzone.addEventListener("drop", async (event) => {
    const [file] = event.dataTransfer.files || [];
    if (!file) return;
    await parsePdf(file);
    showImportNotice(`导入成功：${file.name}，识别到 ${state.pages.length} 页、${state.segments.length} 个段落块。`);
  });

  document.querySelectorAll(".segment").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".segment").forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      state.mode = button.dataset.mode;
    });
  });

  document.querySelectorAll(".tab").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((item) => item.classList.remove("active"));
      document.querySelectorAll(".preview-view").forEach((view) => view.classList.remove("active"));
      button.classList.add("active");
      state.activeView = button.dataset.view;
      document.querySelector(`#${state.activeView}View`).classList.add("active");
    });
  });

  els.translateBtn.addEventListener("click", translateWholePaper);
  els.exportBtn.addEventListener("click", exportHtml);
  els.sampleBtn.addEventListener("click", loadSample);
  els.saveApiBtn.addEventListener("click", saveApiConfig);
  els.testApiBtn.addEventListener("click", testApiConfig);
  els.detectModelsBtn.addEventListener("click", detectModels);
  els.clearCacheBtn.addEventListener("click", () => clearTranslationCache(true));
  els.bilingualMode.addEventListener("change", renderTranslatedView);
  els.outputMode.addEventListener("change", renderTranslatedView);
  els.searchInput.addEventListener("input", () => {
    state.query = els.searchInput.value;
    renderAll();
  });
}

async function importPdfFromLocalPath(filePath) {
  try {
    clearImportNotice();
    state.sourcePath = filePath;
    localStorage.setItem(LAST_PDF_PATH_KEY, filePath);
    setStatus("导入中");
    resetSteps();
    setProgress(2);
    setStep("parse", "active");
    setStepProgress("parse", 2, "读取本地文件");
    const response = await fetch(`/api/local-pdf?path=${encodeURIComponent(filePath)}`);
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      throw new Error(detail.error || "本地 PDF 导入失败");
    }

    const blob = await response.blob();
    const encodedName = response.headers.get("X-File-Name");
    const fileName = encodedName
      ? decodeURIComponent(encodedName)
      : filePath.split(/[\\/]/).pop() || "paper.pdf";
    const file = new File([blob], fileName, { type: "application/pdf" });
    await parsePdf(file);

    if (state.segments.length === 0) {
      showImportNotice(`PDF 已导入：${fileName}。浏览器端未读到文本，正在切换后端解析。`, "warning");
      setStatus("后端解析中");
      setStep("parse", "active");
      setStepProgress("parse", 62, "后端解析中");
      const parsedResponse = await fetch(`/api/parse-local-pdf?path=${encodeURIComponent(filePath)}`);
      if (!parsedResponse.ok) {
        const detail = await parsedResponse.json().catch(() => ({}));
        throw new Error(detail.error || "后端 PDF 解析失败");
      }
      loadParsedDocument(await parsedResponse.json());
    }
    showImportNotice(`导入成功：${state.fileName}，识别到 ${state.pages.length} 页、${state.segments.length} 个段落块、${state.tokens.length} 个保护项。`);
  } catch (error) {
    console.error(error);
    setStatus("导入失败");
    showImportNotice(`导入失败：${error.message}`, "error");
    els.emptyState.hidden = true;
    els.translatedView.innerHTML = `<p class="notice error">本地 PDF 导入失败：${escapeHtml(error.message)}</p>`;
  }
}

bindEvents();
updateSummary();
loadApiConfig();

const initialPdfPath = new URLSearchParams(window.location.search).get("pdfPath") || localStorage.getItem(LAST_PDF_PATH_KEY);
if (initialPdfPath) {
  importPdfFromLocalPath(initialPdfPath);
}

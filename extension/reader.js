import { getDocument, GlobalWorkerOptions, TextLayer, AnnotationMode } from "./vendor/pdfjs/pdf.min.mjs";

const resource = path => new URL("./vendor/pdfjs/" + path, import.meta.url).href;
GlobalWorkerOptions.workerSrc = resource("pdf.worker.min.mjs");

const $ = id => document.getElementById(id);
const viewer = $("viewer");
const number = $("number");
const cssScale = 96 / 72;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
let current;

function show(mode, message = "") {
  $("loading").hidden = mode !== "loading";
  $("welcome").hidden = mode !== "welcome";
  viewer.hidden = $("toolbar").hidden = $("open").hidden = mode !== "reader";
  $("error").hidden = !message;
  $("error").textContent = message;
  const name = current?.name;
  $("name").textContent = $("name").title = name || "PDF 阅读器";
  document.title = $("name").textContent + " · 叶读";
}

function reset() {
  if (!current) return;
  current.controller.abort();
  current.observer?.disconnect();
  current.visible.forEach(releasePage);
  current.task?.destroy().catch(() => {});
  viewer.replaceChildren();
  current = null;
}

function parseURL(value) {
  const url = URL.parse(value);
  if (!url || url.username || url.password) return null;
  if (["https:", "http:"].includes(url.protocol)) return url;
  if (url.protocol === "file:" && !url.host && url.href.startsWith("file:///")) return url;
  return null;
}

async function openPDF(source) {
  const isFile = source instanceof File;
  const url = isFile ? null : parseURL(source);
  reset();
  $("original").hidden = !url;
  history.replaceState(null, "", location.pathname + (url ? "#url=" + encodeURIComponent(url.href) : ""));
  if (!isFile && !url) return show("welcome", "请输入 http、https 或本地文件的 PDF 地址。");

  let name = isFile ? source.name : url.pathname.split("/").pop();
  if (url) {
    try { name = decodeURIComponent(name); } catch { /* Keep malformed escape sequences literal. */ }
  }
  const state = current = {
    name: name || "PDF 文档", controller: new AbortController(),
    pages: [], visible: new Set(), active: 0, page: 1, zoom: 1,
  };
  show("loading");

  try {
    // All PDF data stays in this tab. URL requests omit credentials, including cookies.
    const response = isFile ? source : await fetch(url, {
      credentials: "omit", referrerPolicy: "no-referrer", signal: state.controller.signal,
    });
    if (!isFile && !response.ok) throw new Error("HTTP " + response.status);
    const data = await response.arrayBuffer();
    if (state !== current) return;
    state.task = getDocument({
      data, isEvalSupported: false, enableXfa: false,
      cMapUrl: resource("cmaps/"), cMapPacked: true,
      standardFontDataUrl: resource("standard_fonts/"),
      iccUrl: resource("iccs/"), wasmUrl: resource("wasm/"), useWorkerFetch: true,
    });
    state.pdf = await state.task.promise;
    const first = await state.pdf.getPage(1);
    if (state !== current) return;
    state.base = first.getViewport({ scale: cssScale });
    buildPages(state);
    const target = Number(new URLSearchParams(url?.hash.slice(1)).get("page"));
    if (Number.isInteger(target) && target > 1) goTo(target);
  } catch (error) {
    if (state !== current) return;
    reset();
    let message = "无法读取文件，请确认它是完整、有效的 PDF。";
    if (url) {
      message = url.protocol === "file:"
        ? "无法访问这个本地地址。请直接拖入 PDF，或点击上方按钮选择文件。"
        : "无法打开该链接。请检查网址，或下载 PDF 后拖到这里。";
    }
    if (error.name === "PasswordException") message = "这份 PDF 需要密码。请先解锁文件，再拖到这里。";
    show("welcome", message);
  }
}

function buildPages(state) {
  const fragment = document.createDocumentFragment();
  for (let n = 1; n <= state.pdf.numPages; n++) {
    const node = document.createElement("section");
    node.className = "page";
    node.dataset.page = n;
    node.setAttribute("aria-label", "第 " + n + " 页");
    state.pages.push({ n, node, size: state.base });
    fragment.append(node);
  }

  state.observer = new IntersectionObserver(entries => {
    if (current !== state) return;
    for (const { target, isIntersecting } of entries) {
      const page = state.pages[Number(target.dataset.page) - 1];
      if (isIntersecting) state.visible.add(page);
      else {
        state.visible.delete(page);
        releasePage(page);
      }
    }
    renderNearby(state);
  }, { root: viewer, rootMargin: "650px 0px" });

  $("count").textContent = state.pdf.numPages;
  show("reader");
  viewer.append(fragment);
  viewer.scrollTo(0, 0);
  // Preserve comfortable margins on large screens. On narrow screens fit by default.
  zoomTo("auto");
  for (const page of state.pages) state.observer.observe(page.node);
  viewer.focus({ preventScroll: true });
}

function sizePage(page, zoom) {
  page.node.style.width = Math.floor(page.size.width * zoom) + "px";
  page.node.style.height = Math.floor(page.size.height * zoom) + "px";
}

function releasePage(page) {
  page.job?.paint?.cancel();
  page.job?.text?.cancel();
  page.job?.pdfPage?.cleanup();
  page.job = null;
  page.node.replaceChildren();
}

// Limit canvas memory and pending jobs, even when rapidly scrolling a long document.
function renderNearby(state) {
  if (state !== current) return;
  const ready = [...state.visible].filter(p => !p.job);
  ready.sort((a, b) => Math.abs(a.n - state.page) - Math.abs(b.n - state.page));
  for (const page of ready) {
    if (state.active >= 2) break;
    state.active++;
    page.job = {};
    renderPage(state, page, page.job).finally(() => {
      state.active--;
      renderNearby(state);
    });
  }
}

function pageNote(page, message) {
  const note = document.createElement("div");
  note.className = "page-note";
  note.textContent = message;
  page.node.append(note);
}

async function renderPage(state, page, job) {
  try {
    const pdfPage = await state.pdf.getPage(page.n);
    if (page.job !== job) return;
    job.pdfPage = pdfPage;
    page.size = pdfPage.getViewport({ scale: cssScale });
    sizePage(page, state.zoom);
    const viewport = pdfPage.getViewport({ scale: cssScale * state.zoom });
    const { width, height } = viewport;
    const ratio = Math.min(devicePixelRatio, 2, 8192 / Math.max(width, height), Math.sqrt(8e6 / (width * height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(width * ratio));
    canvas.height = Math.max(1, Math.floor(height * ratio));
    canvas.setAttribute("aria-hidden", "true");
    const layer = document.createElement("div");
    layer.className = "textLayer";
    layer.style.setProperty("--total-scale-factor", viewport.scale * viewport.userUnit);
    page.node.append(canvas, layer);
    job.paint = pdfPage.render({
      canvas, viewport, annotationMode: AnnotationMode.DISABLE,
      transform: [canvas.width / width, 0, 0, canvas.height / height, 0, 0],
    });
    // Match PDF.js's measurement canvas, including lang="" for untagged PDFs.
    // Inheriting the toolbar's Chinese locale can shift hits along a Latin line.
    const textContentSource = pdfPage.streamTextContent().pipeThrough(new TransformStream({
      transform(chunk, controller) {
        if (!layer.hasAttribute("lang")) layer.lang = chunk.lang || "";
        controller.enqueue(chunk);
      }
    }));
    job.text = new TextLayer({ container: layer, viewport, textContentSource });
    await Promise.all([job.paint.promise, job.text.render()]);
    if (page.job !== job) return;
    if (!layer.textContent.trim()) pageNote(page, "本页没有可选文字。扫描件需先进行文字识别（OCR）。");
  } catch {
    if (page.job === job) pageNote(page, "本页无法完整显示，请尝试用原阅读器打开。");
  }
}

function trackPage() {
  if (viewer.hidden) return;
  const { pages } = current;
  const y = viewer.scrollTop + viewer.clientHeight * 0.35;
  let lo = 0, hi = pages.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (pages[mid].node.offsetTop <= y) lo = mid;
    else hi = mid;
  }
  current.page = lo + 1;
  if (document.activeElement !== number) number.value = current.page;
  $("prev").disabled = lo === 0;
  $("next").disabled = lo === pages.length - 1;
}

function goTo(n) {
  const page = current.pages[clamp(n, 1, current.pages.length) - 1];
  viewer.scrollTop = page.node.offsetTop - 12;
  trackPage();
}

function fitRatio() {
  return (viewer.clientWidth - 40) / current.base.width;
}

function zoomTo(value) {
  const state = current;
  const anchor = state.pages[state.page - 1].node;
  const y = (viewer.scrollTop - anchor.offsetTop) / state.zoom;
  const x = (viewer.scrollLeft + viewer.clientWidth / 2) / viewer.scrollWidth;
  state.mode = value;
  const ratio = value === "auto" ? Math.min(fitRatio(), 1.1) : value === "fit" ? fitRatio() : value;
  state.zoom = clamp(ratio, typeof value === "number" ? 0.25 : 0.05, 4);
  state.visible.forEach(releasePage);
  for (const page of state.pages) sizePage(page, state.zoom);
  viewer.scrollTop = anchor.offsetTop + y * state.zoom;
  viewer.scrollLeft = viewer.scrollWidth * x - viewer.clientWidth / 2;
  $("zoom").textContent = Math.round(state.zoom * 100) + "%";
  $("fit").setAttribute("aria-pressed", value === "fit" || (value === "auto" && fitRatio() <= 1.1));
  $("minus").disabled = state.zoom <= 0.25;
  $("plus").disabled = state.zoom >= 4;
  trackPage();
  renderNearby(state);
}

$("prev").onclick = () => goTo(current.page - 1);
$("next").onclick = () => goTo(current.page + 1);
number.onfocus = () => number.select();
number.onkeydown = event => {
  if (event.key === "Escape") number.value = current.page;
  if (["Enter", "Escape"].includes(event.key)) number.blur();
};
number.onblur = () => {
  if (viewer.hidden) return;
  const n = Number(number.value);
  if (Number.isInteger(n) && n > 0 && n !== current.page) goTo(n);
  number.value = current.page;
};
$("minus").onclick = () => zoomTo(current.zoom / 1.2);
$("plus").onclick = () => zoomTo(current.zoom * 1.2);
$("zoom").onclick = () => zoomTo(1);
$("fit").onclick = () => zoomTo("fit");
viewer.addEventListener("scroll", trackPage);
new ResizeObserver(() => {
  if (viewer.hidden || typeof current.mode === "number") return;
  const target = current.mode === "auto" ? Math.min(1.1, fitRatio()) : fitRatio();
  if (Math.abs(current.zoom - target) > 0.001) zoomTo(current.mode);
}).observe(viewer);

$("choose").onclick = $("open").onclick = () => $("file").click();
$("file").onchange = event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (file) openPDF(file);
};
$("cancel").onclick = () => {
  reset();
  show("welcome");
};
$("original").onclick = () => chrome.runtime.sendMessage({ type: "openOriginal" });
document.querySelector("form").onsubmit = event => {
  event.preventDefault();
  openPDF($("url").value.trim());
};
window.ondragover = event => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  $("drop").hidden = false;
};
window.ondragleave = event => {
  if (!event.relatedTarget) $("drop").hidden = true;
};
window.ondrop = event => {
  event.preventDefault();
  $("drop").hidden = true;
  const file = event.dataTransfer.files[0];
  if (file) openPDF(file);
};

function openLink() {
  const link = new URLSearchParams(location.hash.slice(1)).get("url");
  if (link) openPDF(link);
}
window.addEventListener("hashchange", openLink);
openLink();

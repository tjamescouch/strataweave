// A textarea over a highlighted copy of its text, with line numbers and diagnostics in the gutter.
const TOKENS = /(--.*)|('\[\s*\w+\s*\])|(\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)|([A-Za-z]\w*)(\()?/g;
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

function paint(line) {
  let out = "", at = 0;
  for (const m of line.matchAll(TOKENS)) {
    const kind = m[1] ? "c" : m[2] ? "d" : m[3] ? "n" : m[5] ? "f" : null, text = m[5] ? m[4] : m[0];
    out += esc(line.slice(at, m.index)) + (kind ? `<i class=${kind}>${esc(text)}</i>` : esc(text));
    at = m.index + text.length;
  }
  return out + esc(line.slice(at));
}

export class Editor {
  constructor({ area, back, gutter, list }, onInput) {
    Object.assign(this, { area, back, gutter, list, marks: [] });
    area.addEventListener("input", () => { this.marks = []; this.render(); onInput(); });
    area.addEventListener("scroll", () => this.follow());
  }
  get text() { return this.area.value; }
  set text(t) { this.area.value = t; this.marks = []; this.area.scrollTop = this.area.scrollLeft = 0; this.render(); this.follow(); }
  follow() {
    this.back.style.transform = `translate(${-this.area.scrollLeft}px, ${-this.area.scrollTop}px)`;
    this.gutter.firstElementChild.style.transform = `translateY(${-this.area.scrollTop}px)`;
  }
  /** marks: { line, col, length, message, kind: "error" | "warning" } */
  diagnose(marks) {
    this.marks = marks;
    this.render();
    const errors = marks.filter((m) => m.kind === "error").length;
    this.area.setAttribute("aria-invalid", String(errors > 0));
    this.list.replaceChildren(...marks.map((m) => {
      const li = document.createElement("li"), b = document.createElement("button");
      b.type = "button";
      b.className = m.kind;
      b.textContent = m.line ? `Line ${m.line}, column ${m.col}: ${m.message}` : m.message;
      b.addEventListener("click", () => this.reveal(m));
      li.append(b);
      return li;
    }));
    this.list.hidden = !marks.length;
  }
  reveal({ line, col, length }) {
    if (!line) return;
    const start = this.text.split("\n").slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0) + col - 1;
    this.area.focus();
    this.area.setSelectionRange(start, start + length);
    const height = parseFloat(getComputedStyle(this.area).lineHeight);
    this.area.scrollTop = Math.max(0, (line - 1) * height - this.area.clientHeight / 2);
  }
  render() {
    const lines = this.text.split("\n"), by = new Map();
    for (const m of this.marks) if (m.line && (!by.has(m.line) || m.kind === "error")) by.set(m.line, m);
    this.back.innerHTML = lines.map((l, k) => {
      const m = by.get(k + 1);
      if (!m) return paint(l);
      const a = m.col - 1, b = Math.min(l.length, a + m.length), under = l.slice(a, b) || " ";
      return `${esc(l.slice(0, a))}<u class=${m.kind}>${esc(under)}</u>${esc(l.slice(b))}`;
    }).join("\n") + "\n";
    this.gutter.firstElementChild.innerHTML = lines.map((_, k) => { const m = by.get(k + 1); return m ? `<b class=${m.kind}>${m.kind === "error" ? "●" : "▲"} ${k + 1}</b>` : k + 1; }).join("\n");
  }
}

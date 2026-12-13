"use strict";

/* Rende testo formattato (Markdown ridotto o HTML) SENZA usare innerHTML.
   Costruisce nodi DOM da una lista di tag consentiti: niente script, niente attributi
   (tranne href dei link http/https/mailto), niente immagini né stili inline (CSP rigida). */
const RichText = (() => {
  const SAFE_URL = /^(https?:\/\/|mailto:)/i;
  const HTML_TAGS = {
    p: "p", br: "br", hr: "hr", strong: "strong", b: "strong", em: "em", i: "em", u: "u", s: "s",
    code: "code", pre: "pre", blockquote: "blockquote", ul: "ul", ol: "ol", li: "li",
    h1: "h3", h2: "h3", h3: "h4", h4: "h4", a: "a", span: "span", div: "div",
  };
  const DROPPED = new Set(["script", "style", "iframe", "object", "embed", "template", "noscript", "svg", "math", "head", "title"]);

  const make = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function makeLink(href) {
    const link = make("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  }

  /* ---------- Markdown ---------- */
  const INLINE_SOURCE = "`([^`]+)`|\\*\\*([^*]+)\\*\\*|\\*([^*\\s][^*]*)\\*|\\[([^\\]]+)\\]\\(([^)\\s]+)\\)";

  function inline(parent, source) {
    let last = 0;
    const re = new RegExp(INLINE_SOURCE, "g");   // una per chiamata: inline() si richiama da sola
    for (let match = re.exec(source); match; match = re.exec(source)) {
      if (match.index > last) parent.append(source.slice(last, match.index));
      if (match[1] !== undefined) {
        parent.append(make("code", match[1]));
      } else if (match[2] !== undefined) {
        const strong = make("strong");
        inline(strong, match[2]);
        parent.append(strong);
      } else if (match[3] !== undefined) {
        const em = make("em");
        inline(em, match[3]);
        parent.append(em);
      } else if (SAFE_URL.test(match[5])) {
        const link = makeLink(match[5]);
        link.textContent = match[4];
        parent.append(link);
      } else {
        parent.append(match[4]);   // link non sicuro (es. javascript:): resta solo il testo
      }
      last = re.lastIndex;
    }
    if (last < source.length) parent.append(source.slice(last));
  }

  function lines(parent, rows) {
    rows.forEach((row, index) => {
      if (index) parent.append(make("br"));
      inline(parent, row);
    });
  }

  const RE_FENCE = /^```/;
  const RE_HEADING = /^(#{1,3})\s+(.*)$/;
  const RE_BULLET = /^\s*[-*]\s+(.*)$/;
  const RE_NUMBER = /^\s*\d+[.)]\s+(.*)$/;
  const RE_QUOTE = /^>\s?(.*)$/;
  const RE_RULE = /^\s*(-{3,}|\*{3,})\s*$/;
  const startsBlock = (row) => RE_FENCE.test(row) || RE_HEADING.test(row) || RE_RULE.test(row)
    || RE_BULLET.test(row) || RE_NUMBER.test(row) || RE_QUOTE.test(row);

  function markdown(source) {
    const fragment = document.createDocumentFragment();
    const rows = source.replace(/\r\n?/g, "\n").split("\n");
    let i = 0;
    while (i < rows.length) {
      const row = rows[i];
      let match;
      if (!row.trim()) { i++; continue; }
      if (RE_FENCE.test(row)) {
        const code = [];
        for (i++; i < rows.length && !RE_FENCE.test(rows[i]); i++) code.push(rows[i]);
        i++;
        const pre = make("pre");
        pre.append(make("code", code.join("\n")));
        fragment.append(pre);
      } else if (RE_RULE.test(row)) {
        fragment.append(make("hr"));
        i++;
      } else if ((match = RE_HEADING.exec(row))) {
        const heading = make(match[1].length === 1 ? "h3" : "h4");
        inline(heading, match[2]);
        fragment.append(heading);
        i++;
      } else if (RE_BULLET.test(row) || RE_NUMBER.test(row)) {
        const re = RE_BULLET.test(row) ? RE_BULLET : RE_NUMBER;
        const list = make(re === RE_BULLET ? "ul" : "ol");
        for (; i < rows.length && (match = re.exec(rows[i])); i++) {
          const item = make("li");
          inline(item, match[1]);
          list.append(item);
        }
        fragment.append(list);
      } else if (RE_QUOTE.test(row)) {
        const quoted = [];
        for (; i < rows.length && (match = RE_QUOTE.exec(rows[i])); i++) quoted.push(match[1]);
        const quote = make("blockquote");
        lines(quote, quoted);
        fragment.append(quote);
      } else {
        const paragraph = [row];
        for (i++; i < rows.length && rows[i].trim() && !startsBlock(rows[i]); i++) paragraph.push(rows[i]);
        const p = make("p");
        lines(p, paragraph);
        fragment.append(p);
      }
    }
    return fragment;
  }

  /* ---------- HTML ---------- */
  function copyChildren(from, to) {
    for (const child of from.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        to.append(child.textContent);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = child.tagName.toLowerCase();
        if (DROPPED.has(tag)) continue;
        const safeTag = HTML_TAGS[tag];
        if (!safeTag) { copyChildren(child, to); continue; }   // tag sconosciuto: tiene solo il testo
        if (safeTag === "br" || safeTag === "hr") { to.append(make(safeTag)); continue; }
        let copy;
        if (safeTag === "a") {
          const href = child.getAttribute("href") || "";
          copy = SAFE_URL.test(href) ? makeLink(href) : make("span");
        } else {
          copy = make(safeTag);
        }
        copyChildren(child, copy);
        to.append(copy);
      }
    }
  }

  function html(source) {
    const fragment = document.createDocumentFragment();
    // DOMParser crea un documento inerte: gli script non girano e le risorse non vengono caricate
    const doc = new DOMParser().parseFromString(source, "text/html");
    copyChildren(doc.body, fragment);
    return fragment;
  }

  function render(content, format = "markdown") {
    const source = typeof content === "string" ? content : "";
    return format === "html" ? html(source) : markdown(source);
  }

  return { render };
})();

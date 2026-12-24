/** Documentation from the language server is Markdown out of project files, so it is untrusted HTML. */
const ALLOWED = new Set(['P', 'BR', 'PRE', 'CODE', 'SPAN', 'EM', 'STRONG', 'B', 'I', 'UL', 'OL', 'LI', 'HR', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'DEL', 'A'])

/** Keeps formatting only: no scripts, images, links that navigate, or attributes other than highlight classes. */
export function sanitizeHTML(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const clean = (parent: Element): void => {
    for (const el of [...parent.children]) {
      if (!ALLOWED.has(el.tagName)) { el.replaceWith(doc.createTextNode(el.textContent ?? '')); continue }
      for (const attribute of [...el.attributes]) if (!(attribute.name === 'class' && el.tagName === 'SPAN')) el.removeAttribute(attribute.name)
      clean(el)
    }
  }
  clean(doc.body)
  return doc.body.innerHTML
}

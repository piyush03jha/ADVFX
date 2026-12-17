export function xmlText(value: string | number): string {
  return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
}

export function merchantTag(name: string, value: string | number): string {
  return `<g:${name}>${xmlText(value)}</g:${name}>`;
}

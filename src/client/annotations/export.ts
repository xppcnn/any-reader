import type { Annotation } from '../../shared/types';

function kindLabel(annotation: Annotation): string {
  if (annotation.targetType === 'image') return '图片摘录';
  if (annotation.targetType === 'mermaid') return '图表摘录';
  if (annotation.targetType === 'pdf_page') return 'PDF 页面';
  return annotation.docKind === 'pdf' ? 'PDF 摘录' : '文字摘录';
}

function quoteLines(text: string): string {
  return text
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
}

/** Builds a Markdown export grouped by document; includes quotes, notes and saved Q&A. */
export function buildAnnotationsMarkdown(annotations: Annotation[]): string {
  const groups = new Map<string, Annotation[]>();
  for (const annotation of annotations) {
    const list = groups.get(annotation.docPath);
    if (list) list.push(annotation);
    else groups.set(annotation.docPath, [annotation]);
  }
  const lines: string[] = ['# Any Reader 摘录', ''];
  for (const [docPath, items] of groups) {
    lines.push(`## ${docPath}`, '');
    for (const annotation of items) {
      lines.push(`### ${kindLabel(annotation)}`);
      if (annotation.targetType === 'text') {
        lines.push('', quoteLines(annotation.quote));
      } else {
        lines.push('', annotation.quote ? `> ${annotation.quote}` : `> ${annotation.assetKey}`);
      }
      if (annotation.note) lines.push('', `笔记：${annotation.note}`);
      if (annotation.qa.length > 0) {
        lines.push('', '**问答**');
        for (const turn of annotation.qa) {
          lines.push('', `- 问：${turn.question}`, `  答：${turn.answer.replace(/\n/g, '\n     ')}`);
        }
      }
      lines.push('');
    }
  }
  return lines.join('\n').trimEnd() + '\n';
}

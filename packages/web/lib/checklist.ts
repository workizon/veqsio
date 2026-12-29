/** Template editor text <-> items: one item per line, a leading "*" marks it required. */
export interface TemplateLine { text: string; required: boolean }

export function parseTemplateLines(value: string): TemplateLine[] {
  return value.split('\n').map((line) => {
    const m = /^\s*(\*)?\s*(.*?)\s*$/.exec(line)!
    return { text: m[2].slice(0, 500), required: !!m[1] }
  }).filter((l) => l.text)
}

export const formatTemplateLines = (items: TemplateLine[]) => items.map((i) => `${i.required ? '* ' : ''}${i.text}`).join('\n')

/** Diagrams inside the Markdown of an issue description or comment: `![x](/rest/api/2/attachment/<id>)`. */
const reference = (url: string) => new RegExp(`${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9])`, 'g')

/** The diagrams that the text shows, in the order in which they appear. */
export function diagramsIn<T extends { url: string }>(text: string, diagrams: T[]): T[] {
  return diagrams
    .map((d) => ({ d, at: text.search(reference(d.url)) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.d)
}

export const replaceDiagram = (text: string, oldUrl: string, newUrl: string) => text.replace(reference(oldUrl), () => newUrl)

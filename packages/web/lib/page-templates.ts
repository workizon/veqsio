/**
 * Built-in page templates. Their text goes through `tr`, so a new page starts in the writer's language; it is ordinary
 * page text afterwards. Templates saved by users come from the API (hooks/use-page-files.ts). See docs/pages.md.
 */
import { identityTr, type Tr } from './tr'

export interface BuiltinTemplate { id: string; name: string; description: string; body: string }

const doc = (...blocks: Array<string | string[]>) => `${blocks.map((b) => (Array.isArray(b) ? b.join('\n') : b)).join('\n\n')}\n`

export function builtinTemplates(tr: Tr = identityTr): BuiltinTemplate[] {
  const h = (s: string) => `## ${s}`
  const task = (s: string) => `- [ ] ${s}`
  const item = (s: string) => `- ${s}`
  const step = (s: string, i: number) => `${i + 1}. ${s}`
  return [
    {
      id: 'meeting-notes', name: tr('Meeting notes'), description: tr('Agenda, decisions and action items'),
      body: doc(
        [`**${tr('Date')}:** `, `**${tr('Attendees')}:** `].join('  \n'),
        h(tr('Agenda')), item(''),
        h(tr('Notes')),
        h(tr('Decisions')), item(''),
        h(tr('Action items')), task(tr('Who does what, by when')),
      ),
    },
    {
      id: 'decision-record', name: tr('Decision record'), description: tr('A decision, why it was taken and what follows from it'),
      body: doc(
        [`**${tr('Status')}:** ${tr('Proposed')}`, `**${tr('Date')}:** `, `**${tr('Deciders')}:** `].join('  \n'),
        h(tr('Context')), tr('What is the problem, and what constraints apply?'),
        h(tr('Options considered')), [step('', 0), step('', 1)],
        h(tr('Decision')),
        h(tr('Consequences')), item(''),
      ),
    },
    {
      id: 'runbook', name: tr('Runbook'), description: tr('What to do when something needs operating or breaks'),
      body: doc(
        h(tr('When to use this')), tr('Which alert or symptom leads here?'),
        h(tr('Before you start')), item(tr('Access and tools you need')),
        h(tr('Steps')), [step('', 0), step('', 1)],
        h(tr('How to check that it worked')),
        h(tr('Rollback')),
        h(tr('Escalation')), tr('Who to contact, and when.'),
      ),
    },
    {
      id: 'how-to', name: tr('How-to guide'), description: tr('Step-by-step instructions for one task'),
      body: doc(
        h(tr('Goal')), tr('What will the reader be able to do?'),
        h(tr('Prerequisites')), item(''),
        h(tr('Steps')), [step('', 0), step('', 1)],
        h(tr('Troubleshooting')),
        h(tr('Related pages')), item(''),
      ),
    },
  ]
}

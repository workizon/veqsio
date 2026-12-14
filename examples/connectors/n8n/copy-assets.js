// tsc does not copy the icons next to the compiled nodes.
const fs = require('fs');
const path = require('path');
for (const dir of ['Veqsio', 'VeqsioTrigger']) {
	const from = path.join('nodes', dir, 'veqsio.svg');
	const to = path.join('dist', 'nodes', dir, 'veqsio.svg');
	fs.mkdirSync(path.dirname(to), { recursive: true });
	fs.copyFileSync(from, to);
}

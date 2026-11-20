import fs from 'node:fs';
import definitions from './data/skills.json' with { type: 'json' };
import workflows from './data/workflows.json' with { type: 'json' };
import { BUILTIN_LIBRARY } from './library.ts';
import { loadBuiltinWorkflows } from './projects.ts';
import { loadBuiltinSkills } from './skills.ts';

export const BUILTIN_SKILLS = loadBuiltinSkills(definitions, filename => fs.readFileSync(new URL(`./data/skills/${filename}`, import.meta.url), 'utf8'));
export const WORKFLOW_TEMPLATES = loadBuiltinWorkflows(workflows, BUILTIN_LIBRARY, BUILTIN_SKILLS);

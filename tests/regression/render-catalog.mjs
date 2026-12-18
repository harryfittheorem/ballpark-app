#!/usr/bin/env node
/**
 * Writes tests/regression/SCENARIOS.md from scenarios.yaml.
 * With no flag, exits 1 when the committed markdown is stale.
 */
import fs from 'node:fs';
import { MARKDOWN_PATH, loadCatalog, renderMarkdown, validateScenarios } from './catalog.mjs';

const write = process.argv.includes('--write');
const scenarios = loadCatalog();
const errors = validateScenarios(scenarios);
if (errors.length > 0) {
  console.error(`Catalog is invalid (${errors.length}):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

const markdown = renderMarkdown(scenarios);
if (write) {
  fs.writeFileSync(MARKDOWN_PATH, markdown);
  console.log(`Wrote ${MARKDOWN_PATH} (${scenarios.length} scenarios).`);
  process.exit(0);
}

const current = fs.existsSync(MARKDOWN_PATH) ? fs.readFileSync(MARKDOWN_PATH, 'utf8') : '';
if (current !== markdown) {
  console.error('tests/regression/SCENARIOS.md is stale. Run: node tests/regression/render-catalog.mjs --write');
  process.exit(1);
}
console.log(`Catalog OK: ${scenarios.length} scenarios, markdown is current.`);

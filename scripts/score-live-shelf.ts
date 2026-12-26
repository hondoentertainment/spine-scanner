#!/usr/bin/env tsx
import { readFileSync } from 'node:fs';
import { parseShelfBenchmarkInput, scoreLiveShelf } from '../src/shelf/liveShelfBenchmark.ts';

const path = process.argv[2];
if (!path) {
  console.error('Usage: npm run benchmark:live-shelf -- <results.json>');
  process.exitCode = 1;
} else {
  try {
    const input = parseShelfBenchmarkInput(JSON.parse(readFileSync(path, 'utf8')));
    console.log(JSON.stringify(scoreLiveShelf(input), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

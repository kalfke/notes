// Builds the server once, before all browser tests.
import { execFileSync } from 'node:child_process';

export const BINARY = 'test-results-bin/notes';

export default function build() {
  execFileSync('go', ['build', '-o', BINARY, '.'], { stdio: 'inherit' });
}

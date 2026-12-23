import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  'supabase/tests/rls_bootstrap.sql',
  'supabase/migrations/010_want_to_read_and_share_links.sql',
  'supabase/tests/010_share_rls.sql',
  'supabase/migrations/012_delete_own_account.sql',
  'supabase/tests/012_delete_own_account.sql',
  'supabase/migrations/013_hide_books_from_share.sql',
  'supabase/tests/013_hide_from_share.sql',
];

function run(command, args) {
  execFileSync(command, args, { cwd: root, stdio: 'inherit' });
}

const databaseUrl = process.env.DATABASE_URL;
if (databaseUrl) {
  for (const file of files) {
    run('psql', [databaseUrl, '-v', 'ON_ERROR_STOP=1', '-f', file]);
  }
} else {
  run('sudo', ['-u', 'postgres', 'psql', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', 'drop database if exists spine_rls']);
  run('sudo', ['-u', 'postgres', 'psql', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', 'create database spine_rls']);
  for (const file of files) {
    run('sudo', ['-u', 'postgres', 'psql', '-d', 'spine_rls', '-v', 'ON_ERROR_STOP=1', '-f', file]);
  }
}

console.log('Share link RLS checks passed.');
console.log('Account deletion authorization checks passed.');
console.log('Hidden books are omitted from public share reads.');

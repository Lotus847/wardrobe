// pretest guard: no real secrets, no real DB, during the offline suite.
const key = process.env.ANTHROPIC_API_KEY;
if (key && key.startsWith('sk-ant-')) {
  console.error('REFUSING TO TEST: a real ANTHROPIC_API_KEY is present in the environment.');
  process.exit(1);
}
const dbUrl = process.env.DATABASE_URL ?? '';
if (dbUrl && !/localhost|127\.0\.0\.1|test|container/i.test(dbUrl)) {
  console.error('REFUSING TO TEST: DATABASE_URL does not look like a throwaway/test DB:', dbUrl);
  process.exit(1);
}
console.log('test-env guard OK (offline, no real secrets)');

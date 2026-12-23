const runId = process.env.TEST_RUN_ID;
const database = (() => {
  try { return new URL(process.env.DATABASE_URL).pathname; }
  catch { return ''; }
})();

if (!/^[a-f0-9]{32}$/.test(runId || '') ||
    database !== `/tomato_test_${runId}` ||
    process.env.REDIS_NAMESPACE !== `tomato-test-${runId}`) {
  throw new Error('Integration tests require an isolated database and Redis namespace. Run npm test.');
}

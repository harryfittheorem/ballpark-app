#!/usr/bin/env node
/**
 * Exit 0 when the target is safe and, on CI, every required secret is set.
 * Exit 78 when the base URL is not set and this is not CI (local skip).
 * Exit 1 when the guard refuses the target or CI is missing a secret.
 */
import {
  SKIP_EXIT_CODE,
  assertSafeRegressionEnvironment,
  missingGithubSecrets,
  regressionReadiness,
  servedPortalText,
} from './env-guard.mjs';

const env = process.env;
const readiness = regressionReadiness(env);

if (env.CI && !readiness.configured) {
  console.error('REFUSING TO RUN: the test portal URL is not configured.');
  for (const name of readiness.missing) console.error(`- ${name} is empty. Set it in the workflow. It is not a secret.`);
  process.exit(1);
}

if (!readiness.configured) {
  console.log(readiness.notice);
  process.exit(SKIP_EXIT_CODE);
}

let servedText = '';
if (env.REGRESSION_BASE_URL) {
  servedText = await servedPortalText(env.REGRESSION_BASE_URL);
}

try {
  assertSafeRegressionEnvironment(env, { baseUrl: env.REGRESSION_BASE_URL, servedText });
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

if (env.CI) {
  const missing = missingGithubSecrets(env);
  if (missing.length > 0) {
    console.error('REFUSING TO RUN: required GitHub Actions secrets are missing.');
    for (const secret of missing) {
      console.error(`- ${secret.name}: ${secret.purpose}`);
    }
    process.exit(1);
  }
}

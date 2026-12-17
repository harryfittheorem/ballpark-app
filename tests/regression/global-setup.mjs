import { assertSafeRegressionEnvironment, servedPortalText } from './env-guard.mjs';

export default async function globalSetup() {
  const baseUrl = process.env.REGRESSION_BASE_URL;
  const servedText = baseUrl ? await servedPortalText(baseUrl) : '';
  assertSafeRegressionEnvironment(process.env, { baseUrl, servedText });
}
